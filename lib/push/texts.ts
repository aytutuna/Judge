/**
 * The words on a push, by key and language. The map starts empty on purpose:
 * the texts are added, in every shipped language, in the change that turns
 * push on. Lookup is loose, so a missing text drops the push (`no_text`)
 * instead of sending a blank or an English stand-in. Server only.
 */

import { ENABLED, type Lang } from "@/lib/langs";

export const PUSH_TEXT_KEYS = [
  "push.answered.title",
  "push.answered.body",
  "push.verdict.title",
  "push.verdict.body",
  "push.friendRequest.title",
  "push.friendRequest.body",
  "push.friendCase.title",
  "push.friendCase.body",
] as const;

export type PushTextKey = (typeof PUSH_TEXT_KEYS)[number];
export type PushTexts = Partial<Record<string, Partial<Record<string, string>>>>;

export const PUSH_TEXTS: PushTexts = {};

export function pushText(key: PushTextKey, lang: string, texts: PushTexts = PUSH_TEXTS): string | undefined {
  const text = texts[key]?.[lang];
  return text && text.trim() !== "" ? text : undefined;
}

/** Every key has a text in every shipped language. */
export function pushTextsComplete(texts: PushTexts = PUSH_TEXTS, langs: readonly Lang[] = ENABLED): boolean {
  return PUSH_TEXT_KEYS.every((key) => langs.every((lang) => pushText(key, lang, texts) !== undefined));
}
