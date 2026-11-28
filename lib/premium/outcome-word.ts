import { t, type Lang } from "../i18n";
import type { CantJudgeReason } from "../types";

/** The log word for a judged outcome. */
export function outcomeWord(o: { refused: boolean; degraded: boolean; cantJudge?: CantJudgeReason }): string {
  if (o.refused) return o.cantJudge ? `cant_judge_${o.cantJudge}` : "refused";
  return o.degraded ? "degraded" : "ok";
}

/** The text fields of a can't-judge result, for apps that predate
 * `cant_judge` and for rows that outlive them. Only a refusal says the
 * model's filter stopped it; the other reasons carry no claim about why. */
export function cantJudgeTexts(lang: Lang, reason: CantJudgeReason | undefined) {
  if (!reason || reason === "refused") {
    return { headline: t(lang, "refused.headline"), crux: t(lang, "refused.crux"), best: t(lang, "refused.bestPoint") };
  }
  return { headline: reason === "not_argument" ? t(lang, "error.too_short") : "", crux: "", best: "" };
}
