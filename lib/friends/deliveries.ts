/**
 * Cases sent to friends. A delivery is a private doorway to a case's shared
 * invite link: it reserves no seat, and opening it hands back the current
 * token, after which the respond screen takes over ("Answer as <name>" stays
 * the only step that takes a seat). A send to someone who cannot be reached
 * (a block, an age hold or a full inbox) is stored for the sender only,
 * hidden, and answers like any other. A declined delivery stays "sent" for
 * the sender; a withdrawn pending one is deleted, a declined one is kept as
 * withdrawn, and a resend over it takes a new id and goes back to declined,
 * so the sender sees a fresh send and the recipient nothing. Server only.
 */

import { randomBytes } from "node:crypto";
import { ensureBlockTables } from "@/lib/blocks/db";
import { ensureCaseTables, getCase } from "@/lib/cases/db";
import { currentInviteToken } from "@/lib/cases/service";
import { effectiveStatus } from "@/lib/cases/sweep";
import { getDb } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { DAY_MS, DELIVERY_KEEP_DAYS, MAX_DELIVERIES_INBOX, MAX_DELIVERIES_PAIR } from "./constants";
import { ensureFriendTables, isUnique } from "./db";
import { emitFriendEvent } from "./events";
import { ageHeld, NO_BLOCK, stopped, UNBLOCKED_FOR } from "./requests";

const newId = () => randomBytes(9).toString("base64url");
const pair = (a: string, b: string) => (a < b ? [a, b] : [b, a]);

/** Rows that count against the caps: a withdrawn one counts for nothing, as if it were gone. */
const KEPT = "status != 'withdrawn'";

/** The case `c` is still waiting for an answer. Arg: now. */
const LIVE_CASE = "c.status = 'awaiting_respondent' AND c.expires_at > ? AND c.removed_at IS NULL";

export type SendResult = { ok: true; id: string } | { ok: false; code: "not_found" | "case_closed" | "friend_limit" };

async function count(sql: string, args: (string | number)[]): Promise<number> {
  return Number((await (await getDb()).execute({ sql, args })).rows[0].n);
}

/**
 * Sends the owner's waiting case to the friend behind `friendId` (a
 * friendship id), or does what looks the same.
 */
export async function sendDelivery(ownerId: string, caseId: string, friendId: string, now: Date = new Date()): Promise<SendResult> {
  await ensureFriendTables();
  await ensureBlockTables();
  const nowIso = now.toISOString();
  const row = await getCase(caseId);
  if (!row || row.ownerId !== ownerId) return { ok: false, code: "not_found" };
  const toId = await friendOf(ownerId, friendId);
  if (!toId) return { ok: false, code: "not_found" };
  if (row.removedAt || effectiveStatus(row, now) !== "awaiting_respondent") return { ok: false, code: "case_closed" };

  const existing = await existingId(caseId, toId);
  if (existing) return { ok: true, id: existing };

  const [perCase, perPair, inbox] = await Promise.all([
    count(`SELECT COUNT(*) AS n FROM case_deliveries WHERE case_id = ? AND ${KEPT}`, [caseId]),
    count(`SELECT COUNT(*) AS n FROM case_deliveries d JOIN cases c ON c.id = d.case_id WHERE d.from_id = ? AND d.to_id = ? AND d.status != 'withdrawn' AND ${LIVE_CASE}`, [ownerId, toId, nowIso]),
    count(`SELECT COUNT(*) AS n FROM case_deliveries d JOIN cases c ON c.id = d.case_id WHERE d.to_id = ? AND d.status = 'pending' AND d.hidden = 0 AND ${LIVE_CASE}`, [toId, nowIso]),
  ]);
  if (perCase >= row.sides - 1 || perPair >= MAX_DELIVERIES_PAIR) return { ok: false, code: "friend_limit" };

  // A decline the sender withdrew is brought back as a hidden decline under a new id, so it reads as a fresh send.
  const revive = (await count("SELECT COUNT(*) AS n FROM case_deliveries WHERE case_id = ? AND to_id = ? AND status = 'withdrawn'", [caseId, toId])) > 0;
  const hidden = revive || (await stopped(ownerId, toId)) || (await ageHeld(toId)) || inbox >= MAX_DELIVERIES_INBOX;
  const [lo, hi] = pair(ownerId, toId);

  // Writes the row unless a guard refuses it; gives the stored id or null.
  const insert = async (hide: boolean): Promise<string | null> => {
    const id = newId();
    const visible = hide
      ? { sql: "", args: [] as (string | number)[] }
      : {
          sql: ` AND ${NO_BLOCK}
                 AND (SELECT COUNT(*) FROM case_deliveries d JOIN cases c ON c.id = d.case_id WHERE d.to_id = ? AND d.status = 'pending' AND d.hidden = 0 AND ${LIVE_CASE}) < ?`,
          args: [toId, ownerId, ownerId, toId, toId, nowIso, MAX_DELIVERIES_INBOX],
        };
    try {
      const guards = `EXISTS (SELECT 1 FROM cases WHERE id = ? AND owner_id = ? AND status = 'awaiting_respondent' AND expires_at > ? AND removed_at IS NULL)
                  AND EXISTS (SELECT 1 FROM friendships WHERE user_lo = ? AND user_hi = ?)
                  AND (SELECT COUNT(*) FROM case_deliveries WHERE case_id = ? AND ${KEPT}) < (SELECT sides FROM cases WHERE id = ?) - 1
                  AND (SELECT COUNT(*) FROM case_deliveries d JOIN cases c ON c.id = d.case_id WHERE d.from_id = ? AND d.to_id = ? AND d.status != 'withdrawn' AND ${LIVE_CASE}) < ?${visible.sql}`;
      const guardArgs = [caseId, ownerId, nowIso, lo, hi, caseId, caseId, ownerId, toId, nowIso, MAX_DELIVERIES_PAIR, ...visible.args];
      await entitlementWriteBatch([
        revive
          ? {
              sql: `UPDATE case_deliveries SET id = ?, status = 'declined', hidden = 1, created_at = ?, decided_at = ?
                    WHERE case_id = ? AND to_id = ? AND from_id = ? AND status = 'withdrawn' AND ${guards}`,
              args: [id, nowIso, nowIso, caseId, toId, ownerId, ...guardArgs],
            }
          : {
              sql: `INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at)
                    SELECT ?, ?, ?, ?, 'pending', ?, ? WHERE ${guards}`,
              args: [id, caseId, ownerId, toId, hide ? 1 : 0, nowIso, ...guardArgs],
            },
      ]);
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
    return (await count("SELECT COUNT(*) AS n FROM case_deliveries WHERE id = ?", [id])) > 0 ? id : null;
  };

  const id = await insert(hidden);
  if (id) {
    if (!hidden) await emitFriendEvent({ event: "case_from_friend", toUserId: toId, fromUserId: ownerId, ref: id });
    return { ok: true, id };
  }
  // A guard refused it: a concurrent send, an unfriend, a closed case or a full cap.
  const winner = await existingId(caseId, toId);
  if (winner) return { ok: true, id: winner };
  if (!(await friendOf(ownerId, friendId))) return { ok: false, code: "not_found" };
  const fresh = await getCase(caseId);
  if (!fresh || fresh.removedAt || effectiveStatus(fresh, now) !== "awaiting_respondent") return { ok: false, code: "case_closed" };
  if ((await count(`SELECT COUNT(*) AS n FROM case_deliveries WHERE case_id = ? AND ${KEPT}`, [caseId])) >= fresh.sides - 1) return { ok: false, code: "friend_limit" };
  // A block, a full inbox or an age hold landed in between: keep the row for the sender only.
  const quiet = await insert(true);
  if (quiet) return { ok: true, id: quiet };
  const late = await existingId(caseId, toId);
  return late ? { ok: true, id: late } : { ok: false, code: "friend_limit" };
}

async function friendOf(userId: string, friendId: string): Promise<string | null> {
  const rs = await (await getDb()).execute({
    sql: "SELECT CASE WHEN user_lo = ? THEN user_hi ELSE user_lo END AS other FROM friendships WHERE id = ? AND (user_lo = ? OR user_hi = ?)",
    args: [userId, friendId, userId, userId],
  });
  return rs.rows[0] ? String(rs.rows[0].other) : null;
}

async function existingId(caseId: string, toId: string): Promise<string | null> {
  const rs = await (await getDb()).execute({ sql: "SELECT id FROM case_deliveries WHERE case_id = ? AND to_id = ? AND status != 'withdrawn'", args: [caseId, toId] });
  return rs.rows[0] ? String(rs.rows[0].id) : null;
}

export type ReceivedView = { id: string; from: string; fromDisplayName: string | null; sides: number; expiresAt: string; createdAt: string };
export type SentView = { id: string; friend: string; friendDisplayName: string | null; state: "sent" };

const nameOf = (r: Record<string, unknown>) => (r.display_name == null ? null : String(r.display_name));

/**
 * Cases waiting for the account: pending, shown, the case still awaiting an
 * answer, the sender not stopped from reaching us and not held by their age.
 * No case text. `only` narrows it to one delivery id (push asks whether a
 * single row is still in the inbox).
 */
export async function listReceived(userId: string, now: Date = new Date(), only?: string): Promise<ReceivedView[]> {
  await ensureFriendTables();
  await ensureCaseTables();
  await ensureBlockTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT d.id, d.from_id, d.created_at, c.sides, c.expires_at, p.username, p.display_name
          FROM case_deliveries d JOIN cases c ON c.id = d.case_id JOIN friend_profiles p ON p.user_id = d.from_id
          WHERE d.to_id = ? AND d.status = 'pending' AND d.hidden = 0 AND ${LIVE_CASE} AND ${UNBLOCKED_FOR("d")}${only === undefined ? "" : " AND d.id = ?"}
          ORDER BY d.created_at DESC, d.id`,
    args: only === undefined ? [userId, now.toISOString()] : [userId, now.toISOString(), only],
  });
  const held = await Promise.all(rs.rows.map((r) => ageHeld(String(r.from_id))));
  return rs.rows
    .filter((_, i) => !held[i])
    .map((r) => ({ id: String(r.id), from: String(r.username), fromDisplayName: nameOf(r), sides: Number(r.sides), expiresAt: String(r.expires_at), createdAt: String(r.created_at) }));
}

/** What the owner sent from one case: pending, declined and hidden all read as sent. */
export async function listSent(ownerId: string, caseId: string, now: Date = new Date()): Promise<SentView[]> {
  await ensureFriendTables();
  await ensureCaseTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT d.id, p.username, p.display_name FROM case_deliveries d JOIN cases c ON c.id = d.case_id JOIN friend_profiles p ON p.user_id = d.to_id
          WHERE d.from_id = ? AND d.case_id = ? AND d.status != 'withdrawn' AND ${LIVE_CASE} ORDER BY d.created_at DESC, d.id`,
    args: [ownerId, caseId, now.toISOString()],
  });
  return rs.rows.map((r) => ({ id: String(r.id), friend: String(r.username), friendDisplayName: nameOf(r), state: "sent" as const }));
}

export type OpenResult = { ok: true; invite: string } | { ok: false; code: "not_found" | "case_closed" | "case_expired" | "removed" | "unavailable" };

/** Hands the recipient the case's current invite token; the seat is taken later, through respond/open. */
export async function openDelivery(userId: string, deliveryId: string, now: Date = new Date()): Promise<OpenResult> {
  await ensureFriendTables();
  await ensureBlockTables();
  const rs = await (await getDb()).execute({
    sql: "SELECT case_id, from_id FROM case_deliveries WHERE id = ? AND to_id = ? AND status = 'pending' AND hidden = 0",
    args: [deliveryId, userId],
  });
  if (!rs.rows[0]) return { ok: false, code: "not_found" };
  const fromId = String(rs.rows[0].from_id);
  if ((await stopped(fromId, userId)) || (await ageHeld(fromId))) return { ok: false, code: "not_found" };
  const row = await getCase(String(rs.rows[0].case_id));
  if (!row) return { ok: false, code: "not_found" };
  if (row.removedAt) return { ok: false, code: "removed" };
  const status = effectiveStatus(row, now);
  if (status === "expired") return { ok: false, code: "case_expired" };
  if (status !== "awaiting_respondent") return { ok: false, code: "case_closed" };
  const token = await currentInviteToken(row);
  return token ? { ok: true, invite: token } : { ok: false, code: "unavailable" };
}

/** Hides the delivery from the recipient only; the sender still sees it as sent. */
export async function declineDelivery(userId: string, deliveryId: string, now: Date = new Date()): Promise<boolean> {
  await ensureFriendTables();
  const [done] = await entitlementWriteBatch([
    {
      sql: "UPDATE case_deliveries SET status = 'declined', decided_at = ? WHERE id = ? AND to_id = ? AND status = 'pending' AND hidden = 0",
      args: [now.toISOString(), deliveryId, userId],
    },
  ]);
  return done.rowsAffected === 1;
}

/** Takes the delivery away from both sides; a declined one stays on file, so a resend comes back declined and the recipient never sees it again. */
export async function withdrawDelivery(ownerId: string, caseId: string, deliveryId: string): Promise<boolean> {
  await ensureFriendTables();
  const [gone, kept] = await entitlementWriteBatch([
    { sql: "DELETE FROM case_deliveries WHERE id = ? AND case_id = ? AND from_id = ? AND status = 'pending'", args: [deliveryId, caseId, ownerId] },
    { sql: "UPDATE case_deliveries SET status = 'withdrawn' WHERE id = ? AND case_id = ? AND from_id = ? AND status = 'declined'", args: [deliveryId, caseId, ownerId] },
  ]);
  return gone.rowsAffected + kept.rowsAffected === 1;
}

/**
 * Daily cleanup: a delivery goes DELIVERY_KEEP_DAYS after its case ended
 * (judged, removed or expired), or when the case itself is gone. Returns the
 * rows dropped.
 */
export async function pruneDeliveries(now: Date): Promise<number> {
  await ensureFriendTables();
  await ensureCaseTables();
  const cutoff = new Date(now.getTime() - DELIVERY_KEEP_DAYS * DAY_MS).toISOString();
  const rs = await (await getDb()).execute({
    sql: `DELETE FROM case_deliveries WHERE NOT EXISTS (SELECT 1 FROM cases c WHERE c.id = case_deliveries.case_id)
            OR EXISTS (SELECT 1 FROM cases c WHERE c.id = case_deliveries.case_id AND (
                 (c.removed_at IS NOT NULL AND c.removed_at <= ?1)
              OR (c.status IN ('awaiting_respondent','expired') AND c.expires_at <= ?1)
              OR (c.status IN ('judging','judged','failed') AND COALESCE(c.judged_at, c.updated_at) <= ?1)))`,
    args: [cutoff],
  });
  return rs.rowsAffected;
}
