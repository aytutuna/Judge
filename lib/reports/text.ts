/**
 * What support reads about a report: the reported text as stored (anonymized),
 * and for a side only that side's own evidence transcripts (never an appeal's
 * evidence, never another side's). Server only.
 */

import { getCase, caseDb } from "@/lib/cases/db";
import { getVerdict } from "@/lib/db";
import type { ReportTarget } from "./db";

export async function reportContent(target: ReportTarget): Promise<{ label: string; text: string }> {
  if (target.kind === "verdict") {
    const v = await getVerdict(target.verdictId);
    return {
      label: target.verdictId,
      text: v ? `${v.input}\n\n${v.result.headline}\n${v.result.crux}` : "(verdict not found)",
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
