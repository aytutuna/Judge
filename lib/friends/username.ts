/**
 * Friends usernames: the shape rules, the reserved words and the lookalike
 * key a name is unique by. The key's algorithm is frozen per version: a
 * change ships as a new KEY_VERSION with a migration that recomputes every
 * stored key, never as an edit here. Pure: no database. Server only.
 */

import { isOffensive, skeleton } from "./blocklist";

export const KEY_VERSION = 1;

const SHAPE = /^[a-z][a-z0-9_]{2,19}$/;
const ASCII_NAME = /^[A-Za-z0-9_]+$/;

/** Words that make a name look like it comes from us, even inside a longer name. */
const RESERVED_WITHIN = ["judge", "okjudge", "admin", "support", "moderator", "official"].map(skeleton);

const RESERVED_EXACT = ["staff", "system", "anonymous", "deleted", "unknown", "null", "undefined"];

/** Typed in any case, folded to lower case. Null when it is not plain ASCII letters, digits and underscores. */
export function foldUsername(raw: string): string | null {
  return ASCII_NAME.test(raw) ? raw.toLowerCase() : null;
}

/** The format rules on an already folded name. */
export function hasValidShape(name: string): boolean {
  if (!SHAPE.test(name) || name.includes("__") || name.endsWith("_")) return false;
  return (name.match(/[a-z]/g) ?? []).length >= 2;
}

/** The key a name is unique by: lower case, no underscores, 0 as o, 1 and i as l, 5 as s, repeated letters collapsed. */
export function lookalikeKey(name: string, version = KEY_VERSION): string {
  if (version !== 1) throw new Error(`unknown username key version ${version}`);
  return name
    .toLowerCase()
    .replace(/_/g, "")
    .replace(/[01i5]/g, (c) => (c === "0" ? "o" : c === "5" ? "s" : "l"))
    .replace(/(.)\1+/g, "$1");
}

function reserved(name: string): boolean {
  const plain = name.replace(/_/g, "");
  if (/^(party|side)[a-d]$/.test(plain) || /^user\d*$/.test(plain)) return true;
  const key = lookalikeKey(name);
  if (RESERVED_EXACT.some((w) => lookalikeKey(w) === key)) return true;
  const flat = skeleton(name);
  return RESERVED_WITHIN.some((w) => flat.includes(w));
}

/**
 * For display names: whether a word, or the words of a name run together,
 * poses as us or as a party label. Whole words only, so a real name that
 * merely contains one (Padmini) is fine.
 */
export function isReservedWord(word: string, whole: boolean): boolean {
  const flat = skeleton(word);
  if (RESERVED_WITHIN.some((w) => flat === w)) return true;
  if (!whole) return false;
  if (/^(party|side)[a-d]$/.test(word) || /^user\d*$/.test(word)) return true;
  return RESERVED_EXACT.some((w) => lookalikeKey(w) === lookalikeKey(word));
}

export type UsernameCheck =
  | { ok: true; name: string; key: string }
  | { ok: false; code: "username_invalid" | "username_unavailable" };

/** Everything a name must pass before the database is asked whether it is free. */
export function checkUsername(raw: string): UsernameCheck {
  const name = foldUsername(raw);
  if (name === null || !hasValidShape(name)) return { ok: false, code: "username_invalid" };
  if (reserved(name) || isOffensive(name)) return { ok: false, code: "username_unavailable" };
  return { ok: true, name, key: lookalikeKey(name) };
}
