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

/** Lower case, digits read as the letters they stand for, l read as i, no underscores. */
export function fold(name: string): string {
  return name
    .toLowerCase()
    .replace(/[0-9]/g, (d) => LEET[d] ?? d)
    .replace(/l/g, "i")
    .replace(/_/g, "");
}

/** The fold with repeated letters collapsed. */
export function skeleton(name: string): string {
  return fold(name).replace(/(.)+/g, "$1");
}

/** A term that also matches the same letters repeated: "ass" hits "asss" but not "as". */
const stretchy = (term: string) => new RegExp([...fold(term)].map((c) => `${c}+`).join(""));
const stretchyWhole = (term: string) => new RegExp(`^${stretchy(term).source}$`);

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
].map(stretchy);

/** Innocent words that contain a bad one; taken out before any check. */
const INNOCENT = [
  "scunthorpe", "assassin", "classic", "cocktail", "analysis", "penistone", "essex", "shiitake", "shitake",
  "therapist", "snigger", "sniggering",
];
const INNOCENT_RE = new RegExp(INNOCENT.join("|"), "g");
const INNOCENT_FOLDS = INNOCENT.map(fold);

const matcher = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });

function tokensOf(name: string): string[] {
  const lower = name.toLowerCase();
  const pieces = [...lower.split("_"), ...lower.split(/_+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/)];
  return [...new Set([fold(lower), ...pieces.map(fold)])].filter(Boolean);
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
