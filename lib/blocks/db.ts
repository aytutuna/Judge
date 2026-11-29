/**
 * Blocks between accounts. A block closes the blocked person's open seats on
 * the blocker's cases and keeps them off its future ones. Rows are keyed by an
 * opaque id so a client can unblock without ever holding the other account's
 * user id; `label` is the name the blocker saw for that person (a case display
 * name), never the account name. Server only.
 */

import { randomBytes } from "node:crypto";
import type { Client } from "@libsql/client";
import { getDb } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS user_blocks (
    id          TEXT PRIMARY KEY,
    blocker_id  TEXT NOT NULL,
    blocked_id  TEXT NOT NULL,
    label       TEXT,
    created_at  TEXT NOT NULL,
    UNIQUE (blocker_id, blocked_id)
  )`,
  "CREATE INDEX IF NOT EXISTS user_blocks_blocked ON user_blocks (blocked_id)",
];

const globalForBlocks = globalThis as unknown as { __judgeBlocksReady?: { client: Client; ready: Promise<void> } };

export async function ensureBlockTables(): Promise<void> {
  const client = await getDb();
  const cached = globalForBlocks.__judgeBlocksReady;
  if (cached?.client === client) return cached.ready;
  const ready = client.batch(SCHEMA, "write").then(
    () => undefined,
    (e: unknown) => {
      globalForBlocks.__judgeBlocksReady = undefined;
      throw e;
    },
  );
  globalForBlocks.__judgeBlocksReady = { client, ready };
  return ready;
}

/** Whether either account has blocked the other. The Friends work (requests,
 * username search, sending a case) calls this before it shows or reaches
 * anyone. */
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

export type BlockEntry = { id: string; label: string | null; createdAt: string };

/** Blocks `blockedId` and closes their unanswered seats on the blocker's cases
 * that still wait for an answer. Blocking twice keeps the first row. Returns
 * the block's id. */
export async function addBlock(
  blockerId: string,
  blockedId: string,
  label: string | null,
  now: Date = new Date(),
): Promise<string> {
  await ensureBlockTables();
  const nowIso = now.toISOString();
  const id = randomBytes(9).toString("base64url");
  await entitlementWriteBatch([
    {
      sql: "INSERT OR IGNORE INTO user_blocks (id, blocker_id, blocked_id, label, created_at) VALUES (?, ?, ?, ?, ?)",
      args: [id, blockerId, blockedId, label, nowIso],
    },
    {
      // A side that was answered stays theirs: only the open seat goes.
      sql: `DELETE FROM case_seats WHERE user_id = ?
              AND NOT EXISTS (SELECT 1 FROM case_sides s WHERE s.case_id = case_seats.case_id AND s.party = case_seats.party)
              AND case_id IN (SELECT id FROM cases WHERE owner_id = ? AND status = 'awaiting_respondent')`,
      args: [blockedId, blockerId],
    },
  ]);
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT id FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?",
    args: [blockerId, blockedId],
  });
  return String(rs.rows[0].id);
}

/** Removes the blocker's block with this id. False when there is none. */
export async function removeBlock(blockerId: string, id: string): Promise<boolean> {
  await ensureBlockTables();
  const rs = await entitlementWriteBatch([
    { sql: "DELETE FROM user_blocks WHERE id = ? AND blocker_id = ?", args: [id, blockerId] },
  ]);
  return rs[0].rowsAffected === 1;
}

export async function listBlocks(blockerId: string): Promise<BlockEntry[]> {
  await ensureBlockTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT id, label, created_at FROM user_blocks WHERE blocker_id = ? ORDER BY created_at DESC, id",
    args: [blockerId],
  });
  return rs.rows.map((r) => ({
    id: String(r.id),
    label: r.label == null ? null : String(r.label),
    createdAt: String(r.created_at),
  }));
}

/** Account deletion: the blocks the account made and the ones made against it. */
export const deleteBlocksStatement = (userId: string) => ({
  sql: "DELETE FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?",
  args: [userId, userId],
});
