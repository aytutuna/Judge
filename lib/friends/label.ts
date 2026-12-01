/**
 * "Name (@username)", or "@username" when there is no display name. The
 * strings that show a person (friends.code.preview, the friend emails, the
 * signed-out link page) carry the slots as "{name} (@{username})".
 */

import { t, type Key, type Lang } from "@/lib/i18n";

const WHO = /\{name\}\s*[(（]@\{username\}[)）]/g;

export function friendText(lang: Lang, key: Key, who: { displayName: string | null; username: string }): string {
  const text = t(lang, key);
  const shown = who.displayName ? text : text.replace(WHO, "@{username}");
  return shown.split("{name}").join(who.displayName ?? "").split("{username}").join(who.username);
}
