import { ENABLED } from "../lib/langs";
import { PUSH_TEXT_KEYS, PUSH_TEXTS } from "../lib/push/texts";

/** Turns push on for a test: the flag, and a throwaway text in every shipped language. */
export function enablePush(): void {
  process.env.PUSH_ENABLED = "1";
  for (const key of PUSH_TEXT_KEYS) PUSH_TEXTS[key] = Object.fromEntries(ENABLED.map((lang) => [lang, `${key} ${lang}`]));
}

export function disablePush(): void {
  delete process.env.PUSH_ENABLED;
}
