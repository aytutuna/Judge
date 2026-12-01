/**
 * Operator tool for reports. Prints JSON to stdout.
 *
 *   npx tsx --env-file=.env scripts/reports.ts list
 *   npx tsx --env-file=.env scripts/reports.ts show <reportId>
 *   npx tsx --env-file=.env scripts/reports.ts remove <reportId>
 *   npx tsx --env-file=.env scripts/reports.ts dismiss <reportId>
 *   npx tsx --env-file=.env scripts/reports.ts resolve <reportId>
 *   npx tsx --env-file=.env scripts/reports.ts clear-name <reportId>
 *
 * `remove` takes the reported content down the way an owner's removal does
 * (originals and names blanked, links closed, the 30-day wipe follows; no row
 * is deleted) and resolves every open report of the same target. A reported
 * side takes its case's links down with it. A one-sided verdict goes with all
 * its rounds. A case verdict is refused: remove the reported side or the case
 * (scripts/originals.ts remove-case), then `resolve` records the report as
 * removed without acting. `dismiss` resolves them as dismissed. `clear-name`
 * empties the display name of a reported person and resolves their reports as removed.
 *
 * On the server, from the app directory:
 *   sudo -u verdict npx tsx --env-file=/etc/verdict/verdict.env scripts/reports.ts list
 */

import { pathToFileURL } from "node:url";
import { getCase } from "../lib/cases/db";
import { getDb, getVerdict } from "../lib/db";
import { ensureOriginalsTables, getVerdictMeta } from "../lib/originals/db";
import { operatorRemoveVerdict, removeCaseSide } from "../lib/originals/removal";
import { roundRoot } from "../lib/originals/removed";
import { saveDisplayName } from "../lib/friends/db";
import { getReport, listOpenReports, resolveReports } from "../lib/reports/db";
import { reportContent } from "../lib/reports/text";

export const USAGE = "Usage: npx tsx --env-file=.env scripts/reports.ts (list | show <reportId> | remove <reportId> | dismiss <reportId> | resolve <reportId> | clear-name <reportId>)";

export type ReportsCommand = { kind: "list" } | { kind: "show" | "remove" | "dismiss" | "resolve" | "clear-name"; id: string };

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseReportsArgs(argv: readonly string[]): ReportsCommand | { error: string } {
  const [cmd, id, ...rest] = argv;
  if (cmd === "list") return id === undefined ? { kind: "list" } : { error: USAGE };
  if ((cmd === "show" || cmd === "remove" || cmd === "dismiss" || cmd === "resolve" || cmd === "clear-name") && id && ID.test(id) && rest.length === 0) {
    return { kind: cmd, id };
  }
  return { error: USAGE };
}

export async function run(cmd: ReportsCommand): Promise<number> {
  if (cmd.kind === "list") {
    print(await listOpenReports());
    return 0;
  }
  const report = await getReport(cmd.id);
  if (!report) {
    console.error("No report with that id.");
    return 1;
  }
  const { target } = report;
  if (cmd.kind === "show") {
    print({ ...report, ...(await reportContent(target)) });
    return 0;
  }
  if (cmd.kind === "clear-name") {
    if (target.kind !== "person") {
      console.error("Only a person report has a display name to clear.");
      return 1;
    }
    const rs = await (await getDb()).execute({ sql: "SELECT user_id FROM friend_profiles WHERE report_key = ?", args: [target.key] });
    if (rs.rows[0]) await saveDisplayName(String(rs.rows[0].user_id), null);
    print({ id: cmd.id, resolved: await resolveReports(target, "removed") });
    return 0;
  }
  if (cmd.kind === "remove") {
    if (target.kind === "verdict") {
      await ensureOriginalsTables();
      if (!(await getVerdict(target.verdictId))) {
        console.error("No verdict with that id.");
        return 1;
      }
      const meta = await getVerdictMeta(target.verdictId);
      if (meta?.kind === "case") {
        console.error(
          `This verdict belongs to case ${meta.caseId}: remove the reported side (scripts/originals.ts remove-case ${meta.caseId} <a|b>) or the case, then run: reports.ts resolve ${cmd.id}`,
        );
        return 1;
      }
      // A round follows its first verdict, so removing the root takes every round with it.
      const root = (await roundRoot(target.verdictId)) ?? target.verdictId;
      await operatorRemoveVerdict(root);
      // Every open report on the root and on each round is settled by this removal.
      const rounds = await (await getDb()).execute({ sql: "SELECT id FROM verdict_appeals WHERE verdict_id = ?", args: [root] });
      for (const id of [root, ...rounds.rows.map((r) => String(r.id))]) {
        await resolveReports({ kind: "verdict", verdictId: id }, "removed");
      }
    } else if (target.kind === "person") {
      console.error("A profile report is settled with dismiss, resolve or clear-name; a rename is a separate step.");
      return 1;
    } else {
      const row = await getCase(target.caseId);
      if (!row) {
        console.error("No case with that id.");
        return 1;
      }
      const res = await removeCaseSide(row, target.party, "operator");
      if (!res.ok) {
        console.error(res.code === "in_progress" ? "Something in this case is being judged: try again in a few minutes." : "No case with that id.");
        return 1;
      }
    }
  }
  const resolved = await resolveReports(target, cmd.kind === "dismiss" ? "dismissed" : "removed");
  print({ id: cmd.id, resolved });
  return 0;
}

function print(v: unknown) {
  console.log(JSON.stringify(v, null, 2));
}

async function main(): Promise<void> {
  const parsed = parseReportsArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    process.exit(2);
  }
  process.exit(await run(parsed));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) void main();
