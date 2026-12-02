/**
 * The display name shown next to a username, as on Instagram: free text of
 * 1 to 30 characters, optional, the same offensive-word screen as usernames.
 * Pure: no database. Server only.
 */

import { isOffensive } from "./blocklist";
import { isReservedWord } from "./username";

export const DISPLAY_NAME_MAX = 30;

/** Control, format (zero width, direction marks, soft hyphen, BOM), surrogate, private use, unassigned, line and paragraph separators, and any space but U+0020. */
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]|[^\S ]/u;
/** Letters and marks that draw nothing: Hangul fillers, Braille blank, the combining grapheme joiner, Khmer inherent vowels. */
const BLANK = /[͏ᅟᅠ឴឵⠀ㅤﾠ]/u;
/** A joiner (ZWNJ, ZWJ) that sits between letters or emoji, as Persian and emoji sequences need. */
const JOINER = /(?<=[\p{L}\p{M}\p{Extended_Pictographic}])[‌‍](?=[\p{L}\p{Extended_Pictographic}])/gu;
const MARK_RUN = /\p{M}{5,}/u;
const SOMETHING_SHOWN = /[^\p{M}\p{Z}\p{C}]/u;
/** Links, handles and phone numbers: a name is not a channel to write to someone. */
const CONTACT = /@|:\/\/|[\p{L}\p{N}]\.\p{L}{2,}|\d{7,}/u;

export type DisplayNameCheck =
  | { ok: true; value: string | null }
  | { ok: false; code: "display_name_invalid" | "display_name_unavailable" };

const invalid = { ok: false, code: "display_name_invalid" } as const;
const unavailable = { ok: false, code: "display_name_unavailable" } as const;

/** Null, an empty string or only spaces mean no display name. */
export function checkDisplayName(raw: unknown): DisplayNameCheck {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return invalid;
  if (FORBIDDEN.test(raw.replace(JOINER, "")) || BLANK.test(raw) || MARK_RUN.test(raw)) return invalid;
  const value = raw.normalize("NFC").replace(/ +/g, " ").replace(/^ | $/g, "");
  if (value === "") return { ok: true, value: null };
  if (!SOMETHING_SHOWN.test(value) || [...value].length > DISPLAY_NAME_MAX) return invalid;
  if (CONTACT.test(value.replace(/(?<=\d)[\s().+-]+(?=\d)/g, ""))) return invalid;
  // Accents, dots and other punctuation do not hide a word: the text is also screened as plain letters and digits, word by word and run together.
  const plain = value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const words = plain.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const joined = words.join("");
  if ([value, plain, ...words, joined, ...value.split(" ")].some((t) => isOffensive(t))) return unavailable;
  if (words.some((w) => isReservedWord(w, false)) || isReservedWord(joined, true)) return unavailable;
  return { ok: true, value };
}
