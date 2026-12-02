"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useEvidence } from "@/components/case/EvidencePicker";
import { ClarifyStep, buildClarifications, type ClarifyQuestion } from "@/components/ClarifyStep";
import { Balance } from "@/components/home/Balance";
import { Toast, useToast } from "@/components/Toast";
import { HomeForm } from "@/components/home/HomeForm";
import { JudgingScreen, type JudgedSide } from "@/components/JudgingScreen";
import { ENDING_MAX_MS } from "@/components/court/story";
import { AppShell } from "@/components/shell/AppShell";
import { refreshHistory, useHistory } from "@/components/shell/useHistory";
import styles from "@/components/home/page.module.css";
import { apiFetch, apiFetchAgreed } from "@/lib/api-fetch";
import { MAX_EVIDENCE_PER_SIDE, type CreateCaseResponse } from "@/lib/case-types";
import { saveCaseNames } from "@/lib/case-names-store";
import { verdictLang } from "@/lib/content-lang";
import { personalizeResult } from "@/lib/names";
import { firstNameOf } from "@/lib/originals-types";
import { ownerTokenIds } from "@/lib/owner-store";
import { track, trackApiError } from "@/lib/analytics/client";
import { clearDraft, draftTheirsOpen, registerDraftSource, saveDraftForSignIn, takeDraft } from "@/lib/draft";
import { startHistory } from "@/lib/history-store";
import { nextExample, loadSeen, saveSeen } from "@/lib/example-pick";
import { loadExamples } from "@/lib/examples";
import { apiErrorMessage, t } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import { resetScene } from "@/lib/scene-bridge";
import { shareLink } from "@/lib/share-link";
import { markFresh } from "@/lib/fresh-verdict";
import { holdRequest, homeVenue, repickHomeVenue, type HeldRequest } from "@/lib/home-venue";
import { parseVenue, type Venue } from "@/lib/venues";
import { MAX_ARGUMENT, inviteTextOk, joinSides, manySidesOk, type SideInput } from "@/lib/sides";
import type { Clarification, ClarifyResponse, VerdictApiResponse, VerdictResponse } from "@/lib/types";
import { applyEntitlement, refreshViewer, useViewer } from "@/lib/use-viewer";
import { pollVerdict, RESPOND_ASYNC, type VerdictAcceptedResponse } from "@/lib/verdict-poll";

/** A new Idempotency-Key. randomUUID needs a secure context; plain-http
 * hosts fall back to getRandomValues. */
function idempotencyKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Account-side failures: the viewer's entitlement is stale, refetch it. */
const ACCOUNT_STATUSES = new Set([401, 402]);

function errorCodeOf(body: unknown, status: number): string | null {
  const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : undefined;
  if (typeof code === "string") return code;
  return status === 429 ? "rate_limited" : null;
}

/** The phone's rule: only a failure that may pass on its own offers Try again. */
function offersRetry(code: string | null): boolean {
  return code === null || code === "unavailable" || code === "quota";
}

/** While the server answers 409 in_progress (the same request is still being
 * judged, e.g. after a dropped connection), ask again every few seconds
 * until it replays the finished verdict, for at most the route's 300s. */
const IN_PROGRESS_POLL_MS = 4000;
const IN_PROGRESS_WAIT_MS = 300_000;

/** Verdict requests ask for the async flow: the server answers 202 once the
 * text is anonymized and the page polls for the verdict, so a long verdict
 * never hits the proxy's request time limit. */
const ASYNC_HEADERS = { Prefer: RESPOND_ASYNC } as const;

/** Waits `ms`, or less when the tab is shown again or the network comes
 * back: background tabs throttle timers, and a returning visitor should
 * not wait out a stretched delay. */
function wakefulSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", done);
      resolve();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") done();
    };
    const timer = setTimeout(done, ms);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", done);
  });
}

/** What a verdict request judges, fixed when it is submitted. `evidence`
 * holds signed screenshot tokens; the sides are what the judging screen
 * shows. */
type PremiumInput = {
  argument: string;
  evidence: string[];
  /** Tokens of the images in sides B to D, in order; empty when none have any. */
  otherEvidence: string[][];
  mine: JudgedSide | null;
  theirs: JudgedSide | null;
  /** Sides C and D. */
  more: JudgedSide[];
};

/** The typed sides A to D as the verdict request takes them. */
function typedSides(input: PremiumInput) {
  return [input.mine, input.theirs, ...input.more].map((s) => ({
    text: s?.text ?? "",
    ...(s?.name.trim() ? { name: s.name.trim() } : {}),
  }));
}

/** Signed-in screenshot uploads (the respondent's page uses its own). */
const EVIDENCE_ENDPOINT = "/api/v1/evidence";

/** "clarify": the questions replace the form; "judging": the judging screen. */
type Phase = "form" | "clarify" | "judging";

export default function Home() {
  const lang = useLang();
  // Both sides stay in state while a request runs, so a failed one finds
  // the form as it was.
  const [argument, setArgument] = useState("");
  const [otherSide, setOtherSide] = useState("");
  // Their side stays closed until asked for; closed, it is always empty.
  const [theirsOpen, setTheirsOpen] = useState(false);
  // Null: the account's first name until they type.
  const [mineName, setMineName] = useState<string | null>(null);
  const [otherName, setOtherName] = useState("");
  // Sides C and D, added under theirs; they exist only while theirs is open.
  const [more, setMore] = useState<SideInput[]>([]);
  const [phase, setPhase] = useState<Phase>("form");
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [response, setResponse] = useState<VerdictResponse | null>(null);
  const judgingResult = useMemo(
    () => (response ? personalizeResult(response.result, response.name_map, verdictLang(response.result)) : null),
    [response],
  );
  const [accepted, setAccepted] = useState(false);
  const viewer = useViewer();
  // Nothing from it is listed here; the hook still settles entries left
  // judging and warms the Verdicts tab.
  useHistory(viewer);
  const [checking, setChecking] = useState(false);
  const [questions, setQuestions] = useState<ClarifyQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const premiumInput = useRef<PremiumInput | null>(null);
  const [judged, setJudged] = useState<PremiumInput | null>(null);
  // One key per exact premium request (input, language, answers): a retry
  // of the same request reuses it, so the server replays or waits instead
  // of charging again. A success or a different request gets a new key.
  // The scene picked for the request is held with it, so a retry keeps it.
  const premiumKey = useRef<HeldRequest | null>(null);
  const [venue, setVenue] = useState<Venue>("court");
  // The court on the form; the case is judged in this place, and a new one is picked after a send.
  const [courtVenue, setCourtVenue] = useState<Venue>(homeVenue);
  // The name the last example wrote, which "New argument" drops but keeps a typed one.
  const exampleName = useRef<string | null>(null);
  // Screenshot evidence and two-sided cases, each only when this deployment
  // offers it (GET /api/v1/config `features`).
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [toast, showToast] = useToast();
  // One picker per side box, A to D: a screenshot belongs to the box it was added in.
  const evidenceA = useEvidence(EVIDENCE_ENDPOINT, MAX_EVIDENCE_PER_SIDE);
  const evidenceB = useEvidence(EVIDENCE_ENDPOINT, MAX_EVIDENCE_PER_SIDE);
  const evidenceC = useEvidence(EVIDENCE_ENDPOINT, MAX_EVIDENCE_PER_SIDE);
  const evidenceD = useEvidence(EVIDENCE_ENDPOINT, MAX_EVIDENCE_PER_SIDE);
  const evidence = [evidenceA, evidenceB, evidenceC, evidenceD];
  // The current argument. "New argument" or leaving the page aborts it:
  // the clarify check is cancelled, while a verdict or case already sent
  // runs to the end so its owner token and history entry are kept, just
  // without touching the screen any more.
  const thread = useRef<AbortController | null>(null);
  const opened = useRef(false);

  const features = viewer.config?.features;
  // Signed out, the form still takes the text: sending it goes to sign-in
  // first and the draft comes back afterwards. Uploads need the account.
  const signedIn = Boolean(viewer.me?.user);
  const entitlement = signedIn ? (viewer.me?.entitlement ?? null) : null;
  const evidenceOffered = features?.evidence === true;
  const evidenceOn = signedIn && evidenceOffered;
  // Signed out, "Send them a link" goes to sign-in first.
  const casesOn = features?.cases === true;
  const holding = checking || creating;
  const open = useEffectEvent(judgingFinished);

  // Belt and braces: if the judging animation has not handed off shortly
  // after the response arrived, open the verdict anyway.
  useEffect(() => {
    if (phase !== "judging" || response === null) return;
    const t = setTimeout(() => open(), ENDING_MAX_MS + 2000);
    return () => clearTimeout(t);
  }, [phase, response]);

  // Leaving the page stops anything still running from touching it.
  useEffect(
    () => () => {
      thread.current?.abort();
    },
    [],
  );

  function threadSignal(): AbortSignal {
    thread.current ??= new AbortController();
    return thread.current.signal;
  }

  // A draft saved on the way to /signin comes back once. localStorage
  // does not exist during server rendering, so it is read after mount.
  useEffect(() => {
    const draft = takeDraft();
    if (!draft) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of browser storage
    setArgument(draft.argument);
    setOtherSide(draft.otherSide ?? "");
    setTheirsOpen(draftTheirsOpen(draft));
    if (draft.mineName !== undefined) setMineName(draft.mineName);
    setOtherName(draft.otherName ?? "");
    setMore(draft.more ?? []);
  }, []);

  // The index has to exist before the first addHistory, or the verdicts
  // this browser wrote before it would never be queued for the Verdicts list.
  useEffect(() => startHistory(ownerTokenIds()), []);

  // What a sign-in link saves: only an unsent argument.
  useEffect(
    () =>
      registerDraftSource(() =>
        phase === "judging"
          ? null
          : {
              argument,
              ...(otherSide ? { otherSide } : {}),
              ...(mineName !== null ? { mineName } : {}),
              ...(otherName ? { otherName } : {}),
              ...(theirsOpen ? { theirsOpen } : {}),
              ...(more.length ? { more } : {}),
            },
      ),
    [argument, otherSide, mineName, otherName, theirsOpen, more, phase],
  );

  const shownMineName = mineName ?? firstNameOf(viewer.me?.user?.name) ?? "";
  const joined = joinSides(lang, { text: argument, name: shownMineName }, { text: otherSide, name: otherName }, more);

  const reading = evidence.some((e) => e.busy);

  // Until /me answers, a click could send a signed-in writer to sign in.
  // If it failed, the server decides (401 when signed out).
  const viewerKnown = viewer.status === "ready" || viewer.status === "error";
  const canSubmit =
    (more.length
      ? manySidesOk([{ text: argument, name: "" }, { text: otherSide, name: "" }, ...more])
      : argument.trim().length + otherSide.trim().length >= 20) &&
    joined.length <= MAX_ARGUMENT &&
    viewerKnown &&
    !holding &&
    !(evidenceOn && reading);

  // A link needs a side worth judging, or none at all (the other person can
  // write theirs first); text with a few words or only images does not count.
  const canInvite =
    (!theirsOpen || (!otherSide.trim() && more.every((s) => !s.text.trim()))) &&
    viewerKnown &&
    !holding &&
    !(evidenceOn && reading) &&
    !evidence.slice(1).some((e) => e.items.length > 0) &&
    inviteTextOk(argument, evidenceA.items.length);

  function signInFirst() {
    saveDraftForSignIn();
    router.push("/signin?next=%2F");
  }

  // The button only renders once /config and /me are in, so this also runs
  // when /me failed; /signin sends a signed-in person back.
  function addContextSignIn() {
    signInFirst();
  }

  /** Nothing left to spend: upgrade, with the text kept for afterwards. */
  function pricingFirst() {
    saveDraftForSignIn();
    router.push("/upgrade");
  }

  /** Back to the form, with why if the request failed. */
  function fail(message: string | null, code: string | null = null) {
    setError(message);
    setErrorCode(message ? code : null);
    setPhase("form");
  }

  /** The verdict has its own page; the account that wrote it sees the
   * writer's view there. */
  function judgingFinished() {
    if (!response || opened.current) return;
    opened.current = true;
    markFresh(response.id);
    repickHomeVenue();
    router.push(`/v/${encodeURIComponent(response.id)}`);
  }

  /**
   * An accepted (202) verdict: poll until it is ready, keeping the judging
   * animation running. Offline spells and server hiccups just keep polling
   * (lib/verdict-poll.ts backs off); a failed verdict shows the usual
   * localized error and returns to the form. The poll is not aborted with
   * the thread: the Verdicts list still needs the outcome.
   */
  async function awaitVerdict(accepted: VerdictAcceptedResponse, signal: AbortSignal): Promise<VerdictResponse | null> {
    const outcome = await pollVerdict(accepted.id, {
      fetch: (url, init) => apiFetch(url, init),
      sleep: wakefulSleep,
      ownerToken: accepted.owner_token ?? null,
      firstDelayMs: accepted.pollAfterMs,
    });
    if (outcome.kind === "ready") {
      const { result, owner } = outcome.body;
      const verdict: VerdictResponse = {
        id: accepted.id,
        result,
        name_map: accepted.name_map,
        ...(accepted.owner_token ? { owner_token: accepted.owner_token } : {}),
        ...(owner ? { originals_stored: owner.originals_stored, display: owner.display } : {}),
        suggested_display_a: accepted.suggested_display_a ?? null,
      };
      void refreshHistory();
      return verdict;
    }
    if (signal.aborted) return null;
    if (outcome.kind === "failed") trackApiError({ code: outcome.code }, outcome.status);
    fail(
      outcome.kind === "failed"
        ? apiErrorMessage(lang, { code: outcome.code }, outcome.status === 200 ? 502 : outcome.status)
        : t(lang, "errorFallback"),
      outcome.kind === "failed" ? errorCodeOf({ code: outcome.code }, outcome.status === 200 ? 502 : outcome.status) : null,
    );
    return null;
  }

  /** Step 1: ask whether key facts are missing. Network trouble or
   * a server error never blocks the verdict: it just goes ahead without
   * questions. Account problems (401/402) and bad input stop on the form. */
  async function submitPremium() {
    track("case_submitted");
    // Judged as submitted: later edits never mix into this request.
    const others = evidence.slice(1, theirsOpen ? 2 + more.length : 1).map((e) => (evidenceOn ? e.tokens : []));
    const otherTokens = others.some((tokens) => tokens.length > 0) ? others : [];
    const input: PremiumInput = {
      argument: joined,
      evidence: evidenceOn ? evidenceA.tokens : [],
      otherEvidence: otherTokens,
      mine: argument.trim() ? { name: shownMineName, text: argument.trim() } : null,
      theirs: otherSide.trim() ? { name: otherName, text: otherSide.trim() } : null,
      more: more.map((s) => ({ name: s.name, text: s.text.trim() })),
    };
    const signal = threadSignal();
    premiumInput.current = input;
    setJudged(input);
    clearDraft();
    setError(null);
    setChecking(true);
    let found: ClarifyQuestion[] = [];
    try {
      const res = await apiFetchAgreed("/api/v1/clarify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ argument: input.argument, lang }),
        signal,
      });
      const json: unknown = await res.json().catch(() => null);
      if (signal.aborted) return;
      if (res.ok) {
        found = ((json as ClarifyResponse | null)?.questions ?? []).slice(0, 2);
      } else if (ACCOUNT_STATUSES.has(res.status) || res.status === 400 || res.status === 403) {
        trackApiError(json, res.status);
        fail(apiErrorMessage(lang, json, res.status), errorCodeOf(json, res.status));
        setChecking(false);
        if (ACCOUNT_STATUSES.has(res.status)) void refreshViewer();
        return;
      }
    } catch {
      // Offline or timed out: judge without questions.
    }
    if (signal.aborted) return;
    setChecking(false);
    if (found.length > 0) {
      setQuestions(found);
      setAnswers({});
      setPhase("clarify");
      return;
    }
    void judgePremium(input, undefined);
  }

  function keyFor(request: string): string {
    premiumKey.current = holdRequest(premiumKey.current, request, courtVenue, idempotencyKey);
    return premiumKey.current.key;
  }

  /** Step 2: the verdict itself. */
  async function judgePremium(input: PremiumInput, clarifications: Clarification[] | undefined) {
    const signal = threadSignal();
    setError(null);
    setResponse(null);
    setAccepted(false);
    opened.current = false;
    setPhase("judging");
    const request = JSON.stringify({
      argument: input.argument,
      lang,
      ...(clarifications ? { clarifications } : {}),
      ...(input.evidence.length ? { evidence: input.evidence } : {}),
      ...(input.otherEvidence.length ? { otherEvidence: input.otherEvidence } : {}),
      ...(input.more.length ? { sides: typedSides(input) } : {}),
    });
    const key = keyFor(request);
    const picked = premiumKey.current?.venue ?? "court";
    setVenue(picked);
    const body = JSON.stringify({ ...JSON.parse(request), venue: picked });
    const waitUntil = Date.now() + IN_PROGRESS_WAIT_MS;
    try {
      for (;;) {
        const res = await apiFetchAgreed("/api/v1/verdict", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": key,
            ...ASYNC_HEADERS,
          },
          body,
        });
        const json: unknown = await res.json().catch(() => null);
        const code = (json as { code?: unknown } | null)?.code;
        if (res.status === 409 && code === "in_progress" && Date.now() < waitUntil) {
          if (signal.aborted) return;
          await new Promise((resolve) => setTimeout(resolve, IN_PROGRESS_POLL_MS));
          continue;
        }
        if (!res.ok || json === null) {
          if (ACCOUNT_STATUSES.has(res.status)) void refreshViewer();
          if (signal.aborted) return;
          trackApiError(json, res.status);
          fail(apiErrorMessage(lang, json, res.status), errorCodeOf(json, res.status));
          return;
        }
        if (res.status === 202) {
          const pending = json as VerdictAcceptedResponse;
          if (pending.entitlement) applyEntitlement(pending.entitlement);
          if (!signal.aborted) setAccepted(true);
          const verdict = await awaitVerdict(pending, signal);
          // A refused or degraded verdict, or a failed one, gave the unit back.
          void refreshViewer();
          if (!verdict) return;
          if (premiumKey.current?.key === key) premiumKey.current = null;
          if (!signal.aborted) setResponse(verdict);
          return;
        }
        if (premiumKey.current?.key === key) premiumKey.current = null;
        const verdict = json as VerdictApiResponse;
        if (verdict.entitlement) applyEntitlement(verdict.entitlement);
        void refreshHistory();
        if (!signal.aborted) setResponse(verdict);
        return;
      }
    } catch {
      if (signal.aborted) return;
      fail(t(lang, "errorFallback"));
    }
  }

  /** Send link: create the case with the owner's side if they wrote one (it
   * holds one premium verdict), keep the returned names in this browser, open
   * the share sheet with the one link and leave the page ready for the next
   * argument. The case is under Links in the menu. No clarifying step: the
   * other side's account fills the gaps. */
  async function createCase() {
    track("case_submitted");
    const tokens = evidenceOn ? evidenceA.tokens : [];
    const text = argument.trim() ? argument : undefined;
    const signal = threadSignal();
    clearDraft();
    setError(null);
    setCreating(true);
    const name = shownMineName.trim();
    const request = JSON.stringify({
      text,
      lang,
      ...(tokens.length ? { evidence: tokens } : {}),
      ...(name ? { displayName: name } : {}),
      ...(theirsOpen ? { sides: 2 + more.length } : {}),
    });
    const key = keyFor(request);
    const body = JSON.stringify({ ...JSON.parse(request), venue: premiumKey.current?.venue });
    try {
      const res = await apiFetchAgreed("/api/v1/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body,
      });
      const json: unknown = await res.json().catch(() => null);
      const created = json as CreateCaseResponse | null;
      if (!res.ok || !created?.case) {
        if (ACCOUNT_STATUSES.has(res.status)) void refreshViewer();
        if (signal.aborted) return;
        trackApiError(json, res.status);
        fail(apiErrorMessage(lang, json, res.status), errorCodeOf(json, res.status));
        setCreating(false);
        return;
      }
      if (premiumKey.current?.key === key) premiumKey.current = null;
      saveCaseNames(created.case.id, "a", created.name_map ?? []);
      if (created.entitlement) applyEntitlement(created.entitlement);
      void refreshHistory();
      if (signal.aborted) return;
      const link = created.case.inviteUrl;
      reset();
      setCourtVenue(repickHomeVenue());
      if (link && (await shareLink(lang, link)) === "copied") showToast(t(lang, "case.invite.copied"));
    } catch {
      if (signal.aborted) return;
      fail(t(lang, "errorFallback"));
      setCreating(false);
    }
  }

  function finishClarify(skip: boolean) {
    const input = premiumInput.current;
    if (!input) return;
    if (!skip) for (const q of questions) if (answers[q.id]?.trim()) track("question_answered");
    void judgePremium(input, buildClarifications(questions, answers, skip));
  }

  function reset() {
    thread.current?.abort();
    thread.current = null;
    premiumInput.current = null;
    resetScene();
    setResponse(null);
    setAccepted(false);
    setError(null);
    setArgument("");
    setOtherSide("");
    setOtherName("");
    setMore([]);
    setTheirsOpen(false);
    if (mineName !== null && mineName === exampleName.current) setMineName(null);
    exampleName.current = null;
    setChecking(false);
    setCreating(false);
    setQuestions([]);
    setAnswers({});
    for (const e of evidence) e.clear();
    setPhase("form");
    window.scrollTo({ top: 0 });
  }

  /** Stops the request and returns to the form with everything kept. */
  function cancelJudging() {
    thread.current?.abort();
    thread.current = null;
    resetScene();
    setResponse(null);
    setAccepted(false);
    setChecking(false);
    setPhase("form");
  }

  const started = useRef(false);
  useEffect(() => {
    if (argument && !started.current) track("case_started");
    started.current = argument !== "";
  }, [argument]);

  function removeTheirs() {
    setOtherSide("");
    setOtherName("");
    setMore([]);
    for (const e of evidence.slice(1)) e.clear();
    setTheirsOpen(false);
    if (mineName !== null && mineName === exampleName.current) setMineName(null);
    exampleName.current = null;
  }

  async function fillExample() {
    const all = await loadExamples(lang);
    const picked = nextExample(Object.keys(all), loadSeen(), Math.random);
    saveSeen(picked.seen);
    const example = all[picked.id];
    exampleName.current = example.aName;
    setMineName(example.aName);
    setArgument(example.a);
    setOtherName(example.bName);
    setOtherSide(example.b);
    setMore([]);
    setTheirsOpen(true);
    setError(null);
  }

  function onSubmit() {
    if (viewer.status === "ready" && !signedIn) signInFirst();
    else if (entitlement?.canUsePremium === false) pricingFirst();
    else void submitPremium();
  }

  function onInvite() {
    if (viewer.status === "ready" && !signedIn) signInFirst();
    else if (entitlement?.canUsePremium === false) pricingFirst();
    else void createCase();
  }

  const progress = checking ? t(lang, "tier.checking") : creating ? t(lang, "case.creating") : null;

  // The first field takes focus whenever the form comes back (a new
  // argument, a failed request, back from the questions).
  const shown = useRef<Phase>("form");
  useEffect(() => {
    if (phase === "form" && shown.current !== "form")
      document.getElementById("argument")?.focus({ preventScroll: true });
    if (phase !== "form") window.scrollTo({ top: 0 });
    shown.current = phase;
  }, [phase]);

  // iOS Safari keeps dvh at full height under the keyboard, so the chat
  // follows the visual viewport where there is one.
  useEffect(() => {
    const vv = window.visualViewport;
    if (phase !== "form" || !vv) return;
    const root = document.documentElement;
    const size = () => {
      root.style.setProperty("--vvh", `${vv.height}px`);
      // What the keyboard covers, so the send row can sit above it.
      root.style.setProperty("--vv-bottom", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    };
    size();
    vv.addEventListener("resize", size);
    vv.addEventListener("scroll", size);
    return () => {
      vv.removeEventListener("resize", size);
      vv.removeEventListener("scroll", size);
      root.style.removeProperty("--vvh");
      root.style.removeProperty("--vv-bottom");
    };
  }, [phase]);

  return (
    // The bar gives way to the judging screen, as the apps' full-screen cover does.
    <AppShell
      lang={lang}
      toggle
      footer={phase !== "judging"}
      bar={phase !== "judging"}
      menu
      compose
      gamify={phase !== "clarify"}
      onHome={phase !== "form" ? reset : undefined}
    >
      <main id="main" tabIndex={-1} className={phase === "form" ? `${styles.main} ${styles.chat}` : styles.main}>
        <div className={`wrap ${styles.column}`}>
          <h1 className="sr-only">{t(lang, "hero.title")}</h1>
          <p className="sr-only" role="status" aria-live="polite">
            {progress}
          </p>
          {phase === "clarify" ? (
            <ClarifyStep
              lang={lang}
              questions={questions}
              answers={answers}
              onAnswer={(id, value) => setAnswers((a) => ({ ...a, [id]: value }))}
              onSubmit={() => finishClarify(false)}
              onSkip={() => finishClarify(true)}
              onBack={() => fail(null)}
            />
          ) : phase === "judging" && judged ? (
            <JudgingScreen
              lang={lang}
              mine={judged.mine}
              theirs={judged.theirs}
              more={judged.more}
              venue={parseVenue(response?.venue) ?? venue}
              accepted={accepted}
              done={response !== null}
              result={judgingResult}
              onFinished={judgingFinished}
              onCancel={cancelJudging}
            />
          ) : (
            <HomeForm
              lang={lang}
              venue={courtVenue}
              mine={argument}
              onMine={setArgument}
              mineName={shownMineName}
              onMineName={setMineName}
              theirs={otherSide}
              onTheirs={setOtherSide}
              theirName={otherName}
              onTheirName={setOtherName}
              theirsOpen={theirsOpen}
              onAddTheirs={() => setTheirsOpen(true)}
              onRemoveTheirs={removeTheirs}
              more={more}
              onMoreText={(i, text) => setMore((m) => m.map((s, j) => (j === i ? { ...s, text } : s)))}
              onMoreName={(i, name) => setMore((m) => m.map((s, j) => (j === i ? { ...s, name } : s)))}
              onAddMore={() => setMore((m) => [...m, { text: "", name: "" }])}
              onRemoveMore={() => {
                evidence[1 + more.length].clear();
                setMore((m) => m.slice(0, -1));
              }}
              length={joined.length}
              blank={!argument && !theirsOpen && evidenceA.items.length === 0}
              onClear={reset}
              onExample={() => void fillExample()}
              canSubmit={canSubmit}
              onSubmit={onSubmit}
              onInvite={casesOn ? onInvite : undefined}
              canInvite={canInvite && errorCode !== "rate_limited"}
              canRetry={offersRetry(errorCode)}
              holding={holding}
              error={error}
              status={progress ?? (entitlement ? <Balance lang={lang} entitlement={entitlement} /> : null)}
              evidence={evidenceOffered ? evidence : undefined}
              onAddContextSignIn={signedIn ? undefined : addContextSignIn}
            />
          )}
        </div>
      </main>
      <Toast message={toast} />
    </AppShell>
  );
}
