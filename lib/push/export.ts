/**
 * The push part of the account data download: the switches, the badge setting and count and, per device,
 * platform, app version, language and dates. Never the token. The outbox is
 * left out: its rows are short-lived delivery records (ids and a result, no
 * content) that the person did not give us.
 */

import { getDb } from "@/lib/db";
import { badgeOn, ensurePushTables, getEventSwitches, getSwitches, unseenCount } from "./db";

export async function pushExport(userId: string) {
  await ensurePushTables();
  const rs = await (await getDb()).execute({
    sql: "SELECT platform, app_version, locale, created_at, updated_at FROM push_devices WHERE user_id = ? ORDER BY created_at, id",
    args: [userId],
  });
  return {
    switches: await getSwitches(userId),
    events: await getEventSwitches(userId),
    badge: { on: await badgeOn(userId), unseen: await unseenCount(userId) },
    devices: rs.rows.map((r) => ({
      platform: String(r.platform),
      appVersion: r.app_version == null ? null : String(r.app_version),
      locale: String(r.locale),
      registeredAt: String(r.created_at),
      lastUsedAt: String(r.updated_at),
    })),
  };
}
