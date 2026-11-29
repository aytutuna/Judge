/**
 * Operator tool for reports. Prints JSON to stdout.
 *
 *   npx tsx --env-file=.env scripts/reports.ts list
 *   npx tsx --env-file=.env scripts/reports.ts show <reportId>
 *   npx tsx --env-file=.env scripts/reports.ts remove <reportId>
 *   npx tsx --env-file=.env scripts/reports.ts dismiss <reportId>
 *
 * `remove` takes the reported content down the way an owner's removal does
 * (originals and names blanked, links closed, the 30-day wipe follows; no row
 * is deleted) and resolves every open report of the same target. A reported
 * side takes its case's links down with it. `dismiss` only resolves them.
 *
 * On the server, from the app directory:
 *   sudo -u verdict npx tsx --env-file=/etc/verdict/verdict.env scripts/reports.ts list
 */

import { pathToFileURL } from "node:url";
import { getCase, loadCaseBundle } from "../lib/cases/db";
import { getVerdict } from "../lib/db";
import { operatorRemoveVerdict, removeCaseSide } from "../lib/originals/removal";
import { getReport, listOpenReports, resolveReports } from "../lib/reports/db";

export const USAGE = "Usage: npx tsx --env-file=.env scripts/reports.ts (list | show <reportId> | remove <reportId> | dismiss <reportId>)";

export type ReportsCommand = { kind: "list" } | { kind: "show" | "remove" | "dismiss"; id: string };

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseReportsArgs(argv: readonly string[]): ReportsCommand | { error: string } {
  const [cmd, id, ...rest] = argv;
  if (cmd === "list") return id === undefined ? { kind: "list" } : { error: USAGE };
  if ((cmd === "show" || cmd === "remove" || cmd === "dismiss") && id && ID.test(id) && rest.length === 0) {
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
    let text: string | null = null;
    if (target.kind === "verdict") text = (await getVerdict(target.verdictId))?.input ?? null;
    else {
      const row = await getCase(target.caseId);
      text = row ? ((await loadCaseBundle(row)).sides.find((s) => s.party === target.party)?.text ?? null) : null;
    }
    print({ ...report, text });
    return 0;
  }
  if (cmd.kind === "remove") {
    if (target.kind === "verdict") {
      if (!(await getVerdict(target.verdictId))) {
        console.error("No verdict with that id.");
        return 1;
      }
      await operatorRemoveVerdict(target.verdictId);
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
  const resolved = await resolveReports(target, cmd.kind === "remove" ? "removed" : "dismissed");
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
