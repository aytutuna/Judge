/**
 * Who an id or a name points at, for the routes that act on a person from
 * outside Friends (Block and Report). Every miss is null, so callers answer
 * one not_found. Server only.
 */

import { getDb } from "@/lib/db";
import { ensureFriendTables, getProfile, profileByUsername, type Profile } from "./db";
import { foldUsername, hasValidShape } from "./username";

const INBOX = "hidden = 0";

/** The other person in one of the account's friendships. */
export async function personByFriend(userId: string, friendId: string): Promise<Profile | null> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({
    sql: "SELECT CASE WHEN user_lo = ? THEN user_hi ELSE user_lo END AS other FROM friendships WHERE id = ? AND (user_lo = ? OR user_hi = ?)",
    args: [userId, friendId, userId, userId],
  });
  return rs.rows[0] ? getProfile(String(rs.rows[0].other)) : null;
}

/** The sender of a request the account received (a hidden row is not the receiver's to see). */
export async function personByRequest(userId: string, requestId: string): Promise<Profile | null> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT from_id FROM friend_requests WHERE id = ? AND to_id = ? AND ${INBOX}`,
    args: [requestId, userId],
  });
  return rs.rows[0] ? getProfile(String(rs.rows[0].from_id)) : null;
}

/** The account whose username is exactly `raw`, typed in any case. */
export async function personByUsername(raw: string): Promise<Profile | null> {
  const name = foldUsername(raw);
  return name !== null && hasValidShape(name) ? profileByUsername(name) : null;
}
