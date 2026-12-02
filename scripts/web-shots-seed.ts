/** Stores the fixture verdicts in the throwaway database web-shots.ts points
 * DATABASE_URL at, so the server-rendered /v/<id> pages have something to read. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDb, saveVerdict } from "../lib/db";
import type { VerdictResult } from "../lib/types";
import { parseVenue } from "../lib/venues";

type Sample = { id: string; venue?: string; result: VerdictResult };
const file = JSON.parse(readFileSync(join(__dirname, "..", "mobile", "shared", "fixtures", "verdicts.json"), "utf8")) as {
  verdictResponses: Record<string, Sample>;
  manySidedResponses: Record<string, Sample>;
};

async function main() {
  await getDb();
  for (const s of [...Object.values(file.verdictResponses), ...Object.values(file.manySidedResponses)]) {
    await saveVerdict({ id: s.id, input: "fixture", result: s.result, venue: parseVenue(s.venue ?? null) });
  }
  console.log(`seeded ${Object.keys(file.verdictResponses).length + Object.keys(file.manySidedResponses).length} verdicts`);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
