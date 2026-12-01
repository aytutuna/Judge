import { materialText } from "../lib/fence";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { childSafetyOn } from "../lib/claude";

const m = vi.hoisted(() => ({
  calls: [] as string[],
  getViewer: vi.fn(),
  isSameOrigin: vi.fn(),
  authConfigured: vi.fn(),
  reservePremiumVerdict: vi.fn(),
  reservationByKey: vi.fn(),
  consumePremiumVerdict: vi.fn(),
  refundPremiumVerdict: vi.fn(),
  getEntitlement: vi.fn(),
  checkUserLimits: vi.fn(),
  checkPremiumSiteCap: vi.fn(),
  hasApiKey: vi.fn(),
  anonymize: vi.fn(),
  judgeSelfConsistent: vi.fn(),
  judgeExtra: vi.fn(),
  runCruxTrial: vi.fn(),
  saveVerdict: vi.fn(),
  getVerdict: vi.fn(),
  runFactCheck: vi.fn(),
  judgePremiumPanel: vi.fn(),
  verifyEvidenceTokens: vi.fn(),
  anonymizeSubmission: vi.fn(),
  evidenceBlock: vi.fn(),
  saved: [] as { ownerUserId: string | null; original: unknown; venue?: string | null }[],
}));

/** Wraps a mock so the call order across modules is recorded. */
function track<T extends (...args: never[]) => unknown>(name: string, fn: T) {
  return (...args: Parameters<T>) => {
    m.calls.push(name);
    return fn(...args);
  };
}

vi.mock("@/lib/auth", () => ({
  getViewer: track("viewer", m.getViewer),
  resolveViewer: track("viewer", async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false })),
  hasDeadBearer: async () => false,
  isSameOrigin: track("origin", m.isSameOrigin),
  authConfigured: m.authConfigured,
  // Same rule as lib/auth premiumEnabled, over the mocked authConfigured.
  premiumEnabled: (env: Record<string, string | undefined> = process.env) =>
    env.PREMIUM_ENABLED?.trim() !== "0" && m.authConfigured(env) && Boolean(env.ANTHROPIC_API_KEY),
}));
vi.mock("@/lib/entitlements", () => ({
  reservePremiumVerdict: track("reserve", m.reservePremiumVerdict),
  reservationByKey: m.reservationByKey,
  consumeStatement: (reservationId: string, verdictId: string) => ({ sql: "consume", args: [reservationId, verdictId] }),
  refundPremiumVerdict: track("refund", m.refundPremiumVerdict),
  getEntitlement: track("entitlement", m.getEntitlement),
}));
vi.mock("@/lib/ratelimit", () => ({
  checkUserLimits: track("userLimits", m.checkUserLimits),
  checkPremiumSiteCap: track("siteCap", m.checkPremiumSiteCap),
  FREE_DEVICE_MESSAGE: "One free verdict per device a day.",
}));
vi.mock("@/lib/claude", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/claude")>()),
  hasApiKey: track("key", m.hasApiKey),
}));
vi.mock("@/lib/anonymize", () => ({ anonymize: track("anonymize", m.anonymize) }));
vi.mock("@/lib/judge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/judge")>()),
  judgeSelfConsistent: track("judge", m.judgeSelfConsistent),
  judgeExtra: track("extra", m.judgeExtra),
}));
vi.mock("@/lib/trial", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/trial")>()),
  runCruxTrial: track("trial", m.runCruxTrial),
}));
vi.mock("@/lib/db", () => ({
  saveVerdict: track("save", m.saveVerdict),
  getVerdict: track("getVerdict", m.getVerdict),
}));
vi.mock("@/lib/originals/save", () => ({
  saveVerdictWithOriginals: async (v: {
    id: string;
    input: string;
    result: unknown;
    ownerUserId: string | null;
    original: unknown;
    venue?: string | null;
  }, settle: { args: [string, string] }[] = []) => {
    await track("save", m.saveVerdict)({ id: v.id, input: v.input, result: v.result });
    m.saved.push(v);
    for (const s of settle) await track("consume", m.consumePremiumVerdict)(...s.args);
    return {
      ownerToken: v.ownerUserId ? null : "o".repeat(43),
      originalsStored: true,
      display: { namesVisible: true, a: null, b: null, others: {} },
      metaWritten: true,
    };
  },
}));
vi.mock("@/lib/premium/factcheck", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/premium/factcheck")>()),
  runFactCheck: track("factcheck", m.runFactCheck),
}));
vi.mock("@/lib/premium/panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/premium/panel")>()),
  judgePremiumPanel: track("panel", m.judgePremiumPanel),
}));

vi.mock("@/lib/evidence", () => ({
  verifyEvidenceTokens: track("verifyEvidence", m.verifyEvidenceTokens),
  anonymizeSubmission: track("anonymizeSubmission", m.anonymizeSubmission),
  evidenceBlock: m.evidenceBlock,
}));

import { POST } from "../app/api/verdict/route";
import { POST as POST_V1 } from "../app/api/v1/verdict/route";
import { agreementMissing, agreementRefusal } from "../lib/feedback/agreement";
import { ESCALATION_CUTOFF_MS, TRIAL_CUTOFF_MS } from "../lib/premium/run";
import type { Entitlement } from "../lib/account-types";
import type { FactCheck, JudgeRunOutput, JudgeVerdict, VerdictResult } from "../lib/types";

const ARGUMENT = "Mark says the Great Wall is visible from space with the naked eye; I say it is not.";
const ANON = "Party A says the Great Wall is visible from space with the naked eye; Party B says it is not.";

const ENTITLEMENT: Entitlement = {
  canUsePremium: true,
  blockedReason: null,
  credits: 4,
  subscription: null,
  resetsAt: null,
};

const FACTS: FactCheck = {
  status: "checked",
  claims: [
    {
      claim: "The Great Wall is visible from space with the naked eye",
      status: "refuted",
      summary: "Astronauts report it is not visible without aid.",
      sources: [{ title: "NASA", url: "https://www.nasa.gov/wall" }],
    },
  ],
};

const RUN: JudgeRunOutput = {
  verdict: "side_b",
  dispute_type: "values",
  headline: "Party B is right",
  why: "Photos from orbit show nothing at that scale. The wall is too narrow to see.",
  crux: "Whether it is visible",
  split_points: null,
  conditional: null,
  argument_map: {
    side_a: [{ claim: "It is visible", kind: "fact" }],
    side_b: [{ claim: "It is not", kind: "fact" }],
    bedrock_a: "a",
    bedrock_b: "b",
  },
  facts_relied_on: [],
  losing_side_best_point: "It is long",
  leaning: "side_b",
  leaning_reason: "Astronaut accounts",
};

function ok(data: JudgeRunOutput) {
  return { ok: true as const, data };
}
function vote(verdict: JudgeVerdict, overrides: Partial<JudgeRunOutput> = {}): JudgeRunOutput {
  return { ...RUN, verdict, leaning: verdict === "side_a" ? "side_a" : "side_b", ...overrides };
}
const FAILED = { ok: false as const, blocked: false, error: "Claude HTTP 529: overloaded" };
const BLOCKED = { ok: false as const, blocked: true, error: "model refused (general_harms)" };
const PANEL_MODELS = ["claude-sonnet-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

function request(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
  url = "http://localhost/api/verdict",
): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
const premium = (extra: Record<string, unknown> = {}) => ({ argument: ARGUMENT, tier: "premium", ...extra });

/** The call order without the bookkeeping reads that may happen anywhere. */
function steps(): string[] {
  return m.calls.filter((c) => c !== "entitlement");
}

let clock = 1_000_000;

beforeEach(() => {
  m.calls.length = 0;
  m.saved.length = 0;
  clock = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("PREMIUM_ENABLED", "");
  m.getViewer.mockResolvedValue({
    user: { id: "u1", email: "a@b.c", name: "A", image: null },
    sessionId: "s1",
    via: "bearer",
  });
  m.isSameOrigin.mockReturnValue(true);
  m.authConfigured.mockReturnValue(true);
  m.checkUserLimits.mockResolvedValue({ ok: true });
  m.checkPremiumSiteCap.mockResolvedValue({ ok: true });
  m.reservePremiumVerdict.mockResolvedValue({ ok: true, reservation: { id: "r1", fundedBy: "credits" } });
  m.reservationByKey.mockResolvedValue(null);
  m.consumePremiumVerdict.mockResolvedValue(undefined);
  m.refundPremiumVerdict.mockResolvedValue(undefined);
  m.getEntitlement.mockResolvedValue(ENTITLEMENT);
  m.hasApiKey.mockReturnValue(true);
  m.anonymize.mockResolvedValue({ text: ANON, nameMap: [{ original: "Mark", replacement: "Party A" }] });
  m.judgeSelfConsistent.mockResolvedValue([ok(RUN), ok(RUN), ok(RUN)]);
  m.judgeExtra.mockResolvedValue([]);
  m.runCruxTrial.mockResolvedValue(null);
  m.saveVerdict.mockResolvedValue(undefined);
  m.getVerdict.mockResolvedValue(null);
  m.runFactCheck.mockResolvedValue(FACTS);
  m.judgePremiumPanel.mockResolvedValue({ runs: [ok(RUN), ok(RUN), ok(RUN)], models: PANEL_MODELS });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = await res.json();
  expect(body.code).toBe(code);
  expect(typeof body.error).toBe("string");
  return body;
}

describe("every verdict is premium", () => {
  it("a request without a tier, or with tier free (older app builds), runs the premium pipeline and is charged", async () => {
    for (const body of [{ argument: ARGUMENT }, { argument: ARGUMENT, tier: "free" }]) {
      m.calls.length = 0;
      m.saveVerdict.mockClear();
      m.consumePremiumVerdict.mockClear();
      const res = await POST_V1(request(body, {}, "http://localhost/api/v1/verdict"));
      expect(res.status).toBe(200);
      expect(steps()).toEqual(["viewer", "userLimits", "siteCap", "reserve", "anonymize", "factcheck", "panel", "save", "consume"]);
      const saved = m.saveVerdict.mock.calls[0][0];
      expect(m.consumePremiumVerdict).toHaveBeenCalledWith("r1", saved.id);
      const json = await res.json();
      expect(json.result.tier).toBe("premium");
      expect(json.entitlement).toEqual(ENTITLEMENT);
    }
    expect(m.judgeSelfConsistent).not.toHaveBeenCalled();
  });

  it("stores and returns the venue it was sent, and ignores one that is not on the list", async () => {
    const sent = await POST_V1(request(premium({ venue: "beach" }), {}, "http://localhost/api/v1/verdict"));
    expect((await sent.json()).venue).toBe("beach");
    expect(m.saved[0]).toMatchObject({ venue: "beach" });
    for (const venue of ["moon", 7, { a: 1 }, undefined]) {
      m.saved.length = 0;
      const res = await POST_V1(request(premium({ venue }), {}, "http://localhost/api/v1/verdict"));
      expect(res.status).toBe(200);
      expect((await res.json()).venue).toBeNull();
      expect(m.saved[0].venue).toBeNull();
    }
  });

  it("carries the child-safety prompt into the panel and keeps names off the share page for a teen, and not otherwise", async () => {
    const seen: boolean[] = [];
    m.judgePremiumPanel.mockImplementation(async () => {
      seen.push(childSafetyOn());
      return { runs: [ok(RUN), ok(RUN), ok(RUN)], models: PANEL_MODELS };
    });
    const viewer = (age?: { teen: boolean }) => ({
      user: { id: "u1", email: "a@b.c", name: "A", image: null },
      sessionId: "s1",
      via: "bearer",
      ...(age ? { age: { confirmed: true, blocked: false, needsDob: false, ...age } } : {}),
    });
    m.getViewer.mockResolvedValue(viewer({ teen: true }));
    expect((await POST_V1(request(premium(), {}, "http://localhost/api/v1/verdict"))).status).toBe(200);
    m.getViewer.mockResolvedValue(viewer({ teen: false }));
    expect((await POST_V1(request(premium(), {}, "http://localhost/api/v1/verdict"))).status).toBe(200);
    expect(seen).toEqual([true, false]);
    expect(m.saved.map((v) => (v as { teen?: boolean }).teen)).toEqual([true, false]);
  });

  it("tier free signed out is 401 signin_required, never an anonymous verdict", async () => {
    m.getViewer.mockResolvedValue(null);
    await expectError(await POST(request({ argument: ARGUMENT, tier: "free" })), 401, "signin_required");
    expect(m.calls).toEqual(["viewer"]);
  });

  it("tier free without units gets the usual no_credits and fair_use errors", async () => {
    m.reservePremiumVerdict.mockResolvedValueOnce({ ok: false, code: "no_credits" });
    await expectError(await POST(request({ argument: ARGUMENT, tier: "free" })), 402, "no_credits");
    const resetsAt = "2026-11-01T00:00:00.000Z";
    m.reservePremiumVerdict.mockResolvedValueOnce({ ok: false, code: "fair_use", resetsAt });
    const capped = await POST(request({ argument: ARGUMENT, tier: "free" }));
    expect(capped.status).toBe(402);
    expect(await capped.json()).toMatchObject({ code: "fair_use", resetsAt });
    expect(m.anonymize).not.toHaveBeenCalled();
  });

  it("without an Idempotency-Key, the same request soon after reuses one key", async () => {
    await POST(request({ argument: ARGUMENT, tier: "free" }));
    await POST(request({ argument: ARGUMENT, tier: "free" }));
    await POST(request({ argument: `${ARGUMENT} Really.`, tier: "free" }));
    const keys = m.reservePremiumVerdict.mock.calls.map((c) => (c[1] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toMatch(/^auto-[A-Za-z0-9_-]{40}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("an unknown tier is a 400 before anything else", async () => {
    const res = await POST(request({ argument: ARGUMENT, tier: "gold" }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid");
    expect(m.calls).toEqual([]);
  });
});

describe("premium verdict: success", () => {
  it("runs the gates in order, then anonymize -> fact-check -> panel -> save -> consume", async () => {
    const res = await POST(request(premium(), { "idempotency-key": "abc-123" }));
    expect(res.status).toBe(200);
    expect(steps()).toEqual([
      "viewer",
      "userLimits",
      "siteCap",
      "reserve",
      "anonymize",
      "factcheck",
      "panel",
      "save",
      "consume",
    ]);
    expect(m.checkUserLimits).toHaveBeenCalledWith("u1", "premium_verdict");
    expect(m.reservePremiumVerdict).toHaveBeenCalledWith("u1", {
      idempotencyKey: "abc-123",
      bodyHash: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
    expect(m.consumePremiumVerdict).toHaveBeenCalledTimes(1);
    expect(m.refundPremiumVerdict).not.toHaveBeenCalled();

    const body = await res.json();
    const saved = m.saveVerdict.mock.calls[0][0];
    expect(m.consumePremiumVerdict).toHaveBeenCalledWith("r1", saved.id);
    expect(body.id).toBe(saved.id);
    expect(body.entitlement).toEqual(ENTITLEMENT);
    expect(body.name_map).toEqual([{ original: "Mark", replacement: "Party A" }]);
    const result: VerdictResult = body.result;
    expect(result.tier).toBe("premium");
    expect(result.fact_check).toEqual(FACTS);
    expect(result.panel).toEqual({ models: ["strong", "strong", "quick"] });
    expect(saved.result.panel).toEqual({ models: PANEL_MODELS });
    expect(result.panel!.models).toHaveLength(result.runs.length);
    expect(result.lang).toBe("en");
    expect(saved.input).toBe(ANON);
    expect(saved.result).toEqual({ ...result, panel: { models: PANEL_MODELS } });
  });

  it("passes the fact-check block to the panel and the anonymized text to the fact-check", async () => {
    const turkish = "Ev arkadaşım internet faturasının yarısını bana ödetmek istiyor ama ben evde olmadığım zamanlar için ödemeyeceğimizi konuşmuştuk.";
    await POST(request(premium({ argument: turkish, lang: "en" })));
    expect(m.runFactCheck).toHaveBeenCalledWith(ANON, "tr");
    const [text, lang, context] = m.judgePremiumPanel.mock.calls[0];
    expect(text).toBe(ANON);
    expect(lang).toBe("tr");
    expect(materialText(context)).toMatch(/^FACT-CHECK \(web search run before judging; evidence, not a ruling\):\n1\. \[refuted\]/);
    expect(materialText(context)).toContain("(sources: nasa.gov)");
  });

  it("gives the panel no context when nothing was checked", async () => {
    m.runFactCheck.mockResolvedValue({ status: "none", claims: [] });
    const result: VerdictResult = (await (await POST(request(premium()))).json()).result;
    expect(m.judgePremiumPanel.mock.calls[0][2]).toBeNull();
    expect(result.fact_check).toEqual({ status: "none", claims: [] });
  });

  it("anonymizes the clarification answers together with the argument, dropping skipped ones", async () => {
    await POST(
      request(
        premium({
          clarifications: [
            { question: "Did Mark see it himself?", answer: "No, Mark read it online" },
            { question: "When was this?", answer: "  " },
          ],
        }),
      ),
    );
    expect(m.anonymize).toHaveBeenCalledWith(
      `${ARGUMENT}\n\nMore details from the person asking:\n- Q: Did Mark see it himself?\n  A: No, Mark read it online`,
    );
  });

  it("is reachable through /api/v1/verdict with the same handler", async () => {
    const res = await POST_V1(request(premium(), {}, "http://localhost/api/v1/verdict"));
    expect(res.status).toBe(200);
    expect((await res.json()).result.tier).toBe("premium");
  });

  it("logs one line per verdict with counts only", async () => {
    await POST(request(premium()));
    const lines = vi.mocked(console.info).mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[premium]"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^\[premium\] verdict id=\S+ outcome=ok fact_check=checked claims=1 escalated=0 trial=0 ms=\d+ calls=\d+ in=\d+ out=\d+ total=\d+ searches=\d+ cache_read=\d+ cache_write=\d+ models=\S+$/,
    );
    expect(lines[0]).not.toContain("Mark");
    expect(lines[0]).not.toContain("Party");
  });
});

describe("premium verdict: gates and error codes", () => {

  it("400 invalid for a malformed Idempotency-Key, before the session lookup", async () => {
    await expectError(await POST(request(premium(), { "idempotency-key": "bad key!" })), 400, "invalid");
    expect(m.calls).toEqual([]);
  });

  it("400 too_short / too_long", async () => {
    await expectError(await POST(request({ argument: "short", tier: "premium" })), 400, "too_short");
    await expectError(await POST(request({ argument: "x".repeat(6001), tier: "premium" })), 400, "too_long");
    expect(m.calls).toEqual([]);
  });

  it("400 invalid for more than two clarifications", async () => {
    const c = { question: "Q?", answer: "A" };
    await expectError(await POST(request(premium({ clarifications: [c, c, c] }))), 400, "invalid");
  });

  it("403 agreement_required before a unit is reserved", async () => {
    vi.mocked(agreementRefusal).mockResolvedValueOnce(agreementMissing());
    await expectError(await POST(request(premium())), 403, "agreement_required");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("401 signin_required without a session", async () => {
    m.getViewer.mockResolvedValue(null);
    await expectError(await POST(request(premium())), 401, "signin_required");
    expect(m.calls).toEqual(["viewer"]);
  });

  it("503 unavailable, not signin_required, when the session lookup fails", async () => {
    const auth = await import("@/lib/auth");
    vi.spyOn(auth, "resolveViewer").mockResolvedValueOnce({ viewer: null, deadBearer: false, failed: true });
    await expectError(await POST(request(premium())), 503, "unavailable");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("403 bad_origin for a cookie session from another origin; bearer is exempt", async () => {
    m.getViewer.mockResolvedValue({ user: { id: "u1", email: "", name: "", image: null }, sessionId: "s", via: "cookie" });
    m.isSameOrigin.mockReturnValue(false);
    await expectError(await POST(request(premium())), 403, "bad_origin");
    expect(m.calls).toEqual(["viewer", "origin"]);

    m.calls.length = 0;
    m.getViewer.mockResolvedValue({ user: { id: "u1", email: "", name: "", image: null }, sessionId: "s", via: "bearer" });
    expect((await POST(request(premium()))).status).toBe(200);
    expect(m.calls).not.toContain("origin");
  });

  it("503 not_configured when premium is off, auth is unconfigured or the key is missing", async () => {
    vi.stubEnv("PREMIUM_ENABLED", "0");
    await expectError(await POST(request(premium())), 503, "not_configured");
    vi.stubEnv("PREMIUM_ENABLED", "");
    m.authConfigured.mockReturnValue(false);
    await expectError(await POST(request(premium())), 503, "not_configured");
    m.authConfigured.mockReturnValue(true);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expectError(await POST(request(premium())), 503, "not_configured");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("429 rate_limited with retryAfterSec from the per-user limit", async () => {
    m.checkUserLimits.mockResolvedValue({ ok: false, code: "rate_limited", retryAfterSec: 90 });
    const res = await POST(request(premium()));
    expect(res.headers.get("retry-after")).toBe("90");
    expect(await expectError(res, 429, "rate_limited")).toMatchObject({ retryAfterSec: 90 });
    expect(m.calls).toEqual(["viewer", "userLimits"]);
  });

  it("503 daily_cap from the site-wide premium cap", async () => {
    m.checkPremiumSiteCap.mockResolvedValue({ ok: false, code: "daily_cap", retryAfterSec: 3600 });
    expect(await expectError(await POST(request(premium())), 503, "daily_cap")).toMatchObject({ retryAfterSec: 3600 });
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("429 rate_limited with the device message when the device already had its free verdict today", async () => {
    m.checkPremiumSiteCap.mockResolvedValue({ ok: false, code: "free_device", retryAfterSec: 7200 });
    const body = await expectError(await POST(request(premium())), 429, "rate_limited");
    expect(body).toMatchObject({ retryAfterSec: 7200, error: expect.stringContaining("free verdict per device") });
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("503 unavailable when the limiter fails (closed)", async () => {
    m.checkUserLimits.mockResolvedValue({ ok: false, code: "unavailable", error: "redis down" });
    await expectError(await POST(request(premium())), 503, "unavailable");
    m.checkUserLimits.mockRejectedValue(new Error("boom"));
    await expectError(await POST(request(premium())), 503, "unavailable");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it.each([
    ["premium_required", undefined],
    ["no_credits", undefined],
    ["fair_use", "2026-11-18T00:00:00.000Z"],
  ])("402 %s from the reservation", async (code, resetsAt) => {
    m.reservePremiumVerdict.mockResolvedValue({ ok: false, code, ...(resetsAt ? { resetsAt } : {}) });
    const body = await expectError(await POST(request(premium())), 402, code);
    if (resetsAt) expect(body.resetsAt).toBe(resetsAt);
    else expect(body).not.toHaveProperty("resetsAt");
    expect(m.anonymize).not.toHaveBeenCalled();
    expect(m.refundPremiumVerdict).not.toHaveBeenCalled();
  });

  it("409 in_progress while the same Idempotency-Key is still reserved", async () => {
    m.reservePremiumVerdict.mockResolvedValue({ ok: false, code: "in_progress" });
    await expectError(await POST(request(premium(), { "idempotency-key": "k1" })), 409, "in_progress");
    expect(m.anonymize).not.toHaveBeenCalled();
  });

  it("replays a finished verdict for the same Idempotency-Key without charging", async () => {
    const stored: VerdictResult = { ...RUN, verdict: "side_b", confidence: 5, runs: ["side_b"], demo: false, tier: "premium" };
    m.reservePremiumVerdict.mockResolvedValue({ ok: false, code: "replay", verdictId: "v123" });
    m.getVerdict.mockResolvedValue({ id: "v123", input: ANON, result: stored, createdAt: "x" });
    const res = await POST(request(premium(), { "idempotency-key": "k1" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ id: "v123", result: stored, name_map: [], replayed: true, entitlement: ENTITLEMENT });
    expect(body).not.toHaveProperty("input");
    expect(m.anonymize).not.toHaveBeenCalled();
    expect(m.consumePremiumVerdict).not.toHaveBeenCalled();
  });

  it("replays a finished key before the limits, so a retry is not rate limited", async () => {
    const stored: VerdictResult = { ...RUN, verdict: "side_b", confidence: 5, runs: ["side_b"], demo: false, tier: "premium" };
    m.reservationByKey.mockResolvedValue({ status: "consumed", verdictId: "v123", bodyHash: null });
    m.checkUserLimits.mockResolvedValue({ ok: false, code: "rate_limited", retryAfterSec: 90 });
    m.getVerdict.mockResolvedValue({ id: "v123", input: ANON, result: stored, createdAt: "x" });
    const res = await POST(request(premium(), { "idempotency-key": "k1" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "v123", replayed: true });
    expect(m.checkUserLimits).not.toHaveBeenCalled();
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("a key still being judged skips the limits and answers in_progress", async () => {
    m.reservationByKey.mockResolvedValue({ status: "reserved", verdictId: null, bodyHash: null });
    m.reservePremiumVerdict.mockResolvedValue({ ok: false, code: "in_progress" });
    m.checkUserLimits.mockResolvedValue({ ok: false, code: "rate_limited", retryAfterSec: 90 });
    await expectError(await POST(request(premium(), { "idempotency-key": "k1" })), 409, "in_progress");
    expect(m.checkUserLimits).not.toHaveBeenCalled();
  });

  it("422 key_reused when the same key comes with a different body", async () => {
    await POST(request(premium(), { "idempotency-key": "k1" }));
    const stored = (m.reservePremiumVerdict.mock.calls[0][1] as { bodyHash: string }).bodyHash;
    m.reservationByKey.mockResolvedValue({ status: "consumed", verdictId: "v123", bodyHash: stored });
    m.getVerdict.mockResolvedValue({ id: "v123", input: ANON, result: RUN, createdAt: "x" });
    const same = await POST(request(premium(), { "idempotency-key": "k1" }));
    expect(same.status).toBe(200);
    const other = await POST(request(premium({ argument: `${ARGUMENT} And more.` }), { "idempotency-key": "k1" }));
    expect(other.status).toBe(422);
    expect((await other.json()).code).toBe("key_reused");
  });

  it("503 unavailable when the reservation itself fails", async () => {
    m.reservePremiumVerdict.mockRejectedValue(new Error("SQLITE_BUSY"));
    await expectError(await POST(request(premium())), 503, "unavailable");
    expect(m.refundPremiumVerdict).not.toHaveBeenCalled();
  });
});

describe("premium verdict: refunds", () => {
  it("refunds when anonymization fails, without judging or storing", async () => {
    m.anonymize.mockRejectedValue(new Error("Claude HTTP 529"));
    const res = await POST(request(premium()));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("unavailable");
    expect(m.refundPremiumVerdict).toHaveBeenCalledWith("r1");
    expect(m.runFactCheck).not.toHaveBeenCalled();
    expect(m.saveVerdict).not.toHaveBeenCalled();
    expect(m.consumePremiumVerdict).not.toHaveBeenCalled();
  });

  it("refunds when every run failed (502 unavailable, or quota on HTTP 429 or no credit)", async () => {
    m.judgePremiumPanel.mockResolvedValue({ runs: [FAILED, FAILED, FAILED], models: [] });
    let res = await POST(request(premium()));
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("unavailable");
    m.judgePremiumPanel.mockResolvedValue({
      runs: [{ ok: false, blocked: false, error: "Claude HTTP 429: rate" }, FAILED, FAILED],
      models: [],
    });
    res = await POST(request(premium()));
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("quota");
    m.judgePremiumPanel.mockResolvedValue({
      runs: [{ ok: false, blocked: false, error: "Claude HTTP 402: billing_error" }, FAILED, FAILED],
      models: [],
    });
    res = await POST(request(premium()));
    expect((await res.json()).code).toBe("quota");
    expect(m.refundPremiumVerdict).toHaveBeenCalledTimes(3);
    expect(m.saveVerdict).not.toHaveBeenCalled();
  });

  it("returns the refused result (200), stores it and refunds when every judge declined", async () => {
    m.judgePremiumPanel.mockResolvedValue({ runs: [BLOCKED, BLOCKED, BLOCKED], models: [] });
    const res = await POST(request(premium()));
    expect(res.status).toBe(200);
    const result: VerdictResult = (await res.json()).result;
    expect(result.model_refused).toBe(true);
    expect(result.tier).toBe("premium");
    expect(result.panel).toEqual({ models: [] });
    expect(m.saveVerdict).toHaveBeenCalledTimes(1);
    expect(m.refundPremiumVerdict).toHaveBeenCalledWith("r1");
    expect(m.consumePremiumVerdict).not.toHaveBeenCalled();
  });

  it("refunds when saving fails", async () => {
    m.saveVerdict.mockRejectedValue(new Error("disk full"));
    const res = await POST(request(premium()));
    expect(res.status).toBe(503);
    expect(m.refundPremiumVerdict).toHaveBeenCalledTimes(1);
    expect(m.consumePremiumVerdict).not.toHaveBeenCalled();
  });

  it("refunds on an unexpected throw", async () => {
    m.judgePremiumPanel.mockRejectedValue(new Error("boom"));
    const res = await POST(request(premium()));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("unavailable");
    expect(m.refundPremiumVerdict).toHaveBeenCalledTimes(1);
  });

  it("never refunds a consumed reservation, even if a later read fails", async () => {
    m.getEntitlement.mockRejectedValue(new Error("db gone"));
    const res = await POST(request(premium()));
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("entitlement");
    expect(m.consumePremiumVerdict).toHaveBeenCalledTimes(1);
    expect(m.refundPremiumVerdict).not.toHaveBeenCalled();
  });

  it("shows but does not charge a verdict where every Sonnet seat failed and only Haiku judged", async () => {
    m.judgePremiumPanel.mockResolvedValue({ runs: [FAILED, FAILED, ok(RUN)], models: ["claude-haiku-5-5"] });
    const res = await POST(request(premium()));
    expect(res.status).toBe(200);
    const result: VerdictResult = (await res.json()).result;
    expect(result.tier).toBe("premium");
    expect(result.panel!.models).toEqual(["quick"]);
    expect(m.saveVerdict).toHaveBeenCalledTimes(1);
    expect(m.refundPremiumVerdict).toHaveBeenCalledWith("r1");
    expect(m.consumePremiumVerdict).not.toHaveBeenCalled();
    const line = vi.mocked(console.info).mock.calls.map(([l]) => String(l)).find((l) => l.startsWith("[premium] verdict"));
    expect(line).toMatch(/outcome=degraded/);
  });

  it("does not charge when refused Sonnet seats were all served by Haiku", async () => {
    m.judgePremiumPanel.mockResolvedValue({
      runs: [ok(RUN), ok(RUN), ok(RUN)],
      models: ["claude-haiku-5-5", "claude-haiku-5-5", "claude-haiku-5-5"],
    });
    expect((await POST(request(premium()))).status).toBe(200);
    expect(m.refundPremiumVerdict).toHaveBeenCalledWith("r1");
    expect(m.consumePremiumVerdict).not.toHaveBeenCalled();
  });

  it("still does not charge when escalation adds Haiku runs to a Haiku-only panel", async () => {
    m.judgePremiumPanel.mockResolvedValue({ runs: [FAILED, FAILED, ok(RUN)], models: ["claude-haiku-5-5"] });
    m.judgeExtra.mockResolvedValue([ok(RUN), ok(RUN)]);
    const result: VerdictResult = (await (await POST(request(premium()))).json()).result;
    expect(result.escalated).toBe(true);
    expect(m.consumePremiumVerdict).not.toHaveBeenCalled();
    expect(m.refundPremiumVerdict).toHaveBeenCalledTimes(1);
  });

  it("charges when at least one Sonnet seat judged", async () => {
    m.judgePremiumPanel.mockResolvedValue({
      runs: [ok(RUN), FAILED, ok(RUN)],
      models: ["claude-sonnet-5-5", "claude-haiku-5-5"],
    });
    expect((await POST(request(premium()))).status).toBe(200);
    expect(m.consumePremiumVerdict).toHaveBeenCalledTimes(1);
    expect(m.refundPremiumVerdict).not.toHaveBeenCalled();
  });

  it("charges a Haiku-only panel when the operator configured only Haiku seats", async () => {
    vi.stubEnv("PREMIUM_JUDGE_MODELS", "claude-haiku-5-5,claude-haiku-5-5");
    m.judgePremiumPanel.mockResolvedValue({
      runs: [ok(RUN), ok(RUN)],
      models: ["claude-haiku-5-5", "claude-haiku-5-5"],
    });
    expect((await POST(request(premium()))).status).toBe(200);
    expect(m.consumePremiumVerdict).toHaveBeenCalledTimes(1);
    expect(m.refundPremiumVerdict).not.toHaveBeenCalled();
  });

  it("settles the unit in the save's own write: if that write fails nothing is stored and the unit goes back", async () => {
    m.consumePremiumVerdict.mockRejectedValue(new Error("SQLITE_BUSY"));
    const res = await POST(request(premium()));
    expect(res.status).toBe(503);
    expect(m.refundPremiumVerdict).toHaveBeenCalledTimes(1);
  });
});

describe("premium verdict: escalation, trial and deadlines", () => {
  const LOW = [ok(vote("side_b")), ok(vote("side_b")), ok(vote("side_a"))];
  const factual = (v: JudgeVerdict) => vote(v, { dispute_type: "factual" });

  it("escalates a low-confidence panel with the fact-check context and records Haiku per extra run", async () => {
    m.judgePremiumPanel.mockResolvedValue({ runs: LOW, models: PANEL_MODELS });
    m.judgeExtra.mockResolvedValue([ok(vote("side_b")), FAILED]);
    const result: VerdictResult = (await (await POST(request(premium()))).json()).result;
    const [n, text, lang, extra] = m.judgeExtra.mock.calls[0];
    expect(n).toBe(2);
    expect(text).toBe(ANON);
    expect(lang).toBe("en");
    expect(extra.premium).toBe(true);
    expect(materialText(extra.context)).toMatch(/^FACT-CHECK/);
    expect(result.escalated).toBe(true);
    expect(result.runs).toHaveLength(4);
    expect(result.panel!.models).toEqual(["strong", "strong", "quick", "quick"]);
  });

  it("runs the crux trial with the fact-check evidence appended", async () => {
    m.judgePremiumPanel.mockResolvedValue({
      runs: [ok(factual("side_b")), ok(factual("side_b")), ok(factual("side_b"))],
      models: PANEL_MODELS,
    });
    m.runCruxTrial.mockResolvedValue({ attack: "atk", outcome: "uncertain", reasoning: "r" });
    const result: VerdictResult = (await (await POST(request(premium()))).json()).result;
    // The argument and the supporting material reach the trial as separate things.
    expect(m.runCruxTrial.mock.calls[0][0]).toBe(ANON);
    expect(materialText(m.runCruxTrial.mock.calls[0][3].context)).toMatch(/^FACT-CHECK/);
    expect(result.crux_trial?.outcome).toBe("uncertain");
    expect(result.confidence).toBe(3);
  });

  it("skips escalation once the escalation cutoff has passed, but still tries the trial", async () => {
    m.judgePremiumPanel.mockImplementation(async () => {
      clock += ESCALATION_CUTOFF_MS + 1;
      return { runs: [ok(factual("side_b")), ok(factual("side_b")), ok(factual("side_a"))], models: PANEL_MODELS };
    });
    // 2/3 with an opposite dissenter: confidence 2, normally escalated.
    const res = await POST(request(premium()));
    expect(res.status).toBe(200);
    expect(m.judgeExtra).not.toHaveBeenCalled();
  });

  it("skips both escalation and trial past the trial cutoff", async () => {
    m.judgePremiumPanel.mockImplementation(async () => {
      clock += TRIAL_CUTOFF_MS + 1;
      return { runs: [ok(factual("side_b")), ok(factual("side_b")), ok(factual("side_b"))], models: PANEL_MODELS };
    });
    const result: VerdictResult = (await (await POST(request(premium()))).json()).result;
    expect(m.judgeExtra).not.toHaveBeenCalled();
    expect(m.runCruxTrial).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("crux_trial");
  });

  it("tries the trial between the two cutoffs", async () => {
    m.judgePremiumPanel.mockImplementation(async () => {
      clock += ESCALATION_CUTOFF_MS + 1;
      return { runs: [ok(factual("side_b")), ok(factual("side_b")), ok(factual("side_b"))], models: PANEL_MODELS };
    });
    await POST(request(premium()));
    expect(m.runCruxTrial).toHaveBeenCalledTimes(1);
  });

  it("keeps panel.models aligned with runs when a seat failed", async () => {
    m.judgePremiumPanel.mockResolvedValue({
      runs: [ok(RUN), FAILED, ok(RUN)],
      models: ["claude-sonnet-5-5", "claude-haiku-5-5"],
    });
    const result: VerdictResult = (await (await POST(request(premium()))).json()).result;
    expect(result.runs).toHaveLength(2);
    expect(result.panel!.models).toEqual(["strong", "quick"]);
  });
});

describe("premium verdict with evidence", () => {
  const EV_BLOCK =
    "EVIDENCE (machine transcripts of images the person asking attached; they show only what was on screen):\n[E1 · Chat screenshot]\n21:02 Party A: hi";

  beforeEach(() => {
    vi.stubEnv("EVIDENCE_ENABLED", "");
    m.verifyEvidenceTokens.mockReturnValue({ ok: true, items: [{ kind: "chat", transcript: "21:02 ME: hi" }], shas: ["sha-tok"] });
    m.anonymizeSubmission.mockResolvedValue({
      text: ANON,
      evidence: [{ kind: "chat", transcript: "21:02 Party A: hi" }],
      nameMap: [{ original: "I", replacement: "Party A" }],
      people: [],
    });
    m.evidenceBlock.mockReturnValue(EV_BLOCK);
  });

  it("verifies tokens before reserving, anonymizes account and transcripts in one call, judges with the block", async () => {
    const res = await POST(request(premium({ evidence: ["v1.tok"] })));
    expect(res.status).toBe(200);
    expect(steps()).toEqual([
      "viewer",
      "userLimits",
      "siteCap",
      "verifyEvidence",
      "reserve",
      "anonymizeSubmission",
      "factcheck",
      "panel",
      "save",
      "consume",
    ]);
    expect(m.verifyEvidenceTokens).toHaveBeenCalledWith(["v1.tok"], { type: "user", userId: "u1" }, 3);
    expect(m.anonymize).not.toHaveBeenCalled();
    expect(m.anonymizeSubmission.mock.calls[0][0]).toMatchObject({ narrator: "Party A", text: ARGUMENT, lang: "en" });
    // The fact-check sees the account only; the judges get evidence then fact-check.
    expect(m.runFactCheck).toHaveBeenCalledWith(ANON, "en");
    const [text, , context, , opts] = m.judgePremiumPanel.mock.calls[0];
    expect(text).toBe(ANON);
    expect(materialText(context)).toMatch(/^EVIDENCE \(machine transcripts[\s\S]*\n\nFACT-CHECK/);
    expect(opts).toEqual({ evidence: true });
    const saved = m.saveVerdict.mock.calls[0][0];
    expect(saved.input).toBe(`${ANON}\n\n${EV_BLOCK}`);
    expect(saved.result.evidence_used).toEqual({ a: 1, b: 0 });
    expect((await res.json()).name_map).toEqual([{ original: "I", replacement: "Party A" }]);
  });

  it("a bad token is a 400 evidence_invalid before any unit is reserved", async () => {
    m.verifyEvidenceTokens.mockReturnValue({ ok: false, code: "evidence_invalid" });
    const res = await POST(request(premium({ evidence: ["v1.bad"] })));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("evidence_invalid");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("EVIDENCE_ENABLED=0 refuses evidence tokens without reserving", async () => {
    vi.stubEnv("EVIDENCE_ENABLED", "0");
    const res = await POST(request(premium({ evidence: ["v1.tok"] })));
    expect((await res.json()).code).toBe("evidence_invalid");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("images in their side's box are verified on their own and read as that side's evidence", async () => {
    const tokens: Record<string, { kind: string; transcript: string }> = {
      "v1.a": { kind: "chat", transcript: "21:02 ME: hi" },
      "v1.b": { kind: "chat", transcript: "21:03 THEM: no" },
    };
    m.verifyEvidenceTokens.mockImplementation((list: string[]) => ({ ok: true, items: list.map((t) => tokens[t]), shas: list }));
    m.anonymizeSubmission.mockResolvedValue({
      text: ANON,
      evidence: [
        { kind: "chat", transcript: "21:02 Party A: hi" },
        { kind: "chat", transcript: "21:03 Party B: no" },
      ],
      nameMap: [{ original: "I", replacement: "Party A" }],
      people: [],
    });
    const res = await POST(request(premium({ evidence: ["v1.a"], otherEvidence: [["v1.b"]] })));
    expect(res.status).toBe(200);
    expect(m.verifyEvidenceTokens.mock.calls.map(([list]) => list)).toEqual([["v1.a"], ["v1.b"]]);
    expect(m.anonymizeSubmission.mock.calls[0][0].evidence).toEqual([tokens["v1.a"], tokens["v1.b"]]);
    expect(m.evidenceBlock).toHaveBeenCalledWith([
      { party: "a", idPrefix: "A", items: [{ kind: "chat", transcript: "21:02 Party A: hi" }] },
      { party: "b", idPrefix: "B", items: [{ kind: "chat", transcript: "21:03 Party B: no" }] },
    ]);
    expect(m.saved.at(-1)?.original).toMatchObject({
      evidence: [
        { kind: "chat", transcript: "21:02 ME: hi" },
        { kind: "chat", transcript: "21:03 THEM: no", side: "b" },
      ],
    });
    expect(m.saveVerdict.mock.calls[0][0].result.evidence_used).toEqual({ a: 1, b: 1 });
  });

  it("images in their side's box alone are not read as the asker's", async () => {
    m.verifyEvidenceTokens.mockImplementation((list: string[]) => ({
      ok: true,
      items: list.map(() => ({ kind: "chat", transcript: "21:03 THEM: no" })),
      shas: list,
    }));
    m.anonymizeSubmission.mockResolvedValue({
      text: ANON,
      evidence: [{ kind: "chat", transcript: "21:03 Party B: no" }],
      nameMap: [],
      people: [],
    });
    await POST(request(premium({ otherEvidence: [["v1.b"]] })));
    expect(m.evidenceBlock).toHaveBeenCalledWith([
      { party: "b", idPrefix: "B", items: [{ kind: "chat", transcript: "21:03 Party B: no" }] },
    ]);
    expect(m.saveVerdict.mock.calls[0][0].result.evidence_used).toEqual({ a: 0, b: 1 });
  });

  it("a box over its limit is refused before any unit is reserved", async () => {
    m.verifyEvidenceTokens.mockImplementation((list: string[]) =>
      list[0] === "v1.b" ? { ok: false, code: "too_many_files" } : { ok: true, items: [{ kind: "chat", transcript: "x" }], shas: list },
    );
    const res = await POST(request(premium({ evidence: ["v1.a"], otherEvidence: [["v1.b"]] })));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("too_many_files");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
    const four = await POST(request(premium({ otherEvidence: [["v1.1", "v1.2", "v1.3", "v1.4"]] })));
    expect(four.status).toBe(400);
  });

  it("the same image in two boxes is refused even when each upload has its own token", async () => {
    m.verifyEvidenceTokens.mockImplementation((list: string[]) => ({
      ok: true,
      items: list.map(() => ({ kind: "chat", transcript: "x" })),
      shas: ["same-bytes"],
    }));
    const res = await POST(request(premium({ evidence: ["v1.a"], otherEvidence: [["v1.b"]] })));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("evidence_invalid");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("images for a side the request does not have are refused", async () => {
    const res = await POST(request(premium({ otherEvidence: [["v1.1"], ["v1.2"]] })));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid");
    expect(m.reservePremiumVerdict).not.toHaveBeenCalled();
  });

  it("without evidence the panel gets exactly the three arguments it always did", async () => {
    await POST(request(premium()));
    expect(m.judgePremiumPanel.mock.calls[0]).toHaveLength(3);
    expect(m.verifyEvidenceTokens).not.toHaveBeenCalled();
    expect(m.anonymizeSubmission).not.toHaveBeenCalled();
    expect(m.saveVerdict.mock.calls[0][0].result).not.toHaveProperty("evidence_used");
  });
});
