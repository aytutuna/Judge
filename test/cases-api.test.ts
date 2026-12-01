import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The case and respondent endpoints end to end against a real (temporary)
 * database and the real entitlements, with the model calls, sessions,
 * Turnstile and the evidence package mocked. Background judging is captured
 * and run explicitly with drain().
 */

const m = vi.hoisted(() => ({
  getViewer: vi.fn(),
  isSameOrigin: vi.fn(),
  verifyTurnstile: vi.fn(),
  anonymizeSubmission: vi.fn(),
  verifyEvidenceTokens: vi.fn(),
  handleEvidenceUpload: vi.fn(),
  judgeAnonymized: vi.fn(),
  claudeJson: vi.fn(),
  scheduled: [] as (() => Promise<void>)[],
}));

vi.mock("@/lib/auth", () => ({
  getViewer: m.getViewer,
  isSameOrigin: m.isSameOrigin,
  authConfigured: () => true,
  // "x-test-dead" stands for a bearer token that matches no live session.
  resolveViewer: async (req: Request) =>
    req.headers.has("x-test-dead")
      ? { viewer: null, deadBearer: true }
      : { viewer: (await m.getViewer(req)) ?? null, deadBearer: false },
  hasDeadBearer: async (req: Request) => req.headers.has("x-test-dead"),
  premiumEnabled: (env: Record<string, string | undefined> = process.env) => env.PREMIUM_ENABLED?.trim() !== "0",
  derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
  getAuth: vi.fn(),
}));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstile: m.verifyTurnstile }));
vi.mock("@/lib/evidence", () => ({
  anonymizeSubmission: m.anonymizeSubmission,
  verifyEvidenceTokens: m.verifyEvidenceTokens,
  handleEvidenceUpload: m.handleEvidenceUpload,
  caseNameKeys: () => (name: string) => [`key:${name.toLowerCase()}`],
  evidenceBlock: (groups: { idPrefix: string; items: { transcript: string }[] }[]) =>
    groups.length
      ? `EVIDENCE:\n${groups.flatMap((g) => g.items.map((it, i) => `[${g.idPrefix}${i + 1}] ${it.transcript}`)).join("\n")}`
      : null,
}));
vi.mock("@/lib/premium/run", () => ({
  judgeAnonymized: m.judgeAnonymized,
  premiumLogLine: () => "[premium] test",
}));
vi.mock("@/lib/claude", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/claude")>()),
  claudeJson: m.claudeJson,
}));
vi.mock("@/lib/cases/schedule", () => ({
  scheduleJudging: (fn: () => Promise<void>) => {
    m.scheduled.push(fn);
  },
}));

const dir = mkdtempSync(path.join(tmpdir(), "verdict-cases-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const http = await import("../lib/cases/http");
const ent = await import("../lib/entitlements");
const { getDb, saveTranslation } = await import("../lib/db");
// The real table comes from Better Auth, which these tests do not load.
await (await getDb()).execute('CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)');
const { sweepCases } = await import("../lib/cases");
const { removeUserData } = await import("../lib/originals/removal");
const publicVerdict = await import("../app/api/v1/verdicts/[id]/route");
const { inviteHash } = await import("../lib/cases/invite");
const { registerDevice } = await import("../lib/push/db");
const { notifyOwnerSideWaiting } = await import("../lib/cases/notify");
const { getCase } = await import("../lib/cases/db");
const { agreementMissing, agreementRefusal } = await import("../lib/feedback/agreement");
import { childSafetyOn } from "../lib/claude";
import { disablePush, enablePush } from "./push-on";
import type { CaseView } from "../lib/case-types";
import type { CaseOriginalsResponse } from "../lib/originals-types";
import type { VerdictResult } from "../lib/types";

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

const ORIGIN = "http://localhost:3600";
const SIDE_A = "I paid the electricity bill in April and Deniz says I never did. I have the receipt somewhere.";
const SIDE_B = "I asked about the April bill because the account showed it unpaid; my partner insists it was paid.";

let n = 0;
const uid = (p = "user") => `${p}-${++n}-${Math.random().toString(36).slice(2, 7)}`;
const ip = () => `10.0.${Math.floor(++n / 250)}.${n % 250}`;

function result(overrides: Partial<VerdictResult> = {}): VerdictResult {
  return {
    verdict: "side_a",
    dispute_type: "factual",
    headline: "Party A paid",
    crux: "Whether the April bill was paid",
    split_points: null,
    conditional: null,
    argument_map: {
      side_a: [{ claim: "Paid in April", kind: "fact" }],
      side_b: [{ claim: "Account showed unpaid", kind: "fact" }],
      bedrock_a: "a",
      bedrock_b: "b",
    },
    facts_relied_on: [],
    losing_side_best_point: "The account showed it unpaid",
    confidence: 4,
    runs: ["side_a", "side_a", "side_b"],
    demo: false,
    tier: "premium",
    lang: "en",
    agreed_facts: ["There was an April bill"],
    disputed_facts: [
      { fact: "Was it paid?", party_a: "Yes", party_b: "No", finding: "unsettled", decisive: true },
      { fact: "Second", party_a: "x", party_b: "y", finding: "a", decisive: true },
    ],
    would_change: ["A bank record for April"],
    ...overrides,
  };
}

function okOutcome(r: VerdictResult = result(), extra: { refused?: boolean; degraded?: boolean; cantJudge?: "support" } = {}) {
  return { status: "ok", result: r, input: "doc", refused: false, degraded: false, ...extra };
}

type Opts = { user?: string; via?: "cookie" | "bearer"; body?: unknown; headers?: Record<string, string>; ip?: string };


function req(method: string, url: string, opts: Opts = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/json", ...opts.headers };
  if (opts.user) headers["x-test-user"] = opts.user;
  if (opts.via) headers["x-test-via"] = opts.via;
  headers["x-forwarded-for"] = opts.ip ?? "192.0.2.1";
  return new Request(`${ORIGIN}${url}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
  });
}

async function body<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** Runs every captured background judging run (and any they schedule). */
async function drain(): Promise<void> {
  while (m.scheduled.length) await m.scheduled.shift()!();
}

async function credits(userId: string): Promise<number> {
  return (await ent.getEntitlement(userId)).credits;
}

async function usage(userId: string): Promise<string[]> {
  const db = await getDb();
  const rs = await db.execute({ sql: "SELECT status FROM premium_usage WHERE user_id = ? ORDER BY created_at", args: [userId] });
  return rs.rows.map((r) => String(r.status));
}

async function count(sql: string, args: string[]): Promise<number> {
  const db = await getDb();
  return Number((await db.execute({ sql, args })).rows[0].n);
}

async function owner(creditCount = 2): Promise<string> {
  const id = uid("owner");
  if (creditCount > 0) await ent.grantCredits({ userId: id, credits: creditCount, source: "admin", externalId: `g:${id}` });
  return id;
}

async function create(ownerId: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const res = await http.createCaseHandler(
    req("POST", "/api/v1/cases", { user: ownerId, body: { text: SIDE_A, lang: "en", ...extra }, headers }),
  );
  return { res, data: await body<{ case: CaseView; name_map: unknown[]; replayed?: boolean; code?: string }>(res) };
}

const tokenOf = (view: CaseView) => view.inviteUrl!.split("/r/")[1];

async function getOwner(ownerId: string, id: string) {
  return (await body<{ case: CaseView }>(await http.getCaseHandler(req("GET", `/api/v1/cases/${id}`, { user: ownerId }), id))).case;
}

async function getRespondent(token: string, user?: string) {
  const res = await http.respondGetHandler(req("GET", `/api/v1/respond/${token}`, { user }), token);
  return { res, view: res.ok ? (await body<{ case: CaseView }>(res)).case : null };
}

function respond(token: string, opts: Opts & { text?: string; evidence?: string[] } = {}) {
  return http.respondPostHandler(
    req("POST", `/api/v1/respond/${token}`, {
      ...opts,
      user: opts.user ?? uid("resp"),
      ip: opts.ip ?? ip(),
      body: { text: opts.text ?? SIDE_B, ...(opts.evidence ? { evidence: opts.evidence } : {}), turnstileToken: "t", adultConfirmed: true, sensitiveAgreed: true },
    }),
    token,
  );
}

function judgeNow(ownerId: string, id: string, b: unknown = { mode: "only_mine" }) {
  return http.judgeCaseHandler(req("POST", `/api/v1/cases/${id}/judge`, { user: ownerId, body: b, ip: ip() }), id);
}

function ownerAppeal(ownerId: string, id: string, text = "The receipt shows the payment on April 3rd, which Party B ignored.", headers: Record<string, string> = {}) {
  return http.ownerAppealHandler(req("POST", `/api/v1/cases/${id}/appeals`, { user: ownerId, body: { text }, headers }), id);
}

async function setCase(id: string, sets: string, args: (string | null)[] = []) {
  const db = await getDb();
  await db.execute({ sql: `UPDATE cases SET ${sets} WHERE id = ?`, args: [...args, id] });
}

beforeEach(() => {
  m.scheduled.length = 0;
  vi.stubEnv("CASES_ENABLED", "");
  vi.stubEnv("EVIDENCE_ENABLED", "");
  vi.stubEnv("PREMIUM_ENABLED", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("BETTER_AUTH_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return {
      user: { id, email: `${id}@verdict.local`, name: "T", image: null },
      sessionId: `s-${id}`,
      via: r.headers.get("x-test-via") ?? "bearer",
    };
  });
  m.isSameOrigin.mockImplementation((r: Request) => !r.headers.get("x-test-cross"));
  m.verifyTurnstile.mockResolvedValue("ok");
  m.anonymizeSubmission.mockImplementation(
    async (input: { narrator: string; text: string; evidence: { kind: string; transcript: string }[] }) => {
      const other = input.narrator === "Party A" ? "Party B" : "Party A";
      return {
        text: input.text.replace(/\bI\b/g, input.narrator).replace(/Deniz|my partner/g, other),
        evidence: input.evidence.map((e) => ({ kind: e.kind, transcript: e.transcript.replace(/ME/g, input.narrator) })),
        nameMap: [{ original: "I", replacement: input.narrator }, ...(input.text.includes("Deniz") ? [{ original: "Deniz", replacement: other }] : [])],
        people: input.text.includes("Deniz") ? [{ label: other, key: "key:deniz" }] : [],
      };
    },
  );
  m.verifyEvidenceTokens.mockImplementation(
    (tokens: string[], audience: { type: string; userId?: string; caseId?: string }) => {
      const aud = audience.type === "user" ? `u:${audience.userId}` : `r:${audience.caseId}`;
      if (tokens.every((t) => t === `good:${aud}`)) {
        return { ok: true, items: tokens.map(() => ({ kind: "chat", transcript: "21:02 ME: did you pay?" })) };
      }
      return { ok: false, code: "evidence_invalid" };
    },
  );
  m.handleEvidenceUpload.mockImplementation(async () => Response.json({ items: [] }));
  m.judgeAnonymized.mockResolvedValue(okOutcome());
  m.claudeJson.mockResolvedValue({ ok: true, data: { summary: "The receipt settled the disputed payment." } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/v1/cases", () => {
  it("creates a case: holds one unit, anonymizes side A, returns the invite and the name map", async () => {
    const o = await owner(2);
    const { res, data } = await create(o);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const c = data.case;
    expect(c.status).toBe("awaiting_respondent");
    expect(c.role).toBe("owner");
    expect(c.yourParty).toBe("a");
    expect(c.mode).toBeNull();
    expect(c.inviteUrl).toMatch(/^http:\/\/localhost:3600\/r\/[A-Za-z0-9_-]{22}$/);
    expect(c.sides).toHaveLength(1);
    expect(c.sides[0].text).toContain("Party A paid the electricity bill");
    expect(c.sides[0].text).not.toContain("Deniz");
    expect(c.canJudgeNow).toBe(true);
    expect(c.appeal).toEqual({ allowed: false, blockedBy: "not_judged" });
    expect(data.name_map).toEqual([
      { original: "I", replacement: "Party A" },
      { original: "Deniz", replacement: "Party B" },
    ]);
    expect(await credits(o)).toBe(1);
    expect(await usage(o)).toEqual(["reserved"]);
    // Only the hash of the token is stored; real names never are.
    const db = await getDb();
    const row = (await db.execute({ sql: "SELECT * FROM cases WHERE id = ?", args: [c.id] })).rows[0];
    expect(row.invite_hash).toBe(inviteHash(tokenOf(c)));
    expect(JSON.stringify(row)).not.toContain(tokenOf(c));
    const dump = JSON.stringify((await db.execute({ sql: "SELECT * FROM case_sides WHERE case_id = ?", args: [c.id] })).rows);
    expect(dump).not.toContain("Deniz");
    expect(await count("SELECT count(*) AS n FROM case_people WHERE case_id = ?", [c.id])).toBe(1);
    const hold = (await db.execute({ sql: "SELECT hold_until FROM premium_usage WHERE user_id = ?", args: [o] })).rows[0];
    expect(String(hold.hold_until)).toBe(c.expiresAt);
  });

  it("replays an Idempotency-Key without a second hold", async () => {
    const o = await owner(3);
    const first = await create(o, {}, { "idempotency-key": "case-1" });
    const again = await create(o, {}, { "idempotency-key": "case-1" });
    expect(again.res.status).toBe(200);
    expect(again.data.replayed).toBe(true);
    expect(again.data.name_map).toEqual([]);
    expect(again.data.case.id).toBe(first.data.case.id);
    expect(await credits(o)).toBe(2);
  });

  it("gates: signed out 401, cross-site cookie 403, premium without credits 402, kill switch 503", async () => {
    expect((await http.createCaseHandler(req("POST", "/api/v1/cases", { body: { text: SIDE_A } }))).status).toBe(401);
    const o = await owner(1);
    const cross = await http.createCaseHandler(
      req("POST", "/api/v1/cases", { user: o, via: "cookie", body: { text: SIDE_A }, headers: { "x-test-cross": "1" } }),
    );
    expect((await body(cross)).code).toBe("bad_origin");
    const broke = await create(await owner(0));
    expect(broke.res.status).toBe(402);
    expect(broke.data.code).toBe("no_credits");
    vi.stubEnv("PREMIUM_ENABLED", "0");
    const premiumOff = await create(o);
    expect(premiumOff.res.status).toBe(503);
    expect(premiumOff.data.code).toBe("not_configured");
    expect((await create(o, { tier: "free" })).res.status).toBe(503);
    vi.stubEnv("PREMIUM_ENABLED", "");
    vi.stubEnv("CASES_ENABLED", "0");
    const off = await create(o);
    expect(off.res.status).toBe(503);
    expect(off.data.code).toBe("not_configured");
    expect(await credits(o)).toBe(1);
  });

  it("403 agreement_required before a unit is held, for starting a case and answering one", async () => {
    const o = await owner(1);
    vi.mocked(agreementRefusal).mockResolvedValueOnce(agreementMissing());
    const refused = await create(o);
    expect(refused.res.status).toBe(403);
    expect(refused.data.code).toBe("agreement_required");
    expect(await credits(o)).toBe(1);

    const token = tokenOf((await create(o)).data.case);
    vi.mocked(agreementRefusal).mockResolvedValueOnce(agreementMissing());
    const answer = await respond(token, { user: uid("agree") });
    expect(answer.status).toBe(403);
    expect((await body(answer)).code).toBe("agreement_required");
    expect((await getRespondent(token)).view?.status).toBe("awaiting_respondent");
  });

  it("validates the body: too_short, too_long, too_many_files, evidence_invalid, tier, bad JSON", async () => {
    const o = await owner(2);
    const code = async (b: object | string) =>
      (await body(await http.createCaseHandler(req("POST", "/api/v1/cases", { user: o, body: typeof b === "string" ? b : { tier: "premium", ...b } })))).code;
    expect(await code({ text: "short" })).toBe("too_short");
    expect(await code({ text: "x".repeat(6001) })).toBe("too_long");
    expect(await code({ text: SIDE_A, evidence: ["a", "b", "c", "d"] })).toBe("too_many_files");
    expect(await code({ text: SIDE_A, evidence: ["good:u:someone-else"] })).toBe("evidence_invalid");
    expect(await code({ text: SIDE_A, tier: "gold" })).toBe("invalid");
    expect(await code("{nope")).toBe("invalid");
    expect(await credits(o)).toBe(2);
  });

  it("stores anonymized evidence transcripts with side A", async () => {
    const o = await owner(2);
    const { res, data } = await create(o, { evidence: [`good:u:${o}`] });
    expect(res.status).toBe(201);
    expect(data.case.sides[0].evidence).toEqual([
      { id: expect.any(String), kind: "chat", transcript: "21:02 Party A: did you pay?" },
    ]);
  });

  it("anonymization failure refunds the hold and answers 503", async () => {
    const o = await owner(2);
    m.anonymizeSubmission.mockRejectedValueOnce(new Error("leak check failed"));
    const { res, data } = await create(o);
    expect(res.status).toBe(503);
    expect(data.code).toBe("unavailable");
    expect(await credits(o)).toBe(2);
    expect(await usage(o)).toEqual(["refunded"]);
  });

  it("a name that cannot be taken out answers 503 anonymize_failed and refunds", async () => {
    const { AnonymizeError } = await import("../lib/anonymize");
    const o = await owner(2);
    m.anonymizeSubmission.mockRejectedValueOnce(new AnonymizeError("a listed name survived anonymization"));
    const { res, data } = await create(o);
    expect(res.status).toBe(503);
    expect(data.code).toBe("anonymize_failed");
    expect((data as unknown as { error: string }).error).toMatch(/initials/);
    expect(await credits(o)).toBe(2);
    expect(await usage(o)).toEqual(["refunded"]);
    // A refusal or timeout is still "unavailable".
    m.anonymizeSubmission.mockRejectedValueOnce(new AnonymizeError("blocked (cyber)"));
    expect((await create(o)).data.code).toBe("unavailable");
  });

  it("asks for the other party's label on each side, not on appeals", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    expect(m.anonymizeSubmission.mock.calls.at(-1)?.[0]).toMatchObject({ narrator: "Party A", opponentRequired: true });
    await respond(tokenOf(data.case));
    expect(m.anonymizeSubmission.mock.calls.at(-1)?.[0]).toMatchObject({ narrator: "Party B", opponentRequired: true });
  });
});

describe("respondent: GET and POST /api/v1/respond/{token}", () => {
  it("shows the invite without any side before answering; bad tokens 404", async () => {
    const o = await owner();
    const { data } = await create(o);
    const token = tokenOf(data.case);
    const { res, view } = await getRespondent(token);
    expect(res.status).toBe(200);
    expect(view!.role).toBe("respondent");
    expect(view!.yourParty).toBe("b");
    expect(view!.sides).toEqual([]);
    expect(view!.verdicts).toEqual([]);
    expect(view!.inviteUrl).toBeNull();
    expect(view!.ownInvite).toBe(false);
    expect((await getRespondent(token, o)).view!.ownInvite).toBe(true);
    expect((await getRespondent("short")).res.status).toBe(404);
    expect((await getRespondent("A".repeat(22))).res.status).toBe(404);
  });

  it("a dead bearer token gets 401 signin_required on the respondent routes; no header still works", async () => {
    const o = await owner();
    const { data } = await create(o);
    const token = tokenOf(data.case);
    const dead = { "x-test-dead": "1" };
    const anonymizedBefore = m.anonymizeSubmission.mock.calls.length;
    const expectDead = async (res: Response) => {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Sign in first.", code: "signin_required" });
    };
    await expectDead(await http.respondGetHandler(req("GET", `/api/v1/respond/${token}`, { headers: dead }), token));
    await expectDead(await respond(token, { headers: { ...dead, "idempotency-key": "dead-1" } }));
    await expectDead(
      await http.respondOriginalsHandler(req("GET", `/api/v1/respond/${token}/originals`, { headers: dead }), token),
    );
    await expectDead(await http.respondEvidenceHandler(req("POST", `/api/v1/respond/${token}/evidence`, { headers: dead }), token));
    expect(m.anonymizeSubmission.mock.calls.length).toBe(anonymizedBefore);
    expect((await getRespondent(token)).res.status).toBe(200);
  });

  it("a teen on the case brings the child-safety prompt into judging and keeps names off by default", async () => {
    const seen: boolean[] = [];
    m.judgeAnonymized.mockImplementation(async () => {
      seen.push(childSafetyOn());
      return okOutcome();
    });
    const db = await getDb();
    const run = async (teenRole: "owner" | "respondent" | null) => {
      const o = await owner(2);
      const { data } = await create(o);
      const resp = uid("resp");
      const teen = teenRole === "owner" ? o : resp;
      if (teenRole) await db.execute({ sql: 'INSERT OR REPLACE INTO "user" (id, age_dob) VALUES (?, ?)', args: [teen, "2030-01-01"] });
      expect((await respond(tokenOf(data.case), { user: resp })).status).toBe(202);
      await drain();
      const names = await db.execute({ sql: "SELECT names_visible FROM verdict_meta WHERE case_id = ?", args: [data.case.id] });
      const row = await db.execute({ sql: "SELECT names_visible FROM cases WHERE id = ?", args: [data.case.id] });
      return [Number(names.rows[0].names_visible), Number(row.rows[0].names_visible)];
    };
    expect(await run("owner")).toEqual([0, 0]);
    expect(await run("respondent")).toEqual([0, 0]);
    expect(await run(null)).toEqual([1, 1]);
    expect(seen).toEqual([true, true, false]);
  });

  it("the answer starts judging; nobody sees the other side until the verdict; both see it after", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    const token = tokenOf(data.case);
    const resp = uid("resp");
    const res = await respond(token, { user: resp, headers: { "idempotency-key": "ans-1" } });
    expect(res.status).toBe(202);
    const answered = await body<{ case: CaseView; name_map: unknown[]; respondent_claim?: string }>(res);
    expect(answered.respondent_claim).toBeUndefined();
    expect(answered.case.status).toBe("judging");
    expect(answered.case.pollAfterMs).toBe(3000);
    expect(answered.case.sides).toEqual([]);
    expect(answered.name_map).toEqual([{ original: "I", replacement: "Party B" }]);

    // While judging: the owner sees only side A, the respondent nothing.
    const ownerJudging = await getOwner(o, data.case.id);
    expect(ownerJudging.sides.map((s) => s.party)).toEqual(["a"]);
    expect(ownerJudging.respondentAnswered).toBe(true);
    expect(ownerJudging.inviteUrl).toBeNull();
    expect((await getRespondent(token)).view!.sides).toEqual([]);

    await drain();
    const call = m.judgeAnonymized.mock.calls.at(-1)![0];
    expect(call.twoSided).toBe(true);
    expect(call.text).toMatch(/^PARTY A'S ACCOUNT \(written by Party A, without seeing Party B's\):\n/);
    expect(call.text).toContain("PARTY B'S ACCOUNT (written by Party B, without seeing Party A's):");
    expect(call.text).not.toMatch(/Deniz|my partner/);

    const ownerView = await getOwner(o, data.case.id);
    expect(ownerView.status).toBe("judged");
    expect(ownerView.mode).toBe("two_sided");
    expect(ownerView.sides.map((s) => s.party)).toEqual(["a", "b"]);
    expect(ownerView.verdicts).toHaveLength(1);
    const r = ownerView.verdicts[0].result;
    expect(r.two_sided).toBe(true);
    expect(r.evidence_used).toEqual({ a: 0, b: 0 });
    expect(r.disputed_facts!.filter((d) => d.decisive)).toHaveLength(1);
    expect(ownerView.appeal).toEqual({ allowed: true, blockedBy: null });
    const respView = (await getRespondent(token)).view!;
    expect(respView.verdicts.map((v) => v.id)).toEqual([ownerView.verdicts[0].id]);
    expect(respView.sides.map((s) => s.party)).toEqual(["a", "b"]);
    // Holding the link is not enough to act as Party B; the account is.
    expect(respView.appeal.blockedBy).toBe("signin_required");
    expect((await getRespondent(token, uid("stranger"))).view!.appeal.blockedBy).toBe("not_party");
    expect((await getRespondent(token, resp)).view!.appeal.blockedBy).toBe("no_credits");

    expect(await credits(o)).toBe(1);
    expect(await usage(o)).toEqual(["consumed"]);

    // A second answer is closed; the same Idempotency-Key replays.
    expect((await body(await respond(token))).code).toBe("case_closed");
    const replay = await respond(token, { user: resp, headers: { "idempotency-key": "ans-1" } });
    expect(replay.status).toBe(202);
    expect((await body<{ replayed?: boolean }>(replay)).replayed).toBe(true);
    const db = await getDb();
    const stored = (await db.execute({ sql: "SELECT * FROM cases WHERE id = ?", args: [data.case.id] })).rows[0];
    expect(stored.respondent_user_id).toBe(resp);
  });

  it("addresses only the account that answered as that side, at every stage", async () => {
    const o = await owner(3);
    const resp = uid("resp");
    const stranger = uid("stranger");
    const { data } = await create(o);
    const token = tokenOf(data.case);
    await respond(token, { user: resp });
    const looks = async () => {
      const who = async (user?: string) => (await getRespondent(token, user)).view!;
      return { out: await who(), other: await who(stranger), mine: await who(resp) };
    };
    const stage = async (status: string) => {
      await setCase(data.case.id, "status = ?", [status]);
      return looks();
    };
    for (const status of ["judging", "failed", "expired"]) {
      const { out, other, mine } = await stage(status);
      for (const v of [out, other]) expect([status, v.respondentAnswered, v.inAccount]).toEqual([status, false, false]);
      expect([status, mine.respondentAnswered, mine.inAccount]).toEqual([status, true, true]);
    }
    await setCase(data.case.id, "status = 'judging'");
    await drain();
    const judged = await looks();
    expect(judged.mine.status).toBe("judged");
    for (const v of [judged.out, judged.other]) expect([v.respondentAnswered, v.inAccount]).toEqual([false, false]);
    expect([judged.mine.respondentAnswered, judged.mine.inAccount]).toEqual([true, true]);
    // The verdict is as visible to a bystander as before; nothing more.
    expect(judged.out.verdicts.map((x) => x.id)).toEqual(judged.mine.verdicts.map((x) => x.id));
    expect(judged.out.names).toBeNull();
    expect(judged.out.yourOriginal).not.toBe("stored");
  });

  it("a respondent whose names cannot be taken out gets 503 anonymize_failed and can answer again", async () => {
    const { AnonymizeError } = await import("../lib/anonymize");
    const o = await owner();
    const { data } = await create(o);
    const token = tokenOf(data.case);
    m.anonymizeSubmission.mockRejectedValueOnce(new AnonymizeError("a listed name survived anonymization"));
    const failed = await respond(token);
    expect(failed.status).toBe(503);
    expect((await body(failed)).code).toBe("anonymize_failed");
    const again = await respond(token);
    expect(again.status).toBe(202);
  });

  describe("answering needs an account", () => {
    it("signed out, answering and uploading evidence get 401 signin_required and store nothing", async () => {
      const o = await owner(1);
      const c = (await create(o)).data.case;
      const token = tokenOf(c);
      const anonymized = m.anonymizeSubmission.mock.calls.length;
      const anon = await respond(token, { user: "" });
      expect(anon.status).toBe(401);
      expect((await body(anon)).code).toBe("signin_required");
      const uploads = m.handleEvidenceUpload.mock.calls.length;
      const up = await http.respondEvidenceHandler(req("POST", `/api/v1/respond/${token}/evidence`, { body: { images: [] } }), token);
      expect(up.status).toBe(401);
      expect((await body(up)).code).toBe("signin_required");
      expect(m.handleEvidenceUpload.mock.calls.length).toBe(uploads);
      expect(m.anonymizeSubmission.mock.calls.length).toBe(anonymized);
      expect(await count("SELECT count(*) AS n FROM case_sides WHERE case_id = ?", [c.id])).toBe(1);
      expect((await getRespondent(token)).view?.status).toBe("awaiting_respondent");
    });

    it("the other routes of a link need an account too", async () => {
      const o = await owner(1);
      const token = tokenOf((await create(o)).data.case);
      const codes = async (...rs: Promise<Response>[]) =>
        Promise.all(rs.map(async (p) => {
          const r = await p;
          return [r.status, (await body(r)).code];
        }));
      const call = (h: (r: Request, t: string) => Promise<Response>, method: string, path: string, b?: unknown) =>
        h(req(method, `/api/v1/respond/${token}${path}`, { body: b }), token);
      expect(
        await codes(
          call(http.respondOpenHandler, "POST", "/open"),
          call(http.respondTypingHandler, "POST", "/typing"),
          call(http.respondAppealHandler, "POST", "/appeals", { text: "x".repeat(40) }),
          call(http.respondOriginalsHandler, "GET", "/originals"),
          call(http.respondDisplayHandler, "PATCH", "/display", { displayName: "D" }),
          call(http.respondRemovalHandler, "POST", "/removal", { confirm: "remove" }),
        ),
      ).toEqual(Array(6).fill([401, "signin_required"]));
    });

    it("the private-details agreement is checked for the signed-in answerer", async () => {
      const o = await owner(1);
      const c = (await create(o)).data.case;
      vi.mocked(agreementRefusal).mockResolvedValueOnce(agreementMissing());
      const res = await respond(tokenOf(c));
      expect(res.status).toBe(403);
      expect((await body(res)).code).toBe("agreement_required");
    });
  });

  it("own_case for the owner, captcha_failed on a bad Turnstile token (bearer sessions skip it)", async () => {
    const o = await owner();
    const { data } = await create(o);
    const token = tokenOf(data.case);
    expect((await body(await respond(token, { user: o }))).code).toBe("own_case");
    m.verifyTurnstile.mockResolvedValue("invalid");
    const bad = await respond(token, { via: "cookie" });
    expect(bad.status).toBe(403);
    expect((await body(bad)).code).toBe("captcha_failed");
    const resp = uid("resp");
    const bearer = await respond(token, { user: resp, via: "bearer" });
    expect(bearer.status).toBe(202);
    expect((await body(bearer)).respondent_claim).toBeUndefined();
    const db = await getDb();
    expect((await db.execute({ sql: "SELECT respondent_user_id FROM cases WHERE id = ?", args: [data.case.id] })).rows[0].respondent_user_id).toBe(resp);
  });

  it("an expired invite is 410 and refunds the held unit", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    await setCase(data.case.id, "expires_at = ?", [new Date(Date.now() - 1000).toISOString()]);
    const res = await respond(tokenOf(data.case));
    expect(res.status).toBe(410);
    expect((await body(res)).code).toBe("case_expired");
    expect(await credits(o)).toBe(2);
    const view = await getOwner(o, data.case.id);
    expect(view.status).toBe("expired");
    expect(view.canJudgeNow).toBe(true);
  });

  it("respondent evidence uploads go through the token gate with the respondent audience", async () => {
    const o = await owner();
    const { data } = await create(o);
    const token = tokenOf(data.case);
    const evidence = (user: string) =>
      http.respondEvidenceHandler(req("POST", `/api/v1/respond/${token}/evidence`, { user, body: { images: [] } }), token);
    const up = await evidence(uid("ev"));
    expect(up.status).toBe(200);
    expect(m.handleEvidenceUpload.mock.calls[0][1]).toEqual({ type: "respondent", caseId: data.case.id });
    expect((await http.respondEvidenceHandler(req("POST", "/api/v1/respond/x/evidence"), "x")).status).toBe(404);
    // Respondent tokens are accepted on the answer.
    const res = await respond(token, { evidence: [`good:r:${data.case.id}`] });
    expect(res.status).toBe(202);
    await drain();
    const view = await getOwner(o, data.case.id);
    expect(view.sides.find((s) => s.party === "b")!.evidence[0].transcript).toBe("21:02 Party B: did you pay?");
    expect(view.verdicts[0].result.evidence_used).toEqual({ a: 0, b: 1 });
    expect((await body(await evidence(uid("ev")))).code).toBe("case_closed");
  });

  it("respondent evidence is refused for the owner and counted per account", async () => {
    const o = await owner();
    const token = tokenOf((await create(o)).data.case);
    const evidence = (user: string) =>
      http.respondEvidenceHandler(req("POST", `/api/v1/respond/${token}/evidence`, { user, body: { images: [] } }), token);
    expect((await body(await evidence(o))).code).toBe("own_case");
    const heavy = uid("ev-heavy");
    for (let i = 0; i < 12; i++) expect((await evidence(heavy)).status).toBe(200);
    expect((await evidence(heavy)).status).toBe(429);
    expect((await evidence(uid("ev-other"))).status).toBe(200);
  });

  it("respondent evidence needs the private-details agreement", async () => {
    const o = await owner();
    const token = tokenOf((await create(o)).data.case);
    const before = m.handleEvidenceUpload.mock.calls.length;
    vi.mocked(agreementRefusal).mockResolvedValueOnce(agreementMissing());
    const refused = await http.respondEvidenceHandler(req("POST", `/api/v1/respond/${token}/evidence`, { user: uid("ev-agree") }), token);
    expect(refused.status).toBe(403);
    expect((await body(refused)).code).toBe("agreement_required");
    expect(m.handleEvidenceUpload.mock.calls.length).toBe(before);
  });
});

describe("every case is premium", () => {
  beforeEach(() => {
    m.judgeAnonymized.mockClear();
  });

  /** A case as created before every verdict was premium: tier free, no unit. */
  async function oldFreeCase(o: string): Promise<CaseView> {
    const { data } = await create(o);
    const db = await getDb();
    const rs = await db.execute({ sql: "SELECT reservation_id FROM cases WHERE id = ?", args: [data.case.id] });
    await ent.refundPremiumVerdict(String(rs.rows[0].reservation_id));
    await setCase(data.case.id, "tier = 'free', reservation_id = NULL");
    return data.case;
  }

  it("signed out, every step that judges answers 401 signin_required", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    const id = data.case.id;
    const token = tokenOf(data.case);
    const signedOut = [
      await http.createCaseHandler(req("POST", "/api/v1/cases", { body: { text: SIDE_A, tier: "free" } })),
      await http.judgeCaseHandler(req("POST", `/api/v1/cases/${id}/judge`, { body: { mode: "only_mine" } }), id),
      await http.ownerAppealHandler(req("POST", `/api/v1/cases/${id}/appeals`, { body: { text: SIDE_B } }), id),
      await http.respondAppealHandler(req("POST", `/api/v1/respond/${token}/appeals`, { body: { text: SIDE_B } }), token),
    ];
    for (const res of signedOut) {
      expect(res.status).toBe(401);
      expect((await body(res)).code).toBe("signin_required");
    }
    expect(await usage(o)).toEqual(["reserved"]);
  });

  it("a tier sent by older app builds is ignored: free or none holds a unit like premium", async () => {
    const o = await owner(2);
    const free = await create(o, { tier: "free" });
    expect(free.res.status).toBe(201);
    expect(free.data.case.tier).toBe("premium");
    const plain = await http.createCaseHandler(req("POST", "/api/v1/cases", { user: o, body: { text: SIDE_A } }));
    expect(plain.status).toBe(201);
    expect((await body<{ case: CaseView }>(plain)).case.tier).toBe("premium");
    expect(await usage(o)).toEqual(["reserved", "reserved"]);
    expect(await credits(o)).toBe(0);
    const broke = await create(o, { tier: "free" });
    expect(broke.res.status).toBe(402);
    expect(broke.data.code).toBe("no_credits");
  });

  it("a judging style sent by older app builds is ignored", async () => {
    const o = await owner(1);
    const { res, data } = await create(o, { framework: { preset: "outcomes", sliders: { head_heart: 10 } } });
    expect(res.status).toBe(201);
    expect(data.case).not.toHaveProperty("framework");
    const db = await getDb();
    const row = (await db.execute({ sql: "SELECT framework FROM cases WHERE id = ?", args: [data.case.id] })).rows[0];
    expect(row.framework).toBe('{"preset":"balanced"}');
  });

  it("the answer is judged by the premium panel and consumes the held unit", async () => {
    const o = await owner(1);
    const { data } = await create(o, { tier: "free" });
    await respond(tokenOf(data.case));
    await drain();
    expect(m.judgeAnonymized).toHaveBeenCalledTimes(1);
    expect(await usage(o)).toEqual(["consumed"]);
    expect((await getOwner(o, data.case.id)).status).toBe("judged");
  });

  it("an old free case is still judged once without a charge, by the premium panel, evidence allowed", async () => {
    const o = await owner(1);
    const old = await oldFreeCase(o);
    expect(await credits(o)).toBe(1);
    expect((await respond(tokenOf(old), { evidence: [`good:r:${old.id}`] })).status).toBe(202);
    await drain();
    expect(m.judgeAnonymized).toHaveBeenCalledTimes(1);
    const view = await getOwner(o, old.id);
    expect(view.status).toBe("judged");
    expect(view.tier).toBe("free");
    expect(await credits(o)).toBe(1);
    expect(await usage(o)).toEqual(["refunded"]);
  });

  it("an old free case that failed needs a unit to run again", async () => {
    const o = await owner(1);
    const old = await oldFreeCase(o);
    m.judgeAnonymized.mockResolvedValueOnce({ status: "failed", code: "unavailable", error: "Claude HTTP 529" });
    expect((await judgeNow(o, old.id)).status).toBe(202);
    await drain();
    expect((await getOwner(o, old.id)).status).toBe("failed");
    expect(await credits(o)).toBe(1);
    expect((await judgeNow(o, old.id)).status).toBe(202);
    await drain();
    expect((await getOwner(o, old.id)).status).toBe("judged");
    expect(await credits(o)).toBe(0);
    expect(await usage(o)).toEqual(["refunded", "consumed"]);
  });

  it("with Premium off, an open case refuses the answer", async () => {
    const o = await owner(2);
    const open = (await create(o)).data.case;
    const old = await oldFreeCase(o);
    vi.stubEnv("PREMIUM_ENABLED", "0");
    for (const c of [open, old]) {
      const refused = await respond(tokenOf(c));
      expect(refused.status).toBe(503);
      expect((await body<{ code: string }>(refused)).code).toBe("not_configured");
    }
    expect(m.judgeAnonymized).not.toHaveBeenCalled();
  });
});

describe("judge now, retries and races", () => {
  it("awaiting needs mode only_mine; then a one-sided verdict on the held unit and the invite closes", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    const token = tokenOf(data.case);
    expect((await body(await judgeNow(o, data.case.id, {}))).code).toBe("invalid");
    const res = await judgeNow(o, data.case.id);
    expect(res.status).toBe(202);
    expect((await body<{ case: CaseView }>(res)).case.status).toBe("judging");
    await drain();
    expect(m.judgeAnonymized.mock.calls.at(-1)![0].twoSided).toBeUndefined();
    const view = await getOwner(o, data.case.id);
    expect(view.status).toBe("judged");
    expect(view.mode).toBe("one_sided");
    expect(view.verdicts[0].result.two_sided).toBeUndefined();
    expect(view.verdicts[0].result.agreed_facts).toBeUndefined();
    expect(await usage(o)).toEqual(["consumed"]);
    expect(await credits(o)).toBe(1);
    // The respondent sees a case settled without them: no verdict, no text.
    const resp = (await getRespondent(token)).view!;
    expect(resp.mode).toBe("one_sided");
    expect(resp.verdicts).toEqual([]);
    expect(resp.sides).toEqual([]);
    expect((await body(await respond(token))).code).toBe("case_closed");
    // Judging again is a no-op.
    expect((await judgeNow(o, data.case.id)).status).toBe(200);
  });

  it("respondent vs judge-now at the same time: exactly one wins and one unit is consumed", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    const [a, b] = await Promise.all([respond(tokenOf(data.case)), judgeNow(o, data.case.id)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toContain(202);
    await drain();
    const view = await getOwner(o, data.case.id);
    expect(view.status).toBe("judged");
    expect(view.verdicts).toHaveLength(1);
    expect(await usage(o)).toEqual(["consumed"]);
    expect(await credits(o)).toBe(1);
  });

  it("a failed run refunds; a retry reserves a new unit and keeps the mode", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    await respond(tokenOf(data.case));
    m.judgeAnonymized.mockResolvedValueOnce({ status: "failed", code: "quota", error: "Claude HTTP 429" });
    await drain();
    const failed = await getOwner(o, data.case.id);
    expect(failed.status).toBe("failed");
    expect(failed.lastError).toBe("quota");
    expect(failed.canJudgeNow).toBe(true);
    expect(await credits(o)).toBe(2);
    const retry = await judgeNow(o, data.case.id, {});
    expect(retry.status).toBe(202);
    await drain();
    const view = await getOwner(o, data.case.id);
    expect(view.status).toBe("judged");
    expect(view.mode).toBe("two_sided");
    expect(await usage(o)).toEqual(["refunded", "consumed"]);
    expect(await credits(o)).toBe(1);
  });

  it("a refused or degraded panel shows the verdict but refunds", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    await respond(tokenOf(data.case));
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result(), { degraded: true }));
    await drain();
    expect((await getOwner(o, data.case.id)).status).toBe("judged");
    expect(await usage(o)).toEqual(["refunded"]);
    expect(await credits(o)).toBe(2);
  });

  it("expired: judge-now reserves a new unit for a one-sided verdict (the held one came back)", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    await setCase(data.case.id, "expires_at = ?", [new Date(Date.now() - 1000).toISOString()]);
    expect((await getOwner(o, data.case.id)).status).toBe("expired");
    const res = await judgeNow(o, data.case.id, {});
    expect(res.status).toBe(202);
    await drain();
    const view = await getOwner(o, data.case.id);
    expect(view.mode).toBe("one_sided");
    expect(view.status).toBe("judged");
    expect(await usage(o)).toEqual(["refunded", "consumed"]);
    expect(await credits(o)).toBe(1);
  });

  it("the sweep expires unanswered cases and fails stale runs, refunding each once", async () => {
    const o = await owner(3);
    const expiring = (await create(o)).data.case;
    await setCase(expiring.id, "expires_at = ?", [new Date(Date.now() - 1000).toISOString()]);
    const stuck = (await create(o)).data.case;
    await respond(tokenOf(stuck));
    m.scheduled.length = 0; // the run "crashed"
    await setCase(stuck.id, "judging_started_at = ?", [new Date(Date.now() - 11 * 60_000).toISOString()]);
    const swept = await sweepCases();
    expect(swept.expired).toBeGreaterThanOrEqual(1);
    expect(swept.failed).toBeGreaterThanOrEqual(1);
    expect((await getOwner(o, expiring.id)).status).toBe("expired");
    const failed = await getOwner(o, stuck.id);
    expect(failed.status).toBe("failed");
    expect(failed.lastError).toBe("unavailable");
    expect(await credits(o)).toBe(3);
    await sweepCases();
    expect(await credits(o)).toBe(3);
  });

  it("expiry by the clock alone: open on day 6, expired after 7 days, refunded exactly once", async () => {
    const o = await owner(2);
    const created = (await create(o)).data.case;
    const token = tokenOf(created);
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    try {
      vi.setSystemTime(start + 6 * 24 * 60 * 60_000);
      expect((await getOwner(o, created.id)).status).toBe("awaiting_respondent");
      expect((await getRespondent(token)).view!.status).toBe("awaiting_respondent");
      await sweepCases();
      await ent.sweepStaleReservations();
      expect(await usage(o)).toEqual(["reserved"]);
      expect(await credits(o)).toBe(1);

      vi.setSystemTime(start + 7 * 24 * 60 * 60_000 + 60_000);
      // Reads report it before anything is written.
      const owned = await getOwner(o, created.id);
      expect(owned.status).toBe("expired");
      expect(owned.inviteUrl).toBeNull();
      expect(owned.canJudgeNow).toBe(true);
      expect((await getRespondent(token)).view!.status).toBe("expired");
      const late = await respond(token);
      expect(late.status).toBe(410);
      expect((await body(late)).code).toBe("case_expired");
      await sweepCases();
      vi.setSystemTime(start + 8 * 24 * 60 * 60_000);
      await sweepCases();
      await ent.sweepStaleReservations();
      expect(await usage(o)).toEqual(["refunded"]);
      expect(await credits(o)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("another user's case is 404 everywhere", async () => {
    const o = await owner();
    const { data } = await create(o);
    const other = await owner();
    const id = data.case.id;
    expect((await http.getCaseHandler(req("GET", `/api/v1/cases/${id}`, { user: other }), id)).status).toBe(404);
    expect((await judgeNow(other, id)).status).toBe(404);
    expect((await http.deleteCaseHandler(req("DELETE", `/api/v1/cases/${id}`, { user: other }), id)).status).toBe(404);
    expect((await http.rotateInviteHandler(req("POST", `/api/v1/cases/${id}/invite`, { user: other }), id)).status).toBe(404);
    expect((await ownerAppeal(other, id)).status).toBe(404);
    expect((await http.getCaseHandler(req("GET", "/api/v1/cases/bad", { user: o }), "bad")).status).toBe(404);
  });
});

describe("invite and removal", () => {
  it("a new link turns the old one off; a closed case cannot rotate", async () => {
    const o = await owner();
    const { data } = await create(o);
    const old = tokenOf(data.case);
    const res = await http.rotateInviteHandler(req("POST", `/api/v1/cases/${data.case.id}/invite`, { user: o }), data.case.id);
    const { inviteUrl } = await body<{ inviteUrl: string }>(res);
    const fresh = inviteUrl.split("/r/")[1];
    expect(fresh).not.toBe(old);
    expect((await getRespondent(old)).res.status).toBe(404);
    expect((await getRespondent(fresh)).res.status).toBe(200);
    expect((await getOwner(o, data.case.id)).inviteUrl).toBe(inviteUrl);
    await judgeNow(o, data.case.id);
    const closed = await http.rotateInviteHandler(req("POST", `/api/v1/cases/${data.case.id}/invite`, { user: o }), data.case.id);
    expect(closed.status).toBe(409);
    expect((await body(closed)).code).toBe("case_closed");
  });

  it("DELETE on an awaiting case removes it softly: hold refunded, rows kept, original blanked, invite closed; judging is 409", async () => {
    const o = await owner(2);
    const { data } = await create(o, { evidence: [`good:u:${o}`], displayName: "Aytu" });
    const id = data.case.id;
    const db = await getDb();
    const sealedBefore = (await db.execute({ sql: "SELECT sealed FROM originals WHERE case_id = ?", args: [id] })).rows[0];
    expect(String(sealedBefore.sealed)).toMatch(/^v1\./);
    const del = (cid: string) => http.deleteCaseHandler(req("DELETE", `/api/v1/cases/${cid}`, { user: o }), cid);
    const res = await del(id);
    const out = await body<{ deleted: boolean; removed: boolean; removedAt: string }>(res);
    expect(out.deleted).toBe(true);
    expect(out.removed).toBe(true);
    expect(typeof out.removedAt).toBe("string");
    expect(await credits(o)).toBe(2);
    for (const t of ["cases WHERE id", "case_sides WHERE case_id", "case_evidence WHERE case_id", "case_people WHERE case_id"]) {
      expect(await count(`SELECT count(*) AS n FROM ${t} = ?`, [id])).toBeGreaterThan(0);
    }
    const caseRow = (await db.execute({ sql: "SELECT * FROM cases WHERE id = ?", args: [id] })).rows[0];
    expect(caseRow.removed_at).not.toBeNull();
    expect(caseRow.removed_a_at).not.toBeNull();
    expect(caseRow.display_a_sealed).toBeNull();
    expect(caseRow.status).toBe("expired");
    const orig = (await db.execute({ sql: "SELECT sealed, removed_at FROM originals WHERE case_id = ?", args: [id] })).rows[0];
    expect(orig.sealed).toBeNull();
    expect(orig.removed_at).not.toBeNull();
    // The invite is closed for good, and removal is idempotent.
    const late = await respond(tokenOf(data.case));
    expect(late.status).toBe(410);
    expect((await body(late)).code).toBe("removed");
    expect((await body(await del(id))).removedAt).toBe(out.removedAt);
    expect((await judgeNow(o, id)).status).toBe(410);
    const busy = (await create(o)).data.case;
    await respond(tokenOf(busy));
    const refused = await del(busy.id);
    expect(refused.status).toBe(409);
    expect((await body(refused)).code).toBe("in_progress");
  });
});

describe("appeals", () => {
  async function judgedCase(ownerCredits = 3, respondAs = uid("resp")) {
    const o = await owner(ownerCredits);
    const { data } = await create(o);
    const token = tokenOf(data.case);
    await respond(token, { user: respondAs });
    await drain();
    return { o, id: data.case.id, token, r: respondAs };
  }

  const TEXT_B = "Party A's receipt is from March, not April.";
  function respondentAppeal(token: string, user: string | undefined) {
    return http.respondAppealHandler(req("POST", `/api/v1/respond/${token}/appeals`, { user, body: { text: TEXT_B } }), token);
  }

  it("the owner adds context: 1 unit, re-judged with the whole record, labelled and summarized", async () => {
    const { o, id } = await judgedCase();
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result({ verdict: "side_b", confidence: 3 })));
    const res = await ownerAppeal(o, id);
    expect(res.status).toBe(202);
    const accepted = await body<{ case: CaseView; name_map: unknown[] }>(res);
    expect(accepted.case.pollAfterMs).toBe(3000);
    expect(accepted.case.appeals[0]).toMatchObject({ party: "a", status: "judging" });
    expect(accepted.case.appeal.blockedBy).toBe("busy");
    await drain();
    const call = m.judgeAnonymized.mock.calls.at(-1)![0];
    expect(call.appeal).toMatch(/^An earlier verdict exists/);
    expect(call.text).toContain("NEW CONTEXT FROM PARTY A (added after an earlier verdict; Party A had seen that verdict and Party B's account; Party B has not answered it):");
    const view = await getOwner(o, id);
    expect(view.verdicts).toHaveLength(2);
    const latest = view.verdicts[1];
    expect(latest.appealId).toBe(view.appeals[0].id);
    expect(latest.result.appeal).toEqual({
      by: "a",
      outcome: "overturned",
      previous_id: view.verdicts[0].id,
      previous_verdict: "side_a",
      previous_confidence: 4,
      confidence_change: -1,
      summary: "The receipt settled the disputed payment.",
    });
    expect(view.appeals[0]).toMatchObject({ status: "judged", outcome: "overturned", verdictId: latest.id });
    expect(view.appeal.blockedBy).toBe("appeal_used");
    expect(await usage(o)).toEqual(["consumed", "consumed"]);
    const again = await ownerAppeal(o, id);
    expect(again.status).toBe(409);
    expect((await body(again)).code).toBe("appeal_used");
  });

  it("is closed before a verdict and while another appeal is judging", async () => {
    const o = await owner(3);
    const { data } = await create(o);
    expect((await body(await ownerAppeal(o, data.case.id))).code).toBe("case_closed");
    const r = await owner(2);
    const { o: o2, id, token } = await judgedCase(3, r);
    await ownerAppeal(o2, id);
    const busy = await respondentAppeal(token, r);
    expect((await body(busy)).code).toBe("in_progress");
    expect(await credits(r)).toBe(2);
  });

  it("an unrelated Premium account holding the link is not Party B", async () => {
    const { id, token, o, r } = await judgedCase();
    const stranger = await owner(2);
    expect((await getRespondent(token, stranger)).view!.appeal.blockedBy).toBe("not_party");
    const res = await respondentAppeal(token, stranger);
    expect(res.status).toBe(403);
    expect((await body(res)).code).toBe("not_party");
    expect((await body(await respondentAppeal(token, o))).code).toBe("not_party");
    expect(await credits(stranger)).toBe(2);
    const db = await getDb();
    expect((await db.execute({ sql: "SELECT respondent_user_id FROM cases WHERE id = ?", args: [id] })).rows[0].respondent_user_id).toBe(r);
    expect(await count("SELECT COUNT(*) AS n FROM case_appeals WHERE case_id = ?", [id])).toBe(0);
  });

  it("the respondent appeals once as Party B with their account; signed out is 401", async () => {
    const r = await owner(1);
    const { id, token } = await judgedCase(3, r);
    expect((await respondentAppeal(token, undefined)).status).toBe(401);
    const other = await owner(1);
    expect((await getRespondent(token, other)).view!.appeal.blockedBy).toBe("not_party");
    expect((await body(await respondentAppeal(token, other))).code).toBe("not_party");
    expect((await getRespondent(token, r)).view!.appeal).toEqual({ allowed: true, blockedBy: null });
    const res = await respondentAppeal(token, r);
    expect(res.status).toBe(202);
    const accepted = await body<{ case: CaseView; name_map: unknown[] }>(res);
    expect(accepted.case.role).toBe("respondent");
    expect(accepted.name_map).toEqual([{ original: "I", replacement: "Party B" }]);
    await drain();
    expect(m.judgeAnonymized.mock.calls.at(-1)![0].text).toContain("NEW CONTEXT FROM PARTY B");
    const db = await getDb();
    expect((await db.execute({ sql: "SELECT respondent_user_id FROM cases WHERE id = ?", args: [id] })).rows[0].respondent_user_id).toBe(r);
    expect(await usage(r)).toEqual(["consumed"]);
    expect((await body(await respondentAppeal(token, r))).code).toBe("appeal_used");
    expect((await getRespondent(token, r)).view!.appeal.blockedBy).toBe("appeal_used");
  });

  it("a respondent without Premium sees the upsell reason and gets 402 when trying", async () => {
    const r = uid("free");
    const { token } = await judgedCase(3, r);
    expect((await getRespondent(token, r)).view!.appeal.blockedBy).toBe("no_credits");
    const res = await respondentAppeal(token, r);
    expect(res.status).toBe(402);
  });

  it("a failed or refused re-judge refunds and the same party may try again", async () => {
    const { o, id } = await judgedCase();
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result(), { refused: true }));
    await ownerAppeal(o, id);
    await drain();
    let view = await getOwner(o, id);
    expect(view.appeals[0]).toMatchObject({ status: "failed", error: "refused" });
    expect(view.verdicts).toHaveLength(1);
    expect(view.appeal.allowed).toBe(true);
    expect(await usage(o)).toEqual(["consumed", "refunded"]);
    const appealId = view.appeals[0].id;
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result({ confidence: 5 })));
    expect((await ownerAppeal(o, id)).status).toBe(202);
    await drain();
    view = await getOwner(o, id);
    expect(view.appeals).toHaveLength(1);
    expect(view.appeals[0]).toMatchObject({ id: appealId, status: "judged", outcome: "upheld" });
    expect(view.verdicts[1].result.appeal!.confidence_change).toBe(1);
  });

  it("a re-judge that is a matter for support fails with its reason, refunds, and a retry clears it", async () => {
    const { o, id, token, r } = await judgedCase();
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result(), { refused: true, cantJudge: "support" }));
    await ownerAppeal(o, id);
    await drain();
    let view = await getOwner(o, id);
    expect(view.appeals[0]).toMatchObject({ status: "failed", error: "refused", reason: "support" });
    expect(view.verdicts).toHaveLength(1);
    expect(await usage(o)).toEqual(["consumed", "refunded"]);
    // The other party reads the failure, not why.
    const seen = await getRespondent(token, r);
    expect(seen.view!.appeals[0]).toMatchObject({ party: "a", status: "failed", error: "refused" });
    expect(seen.view!.appeals[0]).not.toHaveProperty("reason");

    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result({ confidence: 5 })));
    expect((await ownerAppeal(o, id)).status).toBe(202);
    await drain();
    view = await getOwner(o, id);
    expect(view.appeals[0]).toMatchObject({ status: "judged" });
    expect(view.appeals[0]).not.toHaveProperty("reason");
  });

  it("side B's support reason goes only to the account that holds the seat", async () => {
    const r = await owner(2);
    const { o, id, token } = await judgedCase(3, r);
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result(), { refused: true, cantJudge: "support" }));
    expect((await respondentAppeal(token, r)).status).toBe(202);
    await drain();

    const mine = await getRespondent(token, r);
    expect(mine.view!.appeals[0]).toMatchObject({ party: "b", status: "failed", error: "refused", reason: "support" });
    // A link alone proves nothing: signed out, a stranger, and the owner opening the link.
    const stranger = await owner(1);
    for (const user of [undefined, stranger, o]) {
      const seen = await getRespondent(token, user);
      expect(seen.view!.appeals[0]).toMatchObject({ party: "b", status: "failed", error: "refused" });
      expect(seen.view!.appeals[0]).not.toHaveProperty("reason");
    }
    // The owner's own view of the case shows no reason on side B's appeal either.
    expect((await getOwner(o, id)).appeals[0]).not.toHaveProperty("reason");
  });

  it("an appeal answers the latest verdict even if another appeal was judged while it was being anonymized", async () => {
    const r = await owner(2);
    const { o, id, token } = await judgedCase(3, r);
    const base = m.anonymizeSubmission.getMockImplementation()!;
    m.anonymizeSubmission.mockImplementationOnce(async (input: Parameters<typeof base>[0]) => {
      // While Party A's context is being anonymized, Party B's appeal goes in and is judged.
      expect((await respondentAppeal(token, r)).status).toBe(202);
      await drain();
      return base(input);
    });
    // Judged in this order: Party B's appeal, then Party A's.
    m.judgeAnonymized
      .mockResolvedValueOnce(okOutcome(result({ verdict: "side_b", confidence: 3 })))
      .mockResolvedValueOnce(okOutcome(result({ verdict: "side_b", confidence: 2 })));
    expect((await ownerAppeal(o, id)).status).toBe(202);
    await drain();
    const view = await getOwner(o, id);
    expect(view.verdicts).toHaveLength(3);
    const last = view.verdicts[2].result.appeal!;
    // Compared with verdict 2 (Party B's appeal), not the original verdict 1.
    expect(last.previous_id).toBe(view.verdicts[1].id);
    expect(last).toMatchObject({ by: "a", outcome: "upheld", previous_verdict: "side_b", previous_confidence: 3, confidence_change: -1 });
  });

  it("a case judged on the owner's side alone gets the one-sided appeal note", async () => {
    const o = await owner(3);
    const { data } = await create(o);
    await judgeNow(o, data.case.id);
    await drain();
    expect((await ownerAppeal(o, data.case.id)).status).toBe(202);
    await drain();
    const call = m.judgeAnonymized.mock.calls.at(-1)![0];
    expect(call.twoSided).toBeUndefined();
    expect(call.appeal).toMatch(/^An earlier verdict exists and Party A, the only party who wrote an account/);
    expect(call.appeal).not.toContain("carry less weight than claims both accounts address");
  });

  it("logs every model step of a case with its id: each anonymize call, judging and the appeal summary", async () => {
    const { o, id } = await judgedCase();
    await ownerAppeal(o, id);
    await drain();
    const lines = vi.mocked(console.info).mock.calls.map((c) => String(c[0]));
    for (const step of ["anonymize_a", "anonymize_b", "anonymize_appeal_a", "appeal_summary"]) {
      expect(lines.some((l) => l.startsWith(`[cases] usage case=${id} step=${step} outcome=ok`))).toBe(true);
    }
    expect(lines.filter((l) => l.startsWith("[premium] test") && l.endsWith(`case=${id}`))).toHaveLength(2);
  });

  it("an appeal Idempotency-Key replays without a second charge", async () => {
    const { o, id } = await judgedCase();
    await ownerAppeal(o, id, undefined, { "idempotency-key": "ap-1" });
    await drain();
    const again = await ownerAppeal(o, id, undefined, { "idempotency-key": "ap-1" });
    expect(again.status).toBe(202);
    expect((await body(again)).replayed).toBe(true);
    expect(await usage(o)).toEqual(["consumed", "consumed"]);
  });
});

describe("list and account deletion", () => {
  it("lists the owner's cases newest first with a cursor", async () => {
    const o = await owner(5);
    for (let i = 0; i < 3; i++) await create(o);
    const page = async (q: string) =>
      body<{ cases: { id: string; status: string }[]; next: string | null }>(
        await http.listCasesHandler(req("GET", `/api/v1/cases${q}`, { user: o })),
      );
    const first = await page("?limit=2");
    expect(first.cases).toHaveLength(2);
    expect(first.next).not.toBeNull();
    const second = await page(`?limit=2&before=${encodeURIComponent(first.next!)}`);
    expect(second.cases.length).toBeGreaterThanOrEqual(1);
    expect(second.cases.map((c) => c.id)).not.toContain(first.cases[0].id);
    expect((await http.listCasesHandler(req("GET", "/api/v1/cases?limit=99", { user: o }))).status).toBe(400);
    expect((await http.listCasesHandler(req("GET", "/api/v1/cases"))).status).toBe(401);
  });

  it("account removal blanks the owner's and the respondent's sides, keeps every row, and closes their links", async () => {
    const o = await owner(3);
    const { data } = await create(o, { evidence: [`good:u:${o}`] });
    await respond(tokenOf(data.case));
    await drain();
    const verdictId = (await getOwner(o, data.case.id)).verdicts[0].id;
    await saveTranslation(verdictId, "tr", result({ lang: "tr" }));
    // The same user is the bound respondent on someone else's case.
    const other = await owner(2);
    const theirs = (await create(other)).data.case;
    await respond(tokenOf(theirs));
    await drain();
    await setCase(theirs.id, "respondent_user_id = ?", [o]);

    await removeUserData(o);
    for (const t of ["cases WHERE id", "case_sides WHERE case_id", "case_evidence WHERE case_id", "case_verdicts WHERE case_id"]) {
      expect(await count(`SELECT count(*) AS n FROM ${t} = ?`, [data.case.id])).toBeGreaterThan(0);
    }
    expect(await count("SELECT count(*) AS n FROM verdicts WHERE id = ?", [verdictId])).toBe(1);
    expect(await count("SELECT count(*) AS n FROM verdict_translations WHERE id = ?", [verdictId])).toBe(1);
    const db = await getDb();
    const mine = (await db.execute({ sql: "SELECT removed_a_at, display_a_sealed FROM cases WHERE id = ?", args: [data.case.id] })).rows[0];
    expect(mine.removed_a_at).not.toBeNull();
    expect(await count("SELECT count(*) AS n FROM originals WHERE case_id = ? AND party = 'a' AND sealed IS NOT NULL", [data.case.id])).toBe(0);
    const theirsRow = (await db.execute({ sql: "SELECT respondent_user_id, removed_b_at FROM cases WHERE id = ?", args: [theirs.id] })).rows[0];
    expect(theirsRow.respondent_user_id).toBeNull();
    expect(theirsRow.removed_b_at).not.toBeNull();
    expect(await count("SELECT count(*) AS n FROM originals WHERE case_id = ? AND party = 'b' AND sealed IS NOT NULL", [theirs.id])).toBe(0);
    expect(await count("SELECT count(*) AS n FROM originals WHERE case_id = ? AND party = 'a' AND sealed IS NOT NULL", [theirs.id])).toBe(1);
    // Every verdict of both cases now answers 410 on its public read.
    const removed = await publicVerdict.GET(new Request(`${ORIGIN}/api/v1/verdicts/${verdictId}`), {
      params: Promise.resolve({ id: verdictId }),
    } as never);
    expect(removed.status).toBe(410);
  });
});


describe("originals, display names and removal of a side", () => {
  async function judged() {
    const o = await owner(3);
    const raw = `${SIDE_A}  `;
    const created = await http.createCaseHandler(
      req("POST", "/api/v1/cases", {
        user: o,
        body: { text: raw, lang: "en", tier: "premium", displayName: "Aytu", evidence: [`good:u:${o}`] },
      }),
    );
    const c = (await body<{ case: CaseView }>(created)).case;
    const token = tokenOf(c);
    const r = uid("resp");
    await http.respondPostHandler(
      req("POST", `/api/v1/respond/${token}`, { user: r, ip: ip(), body: { text: SIDE_B, displayName: "Deniz", turnstileToken: "t" } }),
      token,
    );
    await drain();
    return { o, id: c.id, token, r, raw };
  }

  const ownerOriginals = async (o: string, id: string) =>
    body<CaseOriginalsResponse>(await http.caseOriginalsHandler(req("GET", `/api/v1/cases/${id}/originals`, { user: o }), id));

  it("seals each side exactly as sent; each party reads only their own original and names", async () => {
    const { o, id, token, r, raw } = await judged();
    const own = await ownerOriginals(o, id);
    expect(own.party).toBe("a");
    expect(own.side.status).toBe("stored");
    expect(own.side.original?.text).toBe(raw);
    expect(own.side.original?.evidence).toEqual([{ kind: "chat", transcript: "21:02 ME: did you pay?" }]);
    expect(own.side.original?.nameMap).toContainEqual({ original: "Deniz", replacement: "Party B" });
    expect(own.appeal).toBeNull();
    const theirsRes = await http.respondOriginalsHandler(
      req("GET", `/api/v1/respond/${token}/originals`, { user: r }),
      token,
    );
    const theirs = await body<CaseOriginalsResponse>(theirsRes);
    expect(theirs.party).toBe("b");
    expect(theirs.side.original?.text).toBe(SIDE_B);
    // The owner holds the invite link too, but is not Party B; nor is a stranger.
    expect((await http.respondOriginalsHandler(req("GET", `/api/v1/respond/${token}/originals`, { user: o }), token)).status).toBe(403);
    expect((await http.respondOriginalsHandler(req("GET", `/api/v1/respond/${token}/originals`), token)).status).toBe(401);
    expect((await http.respondOriginalsHandler(req("GET", `/api/v1/respond/${token}/originals`, { user: uid("stranger") }), token)).status).toBe(403);
    expect((await http.caseOriginalsHandler(req("GET", `/api/v1/cases/${id}/originals`, { user: await owner(0) }), id)).status).toBe(404);

    const ov = await getOwner(o, id);
    expect(ov.names).toContainEqual({ original: "Deniz", replacement: "Party B" });
    expect(ov.display).toEqual({ namesVisible: true, a: "Aytu", b: "Deniz" });
    expect(ov.yourOriginal).toBe("stored");
    expect((await getRespondent(token, r)).view!.names).toEqual([{ original: "I", replacement: "Party B" }]);
    expect((await getRespondent(token)).view!.names).toBeNull();
    expect((await getRespondent(token, o)).view!.names).toBeNull();
    // Holding the invite link proves nothing: no display names either.
    expect((await getRespondent(token)).view!.display).toEqual({ namesVisible: true, a: null, b: null });
    expect((await getRespondent(token, o)).view!.display).toEqual({ namesVisible: true, a: null, b: null });
    expect((await getRespondent(token, r)).view!.display).toEqual({ namesVisible: true, a: "Aytu", b: "Deniz" });

    const db = await getDb();
    const rows = (await db.execute({ sql: "SELECT subject, sealed FROM originals WHERE case_id = ?", args: [id] })).rows;
    expect(rows.map((r) => String(r.subject)).sort()).toEqual([`case:${id}:side:a`, `case:${id}:side:b`]);
    for (const r of rows) {
      expect(String(r.sealed)).toMatch(/^v1\./);
      expect(String(r.sealed)).not.toContain("Deniz");
    }
    const caseRow = (await db.execute({ sql: "SELECT display_a_sealed, display_b_sealed FROM cases WHERE id = ?", args: [id] })).rows[0];
    expect(String(caseRow.display_a_sealed)).toMatch(/^v1\./);
    expect(String(caseRow.display_b_sealed)).not.toContain("Deniz");
    // Every case verdict has an ownership row; the share page shows the typed names.
    const vid = ov.verdicts[0].id;
    expect(await count("SELECT count(*) AS n FROM verdict_meta WHERE verdict_id = ? AND kind = 'case' AND case_id = ?", [vid, id])).toBe(1);
    const pub = await body<{ display: unknown }>(
      await publicVerdict.GET(new Request(`${ORIGIN}/api/v1/verdicts/${vid}`), { params: Promise.resolve({ id: vid }) } as never),
    );
    expect(pub.display).toEqual({ a: "Aytu", b: "Deniz", others: {} });
  });

  it("an appeal's original is sealed too; a retry after a failed attempt replaces it", async () => {
    const { o, id } = await judged();
    m.judgeAnonymized.mockResolvedValueOnce({ status: "failed", code: "unavailable", error: "x" });
    expect((await ownerAppeal(o, id, "First try: the receipt shows the payment on April 3rd.")).status).toBe(202);
    await drain();
    expect((await ownerAppeal(o, id, "Second try: the bank record shows April 3rd clearly.")).status).toBe(202);
    await drain();
    const own = await ownerOriginals(o, id);
    expect(own.appeal?.status).toBe("stored");
    expect(own.appeal?.original?.text).toBe("Second try: the bank record shows April 3rd clearly.");
    expect(await count("SELECT count(*) AS n FROM originals WHERE case_id = ? AND kind = 'appeal'", [id])).toBe(1);
  });

  it("display names: each party edits only their own; only the owner flips the switch", async () => {
    const { o, id, token, r } = await judged();
    const patchOwner = (b: unknown, extra: Opts = {}) =>
      http.caseDisplayHandler(req("PATCH", `/api/v1/cases/${id}/display`, { user: o, body: b, ...extra }), id);
    let v = (await body<{ case: CaseView }>(await patchOwner({ displayName: "Ayt" }))).case;
    expect(v.display).toEqual({ namesVisible: true, a: "Ayt", b: "Deniz" });
    expect((await patchOwner({ displayName: "Party B" })).status).toBe(400);
    expect((await patchOwner({ namesVisible: false }, { via: "cookie", headers: { "x-test-cross": "1" } })).status).toBe(403);
    v = (await body<{ case: CaseView }>(await patchOwner({ namesVisible: false }))).case;
    expect(v.display.namesVisible).toBe(false);
    const vid = v.verdicts[0].id;
    const pub = await body<{ display: unknown }>(
      await publicVerdict.GET(new Request(`${ORIGIN}/api/v1/verdicts/${vid}`), { params: Promise.resolve({ id: vid }) } as never),
    );
    expect(pub.display).toBeNull();
    // Names off: each party sees only their own name; the invite link alone shows none.
    expect((await getOwner(o, id)).display).toEqual({ namesVisible: false, a: "Ayt", b: null });
    expect((await getRespondent(token, r)).view!.display).toEqual({ namesVisible: false, a: null, b: "Deniz" });
    expect((await getRespondent(token)).view!.display).toEqual({ namesVisible: false, a: null, b: null });
    const patchB = (b: unknown, user = r) =>
      http.respondDisplayHandler(req("PATCH", `/api/v1/respond/${token}/display`, { user, body: b }), token);
    const okB = await patchB({ displayName: "D" });
    expect(okB.status).toBe(200);
    expect((await body<{ case: CaseView }>(okB)).case.display.b).toBe("D");
    expect((await patchB({ namesVisible: true })).status).toBe(403);
    expect((await patchB({ displayName: "X" }, uid("stranger"))).status).toBe(403);
    expect((await patchB({ displayName: "X" }, "")).status).toBe(401);
  });

  it("real names stay off the share page and cannot be turned on while anyone on the case is under 18", async () => {
    const { o, id, r, token } = await judged();
    const db = await getDb();
    const vid = (await getOwner(o, id)).verdicts[0].id;
    const shown = async () =>
      (await body<{ display: unknown }>(
        await publicVerdict.GET(new Request(`${ORIGIN}/api/v1/verdicts/${vid}`), { params: Promise.resolve({ id: vid }) } as never),
      )).display;
    const patch = (b: unknown) => http.caseDisplayHandler(req("PATCH", `/api/v1/cases/${id}/display`, { user: o, body: b }), id);
    const teenOn = (dob: string) => db.execute({ sql: 'INSERT OR REPLACE INTO "user" (id, age_dob) VALUES (?, ?)', args: [r, dob] });
    const stored = async () => Number((await db.execute({ sql: "SELECT names_visible FROM cases WHERE id = ?", args: [id] })).rows[0].names_visible);

    expect(await shown()).toEqual({ a: "Aytu", b: "Deniz", others: {} });
    // A teen who joined after the names were switched on: the page ignores the switch.
    await teenOn("2030-01-01");
    expect(await shown()).toBeNull();
    expect(await stored()).toBe(1);
    // The views say names are off, not what is stored.
    expect((await getOwner(o, id)).display.namesVisible).toBe(false);
    expect((await getRespondent(token, r)).view!.display.namesVisible).toBe(false);
    // Turning names off is fine; turning them on again is refused whatever is stored.
    expect((await patch({ namesVisible: false })).status).toBe(200);
    const refused = await patch({ namesVisible: true });
    expect(refused.status).toBe(403);
    expect((await body<{ code: string }>(refused)).code).toBe("not_for_teens");
    expect((await patch({ namesVisible: true, displayName: "Ayt" })).status).toBe(403);
    expect(await stored()).toBe(0);
    // A blocked account (no date on file) counts as well.
    await db.execute({ sql: 'INSERT OR REPLACE INTO "user" (id, age_blocked_at) VALUES (?, ?)', args: [r, "2026-10-01T00:00:00.000Z"] });
    expect((await patch({ namesVisible: true })).status).toBe(403);
    expect(await shown()).toBeNull();
    // The teen turns 18: the owner's switch counts again.
    await teenOn("1990-01-01");
    expect((await patch({ namesVisible: true })).status).toBe(200);
    expect(await shown()).toEqual({ a: "Aytu", b: "Deniz", others: {} });
  });

  it("the respondent removes their side: every link closes, the owner keeps their original, no row is deleted", async () => {
    const { o, id, token, r } = await judged();
    const vid = (await getOwner(o, id)).verdicts[0].id;
    const before = await count("SELECT count(*) AS n FROM verdicts", []);
    const rm = (b: unknown, user = r) =>
      http.respondRemovalHandler(req("POST", `/api/v1/respond/${token}/removal`, { user, body: b }), token);
    expect((await rm({ confirm: "remove" }, uid("stranger"))).status).toBe(403);
    expect((await rm({ confirm: "remove" }, "")).status).toBe(401);
    expect((await rm({ confirm: "nope" })).status).toBe(400);
    const res = await rm({ confirm: "remove" });
    expect(res.status).toBe(200);
    const out = await body<{ removed: boolean; removedAt: string; case: CaseView }>(res);
    expect(out.case.removed?.parties).toEqual(["b"]);
    expect(await count("SELECT count(*) AS n FROM verdicts", [])).toBe(before);
    const pub = await publicVerdict.GET(new Request(`${ORIGIN}/api/v1/verdicts/${vid}`), { params: Promise.resolve({ id: vid }) } as never);
    expect(pub.status).toBe(410);
    expect(await count("SELECT count(*) AS n FROM originals WHERE case_id = ? AND party = 'b' AND sealed IS NOT NULL", [id])).toBe(0);
    expect((await ownerOriginals(o, id)).side.status).toBe("stored");
    const view = await getOwner(o, id);
    expect(view.removed).not.toBeNull();
    expect(view.sides.find((s) => s.party === "b")).toMatchObject({ text: "", evidence: [], removed: true });
    expect(view.verdicts).toHaveLength(1);
    expect(view.display.b).toBeNull();
    expect(view.appeal.allowed).toBe(false);
    expect((await ownerAppeal(o, id)).status).toBe(410);
    // Again: idempotent.
    expect((await body(await rm({ confirm: "remove" }))).removedAt).toBe(out.removedAt);
  });

  it("removal waits for the judges; a run that finishes after an account deletion is stored already removed", async () => {
    const o = await owner(3);
    const c = (await create(o)).data.case;
    await respond(tokenOf(c));
    const refused = await http.caseRemovalHandler(req("POST", `/api/v1/cases/${c.id}/removal`, { user: o, body: { confirm: "remove" } }), c.id);
    expect(refused.status).toBe(409);
    await removeUserData(o);
    await drain();
    const db = await getDb();
    const linked = (await db.execute({ sql: "SELECT verdict_id FROM case_verdicts WHERE case_id = ?", args: [c.id] })).rows[0];
    expect(linked).toBeDefined();
    expect(await count("SELECT count(*) AS n FROM verdict_meta WHERE verdict_id = ? AND removed_at IS NOT NULL", [String(linked.verdict_id)])).toBe(1);
  });

  it("a superseded judging run writes no verdict row at all", async () => {
    const o = await owner(3);
    const c = (await create(o)).data.case;
    await respond(tokenOf(c));
    const before = await count("SELECT count(*) AS n FROM verdicts", []);
    m.judgeAnonymized.mockImplementationOnce(async () => {
      // The sweep failed this run meanwhile: its token is no longer current.
      await setCase(c.id, "judging_token = ?", ["another-run"]);
      return okOutcome();
    });
    await drain();
    expect(await count("SELECT count(*) AS n FROM verdicts", [])).toBe(before);
    expect(await count("SELECT count(*) AS n FROM case_verdicts WHERE case_id = ?", [c.id])).toBe(0);
  });
});

describe("a case started before side A is written", () => {
  beforeEach(() => {
    m.anonymizeSubmission.mockClear();
    m.judgeAnonymized.mockClear();
  });

  async function createBare(ownerId: string, extra: Record<string, unknown> = {}) {
    const res = await http.createCaseHandler(req("POST", "/api/v1/cases", { user: ownerId, body: { lang: "en", ...extra } }));
    return { res, data: await body<{ case: CaseView; name_map: unknown[]; code?: string }>(res) };
  }

  function writeSide(ownerId: string, id: string, opts: Opts & { text?: string; evidence?: string[] } = {}) {
    const { text, evidence, ...rest } = opts;
    return http.writeSideHandler(
      req("POST", `/api/v1/cases/${id}/side`, {
        user: ownerId,
        ip: ip(),
        ...rest,
        body: { text: text ?? SIDE_A, ...(evidence ? { evidence } : {}) },
      }),
      id,
    );
  }

  const sideView = async (res: Response) => (await body<{ case: CaseView; name_map: unknown[]; replayed?: boolean }>(res)).case;

  /** Holds the next anonymization of `narrator` until released. */
  function holdAnonymize(narrator: string) {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let entered: () => void = () => {};
    const reached = new Promise<void>((r) => (entered = r));
    const normal = m.anonymizeSubmission.getMockImplementation()!;
    let held = false;
    m.anonymizeSubmission.mockImplementation(async (input: { narrator: string }) => {
      if (input.narrator === narrator && !held) {
        held = true;
        entered();
        await gate;
      }
      return normal(input);
    });
    return { reached, release };
  }

  it("is created without text: one unit held, no side A, a link, nothing to judge yet", async () => {
    const o = await owner(2);
    const { res, data } = await createBare(o);
    expect(res.status).toBe(201);
    const c = data.case;
    expect(c.status).toBe("awaiting_respondent");
    expect(c.sides).toEqual([]);
    expect(c.ownerSideMissing).toBe(true);
    expect(c.canJudgeNow).toBe(false);
    expect(c.respondentAnswered).toBe(false);
    expect(c.inviteUrl).toMatch(/^http:\/\/localhost:3600\/r\/[A-Za-z0-9_-]{22}$/);
    expect(data.name_map).toEqual([]);
    expect(m.anonymizeSubmission).not.toHaveBeenCalled();
    expect(await usage(o)).toEqual(["reserved"]);
    expect(await credits(o)).toBe(1);
    expect(await count("SELECT count(*) AS n FROM case_sides WHERE case_id = ?", [c.id])).toBe(0);
    expect((await getOwner(o, c.id)).ownerSideMissing).toBe(true);
    const resp = (await getRespondent(tokenOf(c))).view!;
    expect(resp.ownerSideMissing).toBe(true);
    expect(resp.sides).toEqual([]);
  });

  it("403 agreement_required when the owner writes side A without having agreed", async () => {
    const o = await owner(2);
    const c = (await createBare(o)).data.case;
    vi.mocked(agreementRefusal).mockResolvedValueOnce(agreementMissing());
    const refused = await writeSide(o, c.id);
    expect(refused.status).toBe(403);
    expect((await body(refused)).code).toBe("agreement_required");
    expect(m.anonymizeSubmission).not.toHaveBeenCalled();
    expect((await writeSide(o, c.id)).status).toBe(201);
  });

  it("evidence without text is invalid, and an empty text still fails validation", async () => {
    const o = await owner(2);
    const withImages = await createBare(o, { evidence: [`good:u:${o}`] });
    expect(withImages.res.status).toBe(400);
    expect(withImages.data.code).toBe("invalid");
    expect((await createBare(o, { text: "" })).data.code).toBe("too_short");
    expect(await usage(o)).toEqual([]);
    // An empty evidence list is the same as none.
    expect((await createBare(o, { evidence: [] })).res.status).toBe(201);
  });

  it("the old create path is unchanged: text is stored, side A is not missing, judge-now works", async () => {
    const o = await owner(2);
    const { data } = await create(o);
    expect(data.case.ownerSideMissing).toBe(false);
    expect(data.case.canJudgeNow).toBe(true);
    expect(data.case.sides).toHaveLength(1);
    expect(data.name_map).toEqual([
      { original: "I", replacement: "Party A" },
      { original: "Deniz", replacement: "Party B" },
    ]);
    expect((await judgeNow(o, data.case.id)).status).toBe(202);
  });

  it("owner first: writing side A stores it, the case keeps waiting, then the answer starts judging", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    const id = data.case.id;
    const token = tokenOf(data.case);
    const written = await writeSide(o, id, { headers: { "idempotency-key": "side-1" } });
    expect(written.status).toBe(201);
    const view = await sideView(written);
    expect(view.status).toBe("awaiting_respondent");
    expect(view.ownerSideMissing).toBe(false);
    expect(view.canJudgeNow).toBe(true);
    expect(view.sides.map((s) => s.party)).toEqual(["a"]);
    expect(view.sides[0].text).toContain("Party A paid the electricity bill");
    expect(view.inviteUrl).toContain(token);
    expect(m.scheduled).toHaveLength(0);
    expect(await usage(o)).toEqual(["reserved"]);

    // The respondent still sees no side A.
    const resp = (await getRespondent(token)).view!;
    expect(resp.ownerSideMissing).toBe(false);
    expect(resp.sides).toEqual([]);

    const answered = await respond(token);
    expect(answered.status).toBe(202);
    expect((await body<{ case: CaseView }>(answered)).case.status).toBe("judging");
    await drain();
    const done = await getOwner(o, id);
    expect(done.status).toBe("judged");
    expect(done.mode).toBe("two_sided");
    expect(done.sides.map((s) => s.party)).toEqual(["a", "b"]);
    expect(await usage(o)).toEqual(["consumed"]);
  });

  it("other side first: the answer is stored and the case keeps waiting; the owner's write starts judging", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    const id = data.case.id;
    const token = tokenOf(data.case);

    const r = uid("resp");
    const answered = await respond(token, { user: r, headers: { "idempotency-key": "ans-1" } });
    expect(answered.status).toBe(202);
    const out = await body<{ case: CaseView }>(answered);
    expect(out.case.status).toBe("awaiting_respondent");
    expect(out.case.respondentAnswered).toBe(true);
    expect(out.case.ownerSideMissing).toBe(true);
    expect(out.case.sides).toEqual([]);
    await drain();
    expect(m.judgeAnonymized).not.toHaveBeenCalled();
    expect(await usage(o)).toEqual(["reserved"]);

    // The owner sees that the other side wrote, but no link and no judge-now.
    const waiting = await getOwner(o, id);
    expect(waiting.status).toBe("awaiting_respondent");
    expect(waiting.respondentAnswered).toBe(true);
    expect(waiting.ownerSideMissing).toBe(true);
    expect(waiting.inviteUrl).toBeNull();
    expect(waiting.canJudgeNow).toBe(false);
    expect(waiting.sides).toEqual([]);
    const rotate = await http.rotateInviteHandler(req("POST", `/api/v1/cases/${id}/invite`, { user: o }), id);
    expect(rotate.status).toBe(409);

    // The respondent's view and replay work; a second answer is closed.
    const resp = (await getRespondent(token, r)).view!;
    expect(resp.respondentAnswered).toBe(true);
    expect(resp.ownerSideMissing).toBe(true);
    expect(resp.sides).toEqual([]);
    const replay = await respond(token, { user: r, headers: { "idempotency-key": "ans-1" } });
    expect(replay.status).toBe(202);
    expect((await body<{ replayed?: boolean }>(replay)).replayed).toBe(true);
    expect((await body(await respond(token))).code).toBe("case_closed");

    // judge-now is refused while side A is missing.
    const refused = await judgeNow(o, id);
    expect(refused.status).toBe(400);
    expect((await body(refused)).code).toBe("invalid");
    expect(m.scheduled).toHaveLength(0);

    const written = await writeSide(o, id);
    expect(written.status).toBe(201);
    const view = await sideView(written);
    expect(view.status).toBe("judging");
    expect(view.mode).toBe("two_sided");
    expect(view.ownerSideMissing).toBe(false);
    // Side A is anonymized with side B's material as the roster.
    const call = m.anonymizeSubmission.mock.calls.at(-1)![0];
    expect(call.narrator).toBe("Party A");
    expect(call.roster.context).toContain("Party B");
    await drain();
    const done = await getOwner(o, id);
    expect(done.status).toBe("judged");
    expect(done.sides.map((s) => s.party)).toEqual(["a", "b"]);
    const doc = m.judgeAnonymized.mock.calls.at(-1)![0].text as string;
    expect(doc).toMatch(/^PARTY A'S ACCOUNT/);
    expect(doc).toContain("PARTY B'S ACCOUNT");
    expect(await usage(o)).toEqual(["consumed"]);
    // After the verdict both views carry both sides, as before.
    expect((await getRespondent(token, r)).view!.sides.map((s) => s.party)).toEqual(["a", "b"]);
  });

  it("writing side A without a name keeps the one given at create", async () => {
    const o = await owner(2);
    const { data } = await createBare(o, { displayName: "Aytu" });
    expect(data.case.display.a).toBe("Aytu");
    const view = await sideView(await writeSide(o, data.case.id));
    expect(view.display.a).toBe("Aytu");
  });

  it("a second write of side A is a retry: ok with the current view, nothing changes", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    const first = await writeSide(o, data.case.id);
    expect(first.status).toBe(201);
    const text = (await sideView(first)).sides[0].text;
    const retry = await writeSide(o, data.case.id, { text: "I want to say something else entirely about the bill." });
    expect(retry.status).toBe(200);
    const view = await sideView(retry);
    expect(view.sides[0].text).toBe(text);
    expect(await count("SELECT count(*) AS n FROM case_sides WHERE case_id = ?", [data.case.id])).toBe(1);
    // A case created with text counts as written too.
    const withText = (await create(o)).data.case;
    expect((await writeSide(o, withText.id)).status).toBe(200);
  });

  it("writing side A is the owner's alone, and needs a valid body", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    const id = data.case.id;
    expect((await http.writeSideHandler(req("POST", `/api/v1/cases/${id}/side`, { body: { text: SIDE_A } }), id)).status).toBe(401);
    expect((await writeSide(uid("other"), id)).status).toBe(404);
    expect((await body(await writeSide(o, id, { text: "short" }))).code).toBe("too_short");
    expect((await body(await writeSide(o, id, { evidence: ["good:u:someone-else"] }))).code).toBe("evidence_invalid");
    const withImage = await writeSide(o, id, { evidence: [`good:u:${o}`] });
    expect(withImage.status).toBe(201);
    expect((await sideView(withImage)).sides[0].evidence).toHaveLength(1);
  });

  it("races: both sides written at the same moment end up judging, never both stored and waiting", async () => {
    // The answer is anonymized while side A lands: it goes again with side A in.
    {
      const o = await owner(2);
      const { data } = await createBare(o);
      const token = tokenOf(data.case);
      const held = holdAnonymize("Party B");
      const answering = respond(token);
      await held.reached;
      expect((await writeSide(o, data.case.id)).status).toBe(201);
      held.release();
      const res = await answering;
      expect(res.status).toBe(202);
      expect((await body<{ case: CaseView }>(res)).case.status).toBe("judging");
      await drain();
      expect(m.judgeAnonymized).toHaveBeenCalledTimes(1);
      const view = await getOwner(o, data.case.id);
      expect(view.status).toBe("judged");
      expect(view.sides.map((s) => s.party)).toEqual(["a", "b"]);
      expect(await usage(o)).toEqual(["consumed"]);
    }
    m.judgeAnonymized.mockClear();
    // Side A is anonymized while the answer lands: it goes again and starts judging.
    {
      const o = await owner(2);
      const { data } = await createBare(o);
      const token = tokenOf(data.case);
      const held = holdAnonymize("Party A");
      const writing = writeSide(o, data.case.id);
      await held.reached;
      expect((await respond(token)).status).toBe(202);
      held.release();
      const res = await writing;
      expect(res.status).toBe(201);
      expect((await sideView(res)).status).toBe("judging");
      await drain();
      expect(m.judgeAnonymized).toHaveBeenCalledTimes(1);
      expect((await getOwner(o, data.case.id)).sides.map((s) => s.party)).toEqual(["a", "b"]);
      expect(await usage(o)).toEqual(["consumed"]);
    }
    m.judgeAnonymized.mockClear();
    // Fired together, in whatever order they land.
    for (let i = 0; i < 4; i++) {
      const o = await owner(2);
      const { data } = await createBare(o);
      const [a, b] = await Promise.all([writeSide(o, data.case.id), respond(tokenOf(data.case))]);
      expect([a.status, b.status]).toEqual([201, 202]);
      expect(await count("SELECT count(*) AS n FROM case_sides WHERE case_id = ?", [data.case.id])).toBe(2);
      expect((await getOwner(o, data.case.id)).status).toBe("judging");
      await drain();
      expect((await getOwner(o, data.case.id)).status).toBe("judged");
    }
    expect(m.judgeAnonymized).toHaveBeenCalledTimes(4);
  });

  it("two answers at once store one", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    const token = tokenOf(data.case);
    const [x, y] = await Promise.all([respond(token), respond(token)]);
    expect([x.status, y.status].sort()).toEqual([202, 409]);
    expect(await count("SELECT count(*) AS n FROM case_sides WHERE case_id = ? AND party = 'b'", [data.case.id])).toBe(1);
  });

  it("judge-now is refused on the server while side A is missing, in every state", async () => {
    const o = await owner(3);
    const { data } = await createBare(o);
    const id = data.case.id;
    const refused = await judgeNow(o, id);
    expect(refused.status).toBe(400);
    expect((await body(refused)).code).toBe("invalid");
    await setCase(id, "expires_at = ?", [new Date(Date.now() - 1000).toISOString()]);
    expect((await judgeNow(o, id, {})).status).toBe(400);
    expect((await judgeNow(o, id)).status).toBe(400);
    expect((await getOwner(o, id)).canJudgeNow).toBe(false);
    expect(m.scheduled).toHaveLength(0);
    expect(await credits(o)).toBe(2);
  });

  it("expiry refunds the held unit when nobody wrote, and when the other side wrote and the owner never did", async () => {
    const o = await owner(3);
    const nobody = (await createBare(o)).data.case;
    const answered = (await createBare(o)).data.case;
    expect((await respond(tokenOf(answered))).status).toBe(202);
    expect(await credits(o)).toBe(1);
    const past = new Date(Date.now() - 1000).toISOString();
    await setCase(nobody.id, "expires_at = ?", [past]);
    await setCase(answered.id, "expires_at = ?", [past]);
    await sweepCases();
    expect(await credits(o)).toBe(3);
    expect(await usage(o)).toEqual(["refunded", "refunded"]);
    for (const c of [nobody, answered]) {
      const view = await getOwner(o, c.id);
      expect(view.status).toBe("expired");
      expect(view.ownerSideMissing).toBe(true);
      expect(view.canJudgeNow).toBe(false);
      const late = await writeSide(o, c.id);
      expect(late.status).toBe(410);
      expect((await body(late)).code).toBe("case_expired");
    }
    await sweepCases();
    expect(await credits(o)).toBe(3);
  });

  it("the respondent removing a waiting answer closes the case and refunds the held unit once", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    const token = tokenOf(data.case);
    const r = uid("resp");
    await respond(token, { user: r });
    expect(await credits(o)).toBe(1);
    const rm = () =>
      http.respondRemovalHandler(
        req("POST", `/api/v1/respond/${token}/removal`, { user: r, body: { confirm: "remove" } }),
        token,
      );
    const res = await rm();
    expect(res.status).toBe(200);
    expect((await body<{ case: CaseView }>(res)).case.removed?.parties).toEqual(["b"]);
    expect(await credits(o)).toBe(2);
    expect(await usage(o)).toEqual(["refunded"]);
    expect((await rm()).status).toBe(200);
    expect(await credits(o)).toBe(2);
    const view = await getOwner(o, data.case.id);
    expect(view.status).toBe("expired");
    expect(view.ownerSideMissing).toBe(false);
    const late = await writeSide(o, data.case.id);
    expect((await body(late)).code).toBe("removed");
    expect((await body(await respond(token))).code).toBe("removed");
  });

  it("the owner removing a case with a waiting answer refunds the held unit", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    await respond(tokenOf(data.case));
    const res = await http.deleteCaseHandler(req("DELETE", `/api/v1/cases/${data.case.id}`, { user: o }), data.case.id);
    expect(res.status).toBe(200);
    expect(await credits(o)).toBe(2);
    expect(await usage(o)).toEqual(["refunded"]);
  });

  it("lists a waiting case with the answer flag and no excerpt", async () => {
    const o = await owner(2);
    const { data } = await createBare(o);
    await respond(tokenOf(data.case));
    const list = await body<{ cases: { id: string; respondentAnswered: boolean; excerpt: string | null; status: string }[] }>(
      await http.listCasesHandler(req("GET", "/api/v1/cases", { user: o })),
    );
    expect(list.cases[0]).toMatchObject({ id: data.case.id, respondentAnswered: true, excerpt: null, status: "awaiting_respondent" });
  });
});

describe("push hooks", () => {
  beforeEach(enablePush);
  afterEach(disablePush);

  async function pushUser(id: string) {
    const db = await getDb();
    const now = new Date().toISOString();
    await db.execute({ sql: 'INSERT OR REPLACE INTO "user" (id, age_confirmed_at, age_dob_at) VALUES (?, ?, ?)', args: [id, now, now] });
    await registerDevice(id, `sess-${id}`, `dev-${id}`.slice(0, 40), { platform: "ios", token: `tok-${id}-`.padEnd(48, "e"), appVersion: "1", locale: "en" });
  }
  const queued = async (id: string) =>
    (await (await getDb()).execute({ sql: "SELECT kind, ref FROM push_outbox WHERE user_id = ? ORDER BY created_at, id", args: [id] })).rows.map((r) => ({
      kind: String(r.kind),
      ref: String(r.ref),
    }));
  const attemptTokenOf = async (appealId: string) =>
    String((await (await getDb()).execute({ sql: "SELECT attempt_token FROM case_appeals WHERE id = ?", args: [appealId] })).rows[0].attempt_token);
  const bare = async (ownerId: string) => {
    const res = await http.createCaseHandler(req("POST", "/api/v1/cases", { user: ownerId, body: { lang: "en" } }));
    return (await body<{ case: CaseView }>(res)).case;
  };

  it("an answer that arrives before the owner wrote queues one 'answered' for the owner, and only them", async () => {
    const o = await owner(2);
    const r = uid("resp");
    await pushUser(o);
    await pushUser(r);
    const c = await bare(o);
    await respond(tokenOf(c), { user: r });
    await drain();
    expect(await queued(o)).toEqual([{ kind: "answered", ref: c.id }]);
    expect(await queued(r)).toEqual([]);
    await notifyOwnerSideWaiting((await getCase(c.id))!, ORIGIN);
    expect(await queued(o)).toHaveLength(1);
  });

  it("the person who answered is never told about it", async () => {
    const o = await owner(2);
    await pushUser(o);
    const c = await bare(o);
    await notifyOwnerSideWaiting((await getCase(c.id))!, ORIGIN, o);
    expect(await queued(o)).toEqual([]);
  });

  it("queues nothing while push is off", async () => {
    const o = await owner(2);
    const r = uid("resp");
    await pushUser(o);
    disablePush();
    const c = await bare(o);
    await respond(tokenOf(c), { user: r });
    await drain();
    expect(await queued(o)).toEqual([]);
  });

  it("a verdict goes to the owner and the respondent once, with the verdict as the round", async () => {
    const o = await owner(2);
    const r = uid("resp");
    await pushUser(o);
    await pushUser(r);
    const { data } = await create(o);
    await respond(tokenOf(data.case), { user: r });
    await drain();
    const view = await getOwner(o, data.case.id);
    const ref = `c:${data.case.id}:${view.verdicts[0].id}`;
    expect(await queued(o)).toEqual([{ kind: "verdict", ref }]);
    expect(await queued(r)).toEqual([{ kind: "verdict", ref }]);
  });

  it("a can't-judge result and a failed run tell the owner a failed push, and nobody else", async () => {
    const o = await owner(3);
    const r = uid("resp");
    await pushUser(o);
    await pushUser(r);
    const first = await create(o);
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result(), { refused: true }));
    await respond(tokenOf(first.data.case), { user: r });
    await drain();
    const second = await create(o);
    m.judgeAnonymized.mockResolvedValueOnce({ status: "failed", code: "unavailable", error: "down" });
    await respond(tokenOf(second.data.case), { user: r });
    await drain();
    const rows = await queued(o);
    expect(rows.map((x) => x.kind)).toEqual(["failed", "failed"]);
    expect(rows[0].ref.startsWith(`c:${first.data.case.id}:`)).toBe(true);
    expect(rows[1].ref.startsWith(`c:${second.data.case.id}:`)).toBe(true);
    expect(await queued(r)).toEqual([]);
  });

  it("an appeal round pings every party again under its own ref", async () => {
    const o = await owner(3);
    const r = uid("resp");
    await pushUser(o);
    await pushUser(r);
    const { data } = await create(o);
    await respond(tokenOf(data.case), { user: r });
    await drain();
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result({ verdict: "side_b" })));
    expect((await ownerAppeal(o, data.case.id)).status).toBe(202);
    await drain();
    const view = await getOwner(o, data.case.id);
    expect(view.verdicts).toHaveLength(2);
    for (const who of [o, r]) {
      expect((await queued(who)).map((q) => q.ref)).toEqual(view.verdicts.map((v) => `c:${data.case.id}:${v.id}`));
    }
  });

  it("a failed or refused appeal round tells only the person who appealed", async () => {
    const o = await owner(3);
    const r = uid("resp");
    await pushUser(o);
    await pushUser(r);
    const { data } = await create(o);
    await respond(tokenOf(data.case), { user: r });
    await drain();
    m.judgeAnonymized.mockResolvedValueOnce(okOutcome(result(), { refused: true }));
    await ownerAppeal(o, data.case.id);
    await drain();
    const view = await getOwner(o, data.case.id);
    const failed = (await queued(o)).filter((q) => q.kind === "failed");
    expect(failed).toEqual([{ kind: "failed", ref: `c:${data.case.id}:${view.appeals[0].id}:${await attemptTokenOf(view.appeals[0].id)}` }]);
    expect((await queued(r)).filter((q) => q.kind === "failed")).toEqual([]);
  });

  it("a push queue that cannot write changes neither the verdict nor the credit", async () => {
    const o = await owner(2);
    const r = uid("resp");
    await pushUser(o);
    const { data } = await create(o);
    const db = await getDb();
    await db.execute("ALTER TABLE push_outbox RENAME TO push_outbox_held");
    try {
      await respond(tokenOf(data.case), { user: r });
      await drain();
    } finally {
      await db.execute("ALTER TABLE push_outbox_held RENAME TO push_outbox");
    }
    const done = await getOwner(o, data.case.id);
    expect(done.status).toBe("judged");
    expect(await credits(o)).toBe(1);
    expect(await queued(o)).toEqual([]);
  });
});
