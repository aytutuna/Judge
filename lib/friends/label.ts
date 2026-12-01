/**
 * "Name (@username)", or "@username" when there is no display name. The
 * strings that show a person carry the slots as "{name} (@{username})" and
 * have a "<key>NoName" sibling written for the missing name, so no
 * language has to be pattern-matched: friends.code.preview, friends.link.signInFirst
 * and the friend email intros.
 */

import { t, type Key, type Lang } from "@/lib/i18n";

export function friendText(lang: Lang, key: Key, who: { displayName: string | null; username: string }): string {
  const text = who.displayName ? t(lang, key) : t(lang, `${key}NoName` as Key);
  return text.replace(/\{(name|username)\}/g, (_, k: string) => (k === "name" ? (who.displayName ?? "") : who.username));
}
