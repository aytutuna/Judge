/**
 * Async one-sided verdicts (free and premium): one row per verdict being
 * judged in the background, keyed by the id the verdict will be stored
 * under. Server only.
 *
 * A job holds no content: no text, no names, only its state, the premium
 * reservation it holds and its owner account. The verdict row itself is
 * inserted only when judging succeeds, in one guarded batch with its
 * ownership row, its sealed original, the credit settlement and the job's
 * move to 'ready'. Every statement of that batch requires the job to still
 * be 'judging', so a run the sweep already failed writes nothing. A failure
 * moves the job to 'failed' and refunds the reservation in one batch. Rows
 * are never deleted.
 *
 * Crash safety: a job still 'judging' after STALE_JOB_MS (the process died
 * or was restarted mid-run) is failed and refunded by the sweep, which runs
 * at startup (instrumentation.ts), every few minutes, and lazily when a
 * client polls a stale job.
 */

import { randomBytes } from "node:crypto";
import type { InStatement, ResultSet, Row } from "@libsql/client";
import type { Db } from "@/lib/d1";
import { getDb, schemaManaged } from "@/lib/db";
import {
  consumeStatement,
  ensureEntitlementTables,
  entitlementWriteBatch,
  refundStatements,
  type StatementGuard,
} from "@/lib/entitlements";
import { ensureOriginalsTables } from "@/lib/originals/db";
import {
  plainSaveOutcome,
  plainVerdictStatement,
  verdictWriteStatements,
  type SaveVerdictInput,
  type SaveVerdictOutcome,
} from "@/lib/originals/save";
import { pushEnabled } from "@/lib/features";
import { signal } from "@/lib/signals";
import type { VerdictJobErrorCode, VerdictJobStatus } from "@/lib/verdict-poll";
import { logId } from "./log-id";

/** A job still judging after this long is failed and refunded. The
 * pipelines' own deadline gates end a run well inside it (about 5 minutes). */
export const STALE_JOB_MS = 10 * 60_000;
const SWEEP_EVERY_MS = 60_000;
const SWEEP_INTERVAL_MS = 5 * 60_000;
const BATCH_LIMIT = 100;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS verdict_jobs (
    id              TEXT PRIMARY KEY,
    kind            TEXT NOT NULL CHECK (kind IN ('free','premium')),
    status          TEXT NOT NULL CHECK (status IN ('judging','ready','failed')),
    error_code      TEXT CHECK (error_code IN ('quota','unavailable','refused')),
    error_reason    TEXT CHECK (error_reason IN ('support')),
    reservation_id  TEXT,
    owner_user_id   TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    private_id      TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS verdict_jobs_judging ON verdict_jobs (created_at) WHERE status = 'judging'",
  "CREATE INDEX IF NOT EXISTS verdict_jobs_reservation ON verdict_jobs (reservation_id) WHERE reservation_id IS NOT NULL",
  // The Verdicts list reads an account's jobs.
  "CREATE INDEX IF NOT EXISTS verdict_jobs_owner ON verdict_jobs (owner_user_id, created_at) WHERE owner_user_id IS NOT NULL",
];

const globalForJobs = globalThis as unknown as {
  __verdictJobsReady?: { client: Db; ready: Promise<void> };
  __verdictJobsLastSweep?: number;
  __verdictJobsSweeper?: boolean;
};

/** Creates the job table (after the entitlement and originals tables its
 * batches touch), once per process. Idempotent. */
export async function ensureVerdictJobTables(): Promise<void> {
  if (schemaManaged()) return;
  await ensureEntitlementTables();
  await ensureOriginalsTables();
  const client = await getDb();
  const cached = globalForJobs.__verdictJobsReady;
  if (cached?.client === client) return cached.ready;
  const ready = client
    .batch(SCHEMA, "write")
    .then(() => addReasonColumn(client))
    .then(() => addPrivateIdColumn(client))
    .then(
    () => undefined,
    (e: unknown) => {
      globalForJobs.__verdictJobsReady = undefined;
      throw e;
    },
  );
  globalForJobs.__verdictJobsReady = { client, ready };
  return ready;
}

/** Adds verdict_jobs.error_reason to tables created before it existed. A
 * concurrent process adding it first is fine. */
async function addReasonColumn(db: Db): Promise<void> {
  const info = await db.execute("PRAGMA table_info(verdict_jobs)");
  if (info.rows.some((r) => String(r.name) === "error_reason")) return;
  try {
    await db.execute("ALTER TABLE verdict_jobs ADD COLUMN error_reason TEXT CHECK (error_reason IN ('support'))");
  } catch (e) {
    if (!/duplicate column name/i.test(e instanceof Error ? e.message : String(e))) throw e;
  }
}

/** Adds verdict_jobs.private_id, the id a push opens a one-sided verdict
 * by (the job id is also the public share id), gives every earlier job one
 * and then makes it unique. A concurrent process doing the same is fine. */
async function addPrivateIdColumn(db: Db): Promise<void> {
  const info = await db.execute("PRAGMA table_info(verdict_jobs)");
  if (!info.rows.some((r) => String(r.name) === "private_id")) {
    try {
      await db.execute("ALTER TABLE verdict_jobs ADD COLUMN private_id TEXT");
    } catch (e) {
      if (!/duplicate column name/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  await db.execute("UPDATE verdict_jobs SET private_id = lower(hex(randomblob(16))) WHERE private_id IS NULL AND owner_user_id IS NOT NULL");
  await db.execute("CREATE UNIQUE INDEX IF NOT EXISTS verdict_jobs_private ON verdict_jobs (private_id) WHERE private_id IS NOT NULL");
}

async function jobsDb(): Promise<Db> {
  await ensureVerdictJobTables();
  return getDb();
}

export type VerdictJob = {
  id: string;
  kind: "free" | "premium";
  status: VerdictJobStatus;
  errorCode: VerdictJobErrorCode | null;
  /** Why a refused job was refused, when it was a matter for support. */
  errorReason: "support" | null;
  reservationId: string | null;
  ownerUserId: string | null;
  createdAt: string;
  updatedAt: string;
};

const COLUMNS = "id, kind, status, error_code, reservation_id, owner_user_id, created_at, updated_at";
const READ = `${COLUMNS}, error_reason`;

function toJob(row: Row): VerdictJob {
  const str = (v: unknown) => (v == null ? null : String(v));
  return {
    id: String(row.id),
    kind: String(row.kind) as VerdictJob["kind"],
    status: String(row.status) as VerdictJobStatus,
    errorCode: str(row.error_code) as VerdictJobErrorCode | null,
    errorReason: row.error_reason === "support" ? "support" : null,
    reservationId: str(row.reservation_id),
    ownerUserId: str(row.owner_user_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

type NewJob = { id: string; kind: VerdictJob["kind"]; reservationId?: string | null; ownerUserId?: string | null };

/** The insert of a job in 'judging', skipped unless `guard` holds. */
export function jobInsertStatement(job: NewJob, nowIso: string, guard?: StatementGuard): InStatement {
  const args = [job.id, job.kind, job.reservationId ?? null, job.ownerUserId ?? null, nowIso, nowIso, randomBytes(16).toString("hex")];
  return guard
    ? {
        sql: `INSERT INTO verdict_jobs (${COLUMNS}, private_id) SELECT ?, ?, 'judging', NULL, ?, ?, ?, ?, ? WHERE ${guard.sql}`,
        args: [...args, ...guard.args],
      }
    : { sql: `INSERT INTO verdict_jobs (${COLUMNS}, private_id) VALUES (?, ?, 'judging', NULL, ?, ?, ?, ?, ?)`, args };
}

/** Starts a job in 'judging'. Throws when it cannot be written. */
export async function createVerdictJob(job: NewJob, now: Date = new Date()): Promise<void> {
  await ensureVerdictJobTables();
  await entitlementWriteBatch([jobInsertStatement(job, now.toISOString())]);
}

/** One primary-key read; null when there is no job with that id. */
export async function getVerdictJob(id: string): Promise<VerdictJob | null> {
  const db = await jobsDb();
  const rs = await db.execute({ sql: `SELECT ${READ} FROM verdict_jobs WHERE id = ?`, args: [id] });
  return rs.rows[0] ? toJob(rs.rows[0]) : null;
}

/** The private id of a job, made now for a job that has none (D1 has no
 * backfill at start). Null when there is no such job. */
export async function jobPrivateId(jobId: string): Promise<string | null> {
  const db = await jobsDb();
  const read = async () => {
    const rs = await db.execute({ sql: "SELECT private_id FROM verdict_jobs WHERE id = ?", args: [jobId] });
    return rs.rows[0] ? (rs.rows[0].private_id == null ? undefined : String(rs.rows[0].private_id)) : null;
  };
  const found = await read();
  if (found !== undefined) return found;
  await db.execute({
    sql: "UPDATE verdict_jobs SET private_id = lower(hex(randomblob(16))) WHERE id = ? AND private_id IS NULL AND owner_user_id IS NOT NULL",
    args: [jobId],
  });
  return (await read()) ?? null;
}

/** The job behind a private id: its verdict id, owner and state. */
export async function jobByPrivateId(privateId: string): Promise<Pick<VerdictJob, "id" | "ownerUserId" | "status"> | null> {
  const db = await jobsDb();
  const rs = await db.execute({ sql: "SELECT id, owner_user_id, status FROM verdict_jobs WHERE private_id = ?", args: [privateId] });
  const r = rs.rows[0];
  return r ? { id: String(r.id), ownerUserId: r.owner_user_id == null ? null : String(r.owner_user_id), status: String(r.status) as VerdictJobStatus } : null;
}

/** The job still judging on this user's Idempotency-Key, if any (a retried
 * premium request joins it instead of answering in_progress). */
export async function judgingJobForKey(userId: string, key: string): Promise<VerdictJob | null> {
  const db = await jobsDb();
  const rs = await db.execute({
    sql: `SELECT ${READ.split(", ").map((c) => `j.${c}`).join(", ")}
          FROM verdict_jobs j JOIN premium_usage p ON p.id = j.reservation_id
          WHERE p.user_id = ? AND p.idempotency_key = ? AND p.status = 'reserved' AND j.status = 'judging'
          LIMIT 1`,
    args: [userId, key],
  });
  return rs.rows[0] ? toJob(rs.rows[0]) : null;
}

export function isStale(job: Pick<VerdictJob, "status" | "createdAt">, now: Date = new Date()): boolean {
  return job.status === "judging" && job.createdAt < new Date(now.getTime() - STALE_JOB_MS).toISOString();
}

export const judgingGuard = (id: string): StatementGuard => ({
  sql: "EXISTS (SELECT 1 FROM verdict_jobs WHERE id = ? AND status = 'judging')",
  args: [id],
});

/** judging -> failed with `code`, plus the refund of its reservation, one batch. */
export function failJobStatements(
  id: string,
  reservationId: string | null,
  code: VerdictJobErrorCode,
  nowIso: string,
  reason: "support" | null = null,
): InStatement[] {
  const stmts: InStatement[] = [
    {
      sql: "UPDATE verdict_jobs SET status = 'failed', error_code = ?, error_reason = ?, updated_at = ? WHERE id = ? AND status = 'judging'",
      args: [code, reason, nowIso, id],
    },
  ];
  if (reservationId) {
    stmts.push(
      ...refundStatements(reservationId, nowIso, {
        sql: "EXISTS (SELECT 1 FROM verdict_jobs WHERE id = ? AND status = 'failed' AND reservation_id = ?)",
        args: [id, reservationId],
      }),
    );
  }
  return stmts;
}

/** Fails a judging job (and refunds). False when it was no longer judging. */
export async function failVerdictJob(
  id: string,
  code: VerdictJobErrorCode,
  reservationId: string | null,
  now: Date = new Date(),
  reason: "support" | null = null,
): Promise<boolean> {
  await ensureVerdictJobTables();
  const rs = await entitlementWriteBatch(failJobStatements(id, reservationId, code, now.toISOString(), reason));
  const failed = rs[0].rowsAffected === 1;
  if (failed && pushEnabled()) await import("./push/queue").then((m) => m.queueJobFailed(id, now)).catch(() => undefined);
  return failed;
}

export type JobSettlement = "consume" | "refund" | "none";

/** Whether the batch's last statement (judging -> ready) went through. When
 * it did not, the guard refused the whole batch, credit settlement included. */
function storedFor(rs: ResultSet[]): boolean {
  const stored = rs[rs.length - 1].rowsAffected === 1;
  if (!stored) signal("entitlement_refused");
  return stored;
}

/**
 * Stores a judged verdict for its job: the full save (verdict, ownership,
 * sealed original), the settlement of its reservation (consumed, or
 * refunded for a refused/degraded premium verdict) and judging -> ready, as
 * one guarded batch. `extra` statements run in it too, after the save; they
 * must carry their own guard (judgingGuard). If that batch fails, the
 * verdict row alone is stored the same way (the outcome then says nothing
 * else was). `stored` is false when the job was no longer judging (nothing
 * was written). Throws when the plain batch fails too; the caller fails the job.
 */
export async function completeVerdictJob(
  v: SaveVerdictInput,
  opts: { ownerToken: string | null; reservationId: string | null; settle: JobSettlement; extra?: InStatement[] },
): Promise<{ stored: boolean; outcome: SaveVerdictOutcome }> {
  await ensureVerdictJobTables();
  const guard = judgingGuard(v.id);
  const nowIso = new Date().toISOString();
  const settle: InStatement[] =
    opts.reservationId && opts.settle === "consume"
      ? [consumeStatement(opts.reservationId, v.id, nowIso, guard)]
      : opts.reservationId && opts.settle === "refund"
        ? refundStatements(opts.reservationId, nowIso, guard)
        : [];
  // Last, so every statement before it still sees the job judging.
  const ready: InStatement = {
    sql: "UPDATE verdict_jobs SET status = 'ready', updated_at = ? WHERE id = ? AND status = 'judging'",
    args: [nowIso, v.id],
  };
  try {
    const { stmts, outcome } = verdictWriteStatements(v, { ownerToken: opts.ownerToken, guard });
    const rs = await entitlementWriteBatch([...stmts, ...(opts.extra ?? []), ...settle, ready]);
    return { stored: storedFor(rs), outcome };
  } catch (e) {
    console.error("[verdict-jobs] meta write failed:", e instanceof Error ? e.message : String(e));
  }
  const rs = await entitlementWriteBatch([plainVerdictStatement(v, guard), ...(opts.extra ?? []), ...settle, ready]);
  return { stored: storedFor(rs), outcome: plainSaveOutcome(v) };
}

/** Fails (and refunds) every job judging for over STALE_JOB_MS. Returns how
 * many it failed. Each job is its own guarded batch. */
export async function sweepVerdictJobs(now: Date = new Date()): Promise<number> {
  globalForJobs.__verdictJobsLastSweep = now.getTime();
  const db = await jobsDb();
  const staleIso = new Date(now.getTime() - STALE_JOB_MS).toISOString();
  const rs = await db.execute({
    sql: "SELECT id, reservation_id FROM verdict_jobs WHERE status = 'judging' AND created_at < ? LIMIT ?",
    args: [staleIso, BATCH_LIMIT],
  });
  let failed = 0;
  for (const row of rs.rows) {
    const id = String(row.id);
    const reservationId = row.reservation_id == null ? null : String(row.reservation_id);
    if (await failVerdictJob(id, "unavailable", reservationId, now)) {
      failed += 1;
      console.warn(`[verdict-jobs] stale job failed id=${logId(id)}`);
    }
  }
  return failed;
}

/** sweepVerdictJobs at most once a minute per process; fails open. */
export async function maybeSweepVerdictJobs(now: Date = new Date()): Promise<void> {
  const last = globalForJobs.__verdictJobsLastSweep;
  if (last !== undefined && Math.abs(now.getTime() - last) < SWEEP_EVERY_MS) return;
  try {
    await sweepVerdictJobs(now);
  } catch (e) {
    console.error("[verdict-jobs] sweep failed:", e instanceof Error ? e.message : String(e));
  }
}

/** Server startup: one sweep now, then every few minutes (the timer never
 * keeps the process alive). Once per process. */
export function startVerdictJobSweeper(): void {
  if (globalForJobs.__verdictJobsSweeper) return;
  globalForJobs.__verdictJobsSweeper = true;
  const tick = () => {
    void maybeSweepVerdictJobs();
    // Reports whose email to support failed ride on this sweep, so none waits for the daily ones.
    void import("./reports/mail").then((m) => m.resendUnsentReports()).catch(() => undefined);
    // The backstop for pushes whose inline drain was lost or that wait for a retry.
    void import("./push/drain").then((m) => m.kickPush()).catch(() => undefined);
  };
  tick();
  const timer = setInterval(tick, SWEEP_INTERVAL_MS);
  timer.unref?.();
}
