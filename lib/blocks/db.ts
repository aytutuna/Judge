/**
 * Blocks between accounts. A block closes the blocked person's open seats on
 * the blocker's cases and keeps them off its future ones. A row belongs to the
 * place it was made from (`source`: "side:<case>:<party>", "verdict:<id>" or "friends"),
 * with its own opaque id, so two ids never show that two places are the same
 * person; isBlocked still matches on the account pair. The label shown in the
 * list is worked out from the source (lib/blocks/label); only a Friends block
 * stores one, the username at block time. Server only.
 */

import { randomBytes } from "node:crypto";
import type { Db } from "@/lib/d1";
import { getDb, schemaManaged } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { deliveriesBetween, ensureFriendTables } from "@/lib/friends/db";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS user_blocks (
    id          TEXT PRIMARY KEY,
    blocker_id  TEXT NOT NULL,
    blocked_id  TEXT NOT NULL,
    source      TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    label       TEXT,
    friend_id   TEXT,
    UNIQUE (blocker_id, source, blocked_id)
  )`,
  "CREATE INDEX IF NOT EXISTS user_blocks_pair ON user_blocks (blocker_id, blocked_id)",
  "CREATE INDEX IF NOT EXISTS user_blocks_blocked ON user_blocks (blocked_id)",
];

const globalForBlocks = globalThis as unknown as { __judgeBlocksReady?: { client: Db; ready: Promise<void> } };

export async function ensureBlockTables(): Promise<void> {
  if (schemaManaged()) return;
  const client = await getDb();
  const cached = globalForBlocks.__judgeBlocksReady;
  if (cached?.client === client) return cached.ready;
  const ready = client
    .batch(SCHEMA, "write")
    .then(async () => {
      // Tables made before Friends have no label or friend_id. On D1 this is a migration instead.
      const cols = await client.execute("PRAGMA table_info(user_blocks)");
      for (const col of ["label", "friend_id"]) {
        if (cols.rows.some((c) => c.name === col)) continue;
        await client.execute(`ALTER TABLE user_blocks ADD COLUMN ${col} TEXT`).catch((e: unknown) => {
          if (!/duplicate column/i.test(String(e))) throw e;
        });
      }
    })
    .catch((e: unknown) => {
      globalForBlocks.__judgeBlocksReady = undefined;
      throw e;
    });
  globalForBlocks.__judgeBlocksReady = { client, ready };
  return ready;
}

/** Whether either account has blocked the other. Friends does not use it: a
 * block from a case side is one-way there (stopped in lib/friends/requests.ts). */
export async function isBlocked(a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  await ensureBlockTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: `SELECT 1 FROM user_blocks
          WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1`,
    args: [a, b, b, a],
  });
  return rs.rows.length > 0;
}

/** Whether `ownerId` blocked `viewerId`: the only direction invites look at. The
 * other way round would make a blocker's own links stop working for the person
 * they blocked right after the block, which would tie an unnamed side (names
 * off, a teen, an unanswered seat) to a real account. */
export async function blockedByOwner(ownerId: string, viewerId: string): Promise<boolean> {
  if (ownerId === viewerId) return false;
  await ensureBlockTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ? LIMIT 1",
    args: [ownerId, viewerId],
  });
  return rs.rows.length > 0;
}

export type BlockRow = { id: string; source: string; blockedId: string; createdAt: string; label: string | null };

/** The one place a Friends block comes from. */
export const FRIENDS_SOURCE = "friends";

/**
 * Blocks someone from Friends: one row per person, whichever way it was made.
 * The label is their username now and does not follow a rename. In the same
 * batch the friendship and the blocker's own request go and the other's request
 * is hidden from the blocker (it stays "sent" for them) and the case deliveries
 * between the two go, with no event and no notice; unblocking restores nothing. No
 * case seat is touched. A repeat keeps the earlier row. `friendId` is the
 * friendship it was made from, kept beside the row so a repeat by that id still
 * finds the block after the friendship is gone; the row's own id is fresh, since
 * both friends can block each other from the same friendship. Returns the row's id.
 */
export async function addFriendBlock(
  blockerId: string,
  blockedId: string,
  label: string,
  friendId: string | null = null,
  now: Date = new Date(),
): Promise<string> {
  await ensureBlockTables();
  await ensureFriendTables();
  const [lo, hi] = blockerId < blockedId ? [blockerId, blockedId] : [blockedId, blockerId];
  await entitlementWriteBatch([
    {
      sql: "INSERT OR IGNORE INTO user_blocks (id, blocker_id, blocked_id, source, created_at, label, friend_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      args: [randomBytes(9).toString("base64url"), blockerId, blockedId, FRIENDS_SOURCE, now.toISOString(), label, friendId],
    },
    { sql: "DELETE FROM friendships WHERE user_lo = ? AND user_hi = ?", args: [lo, hi] },
    { sql: "DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?", args: [blockerId, blockedId] },
    // The blocked person's own request stays in their sent list, out of the blocker's sight.
    { sql: "UPDATE friend_requests SET hidden = 1 WHERE from_id = ? AND to_id = ?", args: [blockedId, blockerId] },
    deliveriesBetween(blockerId, blockedId),
  ]);
  const rs = await (await getDb()).execute({
    sql: "SELECT id FROM user_blocks WHERE blocker_id = ? AND source = ? AND blocked_id = ?",
    args: [blockerId, FRIENDS_SOURCE, blockedId],
  });
  return String(rs.rows[0].id);
}

/** The Friends block made from this friendship, if the blocker has one (the friendship is gone by then). */
export async function friendsBlockById(blockerId: string, friendId: string): Promise<string | null> {
  await ensureBlockTables();
  const rs = await (await getDb()).execute({
    sql: "SELECT id FROM user_blocks WHERE blocker_id = ? AND source = ? AND friend_id = ?",
    args: [blockerId, FRIENDS_SOURCE, friendId],
  });
  return rs.rows[0] ? String(rs.rows[0].id) : null;
}

/** Blocks `blockedId` from the place `source` and closes their unanswered seat
 * there if that case is the blocker's and still waits for an answer. Seats on
 * the blocker's other cases are left to the silent refusals: closing them too
 * would show the blocker, in the live view, which seats were this person's.
 * A repeat from the same place keeps its row. Returns the row's id. */
export async function addBlock(
  blockerId: string,
  blockedId: string,
  source: string,
  now: Date = new Date(),
): Promise<string> {
  await ensureBlockTables();
  await ensureFriendTables();
  const nowIso = now.toISOString();
  const id = randomBytes(9).toString("base64url");
  const [, caseId = "", party = ""] = source.split(":");
  await entitlementWriteBatch([
    {
      sql: "INSERT OR IGNORE INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, ?, ?)",
      args: [id, blockerId, blockedId, source, nowIso],
    },
    // Hidden for good, so unblocking brings nothing back. The blocker's own request is left alone: removing it would tell the blocked person who blocked them.
    { sql: "UPDATE friend_requests SET hidden = 1 WHERE from_id = ? AND to_id = ?", args: [blockedId, blockerId] },
    {
      // A side that was answered stays theirs: only the open seat goes.
      sql: `DELETE FROM case_seats WHERE user_id = ? AND case_id = ? AND party = ?
              AND NOT EXISTS (SELECT 1 FROM case_sides s WHERE s.case_id = case_seats.case_id AND s.party = case_seats.party)
              AND case_id IN (SELECT id FROM cases WHERE owner_id = ? AND status = 'awaiting_respondent')`,
      args: [blockedId, caseId, party, blockerId],
    },
  ]);
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT id FROM user_blocks WHERE blocker_id = ? AND source = ? AND blocked_id = ?",
    args: [blockerId, source, blockedId],
  });
  return String(rs.rows[0].id);
}

/** The block already made from this place, if any (the person may have left it since). */
export async function blockFromPlace(blockerId: string, source: string): Promise<string | null> {
  await ensureBlockTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT id FROM user_blocks WHERE blocker_id = ? AND source = ? ORDER BY created_at DESC LIMIT 1",
    args: [blockerId, source],
  });
  return rs.rows[0] ? String(rs.rows[0].id) : null;
}

/** Removes the blocker's block row with this id. False when there is none. */
export async function removeBlock(blockerId: string, id: string): Promise<boolean> {
  await ensureBlockTables();
  const rs = await entitlementWriteBatch([
    { sql: "DELETE FROM user_blocks WHERE id = ? AND blocker_id = ?", args: [id, blockerId] },
  ]);
  return rs[0].rowsAffected === 1;
}

export async function listBlockRows(blockerId: string): Promise<BlockRow[]> {
  await ensureBlockTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT id, source, blocked_id, created_at, label FROM user_blocks WHERE blocker_id = ? ORDER BY created_at DESC, id",
    args: [blockerId],
  });
  return rs.rows.map((r) => ({
    id: String(r.id),
    source: String(r.source),
    blockedId: String(r.blocked_id),
    createdAt: String(r.created_at),
    label: r.label == null ? null : String(r.label),
  }));
}

/** Account deletion: the blocks the account made and the ones made against it. */
export const deleteBlocksStatement = (userId: string) => ({
  sql: "DELETE FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?",
  args: [userId, userId],
});
