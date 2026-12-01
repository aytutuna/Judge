/**
 * Push delivery counts for the metrics scrape: aggregates of the outbox by
 * kind, platform and result, nothing per person. Server only.
 */

import { getDb } from "@/lib/db";

const DAY_MS = 24 * 60 * 60_000;

/** The lines to append to the scrape; none while the outbox is empty or missing. */
export async function pushMetricLines(now: number = Date.now()): Promise<string[]> {
  try {
    const rs = await (await getDb()).execute({
      sql: `SELECT o.kind AS kind, COALESCE(d.platform, 'gone') AS platform, o.status AS status, COUNT(*) AS n
            FROM push_outbox o LEFT JOIN push_devices d ON d.id = o.device_id
            WHERE o.created_at >= ? GROUP BY o.kind, COALESCE(d.platform, 'gone'), o.status ORDER BY 1, 2, 3`,
      args: [new Date(now - DAY_MS).toISOString()],
    });
    if (rs.rows.length === 0) return [];
    return [
      "# HELP judge_push_24h Push notifications queued in the last 24 hours, by their state now.",
      "# TYPE judge_push_24h gauge",
      ...rs.rows.map((r) => `judge_push_24h{kind="${r.kind}",platform="${r.platform}",status="${r.status}"} ${Number(r.n)}`),
    ];
  } catch {
    // No push tables yet.
    return [];
  }
}
