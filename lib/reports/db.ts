/**
 * Reports of a verdict or of another side's text. A report keeps a reference
 * to its target, never a copy of the text; support reads the text from the
 * email sent when the report came in, or from the stored row while it exists.
 * One report per account and target. Server only.
 */

import { randomBytes } from "node:crypto";
import type { Client } from "@libsql/client";
import type { PartyLetter } from "@/lib/case-types";
import { getDb } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";

export const REPORT_REASONS = [
  "harassment",
  "hate",
  "sexual",
  "intimate_image",
  "self_harm",
  "violence",
  "spam",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type ReportTarget =
  | { kind: "verdict"; verdictId: string }
  | { kind: "side"; caseId: string; party: PartyLetter };

export const targetKey = (t: ReportTarget): string =>
  t.kind === "verdict" ? `verdict:${t.verdictId}` : `side:${t.caseId}:${t.party}`;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS reports (
    id           TEXT PRIMARY KEY,
    reporter_id  TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('verdict','side')),
    verdict_id   TEXT,
    case_id      TEXT,
    party        TEXT,
    target_key   TEXT NOT NULL,
    reason       TEXT NOT NULL,
    note         TEXT,
    status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
    resolution   TEXT,
    created_at   TEXT NOT NULL,
    emailed_at   TEXT,
    resolved_at  TEXT,
    UNIQUE (reporter_id, target_key)
  )`,
  "CREATE INDEX IF NOT EXISTS reports_target ON reports (target_key)",
  "CREATE INDEX IF NOT EXISTS reports_status ON reports (status, created_at)",
];

const globalForReports = globalThis as unknown as { __judgeReportsReady?: { client: Client; ready: Promise<void> } };

export async function ensureReportTables(): Promise<void> {
  const client = await getDb();
  const cached = globalForReports.__judgeReportsReady;
  if (cached?.client === client) return cached.ready;
  const ready = client.batch(SCHEMA, "write").then(
    () => undefined,
    (e: unknown) => {
      globalForReports.__judgeReportsReady = undefined;
      throw e;
    },
  );
  globalForReports.__judgeReportsReady = { client, ready };
  return ready;
}

export type ReportRow = {
  id: string;
  reporterId: string;
  target: ReportTarget;
  reason: ReportReason;
  note: string | null;
  status: "open" | "resolved";
  createdAt: string;
  emailed: boolean;
};

function mapReport(r: Record<string, unknown>): ReportRow {
  return {
    id: String(r.id),
    reporterId: String(r.reporter_id),
    target:
      r.kind === "side"
        ? { kind: "side", caseId: String(r.case_id), party: String(r.party) as PartyLetter }
        : { kind: "verdict", verdictId: String(r.verdict_id) },
    reason: String(r.reason) as ReportReason,
    note: r.note == null ? null : String(r.note),
    status: String(r.status) as ReportRow["status"],
    createdAt: String(r.created_at),
    emailed: r.emailed_at != null,
  };
}

/** The account's report of this target, if it made one. */
export async function findReport(reporterId: string, target: ReportTarget): Promise<ReportRow | null> {
  await ensureReportTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT * FROM reports WHERE reporter_id = ? AND target_key = ?",
    args: [reporterId, targetKey(target)],
  });
  return rs.rows[0] ? mapReport(rs.rows[0]) : null;
}

export async function getReport(id: string): Promise<ReportRow | null> {
  await ensureReportTables();
  const db = await getDb();
  const rs = await db.execute({ sql: "SELECT * FROM reports WHERE id = ?", args: [id] });
  return rs.rows[0] ? mapReport(rs.rows[0]) : null;
}

export async function listOpenReports(limit = 50): Promise<ReportRow[]> {
  await ensureReportTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT * FROM reports WHERE status = 'open' ORDER BY created_at LIMIT ?",
    args: [limit],
  });
  return rs.rows.map(mapReport);
}

export const REPORTS_PER_DAY = 20;

/** Stores the report unless this account already reported the target or has
 * made REPORTS_PER_DAY in the last 24 hours (counted in the same statement, so
 * two requests cannot both pass). Null when nothing was stored; the caller
 * tells the two apart with findReport. */
export async function addReport(
  reporterId: string,
  target: ReportTarget,
  reason: ReportReason,
  note: string | null,
  now: Date = new Date(),
): Promise<ReportRow | null> {
  await ensureReportTables();
  const id = randomBytes(9).toString("base64url");
  const rs = await entitlementWriteBatch([
    {
      sql: `INSERT OR IGNORE INTO reports (id, reporter_id, kind, verdict_id, case_id, party, target_key, reason, note, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE (SELECT COUNT(*) FROM reports WHERE reporter_id = ? AND created_at > ?) < ?`,
      args: [
        id,
        reporterId,
        target.kind,
        target.kind === "verdict" ? target.verdictId : null,
        target.kind === "side" ? target.caseId : null,
        target.kind === "side" ? target.party : null,
        targetKey(target),
        reason,
        note,
        now.toISOString(),
        reporterId,
        new Date(now.getTime() - 24 * 60 * 60_000).toISOString(),
        REPORTS_PER_DAY,
      ],
    },
  ]);
  return rs[0].rowsAffected === 1 ? await getReport(id) : null;
}

export async function markEmailed(id: string, now: Date = new Date()): Promise<void> {
  await entitlementWriteBatch([
    {
      // A deleted reporter's note was kept only so this email could carry it.
      sql: "UPDATE reports SET emailed_at = ?, note = CASE WHEN reporter_id LIKE 'deleted:%' THEN NULL ELSE note END WHERE id = ?",
      args: [now.toISOString(), id],
    },
  ]);
}

/** Resolves every open report of the target (all reporters). Returns how many. */
export async function resolveReports(target: ReportTarget, resolution: "removed" | "dismissed", now: Date = new Date()): Promise<number> {
  await ensureReportTables();
  const rs = await entitlementWriteBatch([
    {
      sql: `UPDATE reports SET status = 'resolved', resolution = ?, resolved_at = ?,
              note = CASE WHEN reporter_id LIKE 'deleted:%' THEN NULL ELSE note END
            WHERE target_key = ? AND status = 'open'`,
      args: [resolution, now.toISOString(), targetKey(target)],
    },
  ]);
  return rs[0].rowsAffected;
}

/** Account deletion: reports that support has dealt with go; open ones lose
 * their link to the account and their note once it was emailed and stay. */
export const deleteReportsStatements = (userId: string) => [
  { sql: "DELETE FROM reports WHERE reporter_id = ? AND status = 'resolved'", args: [userId] },
  {
    // An unsent report keeps its note until the sweep has delivered it.
    sql: "UPDATE reports SET reporter_id = 'deleted:' || id, note = CASE WHEN emailed_at IS NOT NULL THEN NULL ELSE note END WHERE reporter_id = ?",
    args: [userId],
  },
];
