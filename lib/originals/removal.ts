/**
 * Removal: blanks personal data and closes public links. No row is ever
 * deleted: verdicts, case verdicts, cases, their sides and appeals, the
 * originals and ownership rows all stay; the sealed originals, name maps and
 * display names become NULL and `removed_at` closes the share page, its
 * preview image and the public JSON reads. Removal never needs the key.
 * Every removal is also appended to the removal log outside the database
 * (removal-log.ts), so a restored backup can have it applied again
 * (replayRemoval). Server only.
 */

import { randomBytes } from "node:crypto";
import type { PartyLetter as CaseParty } from "@/lib/case-types";
import type { InStatement } from "@libsql/client";
import { deleteBlocksStatement, ensureBlockTables } from "@/lib/blocks/db";
import { getCase, type CaseRow } from "@/lib/cases/db";
import { entitlementWriteBatch, refundStatements } from "@/lib/entitlements";
import { ensureFeedbackTables, ratingWithdrawStatement } from "@/lib/feedback/db";
import { deleteReportsStatements, ensureReportTables } from "@/lib/reports/db";
import { deleteFriendsStatements, ensureFriendTables } from "@/lib/friends/db";
import { deletePushStatements, ensurePushTables } from "@/lib/push/db";
import type { RemovalReason } from "@/lib/originals-types";
import type { SignInRevocation } from "@/lib/signin-tokens";
import { getDb, getVerdict } from "@/lib/db";
import { ensureOriginalsTables, getVerdictMeta, userBackfillStatements, type VerdictMeta } from "./db";
import { ensureVerdictJobTables } from "@/lib/verdict-jobs";
import { appendRemovalLog, type RemovalLogEntry } from "./removal-log";

/** `log: false`: do not append to the removal log (a replay of it). */
export type RemovalOptions = {
  log?: boolean;
  /** Account deletion: the sign-in token revocation outcome, recorded in the
   * account's removal-log entry. */
  signInTokens?: SignInRevocation;
};

const NOT_BUSY = `status <> 'judging'
  AND NOT EXISTS (SELECT 1 FROM case_appeals a WHERE a.case_id = cases.id AND a.status = 'judging')`;

/** The verdict and the verdicts its appeals produced (closed along with it). */
const WITH_APPEALS = "(verdict_id = ? OR verdict_id IN (SELECT id FROM verdict_appeals WHERE verdict_id = ?))";

function blankVerdictStatements(verdictId: string, reason: RemovalReason, nowIso: string): InStatement[] {
  return [
    {
      sql: `UPDATE verdict_meta SET removed_at = COALESCE(removed_at, ?), removal_reason = COALESCE(removal_reason, ?),
              display_sealed = NULL, display_key_id = NULL, names_visible = 0, updated_at = ?
            WHERE ${WITH_APPEALS}`,
      args: [nowIso, reason, nowIso, verdictId, verdictId],
    },
    {
      sql: `UPDATE originals SET sealed = NULL, key_id = NULL, removed_at = COALESCE(removed_at, ?), updated_at = ?
            WHERE ${WITH_APPEALS}`,
      args: [nowIso, nowIso, verdictId, verdictId],
    },
  ];
}

/** Removes a one-sided verdict (owner or operator). Idempotent: returns the
 * first removal time. */
export async function removeVerdict(
  meta: VerdictMeta,
  reason: RemovalReason,
  now: Date = new Date(),
  opts: RemovalOptions = {},
): Promise<string> {
  await ensureOriginalsTables();
  await entitlementWriteBatch(blankVerdictStatements(meta.verdictId, reason, now.toISOString()));
  const fresh = await getVerdictMeta(meta.verdictId);
  const removedAt = fresh?.removedAt ?? now.toISOString();
  if (opts.log !== false) await appendRemovalLog({ v: 1, at: removedAt, kind: "verdict", id: meta.verdictId, reason });
  return removedAt;
}

/** Operator removal of any one-sided verdict, including one stored before
 * this feature (no ownership row: a 'legacy' row is created, removed). */
export async function operatorRemoveVerdict(
  verdictId: string,
  now: Date = new Date(),
  opts: RemovalOptions = {},
): Promise<string> {
  await ensureOriginalsTables();
  const nowIso = now.toISOString();
  await entitlementWriteBatch([
    {
      sql: `INSERT INTO verdict_meta (verdict_id, kind, names_visible, removed_at, removal_reason, created_at, updated_at)
            VALUES (?, 'legacy', 0, ?, 'operator', ?, ?)
            ON CONFLICT(verdict_id) DO UPDATE SET removed_at = COALESCE(verdict_meta.removed_at, excluded.removed_at),
              removal_reason = COALESCE(verdict_meta.removal_reason, 'operator'), display_sealed = NULL,
              display_key_id = NULL, names_visible = 0, updated_at = excluded.updated_at`,
      args: [verdictId, nowIso, nowIso, nowIso],
    },
    ...blankVerdictStatements(verdictId, "operator", nowIso),
  ]);
  const fresh = await getVerdictMeta(verdictId);
  const removedAt = fresh?.removedAt ?? nowIso;
  if (opts.log !== false) await appendRemovalLog({ v: 1, at: removedAt, kind: "verdict", id: verdictId, reason: "operator" });
  return removedAt;
}

/** One party's side of the cases selected by `where` (SQL over `cases`
 * columns): the case row, that party's originals, and every verdict of
 * those cases, each guarded by the case row actually carrying the removal. */
function caseSideStatements(
  party: CaseParty,
  where: string,
  whereArgs: string[],
  reason: RemovalReason,
  nowIso: string,
): InStatement[] {
  const col = `removed_${party}_at`;
  const display = `display_${party}_sealed`;
  const ids = `SELECT id FROM cases WHERE ${where} AND ${col} IS NOT NULL`;
  return [
    {
      sql: `UPDATE cases SET ${col} = COALESCE(${col}, ?), removed_at = COALESCE(removed_at, ?), ${display} = NULL,
              status = CASE WHEN status = 'awaiting_respondent' THEN 'expired' ELSE status END, updated_at = ?
            WHERE ${where}`,
      args: [nowIso, nowIso, nowIso, ...whereArgs],
    },
    {
      sql: `UPDATE originals SET sealed = NULL, key_id = NULL, removed_at = COALESCE(removed_at, ?), updated_at = ?
            WHERE party = ? AND case_id IN (${ids})`,
      args: [nowIso, nowIso, party, ...whereArgs],
    },
    {
      // Case verdicts written without an ownership row (before this feature,
      // after the process's backfill) get one, so they are closed too.
      sql: `INSERT OR IGNORE INTO verdict_meta (verdict_id, kind, case_id, names_visible, created_at, updated_at)
            SELECT cv.verdict_id, 'case', cv.case_id, 1, cv.created_at, ?
            FROM case_verdicts cv WHERE cv.case_id IN (${ids})`,
      args: [nowIso, ...whereArgs],
    },
    {
      sql: `UPDATE verdict_meta SET removed_at = COALESCE(removed_at, ?), removal_reason = COALESCE(removal_reason, ?),
              updated_at = ?
            WHERE case_id IN (${ids})`,
      args: [nowIso, reason, nowIso, ...whereArgs],
    },
  ];
}

export type CaseRemovalResult = { ok: true; row: CaseRow; removedAt: string } | { ok: false; code: "in_progress" | "not_found" };

/**
 * One party removes their side of a case: their original (side and appeal),
 * their display name, and every link of the case closes. Refused while
 * anything is judging (`ignoreBusy`: not refused, for a replay onto a
 * restored database while the app is stopped, where nothing can still be
 * judging). The owner removing a case that still waits for the answer
 * closes the invite and refunds the held unit; so does the respondent
 * removing an answer that waits for the owner's side. Idempotent.
 */
export async function removeCaseSide(
  row: CaseRow,
  party: CaseParty,
  reason: RemovalReason,
  now: Date = new Date(),
  opts: RemovalOptions & { ignoreBusy?: boolean } = {},
): Promise<CaseRemovalResult> {
  const res = await removeCaseSideOnce(row, party, reason, now, opts.ignoreBusy === true);
  if (res.ok && opts.log !== false) {
    await appendRemovalLog({ v: 1, at: res.removedAt, kind: "case_side", id: row.id, party, reason });
  }
  return res;
}

async function removeCaseSideOnce(
  row: CaseRow,
  party: CaseParty,
  reason: RemovalReason,
  now: Date,
  ignoreBusy: boolean,
): Promise<CaseRemovalResult> {
  await ensureOriginalsTables();
  const nowIso = now.toISOString();
  const where = ignoreBusy ? "id = ?" : `id = ? AND ${NOT_BUSY}`;
  // Party B only holds the unit while the owner's side was never written
  // (their answer was waiting): then nothing will be judged.
  const refundable =
    party === "a"
      ? "removed_a_at IS NULL"
      : "NOT EXISTS (SELECT 1 FROM case_sides s WHERE s.case_id = cases.id AND s.party = 'a')";
  const refund = row.reservationId
    ? refundStatements(row.reservationId, nowIso, {
        sql: `EXISTS (SELECT 1 FROM cases WHERE id = ? AND reservation_id = ? AND status IN ('awaiting_respondent','expired')
              AND ${refundable} AND ${NOT_BUSY})`,
        args: [row.id, row.reservationId],
      })
    : [];
  const side = caseSideStatements(party, where, [row.id], reason, nowIso);
  const rs = await entitlementWriteBatch([...refund, ...side]);
  const fresh = await getCase(row.id);
  if (!fresh) return { ok: false, code: "not_found" };
  const removedAt = { a: fresh.removedAAt, b: fresh.removedBAt, c: fresh.removedCAt, d: fresh.removedDAt }[party];
  if (rs[refund.length].rowsAffected === 1 && removedAt) return { ok: true, row: fresh, removedAt };
  return removedAt ? { ok: true, row: fresh, removedAt } : { ok: false, code: "in_progress" };
}

/** Cuts the account's ratings and consent records loose from it. Each rating
 * keeps its row under its own random id. The current choice goes. The ledger
 * rows stay as proof, for six years, under one random id shared by the
 * account's rows (its triggers allow exactly this change, see
 * lib/feedback/db), and are deleted after that (lib/cleanup). */
function unlinkFeedbackStatements(userId: string): InStatement[] {
  return [
    {
      sql: "UPDATE verdict_ratings SET user_id = 'deleted:' || lower(hex(randomblob(8))) WHERE user_id = ?",
      args: [userId],
    },
    { sql: "DELETE FROM consent_state WHERE user_id = ?", args: [userId] },
    {
      // The database clock, which the table's trigger checks; a replayed
      // removal carries an old time that it would refuse.
      sql: "UPDATE consent_ledger SET user_id = ?, unlinked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ?",
      args: [`deleted:${randomBytes(8).toString("hex")}`, userId],
    },
  ];
}

/**
 * Account deletion, in one batch: every verdict the user owns (including
 * premium verdicts saved before ownership rows existed), their side of
 * every case they started or answered, then the respondent bindings and
 * appeal authorship are cut loose. An async verdict still judging for the
 * account is failed first, so its background run stores nothing (its save
 * requires the job to be judging). Held units are not refunded (the
 * entitlement rows are deleted right after).
 */
export async function removeUserData(userId: string, now: Date = new Date(), opts: RemovalOptions = {}): Promise<void> {
  await ensureOriginalsTables();
  await ensureVerdictJobTables();
  await ensureFeedbackTables();
  await ensureBlockTables();
  await ensureReportTables();
  await ensureFriendTables();
  await ensurePushTables();
  const nowIso = now.toISOString();
  // Answers waiting for an owner's side hold that owner's unit; it comes back
  // now instead of at the entitlements backstop.
  const db = await getDb();
  const waiting = await db.execute({
    sql: `SELECT id, reservation_id FROM cases
          WHERE (respondent_user_id = ? OR id IN (SELECT case_id FROM case_invites WHERE user_id = ?))
            AND reservation_id IS NOT NULL AND status = 'awaiting_respondent'`,
    args: [userId, userId],
  });
  const refunds = waiting.rows.flatMap((r) =>
    refundStatements(String(r.reservation_id), nowIso, {
      sql: `EXISTS (SELECT 1 FROM cases WHERE id = ? AND reservation_id = ? AND status = 'awaiting_respondent'
            AND NOT EXISTS (SELECT 1 FROM case_sides s WHERE s.case_id = cases.id AND s.party = 'a') AND ${NOT_BUSY})`,
      args: [String(r.id), String(r.reservation_id)],
    }),
  );
  await entitlementWriteBatch([
    ...refunds,
    {
      sql: `UPDATE verdict_jobs SET status = 'failed', error_code = 'unavailable', updated_at = ?
            WHERE owner_user_id = ? AND status = 'judging'`,
      args: [nowIso, userId],
    },
    { sql: "UPDATE verdict_jobs SET owner_user_id = NULL, private_id = NULL WHERE owner_user_id = ?", args: [userId] },
    ...userBackfillStatements(userId, nowIso),
    {
      sql: `UPDATE originals SET sealed = NULL, key_id = NULL, removed_at = COALESCE(removed_at, ?), updated_at = ?
            WHERE verdict_id IN (SELECT verdict_id FROM verdict_meta WHERE owner_user_id = ?)`,
      args: [nowIso, nowIso, userId],
    },
    {
      sql: `UPDATE verdict_meta SET removed_at = COALESCE(removed_at, ?), removal_reason = COALESCE(removal_reason, 'account_deleted'),
              display_sealed = NULL, display_key_id = NULL, names_visible = 0, owner_user_id = NULL,
              owner_token_hash = NULL, updated_at = ?
            WHERE owner_user_id = ?`,
      args: [nowIso, nowIso, userId],
    },
    ...caseSideStatements("a", "owner_id = ?", [userId], "account_deleted", nowIso),
    ...caseSideStatements("b", "respondent_user_id = ?", [userId], "account_deleted", nowIso),
    ...(["c", "d"] as const).flatMap((p) =>
      caseSideStatements(p, `id IN (SELECT case_id FROM case_invites WHERE party = '${p}' AND user_id = ?)`, [userId], "account_deleted", nowIso),
    ),
    {
      sql: "UPDATE cases SET respondent_user_id = NULL, respondent_claim_nonce = NULL WHERE respondent_user_id = ?",
      args: [userId],
    },
    { sql: "UPDATE case_invites SET user_id = NULL, claim_nonce = NULL WHERE user_id = ?", args: [userId] },
    { sql: "UPDATE case_seats SET user_id = NULL WHERE user_id = ?", args: [userId] },
    { sql: "UPDATE case_appeals SET user_id = NULL WHERE user_id = ?", args: [userId] },
    ratingWithdrawStatement(userId, nowIso),
    ...unlinkFeedbackStatements(userId),
    deleteBlocksStatement(userId),
    ...deleteReportsStatements(userId),
    ...deleteFriendsStatements(userId, nowIso),
    ...deletePushStatements(userId),
  ]);
  if (opts.log !== false) {
    await appendRemovalLog({
      v: 1,
      at: nowIso,
      kind: "account",
      id: userId,
      ...(opts.signInTokens && { signInTokens: opts.signInTokens }),
    });
  }
}

/**
 * Applies one removal-log entry again (after a database restore), without
 * logging it a second time. The original removal time is kept. "absent":
 * the verdict or case is not in this database (made after the backup).
 * Account entries blank the user's data here; deleting the account itself
 * is up to the caller (scripts/originals.ts), which owns the auth tables.
 */
export async function replayRemoval(entry: RemovalLogEntry): Promise<"applied" | "absent"> {
  const at = new Date(entry.at);
  switch (entry.kind) {
    case "verdict": {
      const meta = await getVerdictMeta(entry.id);
      if (meta && meta.kind !== "legacy") {
        await removeVerdict(meta, entry.reason, at, { log: false });
        return "applied";
      }
      if (!meta && !(await getVerdict(entry.id))) return "absent";
      await operatorRemoveVerdict(entry.id, at, { log: false });
      return "applied";
    }
    case "case_side": {
      const row = await getCase(entry.id);
      if (!row) return "absent";
      const res = await removeCaseSide(row, entry.party, entry.reason, at, { log: false, ignoreBusy: true });
      if (!res.ok) throw new Error(`case ${entry.id} side ${entry.party}: ${res.code}`);
      return "applied";
    }
    case "account":
      await removeUserData(entry.id, at, { log: false });
      return "applied";
  }
}
