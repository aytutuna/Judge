/**
 * What a Friends username may not contain. The `obscenity` package covers
 * English (leetspeak and repeated letters included); the lists below add
 * transliterated profanity in a few Latin-script languages, slurs, and
 * self-harm and extremist terms. Everything else rests on Report and the
 * operator rename, so nothing here is a promise of screening in every language.
 * Pure: no database. Server only.
 */

import { englishDataset, englishRecommendedTransformers, RegExpMatcher } from "obscenity";

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g" };

/** Lower case, digits read as the letters they stand for, no underscores. */
function foldDigits(name: string, one = "i"): string {
  return name
    .toLowerCase()
    .replace(/1/g, one)
    .replace(/[0-9]/g, (d) => LEET[d] ?? d)
    .replace(/_/g, "");
}

/** The digit fold with l also read as i. */
export function fold(name: string): string {
  return foldDigits(name).replace(/l/g, "i");
}

/** The fold with repeated letters collapsed. */
export function skeleton(name: string): string {
  return fold(name).replace(/(.)\1+/g, "$1");
}

/** A whole-token term also matches its letters repeated: "ass" hits "asss" but not "as". */
const stretchyWhole = (term: string) => new RegExp(`^${[...foldDigits(term)].map((c) => `${c}+`).join("")}$`);

/** A strong term matches however its letters are doubled, so a missing or extra one does not get past it. */
const loose = (term: string) => new RegExp([...skeleton(term)].map((c) => `${c}+`).join(""));

// These keep their double letter: with it collapsed they hit given names such as
// Nigar, Nigam and Manigandan.
const DOUBLED = new Set(["nigger", "nigga", "faggot"]);
const doubled = (term: string) =>
  new RegExp((fold(term).match(/(.)\1*/g) ?? []).map((run) => `${run[0]}{${run.length},}`).join(""));

/** Whole-token words are too short or too common inside other words to match as a substring. */
const TOKEN_TERMS = [
  "gay", "fag", "dick", "cock", "piss", "ass", "anal", "rape", "nazi", "kkk", "kike", "spic", "chink", "tit", "tits",
  "cum", "sex", "porn", "penis", "vagina", "kys", "nsfw", "isis", "pedo", "tranny", "coon", "milf", "dyke",
  "amk", "ibne", "kut", "hoer", "puta", "puto", "pute", "cono", "cazzo", "troia", "viado",
].map(stretchyWhole);

/** Long enough to be safe as a substring of the skeleton. */
const STRONG_TERMS = [
  "fuck", "shit", "cunt", "bitch", "whore", "slut", "nigger", "nigga", "faggot", "retard", "rapist", "pedophile",
  "paedophile", "hitler", "killyourself", "whitepower", "genocide", "beheading", "orospu", "siktir", "sikerim",
  "yarrak", "pezevenk", "gotveren", "scheisse", "arschloch", "wichser", "fotze", "hurensohn", "mierda", "cabron",
  "pendejo", "putain", "merde", "salope", "connard", "encule", "caralho", "buceta", "stronzo", "vaffanculo", "kanker",
].map((term) => (DOUBLED.has(term) ? doubled(term) : loose(term)));

/** Innocent words that contain a bad one; taken out before any check. */
const INNOCENT = [
  "scunthorpe", "assassin", "classic", "cocktail", "analysis", "penistone", "essex", "shiitake", "shitake",
  "therapist", "snigger", "sniggering", "nigeria", "niger",
];
const INNOCENT_RE = new RegExp(INNOCENT.join("|"), "g");
const INNOCENT_FOLDS = INNOCENT.map(fold);

const matcher = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });

function tokensOf(name: string): string[] {
  const lower = name.toLowerCase();
  const pieces = [...lower.split("_"), ...lower.split(/_+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/)];
  // A 1 can stand for an i or an l, so each piece is tried both ways.
  return [...new Set([lower, ...pieces].flatMap((p) => [foldDigits(p), foldDigits(p, "l")]))].filter(Boolean);
}

/** True when the (already shape-checked) name should be refused as offensive. */
export function isOffensive(name: string): boolean {
  if (name.includes("1488")) return true;
  const masked = name.toLowerCase().replace(INNOCENT_RE, " ");
  if (matcher.hasMatch(masked.replace(/_/g, " ")) || matcher.hasMatch(masked.replace(/_/g, ""))) return true;
  if (tokensOf(name).some((t) => TOKEN_TERMS.some((re) => re.test(t)))) return true;
  let flat = fold(name);
  for (const word of INNOCENT_FOLDS) flat = flat.replaceAll(word, "");
  return STRONG_TERMS.some((re) => re.test(flat));
}
