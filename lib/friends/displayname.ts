/**
 * The display name shown next to a username, as on Instagram: free text of
 * 1 to 30 characters, optional, the same offensive-word screen as usernames.
 * Pure: no database. Server only.
 */

import { isOffensive } from "./blocklist";

export const DISPLAY_NAME_MAX = 30;

/** Control, format (zero width, direction marks, soft hyphen, BOM), surrogate, private use, line and paragraph separators, and any space but U+0020. */
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]|[^\S ]/u;

export type DisplayNameCheck =
  | { ok: true; value: string | null }
  | { ok: false; code: "display_name_invalid" | "display_name_unavailable" };

/** Null, an empty string or only spaces mean no display name. */
export function checkDisplayName(raw: unknown): DisplayNameCheck {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, code: "display_name_invalid" };
  if (FORBIDDEN.test(raw)) return { ok: false, code: "display_name_invalid" };
  const value = raw.normalize("NFC").replace(/ +/g, " ").replace(/^ | $/g, "");
  if (value === "") return { ok: true, value: null };
  if ([...value].length > DISPLAY_NAME_MAX) return { ok: false, code: "display_name_invalid" };
  // The whole text, each word, and the words run together, so a spaced-out word does not get past.
  const words = value.split(" ");
  if ([value, ...words, words.join("")].some((t) => isOffensive(t))) return { ok: false, code: "display_name_unavailable" };
  return { ok: true, value };
}
