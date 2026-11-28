import type { CantJudgeReason } from "../types";

/** The log word for a judged outcome. */
export function outcomeWord(o: { refused: boolean; degraded: boolean; cantJudge?: CantJudgeReason }): string {
  if (o.refused) return o.cantJudge ? `cant_judge_${o.cantJudge}` : "refused";
  return o.degraded ? "degraded" : "ok";
}
