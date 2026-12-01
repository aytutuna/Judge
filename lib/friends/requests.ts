/**
 * Friend requests and friendships. A request to someone who cannot be reached
 * (blocked by them, a Friends block either way, held by their age, or with a
 * full inbox) is stored for
 * the sender only, hidden, and answers exactly like a normal one. A declined
 * request leaves the sender's reads at once, as on Instagram, and a new one
 * within DECLINE_COOLDOWN_HOURS is stored hidden, so a decline cannot be
 * turned into a loop that pings the receiver. Every multi-step
 * change is one guarded batch, so concurrent accept, cancel, block and mutual
 * requests have one winner. Server only.
 */

import { randomBytes } from "node:crypto";
import type { InStatement } from "@libsql/client";
import { readAge } from "@/lib/age";
import { ensureBlockTables, FRIENDS_SOURCE } from "@/lib/blocks/db";
import { getDb } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { DAY_MS, DECLINE_COOLDOWN_HOURS, MAX_FRIENDS, MAX_INCOMING, MAX_OUTGOING, REQUEST_DAYS } from "./constants";
import { ensureFriendTables, getProfile, isUnique, type Profile } from "./db";
import { emitFriendEvent } from "./events";

export type Relation = "none" | "friend" | "sent" | "received";

const newId = () => randomBytes(9).toString("base64url");
const pair = (a: string, b: string) => (a < b ? [a, b] : [b, a]);

/** The mark a decline leaves: gone from the sender's reads, and a new request is hidden until the mark expires. */
const CANCELLED_DECLINE = "status = 'cancelled' AND decided_at IS NOT NULL AND expires_at > ?";

/** Rows a sender still counts and cannot repeat: pending and declined, until they expire. */
const LIVE = "status IN ('pending','declined') AND expires_at > ?";
const INBOX = "status = 'pending' AND hidden = 0 AND expires_at > ?";
/**
 * Whether a sender is stopped from reaching a receiver: the receiver blocked
 * them from anywhere, or the sender blocked the receiver in Friends. A block
 * made from a case side only works the first way, like case invites.
 * Args: receiver, sender, sender, receiver.
 */
export const NO_BLOCK = `NOT EXISTS (SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ? AND source = '${FRIENDS_SOURCE}'))`;
/** The same rule for the request row `r`. */
export const UNBLOCKED_FOR = (row: string) =>
  `NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ${row}.to_id AND b.blocked_id = ${row}.from_id) OR (b.blocker_id = ${row}.from_id AND b.blocked_id = ${row}.to_id AND b.source = '${FRIENDS_SOURCE}'))`;
const UNBLOCKED = UNBLOCKED_FOR("r");
const FRIEND_COUNT = "(SELECT COUNT(*) FROM friendships WHERE user_lo = ? OR user_hi = ?)";

export async function stopped(fromId: string, toId: string): Promise<boolean> {
  if (fromId === toId) return false;
  await ensureBlockTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT ${NO_BLOCK} AS free`,
    args: [toId, fromId, fromId, toId],
  });
  return Number(rs.rows[0].free) === 0;
}

/** Blocked, held by the region rule or waiting for a parent: such an account can be reached by nobody. */
export async function ageHeld(userId: string): Promise<boolean> {
  const age = await readAge(userId);
  return age.blocked || age.restricted === true || age.parent !== undefined;
}

export async function relationOf(viewerId: string, otherId: string, now: Date = new Date()): Promise<Relation> {
  await ensureFriendTables();
  await ensureBlockTables();
  const nowIso = now.toISOString();
  const [lo, hi] = pair(viewerId, otherId);
  const rs = await (await getDb()).execute({
    sql: `SELECT
            EXISTS (SELECT 1 FROM friendships WHERE user_lo = ? AND user_hi = ?) AS friend,
            EXISTS (SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND ${LIVE}) AS sent,
            EXISTS (SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND ${INBOX} AND ${NO_BLOCK}) AS received`,
    args: [lo, hi, viewerId, otherId, nowIso, otherId, viewerId, nowIso, viewerId, otherId, otherId, viewerId],
  });
  const r = rs.rows[0];
  if (Number(r.friend) === 1) return "friend";
  if (Number(r.received) === 1 && !(await ageHeld(otherId))) return "received";
  return Number(r.sent) === 1 ? "sent" : "none";
}

async function liveRowId(fromId: string, toId: string, nowIso: string): Promise<string | null> {
  const rs = await (await getDb()).execute({
    sql: `SELECT id FROM friend_requests WHERE from_id = ? AND to_id = ? AND ${LIVE}`,
    args: [fromId, toId, nowIso],
  });
  return rs.rows[0] ? String(rs.rows[0].id) : null;
}

export async function friendshipId(a: string, b: string): Promise<string | null> {
  const [lo, hi] = pair(a, b);
  const rs = await (await getDb()).execute({ sql: "SELECT id FROM friendships WHERE user_lo = ? AND user_hi = ?", args: [lo, hi] });
  return rs.rows[0] ? String(rs.rows[0].id) : null;
}

async function count(sql: string, args: string[]): Promise<number> {
  return Number((await (await getDb()).execute({ sql, args })).rows[0].n);
}

/**
 * Turns the receiver's pending request from `senderId` into a friendship, in
 * one batch that re-checks the request, blocks and both friend counts.
 * Returns the friendship id, or null when nothing was made.
 */
async function makeFriends(requestId: string, receiverId: string, senderId: string, now: Date): Promise<string | null> {
  const nowIso = now.toISOString();
  const [lo, hi] = pair(receiverId, senderId);
  const id = newId();
  const done = await entitlementWriteBatch([
    {
      sql: `INSERT INTO friendships (id, user_lo, user_hi, created_at)
            SELECT ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM friend_requests WHERE id = ? AND from_id = ? AND to_id = ? AND ${INBOX})
              AND ${NO_BLOCK}
              AND ${FRIEND_COUNT} < ? AND ${FRIEND_COUNT} < ?
              AND NOT EXISTS (SELECT 1 FROM friendships WHERE user_lo = ? AND user_hi = ?)`,
      args: [id, lo, hi, nowIso, requestId, senderId, receiverId, nowIso, receiverId, senderId, senderId, receiverId, receiverId, receiverId, MAX_FRIENDS, senderId, senderId, MAX_FRIENDS, lo, hi],
    },
    {
      sql: `DELETE FROM friend_requests
            WHERE ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND status IN ('pending','declined','cancelled')
              AND EXISTS (SELECT 1 FROM friendships WHERE user_lo = ? AND user_hi = ?)`,
      args: [senderId, receiverId, receiverId, senderId, lo, hi],
    },
  ]);
  return done[0].rowsAffected === 1 ? id : null;
}

export type SendResult = { ok: true; state: "sent" | "friends"; id: string } | { ok: false; code: "friend_limit" | "not_found" };

async function codeLive(codeId: string, userId: string, nowIso: string): Promise<boolean> {
  return (
    (await count(
      `SELECT COUNT(*) AS n FROM friend_codes WHERE id = ? AND revoked_at IS NULL AND expires_at > ?
         AND (uses < max_uses OR EXISTS (SELECT 1 FROM friend_code_uses WHERE code_id = ? AND user_id = ?))`,
      [codeId, nowIso, codeId, userId],
    )) > 0
  );
}

/**
 * Sends a request, or does what looks the same. `codeId` is the friend code
 * the request came through, if any.
 */
export async function sendRequest(
  fromId: string,
  target: Profile,
  via: "search" | "code",
  codeId: string | null,
  now: Date = new Date(),
): Promise<SendResult> {
  await ensureFriendTables();
  await ensureBlockTables();
  const toId = target.userId;
  const nowIso = now.toISOString();
  const [lo, hi] = pair(fromId, toId);

  const friends = await friendshipId(fromId, toId);
  if (friends) return { ok: true, state: "friends", id: friends };

  // The other person already asked: both are friends now, whatever became of an earlier request of ours.
  const mutual = async (): Promise<SendResult | null> => {
    // This accepts their request, so it is their reach to us that counts.
    if ((await stopped(toId, fromId)) || (await ageHeld(toId))) return null;
    const reverse = await (await getDb()).execute({
      sql: `SELECT id FROM friend_requests WHERE from_id = ? AND to_id = ? AND ${INBOX}`,
      args: [toId, fromId, nowIso],
    });
    const made = reverse.rows[0] ? await makeFriends(String(reverse.rows[0].id), fromId, toId, now) : null;
    if (!made) return null;
    await emitFriendEvent({ event: "friend_request_accepted", toUserId: toId, fromUserId: fromId, ref: made });
    return { ok: true, state: "friends", id: made };
  };
  const first = await mutual();
  if (first) return first;

  const repeat = await liveRowId(fromId, toId, nowIso);
  if (repeat) return { ok: true, state: "sent", id: repeat };

  const [out, mine, inbox] = await Promise.all([
    count(`SELECT COUNT(*) AS n FROM friend_requests WHERE from_id = ? AND ${LIVE}`, [fromId, nowIso]),
    count(`SELECT ${FRIEND_COUNT} AS n`, [fromId, fromId]),
    visibleIncoming(toId, nowIso),
  ]);
  if (out >= MAX_OUTGOING || mine >= MAX_FRIENDS) return { ok: false, code: "friend_limit" };

  // Only a new row is hidden by an earlier decline.
  const hidden =
    (await stopped(fromId, toId)) ||
    (await ageHeld(toId)) ||
    inbox.rows.length >= MAX_INCOMING ||
    (await count(`SELECT COUNT(*) AS n FROM friend_requests WHERE from_id = ? AND to_id = ? AND ${CANCELLED_DECLINE}`, [fromId, toId, nowIso])) > 0;

  const expires = new Date(now.getTime() + REQUEST_DAYS * DAY_MS).toISOString();
  // Writes the row unless a guard refuses it; gives the stored id or null.
  const insert = async (hide: boolean): Promise<string | null> => {
    const id = newId();
    const visible = hide
      ? { sql: "", args: [] as (string | number)[] }
      : {
          sql: ` AND ${NO_BLOCK} AND (SELECT COUNT(*) FROM friend_requests r WHERE r.to_id = ? AND ${INBOX} AND ${UNBLOCKED}) - ? < ?
                 AND NOT EXISTS (SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND ${INBOX})`,
          args: [toId, fromId, fromId, toId, toId, nowIso, inbox.held.length, MAX_INCOMING, toId, fromId, nowIso],
        };
    // A hidden send uses up a code use too, so the code moves the same way whether or not the row is shown.
    const viaCode = codeId
      ? {
          sql: ` AND EXISTS (SELECT 1 FROM friend_codes WHERE id = ? AND revoked_at IS NULL AND expires_at > ?
                   AND (uses < max_uses OR EXISTS (SELECT 1 FROM friend_code_uses WHERE code_id = ? AND user_id = ?)))`,
          args: [codeId, nowIso, codeId, fromId],
        }
      : { sql: "", args: [] as string[] };
    const stmts: InStatement[] = [
      {
        sql: "DELETE FROM friend_requests WHERE from_id = ? AND to_id = ? AND status IN ('pending','declined','cancelled') AND expires_at <= ?",
        args: [fromId, toId, nowIso],
      },
      {
        sql: `INSERT INTO friend_requests (id, from_id, to_id, via, status, hidden, created_at, expires_at)
              SELECT ?, ?, ?, ?, 'pending', ?, ?, ?
              WHERE (SELECT COUNT(*) FROM friend_requests WHERE from_id = ? AND ${LIVE}) < ?
                AND NOT EXISTS (SELECT 1 FROM friendships WHERE user_lo = ? AND user_hi = ?)${visible.sql}${viaCode.sql}`,
        args: [id, fromId, toId, via, hide ? 1 : 0, nowIso, expires, fromId, nowIso, MAX_OUTGOING, lo, hi, ...visible.args, ...viaCode.args],
      },
    ];
    if (codeId) {
      stmts.push(
        {
          sql: "INSERT OR IGNORE INTO friend_code_uses (code_id, user_id, created_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM friend_requests WHERE id = ?)",
          args: [codeId, fromId, nowIso, id],
        },
        { sql: "UPDATE friend_codes SET uses = (SELECT COUNT(*) FROM friend_code_uses WHERE code_id = ?) WHERE id = ?", args: [codeId, codeId] },
      );
    }
    try {
      await entitlementWriteBatch(stmts);
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
    const stored = await (await getDb()).execute({ sql: "SELECT id FROM friend_requests WHERE id = ?", args: [id] });
    return stored.rows[0] ? id : null;
  };

  const id = await insert(hidden);
  if (id) {
    if (!hidden) await emitFriendEvent({ event: "friend_request_received", toUserId: toId, fromUserId: fromId, ref: id });
    return { ok: true, state: "sent", id };
  }
  // A guard refused it: a concurrent request, a new friendship, or a full outbox.
  const winner = await liveRowId(fromId, toId, nowIso);
  if (winner) return { ok: true, state: "sent", id: winner };
  const together = await friendshipId(fromId, toId);
  if (together) return { ok: true, state: "friends", id: together };
  const done = await mutual();
  if (done) return done;
  if ((await count(`SELECT COUNT(*) AS n FROM friend_requests WHERE from_id = ? AND ${LIVE}`, [fromId, nowIso])) >= MAX_OUTGOING) {
    return { ok: false, code: "friend_limit" };
  }
  // The code died between lookup and insert: the same answer as a dead code, and nothing stored.
  if (codeId && !(await codeLive(codeId, fromId, nowIso))) return { ok: false, code: "not_found" };
  // A block, a full inbox or an age hold landed in between: keep the row for the sender only, as for any hidden target.
  const quiet = await insert(true);
  if (quiet) return { ok: true, state: "sent", id: quiet };
  const late = await liveRowId(fromId, toId, nowIso);
  return late ? { ok: true, state: "sent", id: late } : { ok: false, code: "friend_limit" };
}

export type FriendView = { id: string; username: string; since: string };
export type AcceptResult = { ok: true; friend: FriendView } | { ok: false; code: "not_found" | "friend_limit" };

export async function acceptRequest(receiverId: string, requestId: string, now: Date = new Date()): Promise<AcceptResult> {
  await ensureFriendTables();
  await ensureBlockTables();
  const nowIso = now.toISOString();
  const rs = await (await getDb()).execute({
    sql: `SELECT from_id FROM friend_requests WHERE id = ? AND to_id = ? AND ${INBOX}`,
    args: [requestId, receiverId, nowIso],
  });
  if (!rs.rows[0]) return { ok: false, code: "not_found" };
  const senderId = String(rs.rows[0].from_id);
  if ((await count(`SELECT ${FRIEND_COUNT} AS n`, [receiverId, receiverId])) >= MAX_FRIENDS) return { ok: false, code: "friend_limit" };
  const sender = await getProfile(senderId);
  if (!sender || (await stopped(senderId, receiverId)) || (await ageHeld(senderId))) return { ok: false, code: "not_found" };
  const id = await makeFriends(requestId, receiverId, senderId, now);
  if (!id) return { ok: false, code: "not_found" };
  await emitFriendEvent({ event: "friend_request_accepted", toUserId: senderId, fromUserId: receiverId, ref: id });
  return { ok: true, friend: { id, username: sender.username, since: nowIso } };
}

/** Silent for the sender: the row turns into a short-lived mark that no read of theirs shows. */
export async function declineRequest(receiverId: string, requestId: string, now: Date = new Date()): Promise<boolean> {
  await ensureFriendTables();
  const nowIso = now.toISOString();
  const until = new Date(now.getTime() + DECLINE_COOLDOWN_HOURS * 60 * 60_000).toISOString();
  const [done] = await entitlementWriteBatch([
    {
      sql: `UPDATE friend_requests SET status = 'cancelled', decided_at = ?, expires_at = ? WHERE id = ? AND to_id = ? AND ${INBOX}`,
      args: [nowIso, until, requestId, receiverId, nowIso],
    },
  ]);
  return done.rowsAffected === 1;
}

/**
 * Withdraws a request the sender made. A declined one leaves the sender's
 * reads the same way but is kept as cancelled until it expires, so a new
 * request to that person stays unseen and cancelling never shows a decline.
 */
export async function cancelRequest(senderId: string, requestId: string): Promise<boolean> {
  await ensureFriendTables();
  const [removed, kept] = await entitlementWriteBatch([
    { sql: "DELETE FROM friend_requests WHERE id = ? AND from_id = ? AND status = 'pending'", args: [requestId, senderId] },
    { sql: "UPDATE friend_requests SET status = 'cancelled' WHERE id = ? AND from_id = ? AND status = 'declined'", args: [requestId, senderId] },
  ]);
  return removed.rowsAffected + kept.rowsAffected === 1;
}

export async function unfriend(userId: string, friendId: string): Promise<boolean> {
  await ensureFriendTables();
  // The deliveries between the two go first, while the friendship still says who they are.
  const [, done] = await entitlementWriteBatch([
    {
      sql: `DELETE FROM case_deliveries WHERE EXISTS (SELECT 1 FROM friendships f WHERE f.id = ? AND (f.user_lo = ? OR f.user_hi = ?)
              AND ((from_id = f.user_lo AND to_id = f.user_hi) OR (from_id = f.user_hi AND to_id = f.user_lo)))`,
      args: [friendId, userId, userId],
    },
    { sql: "DELETE FROM friendships WHERE id = ? AND (user_lo = ? OR user_hi = ?)", args: [friendId, userId, userId] },
  ]);
  return done.rowsAffected === 1;
}

export async function listFriends(userId: string): Promise<FriendView[]> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT f.id, f.created_at, p.username FROM friendships f
          JOIN friend_profiles p ON p.user_id = CASE WHEN f.user_lo = ? THEN f.user_hi ELSE f.user_lo END
          WHERE f.user_lo = ? OR f.user_hi = ? ORDER BY p.username`,
    args: [userId, userId, userId],
  });
  return rs.rows.map((r) => ({ id: String(r.id), username: String(r.username), since: String(r.created_at) }));
}

export type IncomingView = { id: string; username: string; via: string; createdAt: string; expiresAt: string };
export type OutgoingView = { id: string; username: string; createdAt: string; expiresAt: string };

/** Pending requests to the account; a sender who is held by their age is dormant and not listed. */
export async function listIncoming(userId: string, now: Date = new Date(), only?: string): Promise<IncomingView[]> {
  const { rows } = await visibleIncoming(userId, now.toISOString(), only);
  return rows.slice(0, MAX_INCOMING);
}

/**
 * The one definition of a request in an inbox, for the list, the count and the
 * cap: pending, shown, not expired, a sender not stopped from reaching us and not
 * held by their age. `held` names the senders that were left out for their age.
 */
async function visibleIncoming(userId: string, nowIso: string, only?: string): Promise<{ rows: IncomingView[]; held: string[] }> {
  await ensureFriendTables();
  await ensureBlockTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT r.id, r.via, r.created_at, r.expires_at, r.from_id, p.username FROM friend_requests r
          JOIN friend_profiles p ON p.user_id = r.from_id
          WHERE r.to_id = ? AND r.status = 'pending' AND r.hidden = 0 AND r.expires_at > ? AND ${UNBLOCKED}${only === undefined ? "" : " AND r.id = ?"}
          ORDER BY r.created_at DESC, r.id`,
    args: only === undefined ? [userId, nowIso] : [userId, nowIso, only],
  });
  const heldFlags = await Promise.all(rs.rows.map((r) => ageHeld(String(r.from_id))));
  const held = rs.rows.filter((_, i) => heldFlags[i]).map((r) => String(r.from_id));
  const rows = rs.rows
    .filter((_, i) => !heldFlags[i])
    .map((r) => ({ id: String(r.id), username: String(r.username), via: String(r.via), createdAt: String(r.created_at), expiresAt: String(r.expires_at) }));
  return { rows, held };
}

/** Every request the account sent that has not expired, whatever became of it. */
export async function listOutgoing(userId: string, now: Date = new Date()): Promise<OutgoingView[]> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT r.id, r.created_at, r.expires_at, p.username FROM friend_requests r
          JOIN friend_profiles p ON p.user_id = r.to_id
          WHERE r.from_id = ? AND ${LIVE}
          ORDER BY r.created_at DESC, r.id`,
    args: [userId, now.toISOString()],
  });
  return rs.rows.map((r) => ({ id: String(r.id), username: String(r.username), createdAt: String(r.created_at), expiresAt: String(r.expires_at) }));
}
