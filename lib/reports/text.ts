/**
 * What support reads about a report: the reported text as stored (anonymized),
 * and for a side only that side's own evidence transcripts (never an appeal's
 * evidence, never another side's). For a person, the username, the display name and profile dates. Server only.
 */

import { getCase, caseDb } from "@/lib/cases/db";
import { getDb, getVerdict } from "@/lib/db";
import { ensureFriendTables } from "@/lib/friends/db";
import type { ReportTarget } from "./db";

export async function reportContent(target: ReportTarget): Promise<{ label: string; text: string }> {
  if (target.kind === "verdict") {
    const v = await getVerdict(target.verdictId);
    return {
      label: target.verdictId,
      text: v ? `${v.input}\n\n${v.result.headline}\n${v.result.crux}` : "(verdict not found)",
    };
  }
  if (target.kind === "person") {
    await ensureFriendTables();
    const rs = await (await getDb()).execute({
      sql: "SELECT username, display_name, username_changed_at, created_at FROM friend_profiles WHERE report_key = ?",
      args: [target.key],
    });
    const p = rs.rows[0];
    return {
      label: `person:${target.key}`,
      text: p
        ? `Username: ${String(p.username)}\nDisplay name: ${p.display_name == null ? "none" : String(p.display_name)}\nProfile created: ${String(p.created_at)}\nUsername changed: ${p.username_changed_at == null ? "never" : String(p.username_changed_at)}`
        : "(profile not found)",
    };
  }
  const label = `${target.caseId}/${target.party}`;
  if (!(await getCase(target.caseId))) return { label, text: "(case not found)" };
  const db = await caseDb();
  const [side, evidence] = await Promise.all([
    db.execute({ sql: "SELECT text FROM case_sides WHERE case_id = ? AND party = ?", args: [target.caseId, target.party] }),
    db.execute({
      sql: `SELECT kind, transcript FROM case_evidence
            WHERE case_id = ? AND party = ? AND appeal_id IS NULL ORDER BY seq`,
      args: [target.caseId, target.party],
    }),
  ]);
  const parts = [side.rows[0] ? String(side.rows[0].text) : "(side not found)"];
  for (const r of evidence.rows) parts.push(`Evidence [${String(r.kind)}]:\n${String(r.transcript)}`);
  return { label, text: parts.join("\n\n") };
}
