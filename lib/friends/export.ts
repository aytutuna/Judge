/** The Friends part of the account data download. */

import { getDb } from "@/lib/db";
import { liveCode } from "./codes";
import { ensureFriendTables, getProfile, leftAt } from "./db";
import { listFriends, listIncoming, listOutgoing } from "./requests";

/** The code itself is not stored, so only its expiry and uses left are exported. */
export async function friendsExport(userId: string) {
  await ensureFriendTables();
  const profile = await getProfile(userId);
  const holds = await (await getDb()).execute({
    sql: "SELECT until FROM friend_username_holds WHERE user_id = ? ORDER BY until",
    args: [userId],
  });
  return {
    username: profile?.username ?? null,
    usernameChangedAt: profile?.changedAt ?? null,
    friends: (await listFriends(userId)).map((f) => ({ username: f.username, since: f.since })),
    requestsReceived: (await listIncoming(userId)).map((r) => ({ username: r.username, createdAt: r.createdAt })),
    requestsSent: (await listOutgoing(userId)).map((r) => ({ username: r.username, createdAt: r.createdAt })),
    code: await liveCode(userId),
    leftAt: await leftAt(userId),
    heldUntil: holds.rows.map((r) => (r.until == null ? null : String(r.until))),
  };
}
