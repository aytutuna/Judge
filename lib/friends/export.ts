/** The Friends part of the account data download. */

import { getDb } from "@/lib/db";
import { liveCode } from "./codes";
import { ensureFriendTables, getProfile, leftAt } from "./db";
import { ageHeld, listFriends, listIncoming, listOutgoing } from "./requests";

/** Names and times only: a delivery has no case id here, since that would help find the case link. */
async function deliveries(userId: string) {
  const db = await getDb();
  const sent = await db.execute({
    sql: "SELECT p.username, p.display_name, d.created_at FROM case_deliveries d JOIN friend_profiles p ON p.user_id = d.to_id WHERE d.from_id = ? AND d.status != 'withdrawn' ORDER BY d.created_at, d.id",
    args: [userId],
  });
  const got = await db.execute({
    sql: `SELECT p.username, p.display_name, d.from_id, d.status, d.created_at FROM case_deliveries d JOIN friend_profiles p ON p.user_id = d.from_id
          WHERE d.to_id = ? AND d.status IN ('pending','declined') AND d.hidden = 0 ORDER BY d.created_at, d.id`,
    args: [userId],
  });
  const held = await Promise.all(got.rows.map((r) => ageHeld(String(r.from_id))));
  const shown = (r: Record<string, unknown>) => (r.display_name == null ? null : String(r.display_name));
  const view = (r: Record<string, unknown>) => ({ username: String(r.username), displayName: shown(r), createdAt: String(r.created_at) });
  return {
    deliveriesSent: sent.rows.map(view),
    deliveriesReceived: got.rows.filter((_, i) => !held[i]).map((r) => ({ ...view(r), status: String(r.status) })),
  };
}

/** The code itself is not stored, so only whether there is a live one is exported. */
export async function friendsExport(userId: string) {
  await ensureFriendTables();
  const profile = await getProfile(userId);
  const holds = await (await getDb()).execute({
    sql: "SELECT until FROM friend_username_holds WHERE user_id = ? ORDER BY until",
    args: [userId],
  });
  return {
    username: profile?.username ?? null,
    displayName: profile?.displayName ?? null,
    usernameChangedAt: profile?.changedAt ?? null,
    friends: (await listFriends(userId)).map((f) => ({ username: f.username, displayName: f.displayName, since: f.since })),
    requestsReceived: (await listIncoming(userId)).map((r) => ({ username: r.username, displayName: r.displayName, createdAt: r.createdAt })),
    requestsSent: (await listOutgoing(userId)).map((r) => ({ username: r.username, displayName: r.displayName, createdAt: r.createdAt })),
    hasCode: await liveCode(userId),
    ...(await deliveries(userId)),
    leftAt: await leftAt(userId),
    heldUntil: holds.rows.map((r) => (r.until == null ? null : String(r.until))),
  };
}
