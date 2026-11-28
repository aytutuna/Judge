/**
 * The premium verdict pipeline, without HTTP, auth or credits: anonymize
 * (argument plus clarification answers, plus evidence transcripts when
 * attached), fact-check, premium panel, then the free tier's escalation and
 * crux trial behind deadline gates. The handler wraps it with the
 * entitlement reserve/consume/refund; scripts can call it directly.
 *
 * judgeAnonymized is the part after anonymization, shared with two-sided
 * cases and appeals (lib/cases), which anonymize each account on its own.
 */

import { aggregate } from "../aggregate";
import { aggregateMulti } from "../aggregate-multi";
import type { MultiRunOutput } from "../judge-multi";
import { anonymize } from "../anonymize";
import { screenInput } from "./screen";
import { cantJudgeTexts } from "./outcome-word";
import { evidenceParts, type DocPart } from "../fence";
import { providerFailure, withChildSafety, withUsageMeter, type UsageTotals } from "../claude";
import { loadLocales, t, type Lang } from "../i18n";
import { judgeExtra, type JudgeOptions, type JudgeRun } from "../judge";
import { applyCruxTrial, runCruxTrial, shouldTryCrux } from "../trial";
import type {
  Clarification,
  EvidenceUsed,
  FactCheck,
  JudgeRunOutput,
  CantJudgeReason,
  NameMapping,
  PartyId,
  TypedSide,
  VerdictResult,
} from "../types";
import { partiesFor } from "../multi";
import { withClarifications } from "./context";
import { anonymizeSides } from "./sides";
import { factCheckPart, runFactCheck } from "./factcheck";
import {
  HAIKU_MODEL,
  isHaiku,
  judgePremiumPanel,
  premiumPanel,
  SEAT_RETRY_TIMEOUT_MS,
  type PanelOptions,
} from "./panel";
import type { VerifiedEvidence } from "../evidence";
import { sideEvidenceGroups } from "../evidence/groups";
import { logId } from "@/lib/log-id";

/** Escalation starts only before this much of the request has passed, the
 * crux trial only before the second mark, and (on case, evidence and appeal
 * runs) a refused seat's Haiku rerun only before the third. Worst cases,
 * all inside maxDuration = 300:
 * - plain premium: anonymize 60s + fact-check 40s + judges 120s = 220s, plus
 *   a seat rerun (60s) = 280s; escalation and the trial are then skipped;
 * - with evidence, or a case answer/appeal judged in the same invocation:
 *   anonymize up to 120s + fact-check 40s + judges 120s = 280s; the rerun
 *   gate skips the rerun rather than run past 280s.
 * Callers pass the request's start as `startedAt`, so time spent
 * anonymizing counts. */
export const ESCALATION_CUTOFF_MS = 150_000;
export const TRIAL_CUTOFF_MS = 225_000;
export const SEAT_RETRY_CUTOFF_MS = 280_000 - SEAT_RETRY_TIMEOUT_MS;

export type PremiumInput = {
  argument: string;
  clarifications?: Clarification[];
  lang: Lang;
  /** Verified evidence transcripts (raw). Absent or empty: today's path. */
  evidence?: VerifiedEvidence[];
  /** The images of the other sides: entry 0 is side B, then C and D. */
  otherEvidence?: VerifiedEvidence[][];
  /** Three or four typed sides (VerdictRequest.sides); `argument` is then
   * not read. Absent: today's path. */
  sides?: TypedSide[];
  /** The writer is under 18: the judges get the child-safety prompt, the anonymizer does not. */
  teen?: boolean;
};

/** An already anonymized document to judge (premium argument, two-sided
 * case document, or a case plus appeal context). */
export type JudgeInput = {
  text: string;
  /** Extra judge context placed before the FACT-CHECK block (the EVIDENCE
   * block). The fact-check itself sees `text` only. */
  context: string | null;
  lang: Lang;
  twoSided?: boolean;
  evidence?: boolean;
  /** Appeal note for the judges' system prompt (APPEAL_JUDGE_NOTE). */
  appeal?: string;
  /** Three or four sides: the judges pick among them (lib/judge-multi.ts).
   * Absent: today's two-sided path. */
  parties?: readonly PartyId[];
  /** `text` as the parts it was composed from, so each person's text is
   * fenced on its own in every prompt. Absent: `text` is one block. */
  parts?: readonly DocPart[];
};

export type PremiumStats = {
  factCheck: FactCheck["status"];
  claims: number;
  escalated: boolean;
  trial: boolean;
  ms: number;
};

export type PremiumOutcome =
  | {
      status: "ok";
      /** Final result, tier/fact_check/panel/lang set; ready to store. */
      result: VerdictResult;
      /** The anonymized text that was judged (what gets stored). */
      input: string;
      nameMap: NameMapping[];
      /** True when there is no ruling: the input held no argument, or it was
       * a matter for support, or every judge declined. The result is the
       * can't-judge card and the unit goes back. */
      refused: boolean;
      /** Why, when `refused` (also on result.cant_judge). */
      cantJudge?: CantJudgeReason;
      /** True when the panel has strong (non-Haiku) seats but none of them
       * produced a run: the verdict rests on Haiku alone, so it is shown but
       * not charged. */
      degraded: boolean;
    }
  | { status: "anonymize_failed"; error: string }
  | { status: "failed"; code: "quota" | "unavailable"; error: string };

/** judgeAnonymized's outcome: PremiumOutcome without the anonymize step. */
export type JudgedOutcome =
  | Omit<Extract<PremiumOutcome, { status: "ok" }>, "nameMap">
  | Extract<PremiumOutcome, { status: "failed" }>;

export type PremiumRun = { outcome: PremiumOutcome; usage: UsageTotals; stats: PremiumStats };

/** Integer env setting clamped to [min, max] (same reading as the free route). */
function intEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}

/** The result of an input that cannot be judged. It keeps model_refused,
 * which apps that predate `cant_judge` draw as a refused card; the texts are
 * the refusal's only for a refusal (see cantJudgeTexts). Newer apps read the
 * reason. */
export function cantJudgeResult(lang: Lang, reason: CantJudgeReason, parties?: readonly PartyId[]): VerdictResult {
  const texts = cantJudgeTexts(lang, reason);
  return {
    ...refusedPremiumResult(lang, parties),
    headline: texts.headline,
    crux: texts.crux,
    losing_side_best_point: texts.best,
    cant_judge: reason,
  };
}

/** The free tier's honest output when the model declines to judge. */
export function refusedPremiumResult(lang: Lang, parties?: readonly PartyId[]): VerdictResult {
  const refused: VerdictResult = {
    verdict: "too_close",
    dispute_type: "mixed",
    confidence: 1,
    headline: t(lang, "refused.headline"),
    crux: t(lang, "refused.crux"),
    split_points: null,
    conditional: null,
    argument_map: {
      side_a: [{ claim: t(lang, "refused.claim"), kind: "logic" }],
      side_b: [{ claim: t(lang, "refused.claim"), kind: "logic" }],
      bedrock_a: "—",
      bedrock_b: "—",
    },
    facts_relied_on: [],
    losing_side_best_point: t(lang, "refused.bestPoint"),
    runs: [],
    demo: false,
    model_refused: true,
  };
  if (!parties) return refused;
  return {
    ...refused,
    parties: [...parties],
    winner: null,
    votes: [],
    sides: parties.map((party) => ({ party, claims: [{ claim: t(lang, "refused.claim"), kind: "logic" as const }], bedrock: "—" })),
    others: [],
  };
}

/**
 * Runs the pipeline. Never throws for model failures (they come back as
 * outcomes); an unexpected throw propagates so the caller can refund.
 * `startedAt`/`now` drive the deadline gates (the request's start time).
 */
export async function runPremiumPipeline(
  input: PremiumInput,
  opts: { startedAt?: number; now?: () => number } = {},
): Promise<PremiumRun> {
  const now = opts.now ?? Date.now;
  const startedAt = opts.startedAt ?? now();
  const stats: PremiumStats = { factCheck: "unavailable", claims: 0, escalated: false, trial: false, ms: 0 };
  const { value: outcome, usage } = await withUsageMeter(() => pipeline(input, startedAt, now, stats));
  stats.ms = now() - startedAt;
  return { outcome, usage, stats };
}

async function pipeline(input: PremiumInput, startedAt: number, now: () => number, stats: PremiumStats): Promise<PremiumOutcome> {
  const prepared = await preparePremium(input);
  if (!prepared.ok) return { status: "anonymize_failed", error: prepared.error };
  return withChildSafety(input.teen === true, () => judgePrepared(prepared.prepared, input, startedAt, now, stats));
}

/** A premium submission after anonymization: what the judges may see. */
export type PreparedPremium = {
  anonymized: string;
  nameMap: NameMapping[];
  /** The anonymized EVIDENCE block, or null without evidence. */
  evidenceText: string | null;
  /** Images read per side, side A first. */
  evidenceCounts: number[];
  /** Three or four sides: the judges pick among these. Absent for the usual verdict. */
  parties?: PartyId[];
  /** The sides' document as parts (three or four sides only). */
  parts?: DocPart[];
};

/**
 * The anonymize step on its own (async verdicts run it inside the request,
 * then judge in the background). Fails closed, as on free: names in the
 * argument or the answers must never reach the search engine, the judges
 * or the database. Never throws.
 */
export async function preparePremium(
  { argument, clarifications, lang, evidence, otherEvidence, sides }: Pick<
    PremiumInput,
    "argument" | "clarifications" | "lang" | "evidence" | "otherEvidence" | "sides"
  >,
): Promise<{ ok: true; prepared: PreparedPremium } | { ok: false; error: string }> {
  const argumentText = withClarifications(argument, clarifications, lang);
  try {
    if (sides) {
      const prepared = await anonymizeSides({ sides, clarifications, lang, evidence, otherEvidence });
      return { ok: true, prepared: { ...prepared, parties: partiesFor(sides.length) } };
    }
    const perSide = [evidence ?? [], ...(otherEvidence ?? [])];
    const images = perSide.flat();
    if (images.length > 0) {
      // Loaded only with evidence, so a plain premium request runs exactly
      // as before. One call anonymizes the account and every side's
      // transcripts with one name map; they are split by side afterwards.
      const ev = await import("../evidence");
      const sub = await ev.anonymizeSubmission({ narrator: "Party A", text: argumentText, evidence: images, lang });
      let from = 0;
      const anonymized = perSide.map((items) => sub.evidence.slice(from, (from += items.length)));
      return {
        ok: true,
        prepared: {
          anonymized: sub.text,
          nameMap: sub.nameMap,
          evidenceCounts: anonymized.map((items) => items.length),
          evidenceText: ev.evidenceBlock(sideEvidenceGroups(anonymized)),
        },
      };
    }
    const { text, nameMap } = await anonymize(argumentText);
    return { ok: true, prepared: { anonymized: text, nameMap, evidenceText: null, evidenceCounts: [] } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The judge step after preparePremium (fact-check, panel, escalation, crux
 * trial). Sees only the prepared, anonymized text. */
async function judgePrepared(
  { anonymized, nameMap, evidenceText, evidenceCounts, parties, parts }: PreparedPremium,
  { lang }: Pick<PremiumInput, "lang">,
  startedAt: number,
  now: () => number,
  stats: PremiumStats,
): Promise<PremiumOutcome> {
  const judged = await judgeAnonymized(
    { text: anonymized, context: evidenceText, lang, ...(evidenceText ? { evidence: true } : {}), ...(parties ? { parties } : {}), ...(parts ? { parts } : {}) },
    { startedAt, now, stats },
  );
  if (judged.status !== "ok") return judged;
  if (!evidenceText) return { ...judged, nameMap };
  return {
    ...judged,
    result: {
      ...judged.result,
      evidence_used: parties
        ? Object.fromEntries(parties.map((p, i) => [p, evidenceCounts[i] ?? 0])) as EvidenceUsed
        : { a: evidenceCounts[0] ?? 0, b: evidenceCounts[1] ?? 0 },
    },
    input: `${anonymized}

${evidenceText}`,
    nameMap,
  };
}

/**
 * runPremiumPipeline for an already prepared submission (the async
 * background run). `startedAt` is the request's start, so the deadline
 * gates count the time spent anonymizing; `anonymizeUsage` (metered in the
 * request) is added to the run's usage for its log line.
 */
export async function runPreparedPipeline(
  prepared: PreparedPremium,
  input: Pick<PremiumInput, "lang">,
  opts: { startedAt: number; now?: () => number; anonymizeUsage?: UsageTotals },
): Promise<PremiumRun> {
  const now = opts.now ?? Date.now;
  const stats: PremiumStats = { factCheck: "unavailable", claims: 0, escalated: false, trial: false, ms: 0 };
  const { value: outcome, usage } = await withUsageMeter(() => judgePrepared(prepared, input, opts.startedAt, now, stats));
  stats.ms = now() - opts.startedAt;
  return { outcome, usage: opts.anonymizeUsage ? mergeUsage(opts.anonymizeUsage, usage) : usage, stats };
}

/** Two usage totals added up (per model too). */
export function mergeUsage(a: UsageTotals, b: UsageTotals): UsageTotals {
  const byModel: UsageTotals["byModel"] = {};
  for (const src of [a.byModel, b.byModel]) {
    for (const [model, m] of Object.entries(src)) {
      const into = (byModel[model] ??= { calls: 0, input: 0, output: 0, searches: 0, cacheRead: 0, cacheWrite: 0 });
      into.calls += m.calls;
      into.input += m.input;
      into.output += m.output;
      into.searches += m.searches;
      into.cacheRead += m.cacheRead;
      into.cacheWrite += m.cacheWrite;
    }
  }
  return {
    calls: a.calls + b.calls,
    input: a.input + b.input,
    output: a.output + b.output,
    searches: a.searches + b.searches,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    byModel,
  };
}

/**
 * Judges an anonymized document: fact-check (on `text` only), the premium
 * panel with [context, FACT-CHECK] as context, then escalation and the crux
 * trial behind the deadline gates measured from `startedAt`. Never throws
 * for model failures. `input` in the outcome is `text`.
 */
export async function judgeAnonymized(
  input: JudgeInput,
  opts: { startedAt?: number; now?: () => number; stats?: PremiumStats } = {},
): Promise<JudgedOutcome> {
  const { text, lang } = input;
  await loadLocales();
  const now = opts.now ?? Date.now;
  const startedAt = opts.startedAt ?? now();
  const stats = opts.stats ?? { factCheck: "unavailable", claims: 0, escalated: false, trial: false, ms: 0 };

  const many = input.parties && input.parties.length > 2 ? input.parties : undefined;

  // Nothing to judge, or a matter for support: no fact-check, no judges, and
  // the unit goes back with the can't-judge card. The screen reads what the
  // judges read. An appeal was already judged as an argument, so only the
  // support check applies to it.
  const evidence = input.context ? evidenceParts(input.context) : [];
  const found = await screenInput(text, { context: evidence.length ? evidence : null, parts: input.parts });
  const cant = input.appeal && found === "not_argument" ? null : found;
  if (cant) {
    return {
      status: "ok",
      result: { ...cantJudgeResult(lang, cant, many), tier: "premium", lang, panel: { models: [] } },
      input: text,
      refused: true,
      cantJudge: cant,
      degraded: false,
    };
  }

  const factCheck = input.parts
    ? await runFactCheck(text, lang, many?.length ?? 2, input.parts)
    : many
      ? await runFactCheck(text, lang, many.length)
      : await runFactCheck(text, lang);
  stats.factCheck = factCheck.status;
  stats.claims = factCheck.claims.length;
  const factPart = factCheckPart(factCheck);
  // The evidence of each side and the fact-check are fenced apart: a transcript cannot pass for the fact-check.
  const context: DocPart[] | null = evidence.length || factPart ? [...evidence, ...(factPart ? [factPart] : [])] : null;

  // Case options are only passed when set, so a plain premium run calls the
  // panel and the extra judges exactly as before.
  const caseOpts: PanelOptions = {
    ...(input.twoSided ? { twoSided: true } : {}),
    ...(input.evidence ? { evidence: true } : {}),
    ...(input.appeal ? { appeal: input.appeal } : {}),
    ...(many ? { parties: many } : {}),
    ...(input.parts ? { parts: input.parts } : {}),
  };
  const hasCaseOpts = Object.keys(caseOpts).length > 0;

  // The rerun gate only rides along with case options: a plain premium run
  // (anonymize 60s) always fits and keeps exactly its old call.
  const panel = hasCaseOpts
    ? await judgePremiumPanel(text, lang, context, premiumPanel(), caseOpts, {
        allowRetry: () => now() - startedAt < SEAT_RETRY_CUTOFF_MS,
      })
    : await judgePremiumPanel(text, lang, context);
  const ok = panel.runs.filter((r) => r.ok).map((r) => r.data as JudgeRunOutput);
  const combine = (runs: JudgeRunOutput[]): VerdictResult =>
    many ? aggregateMulti(runs as unknown as MultiRunOutput[], many) : aggregate(runs);
  const premiumFields = { tier: "premium" as const, fact_check: factCheck, lang };

  if (ok.length === 0) {
    if (panel.runs.every((r) => !r.ok && r.blocked)) {
      return {
        status: "ok",
        result: { ...cantJudgeResult(lang, "refused", many), ...premiumFields, panel: { models: [] } },
        input: text,
        refused: true,
        cantJudge: "refused",
        degraded: false,
      };
    }
    const firstError = panel.runs.find((r) => !r.ok);
    const detail = firstError && !firstError.ok ? firstError.error : "?";
    const failure = providerFailure(detail);
    const quota = failure === "provider_rate" || failure === "provider_credit";
    return { status: "failed", code: quota ? "quota" : "unavailable", error: detail };
  }

  // Read before escalation, which only ever adds Haiku runs.
  const degraded = premiumPanel().some((s) => !isHaiku(s.model)) && panel.models.every(isHaiku);
  let result = combine(ok);
  let models = panel.models;

  const extra = intEnv("JUDGE_EXTRA_RUNS", 2, 0, 4);
  if (
    extra > 0 &&
    result.confidence <= intEnv("JUDGE_ESCALATE_AT", 2, 0, 5) &&
    now() - startedAt < ESCALATION_CUTOFF_MS
  ) {
    const extraOpts: Pick<JudgeOptions, "context" | "premium" | "twoSided" | "evidence" | "appeal" | "parties" | "parts"> = {
      premium: true,
      ...(context ? { context } : {}),
      ...caseOpts,
    };
    const more = await judgeExtra(extra, text, lang, extraOpts).catch((): JudgeRun[] => []);
    const moreOk = more.filter((r) => r.ok).map((r) => r.data as JudgeRunOutput);
    if (moreOk.length > 0) {
      result = { ...combine([...ok, ...moreOk]), escalated: true };
      models = [...models, ...moreOk.map(() => HAIKU_MODEL)];
      stats.escalated = true;
    }
  }

  if (process.env.CRUX_TRIAL !== "0" && shouldTryCrux(result) && now() - startedAt < TRIAL_CUTOFF_MS) {
    // The attacker and adjudicator see the same evidence the judges saw.
    const trial = await runCruxTrial(text, result, lang, { context, ...(input.parts ? { parts: input.parts } : {}) });
    if (trial) {
      result = applyCruxTrial(result, trial);
      stats.trial = true;
    }
  }

  return {
    status: "ok",
    result: { ...result, ...premiumFields, panel: { models } },
    input: text,
    refused: false,
    degraded,
  };
}

/** One log line per premium verdict: outcome, steps and usage counts, never
 * content. */
export function premiumLogLine(
  id: string | null,
  outcome: string,
  run: Pick<PremiumRun, "usage" | "stats">,
): string {
  const { usage, stats } = run;
  const byModel = Object.entries(usage.byModel)
    .map(([model, m]) => `${model}:${m.calls}x/${m.input}in/${m.output}out/${m.cacheRead}cr/${m.cacheWrite}cw`)
    .join(",");
  return [
    "[premium] verdict",
    `id=${id ? logId(id) : "-"}`,
    `outcome=${outcome}`,
    `fact_check=${stats.factCheck}`,
    `claims=${stats.claims}`,
    `escalated=${stats.escalated ? 1 : 0}`,
    `trial=${stats.trial ? 1 : 0}`,
    `ms=${stats.ms}`,
    `calls=${usage.calls}`,
    `in=${usage.input}`,
    `out=${usage.output}`,
    `total=${usage.input + usage.output + usage.cacheRead + usage.cacheWrite}`,
    `searches=${usage.searches}`,
    `cache_read=${usage.cacheRead}`,
    `cache_write=${usage.cacheWrite}`,
    `models=${byModel || "-"}`,
  ].join(" ");
}
