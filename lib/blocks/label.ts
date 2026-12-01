/**
 * The name a blocker saw for the person they blocked, worked out from the
 * place of the block the way the case views show names: null once the side is
 * removed or wiped, where names are off, where anyone on the case is under 18,
 * and unless the account on that side is still the blocked one. Server only.
 */

import { caseHasTeen } from "@/lib/age";
import type { PartyLetter } from "@/lib/case-types";
import { getCase, loadCaseBundle, respondentOf } from "@/lib/cases/db";
import { openCaseDisplayName } from "@/lib/originals/display";
import { FRIENDS_SOURCE, listBlockRows } from "./db";

export const sideSource = (caseId: string, party: PartyLetter) => `side:${caseId}:${party}`;

export async function labelFor(source: string, blockedId: string): Promise<string | null> {
  const [, id, party] = source.split(":");
  const row = await getCase(id);
  const side = party as PartyLetter;
  const sideRemoved = row && { a: row.removedAAt, b: row.removedBAt, c: row.removedCAt, d: row.removedDAt }[side];
  if (!row || row.removedAt || sideRemoved || !row.namesVisible || (await caseHasTeen(row.id))) return null;
  // A side answered later by someone else never shows the blocked person's name.
  const bundle = await loadCaseBundle(row);
  const account =
    side === "a" ? row.ownerId : (respondentOf(row, bundle.invites, side).userId ?? bundle.seats.find((x) => x.party === side)?.userId ?? null);
  return account === blockedId ? openCaseDisplayName(row, side) : null;
}

export type BlockEntry = { id: string; label: string | null; createdAt: string };

export async function listBlocks(blockerId: string): Promise<BlockEntry[]> {
  const rows = await listBlockRows(blockerId);
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      label: r.source === FRIENDS_SOURCE ? r.label : await labelFor(r.source, r.blockedId),
      createdAt: r.createdAt,
    })),
  );
}
