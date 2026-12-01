/**
 * Queueing a push and re-checking it at send time. Both use the same rules
 * (`dropReason`); the queue also skips the person who acted, and the send
 * check adds the device, the live session and the expiry. Friend kinds do
 * not restate the Friends rules: they ask the inbox queries, narrowed to the
 * one row, so a hidden, blocked, expired or held row never goes out. Writes
 * only; never a network call, and queuePush never throws. Server only.
 */

import { readAge } from "@/lib/age";
import { ensureBlockTables, isBlocked } from "@/lib/blocks/db";
import { ensureCaseTables, getCase, getInvites, type CaseRow } from "@/lib/cases/db";
import { effectiveStatus } from "@/lib/cases/sweep";
import { partyOfViewer } from "@/lib/cases/party";
import { getDb } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { listReceived } from "@/lib/friends/deliveries";
import { ensureFriendTables } from "@/lib/friends/db";
import { ageHeld, friendshipId, listIncoming } from "@/lib/friends/requests";
import type { PartyLetter } from "@/lib/case-types";
import { pushEnabled } from "@/lib/features";
import { ensurePushTables, EVENTS } from "./db";
import { jobByPrivateId, jobPrivateId } from "@/lib/verdict-jobs";
import { caseVerdictRef, jobVerdictRef, parseVerdictRef, type PushKind } from "./payload";

const HOUR_MS = 60 * 60_000;
const EXPIRY_MS: Record<PushKind, number> = {
  answered: 24 * HOUR_MS,
  verdict: 24 * HOUR_MS,
  failed: 24 * HOUR_MS,
  friend_request: 72 * HOUR_MS,
  accepted: 72 * HOUR_MS,
  friend_case: 72 * HOUR_MS,
};

export type DropReason = "deleted" | "held" | "switch_off" | "stale" | "blocked" | "not_party" | "removed" | "no_device" | "no_session" | "expired";

export type Trigger = {
  kind: PushKind;
  /** The recipient. */
  userId: string;
  /** The dedupe key: see payload.ts for the shapes. */
  ref: string;
  /** Who did it, for kinds that are an action by another person. */
  actorId?: string | null;
};

const FRIEND_KINDS: readonly PushKind[] = ["friend_request", "accepted", "friend_case"];

async function accountExists(userId: string): Promise<boolean> {
  const rs = await (await getDb()).execute({ sql: 'SELECT 1 FROM "user" WHERE id = ?', args: [userId] });
  return rs.rows.length > 0;
}

async function switchOn(userId: string, kind: PushKind, channel: "push" | "email"): Promise<boolean> {
  if (!EVENTS.includes(kind)) return false;
  const column = channel === "email" ? `email_${kind}` : kind;
  const rs = await (await getDb()).execute({ sql: `SELECT ${column} AS on_ FROM push_settings WHERE user_id = ?`, args: [userId] }).catch((e: unknown) => {
    // Like the owner's emails: a settings table that can't be read must not silence a notice.
    if (channel === "push") throw e;
    console.error("[friends] email switch unreadable:", e instanceof Error ? e.message : String(e));
    return null;
  });
  if (!rs) return true;
  return rs.rows[0] ? Number(rs.rows[0].on_) === 1 : true;
}

/** The accounts holding a side of a two-sided case, with their letter; a side that was removed is not one. */
function partiesOf(row: CaseRow, invites: Awaited<ReturnType<typeof getInvites>>): { userId: string; party: PartyLetter }[] {
  const removed: Record<PartyLetter, string | null> = { a: row.removedAAt, b: row.removedBAt, c: row.removedCAt, d: row.removedDAt };
  const ids = new Set([row.ownerId, row.respondentUserId, ...invites.map((i) => i.userId)]);
  const found: { userId: string; party: PartyLetter }[] = [];
  for (const userId of ids) {
    if (!userId) continue;
    const party = partyOfViewer(row, invites, userId);
    if (party && !removed[party]) found.push({ userId, party });
  }
  return found;
}

/** A case judged on side A alone belongs to its owner; whoever else was invited sits it out. */
const verdictParties = (row: CaseRow, parties: { userId: string; party: PartyLetter }[]) => (row.mode === "one_sided" ? parties.filter((p) => p.userId === row.ownerId) : parties);

async function caseRule(kind: "answered" | "verdict", userId: string, caseId: string, actorId: string | null | undefined, now: Date): Promise<DropReason | null> {
  await ensureCaseTables();
  const row = await getCase(caseId);
  if (!row || row.removedAt || (row.mode !== "two_sided" && !(kind === "verdict" && row.mode === "one_sided"))) return "removed";
  const invites = await getInvites(caseId);
  const parties = partiesOf(row, invites);
  if (kind === "verdict") return verdictParties(row, parties).some((p) => p.userId === userId) ? null : "not_party";
  if (row.ownerId !== userId) return "not_party";
  // Still waiting for the owner's side, with an answer in.
  const sides = await (await getDb()).execute({ sql: "SELECT party FROM case_sides WHERE case_id = ?", args: [caseId] });
  const written = new Set(sides.rows.map((r) => String(r.party)));
  if (effectiveStatus(row, now) !== "awaiting_respondent" || written.has("a") || written.size === 0) return "stale";
  await ensureBlockTables();
  const others = actorId ? [actorId] : parties.filter((p) => p.userId !== userId).map((p) => p.userId);
  if (others.length === 0) return "stale";
  const blocked = await Promise.all(others.map((o) => isBlocked(userId, o)));
  return blocked.every(Boolean) ? "blocked" : null;
}

async function jobRule(userId: string, privateId: string, states: readonly string[] = ["ready"]): Promise<DropReason | null> {
  const rs = await (await getDb()).execute({
    sql: `SELECT j.status, j.owner_user_id,
            EXISTS (SELECT 1 FROM verdict_meta m WHERE m.verdict_id = j.id AND m.removed_at IS NOT NULL) AS removed
          FROM verdict_jobs j WHERE j.private_id = ?`,
    args: [privateId],
  });
  const j = rs.rows[0];
  if (!j || String(j.owner_user_id ?? "") !== userId) return "not_party";
  if (Number(j.removed) === 1) return "removed";
  return states.includes(String(j.status)) ? null : "stale";
}

/** Failed judging, for the account whose credit came back: its own failed job (or a can't-judge verdict), or a case it holds a side of. */
async function failedRule(userId: string, ref: string): Promise<DropReason | null> {
  const parsed = parseVerdictRef(ref);
  if (!parsed) return "stale";
  if (parsed.type === "j") return jobRule(userId, parsed.id, ["failed", "ready"]);
  await ensureCaseTables();
  const row = await getCase(parsed.id);
  if (!row || row.removedAt || (row.mode !== "two_sided" && row.mode !== "one_sided")) return "removed";
  if (!partiesOf(row, await getInvites(parsed.id)).some((p) => p.userId === userId)) return "not_party";
  // The run that failed must still be the latest outcome: a retry that went on to succeed makes this news old.
  const run = ref.split(":").slice(2).join(":");
  const db = await getDb();
  const [appealId, attemptToken] = run.split(":");
  if (attemptToken !== undefined) {
    const rs = await db.execute({ sql: "SELECT 1 FROM case_appeals WHERE id = ? AND case_id = ? AND status = 'failed' AND attempt_token = ?", args: [appealId, parsed.id, attemptToken] });
    return rs.rows.length === 1 ? null : "stale";
  }
  if (row.status === "failed" && row.judgingToken === run) return null;
  // A can't-judge verdict: the run is the verdict's id, and nothing has been judged since.
  const rs = await db.execute({ sql: "SELECT verdict_id FROM case_verdicts WHERE case_id = ? ORDER BY seq DESC LIMIT 1", args: [parsed.id] });
  return rs.rows[0] && String(rs.rows[0].verdict_id) === run ? null : "stale";
}

/** Whoever accepted is still a friend, alive, not held and not blocked either way. */
async function acceptedRule(userId: string, ref: string, actorId: string | null | undefined): Promise<DropReason | null> {
  if (!actorId) return "stale";
  await ensureFriendTables();
  if ((await friendshipId(userId, actorId)) !== ref) return "stale";
  if (!(await accountExists(actorId)) || (await ageHeld(actorId))) return "stale";
  await ensureBlockTables();
  return (await isBlocked(userId, actorId)) ? "blocked" : null;
}

/**
 * Why this push should not go to this account, or null. The same answer at
 * queue time and at send time.
 */
export async function dropReason(t: Trigger, now: Date, channel: "push" | "email" = "push"): Promise<DropReason | null> {
  if (!(await accountExists(t.userId))) return "deleted";
  const age = await readAge(t.userId, now);
  if (age.blocked || age.restricted || age.parent !== undefined) return "held";
  // Friends needs a date of birth on the account, as its routes do.
  if (FRIEND_KINDS.includes(t.kind) && age.needsDob) return "held";
  if (!(await switchOn(t.userId, t.kind, channel))) return "switch_off";
  switch (t.kind) {
    case "friend_request":
      return (await listIncoming(t.userId, now, t.ref)).length === 1 ? null : "stale";
    case "friend_case":
      return (await listReceived(t.userId, now, t.ref)).length === 1 ? null : "stale";
    case "accepted":
      return acceptedRule(t.userId, t.ref, t.actorId);
    case "failed":
      return failedRule(t.userId, t.ref);
    case "answered":
      return caseRule("answered", t.userId, t.ref, t.actorId, now);
    case "verdict": {
      const parsed = parseVerdictRef(t.ref);
      if (!parsed) return "stale";
      return parsed.type === "c" ? caseRule("verdict", t.userId, parsed.id, null, now) : jobRule(t.userId, parsed.id);
    }
  }
}

/**
 * Writes one outbox row per device of the recipient, unless a rule says no.
 * A repeat of the same (device, kind, ref) writes nothing. Returns the rows
 * written; never throws, since a push must not break what triggered it.
 */
export async function queuePush(t: Trigger, now: Date = new Date()): Promise<number> {
  try {
    if (!pushEnabled() || (t.actorId === t.userId && t.kind !== "verdict")) return 0;
    await ensurePushTables();
    if (await dropReason(t, now)) return 0;
    const nowIso = now.toISOString();
    const [done] = await entitlementWriteBatch([
      {
        sql: `INSERT OR IGNORE INTO push_outbox (id, device_id, user_id, kind, ref, actor_id, status, attempts, next_at, expires_at, created_at)
              SELECT lower(hex(randomblob(9))), d.id, d.user_id, ?, ?, ?, 'pending', 0, ?, ?, ? FROM push_devices d WHERE d.user_id = ?`,
        args: [t.kind, t.ref, t.actorId ?? null, nowIso, new Date(now.getTime() + EXPIRY_MS[t.kind]).toISOString(), nowIso, t.userId],
      },
    ]);
    return done.rowsAffected;
  } catch (e) {
    console.error(`[push] queue ${t.kind} failed:`, e instanceof Error ? e.message : String(e));
    return 0;
  }
}

/** "Verdict ready" for the owner of a one-sided job, named by its private id. */
export async function queueJobVerdict(jobId: string, userId: string, now: Date = new Date()): Promise<number> {
  try {
    const privateId = await jobPrivateId(jobId);
    return privateId ? await queuePush({ kind: "verdict", userId, ref: jobVerdictRef(privateId) }, now) : 0;
  } catch (e) {
    console.error("[push] queue job verdict failed:", e instanceof Error ? e.message : String(e));
    return 0;
  }
}

/** "Judging failed" for the owner of a one-sided job that failed, or ended can't-judge with the credit back. */
export async function queueJobFailed(jobId: string, now: Date = new Date()): Promise<number> {
  try {
    const privateId = await jobPrivateId(jobId);
    const job = privateId ? await jobByPrivateId(privateId) : null;
    return privateId && job?.ownerUserId ? await queuePush({ kind: "failed", userId: job.ownerUserId, ref: jobVerdictRef(privateId) }, now) : 0;
  } catch (e) {
    console.error("[push] queue job failed failed:", e instanceof Error ? e.message : String(e));
    return 0;
  }
}

/** "Judging failed" for the one account whose credit came back; `run` tells one failed run from the next. */
export async function queueCaseFailed(caseId: string, userId: string, run: string, now: Date = new Date()): Promise<number> {
  try {
    return await queuePush({ kind: "failed", userId, ref: caseVerdictRef(caseId, run) }, now);
  } catch (e) {
    console.error("[push] queue case failed failed:", e instanceof Error ? e.message : String(e));
    return 0;
  }
}

/** "Verdict ready" for every account holding a side of the case. A repeated round queues nothing new. */
export async function queueCaseVerdict(caseId: string, round: string, now: Date = new Date()): Promise<number> {
  try {
    await ensureCaseTables();
    const row = await getCase(caseId);
    if (!row || (row.mode !== "two_sided" && row.mode !== "one_sided")) return 0;
    const parties = verdictParties(row, partiesOf(row, await getInvites(caseId)));
    const counts = await Promise.all(parties.map((p) => queuePush({ kind: "verdict", userId: p.userId, ref: caseVerdictRef(caseId, round) }, now)));
    return counts.reduce((a, b) => a + b, 0);
  } catch (e) {
    console.error("[push] queue case verdict failed:", e instanceof Error ? e.message : String(e));
    return 0;
  }
}

export type SendableRow = {
  id: string;
  kind: PushKind;
  ref: string;
  userId: string;
  expiresAt: string;
  device: { id: string; platform: "ios" | "android"; token: string; apnsHost: "production" | "sandbox"; locale: string };
};

/**
 * Whether outbox row `id` may still go out, and the data to send it with. The
 * device must still belong to the row's account and have a live session; the
 * rest is dropReason again.
 */
export async function sendCheck(id: string, now: Date = new Date()): Promise<{ ok: true; row: SendableRow } | { ok: false; reason: DropReason }> {
  const db = await getDb();
  const rs = await db.execute({
    sql: `SELECT o.kind, o.ref, o.actor_id, o.user_id, o.expires_at, d.id AS device_row, d.platform, d.token, d.apns_host, d.locale, d.session_id
          FROM push_outbox o LEFT JOIN push_devices d ON d.id = o.device_id AND d.user_id = o.user_id WHERE o.id = ?`,
    args: [id],
  });
  const r = rs.rows[0];
  if (!r || r.device_row == null) return { ok: false, reason: "no_device" };
  const nowIso = now.toISOString();
  if (String(r.expires_at) <= nowIso) return { ok: false, reason: "expired" };
  const live = r.session_id == null ? null : await db.execute({ sql: "SELECT 1 FROM session WHERE id = ? AND expiresAt > ?", args: [String(r.session_id), nowIso] });
  if (!live || live.rows.length === 0) return { ok: false, reason: "no_session" };
  const row: SendableRow = {
    id,
    kind: String(r.kind) as PushKind,
    ref: String(r.ref),
    userId: String(r.user_id),
    expiresAt: String(r.expires_at),
    device: {
      id: String(r.device_row),
      platform: String(r.platform) as "ios" | "android",
      token: String(r.token),
      apnsHost: String(r.apns_host) as "production" | "sandbox",
      locale: String(r.locale),
    },
  };
  const reason = await dropReason({ kind: row.kind, userId: row.userId, ref: row.ref, actorId: r.actor_id == null ? null : String(r.actor_id) }, now);
  return reason ? { ok: false, reason } : { ok: true, row };
}
