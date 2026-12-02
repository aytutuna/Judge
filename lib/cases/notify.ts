/**
 * "The other side answered" email to the case owner, sent once when a
 * two-sided case is judged, and only when email is configured (otherwise the
 * case page shows the status), and only while the owner's email switch for it
 * is on. Never logs the address or any case text. The other order has its own notice: when the
 * respondent writes first, the owner is asked to write theirs.
 */

import { getAuth } from "@/lib/auth";
import { emailConfigured, sendCaseReadyEmail, sendWriteYoursEmail } from "@/lib/email";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { emailOn } from "@/lib/push/db";
import { queuePush } from "@/lib/push/queue";
import type { CaseRow } from "./db";

/** An unreadable switch counts as on: these notices are not sensitive, and a broken settings table must not silence them. */
const switchOn = (userId: string, event: "verdict" | "answered") =>
  emailOn(userId, event).catch((e: unknown) => {
    console.error("[cases] email switch unreadable:", e instanceof Error ? e.message : String(e));
    return true;
  });

export async function notifyOwnerCaseReady(row: CaseRow, origin: string): Promise<void> {
  if (!emailConfigured()) return;
  try {
    if (!(await switchOn(row.ownerId, "verdict"))) return;
    const ctx = await (await getAuth()).$context;
    const user = await ctx.internalAdapter.findUserById(row.ownerId);
    if (!user?.email) return;
    // Claim the notice first, so a retried judging run never sends two.
    const [claimed] = await entitlementWriteBatch([
      {
        sql: "UPDATE cases SET owner_notified = 1 WHERE id = ? AND owner_notified = 0",
        args: [row.id],
      },
    ]);
    if (claimed.rowsAffected !== 1) return;
    await sendCaseReadyEmail({ to: user.email, url: `${origin}/c/${row.id}`, lang: row.lang });
  } catch (e) {
    console.error("[cases] owner notice failed:", e instanceof Error ? e.message : String(e));
  }
}

/** Not guarded by a flag: only the one winning answer of a case calls it. The push does not depend on email being set up. */
export async function notifyOwnerSideWaiting(row: CaseRow, origin: string, answererId?: string | null): Promise<void> {
  await emailOwnerSideWaiting(row, origin);
  await queuePush({ kind: "answered", userId: row.ownerId, ref: row.id, actorId: answererId ?? row.respondentUserId });
}

async function emailOwnerSideWaiting(row: CaseRow, origin: string): Promise<void> {
  if (!emailConfigured()) return;
  try {
    if (!(await switchOn(row.ownerId, "answered"))) return;
    const ctx = await (await getAuth()).$context;
    const user = await ctx.internalAdapter.findUserById(row.ownerId);
    if (!user?.email) return;
    await sendWriteYoursEmail({ to: user.email, url: `${origin}/c/${row.id}`, lang: row.lang });
  } catch (e) {
    console.error("[cases] owner notice failed:", e instanceof Error ? e.message : String(e));
  }
}
