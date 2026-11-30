import { premiumEnabled } from "./auth";
import { pushTextsComplete, type PushTexts } from "./push/texts";

type Env = Record<string, string | undefined>;

/** Two-sided cases: on unless CASES_ENABLED=0, and only with Premium. */
export function casesEnabled(env: Env = process.env): boolean {
  return env.CASES_ENABLED?.trim() !== "0" && premiumEnabled(env);
}

/** Screenshot evidence: on unless EVIDENCE_ENABLED=0, and only with Premium. */
export function evidenceEnabled(env: Env = process.env): boolean {
  return env.EVIDENCE_ENABLED?.trim() !== "0" && premiumEnabled(env);
}

/** Store purchases are live: PURCHASES_ENABLED=1 (off by default). Reported as
 * `pricing.purchasesEnabled` by GET /api/v1/config. */
export function purchasesEnabled(env: Env = process.env): boolean {
  return env.PURCHASES_ENABLED?.trim() === "1";
}

/** Usage events: on unless ANALYTICS_ENABLED=0. Reported as
 * `features.analytics` so the apps stop sending; the server stops storing. */
export function analyticsEnabled(env: Env = process.env): boolean {
  return env.ANALYTICS_ENABLED?.trim() !== "0";
}

/** Push is on: PUSH_ENABLED=1 and the texts exist in every shipped language.
 * Reported as `features.push` so the apps hide the notification settings
 * and never ask for permission before then. */
export function pushEnabled(env: Env = process.env, texts?: PushTexts): boolean {
  return env.PUSH_ENABLED?.trim() === "1" && pushTextsComplete(texts);
}
