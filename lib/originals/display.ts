/**
 * Display names for share pages and the owner's views, decrypted on the
 * server. Public names come only from the stored display names (never from
 * a raw name map). A display name that cannot be decrypted shows the label;
 * a failed read of the ownership or case row throws (callers answer
 * "unavailable", never the verdict). Server only.
 */

import type { PartyLetter as CaseParty } from "@/lib/case-types";
import { cache } from "react";
import { caseHasTeen, verdictHasTeen } from "@/lib/age";
import { getCase, type CaseRow } from "@/lib/cases/db";
import { getVerdict, type StoredVerdict } from "@/lib/db";
import { EMPTY_DISPLAY, normalizeDisplay, type DisplayNames, type DisplayState } from "@/lib/originals-types";
import { aad, openOrNull } from "./crypto";
import { getVerdictMeta, type VerdictMeta } from "./db";
import { onBlockedAccount, roundRoot } from "./removed";

/** A one-sided verdict's display names as stored (ignores the switch). */
export function openVerdictDisplay(meta: VerdictMeta): DisplayNames {
  const raw = openOrNull(meta.displaySealed, aad.verdictDisplay(meta.verdictId), `verdict:${meta.verdictId}:display`);
  return raw ? normalizeDisplay(raw) : { ...EMPTY_DISPLAY, others: {} };
}

/** One case party's display name, or null. */
export function openCaseDisplayName(
  row: Pick<CaseRow, "id" | "displayASealed" | "displayBSealed" | "displayCSealed" | "displayDSealed">,
  party: CaseParty,
): string | null {
  const sealed = { a: row.displayASealed, b: row.displayBSealed, c: row.displayCSealed, d: row.displayDSealed }[party];
  const raw = openOrNull<{ name?: unknown }>(sealed, aad.caseDisplay(row.id, party), `case:${row.id}:display:${party}`);
  return raw && typeof raw.name === "string" && raw.name.trim() ? raw.name : null;
}

/** The case's display state as its parties see it. */
export function caseDisplayState(row: CaseRow): DisplayState {
  return {
    namesVisible: row.namesVisible,
    a: openCaseDisplayName(row, "a"),
    b: openCaseDisplayName(row, "b"),
    ...(row.sides > 2 ? { c: openCaseDisplayName(row, "c"), ...(row.sides > 3 ? { d: openCaseDisplayName(row, "d") } : {}) } : {}),
    others: {},
  };
}

export type PublicVerdict = {
  stored: StoredVerdict;
  meta: VerdictMeta | null;
  /** Null: show the labels (no meta, names off, nothing stored, or unreadable). */
  display: DisplayNames | null;
  removed: boolean;
};

function hasAny(d: DisplayNames): boolean {
  return Boolean(d.a || d.b || d.c || d.d || Object.keys(d.others).length > 0);
}

async function loadPublicVerdict(id: string): Promise<PublicVerdict | null> {
  const stored = await getVerdict(id);
  if (!stored) return null;
  let meta: VerdictMeta | null = null;
  try {
    meta = await getVerdictMeta(id);
  } catch (e) {
    // Fails closed: without the ownership row nothing says whether the
    // verdict was removed, so callers answer "unavailable" rather than
    // render it. Only a database without the originals tables yet reads
    // as "no meta" (labels, not removed), like removed.ts.
    const message = e instanceof Error ? e.message : String(e);
    if (!/no such (table|column)/i.test(message)) throw e;
  }
  // The page of an account with a final block answers as removed, ahead of the deletion.
  const gone = await onBlockedAccount(id);
  const root = await roundRoot(id);
  if (root) {
    // A round's verdict shows what the writer set on the first one: its
    // names (or none) and its removal, whatever the round's own row says.
    const first = await loadPublicVerdict(root);
    const removed = Boolean(meta?.removedAt || first?.removed || gone);
    return { stored, meta, display: removed ? null : (first?.display ?? null), removed };
  }
  if (!meta) return { stored, meta: null, display: null, removed: gone };
  if (meta.kind === "case" && meta.caseId) {
    const row = await getCase(meta.caseId);
    const removed = Boolean(meta.removedAt || row?.removedAt || gone);
    // Real names never show while anyone on the case is under 18.
    if (!row || removed || !row.namesVisible || (await caseHasTeen(row.id))) return { stored, meta, display: null, removed };
    const display: DisplayNames = {
      a: openCaseDisplayName(row, "a"),
      b: openCaseDisplayName(row, "b"),
      ...(row.sides > 2 ? { c: openCaseDisplayName(row, "c"), ...(row.sides > 3 ? { d: openCaseDisplayName(row, "d") } : {}) } : {}),
      others: {},
    };
    return { stored, meta, display: hasAny(display) ? display : null, removed: false };
  }
  if (meta.removedAt || gone) return { stored, meta, display: null, removed: true };
  if (!meta.namesVisible || !meta.displaySealed || (await verdictHasTeen(meta.verdictId))) return { stored, meta, display: null, removed: false };
  const display = openVerdictDisplay(meta);
  return { stored, meta, display: hasAny(display) ? display : null, removed: false };
}

/** One read per request (shared by metadata and the page). */
export const getPublicVerdict = cache(loadPublicVerdict);
