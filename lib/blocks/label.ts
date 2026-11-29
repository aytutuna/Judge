/**
 * The name a blocker saw for the person they blocked, worked out from the
 * place of the block the way the case and verdict views show names: null once
 * that side or verdict is removed or wiped, where names are off, and where
 * anyone on the case is under 18. Server only.
 */

import { caseHasTeen } from "@/lib/age";
import type { PartyLetter } from "@/lib/case-types";
import { getCase } from "@/lib/cases/db";
import { getPublicVerdict, openCaseDisplayName } from "@/lib/originals/display";
import { listBlockRows } from "./db";

export const sideSource = (caseId: string, party: PartyLetter) => `side:${caseId}:${party}`;
export const verdictSource = (verdictId: string) => `verdict:${verdictId}`;

export async function labelFor(source: string): Promise<string | null> {
  const [kind, id, party] = source.split(":");
  if (kind === "verdict") {
    const found = await getPublicVerdict(id);
    return found && !found.removed ? (found.display?.a ?? null) : null;
  }
  const row = await getCase(id);
  const side = party as PartyLetter;
  const sideRemoved = row && { a: row.removedAAt, b: row.removedBAt, c: row.removedCAt, d: row.removedDAt }[side];
  if (!row || row.removedAt || sideRemoved || !row.namesVisible || (await caseHasTeen(row.id))) return null;
  return openCaseDisplayName(row, side);
}

export type BlockEntry = { id: string; label: string | null; createdAt: string };

export async function listBlocks(blockerId: string): Promise<BlockEntry[]> {
  const rows = await listBlockRows(blockerId);
  return Promise.all(rows.map(async (r) => ({ id: r.id, label: await labelFor(r.source), createdAt: r.createdAt })));
}
