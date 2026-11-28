import type { PartyLetter } from "@/lib/case-types";
import { getCase, getInvites, respondentOf } from "@/lib/cases/db";
import { getVerdictMeta } from "@/lib/originals/db";
import type { PublicVerdict } from "@/lib/originals/display";
import { roundRoot } from "@/lib/originals/removed";

const PARTIES: PartyLetter[] = ["b", "c", "d"];

/** Whether `userId` may rate the verdict: its writer, or the account bound
 * to one of the case's sides (the owner or a respondent who answered). */
export async function canRate(found: PublicVerdict, userId: string): Promise<boolean> {
  let meta = found.meta;
  if (!meta) {
    const root = await roundRoot(found.stored.id);
    meta = root ? await getVerdictMeta(root) : null;
  }
  if (!meta) return false;
  if (meta.ownerUserId !== null && meta.ownerUserId === userId) return true;
  if (meta.kind !== "case" || !meta.caseId) return false;
  const row = await getCase(meta.caseId);
  if (!row) return false;
  if (row.ownerId === userId) return true;
  const invites = await getInvites(row.id);
  return PARTIES.slice(0, Math.max(row.sides - 1, 1)).some((p) => respondentOf(row, invites, p).userId === userId);
}
