import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Report and Block against a real temporary database, with the model calls,
 * sessions and Turnstile mocked like the case tests. The report email goes
 * through a fake fetch.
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
  resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
  hasDeadBearer: async () => false,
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
  evidenceBlock: () => null,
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

const dir = mkdtempSync(path.join(tmpdir(), "verdict-report-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const http = await import("../lib/cases/http");
const ent = await import("../lib/entitlements");
const { getDb } = await import("../lib/db");
// The real table comes from Better Auth, which these tests do not load.
await (await getDb()).execute('CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)');
const { saveVerdictWithOriginals } = await import("../lib/originals/save");
const { removeUserData, operatorRemoveVerdict } = await import("../lib/originals/removal");
const reports = await import("../lib/reports/http");
const reportDb = await import("../lib/reports/db");
const blockHttp = await import("../lib/blocks/http");
const blockDb = await import("../lib/blocks/db");
const script = await import("../scripts/reports");
import type { CaseView } from "../lib/case-types";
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

const ORIGIN = "http://localhost:3700";
const SIDE_A = "I paid the electricity bill in April and Deniz says I never did. I have the receipt somewhere.";
const SIDE_B = "I asked about the April bill because the account showed it unpaid; my partner insists it was paid.";
const SIDES = { "judge-sides": "4" };

let n = 0;
const uid = (p = "user") => `${p}-${++n}-${Math.random().toString(36).slice(2, 7)}`;
const ip = () => `10.1.${Math.floor(++n / 250)}.${n % 250}`;

const RESULT: VerdictResult = {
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
};

type Opts = { user?: string; via?: "cookie" | "bearer"; cross?: boolean; body?: unknown };

function req(method: string, url: string, o: Opts = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": ip(), ...SIDES };
  if (o.user) headers["x-test-user"] = o.user;
  if (o.via) headers["x-test-via"] = o.via;
  if (o.cross) headers["x-test-cross"] = "1";
  return new Request(`${ORIGIN}${url}`, {
    method,
    headers,
    body: o.body === undefined ? undefined : typeof o.body === "string" ? o.body : JSON.stringify(o.body),
  });
}

async function body<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function rows(sql: string, args: string[] = []) {
  const db = await getDb();
  return (await db.execute({ sql, args })).rows.map((r) => ({ ...r }));
}

async function drain(): Promise<void> {
  while (m.scheduled.length) await m.scheduled.shift()!();
}

async function owner(): Promise<string> {
  const id = uid("owner");
  await ent.grantCredits({ userId: id, credits: 3, source: "admin", externalId: `g:${id}` });
  return id;
}

const tokenOf = (view: CaseView) => view.inviteUrl!.split("/r/")[1];

async function create(ownerId: string, extra: Record<string, unknown> = {}) {
  const res = await http.createCaseHandler(req("POST", "/api/v1/cases", { user: ownerId, body: { text: SIDE_A, lang: "en", ...extra } }));
  const data = await body<{ case: CaseView }>(res);
  return { id: data.case.id, token: tokenOf(data.case) };
}

const open = (token: string, user: string) =>
  http.respondOpenHandler(req("POST", `/api/v1/respond/${token}/open`, { user }), token);
const answer = (token: string, user: string, text = SIDE_B) =>
  http.respondPostHandler(req("POST", `/api/v1/respond/${token}`, { user, body: { text, turnstileToken: "t" } }), token);

/** A judged two-sided case: owner is A, `respondent` is B. */
async function judgedCase(o?: string, bob = uid("bob")) {
  o ??= await owner();
  const made = await create(o);
  expect((await answer(made.token, bob)).status).toBe(202);
  await drain();
  const [{ verdict_id }] = await rows("SELECT verdict_id FROM case_verdicts WHERE case_id = ?", [made.id]);
  return { ...made, owner: o, bob, verdictId: String(verdict_id) };
}

async function oneSided(ownerId: string): Promise<string> {
  const id = `v${++n}${Math.random().toString(36).slice(2, 8)}`;
  await saveVerdictWithOriginals({
    id,
    input: "Party B says Party A owes him for the ladder...",
    result: RESULT,
    kind: "premium",
    ownerUserId: ownerId,
    original: { v: 1, text: "raw", nameMap: [] },
  });
  return id;
}

const report = (user: string | undefined, target: unknown, reason: unknown = "harassment", note?: unknown, o: Opts = {}) =>
  reports.reportPostHandler(req("POST", "/api/v1/reports", { ...o, user, body: { target, reason, ...(note === undefined ? {} : { note }) } }));
const verdictTarget = (id: string) => ({ type: "verdict", id });
const sideTarget = (id: string, party: string) => ({ type: "side", case: id, party });

const block = (user: string | undefined, b: unknown, o: Opts = {}) =>
  blockHttp.blockPostHandler(req("POST", "/api/v1/blocks", { ...o, user, body: b }));
const listBlocks = (user?: string) => blockHttp.blockListHandler(req("GET", "/api/v1/blocks", { user }));
const unblock = (user: string | undefined, id: string) =>
  blockHttp.blockDeleteHandler(req("DELETE", `/api/v1/blocks/${id}`, { user }), id);

const sent: { to: string[]; subject: string; text: string }[] = [];
const pings: { url: string; init: RequestInit }[] = [];
let mailFails = false;

beforeEach(() => {
  m.scheduled.length = 0;
  sent.length = 0;
  pings.length = 0;
  mailFails = false;
  vi.stubEnv("CASES_ENABLED", "");
  vi.stubEnv("EVIDENCE_ENABLED", "");
  vi.stubEnv("PREMIUM_ENABLED", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Judge <no-reply@okjudge.test>");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).startsWith("https://ntfy.sh/")) {
        pings.push({ url: String(url), init });
        return new Response("{}", { status: 200 });
      }
      const b = JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string };
      if (b.to.includes("support@okjudge.com")) {
        if (mailFails) return new Response("no", { status: 500 });
        sent.push(b);
      }
      return new Response("{}", { status: 200 });
    }),
  );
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
        evidence: [],
        nameMap: [{ original: "I", replacement: input.narrator }],
        people: [],
      };
    },
  );
  m.verifyEvidenceTokens.mockReturnValue({ ok: true, items: [] });
  m.handleEvidenceUpload.mockImplementation(async () => Response.json({ items: [] }));
  m.judgeAnonymized.mockClear();
  m.judgeAnonymized.mockResolvedValue({ status: "ok", result: RESULT, input: "doc", refused: false, degraded: false });
  m.claudeJson.mockResolvedValue({ ok: true, data: { summary: "The receipt settled the disputed payment." } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("report: who may report what", () => {
  it("needs a sign-in and a valid body", async () => {
    const v = await oneSided(uid("w"));
    expect((await report(undefined, verdictTarget(v))).status).toBe(401);
    const u = uid();
    expect((await body(await report(u, verdictTarget(v), "rude"))).code).toBe("invalid");
    expect((await body(await report(u, verdictTarget(v), "other", "x".repeat(1001)))).code).toBe("invalid");
    expect((await body(await report(u, { type: "side", case: "abc", party: "z" }))).code).toBe("invalid");
    expect((await report(u, verdictTarget(v), "other", "x".repeat(1000))).status).toBe(200);
    expect((await report(uid(), verdictTarget(v), "other", "x", { cross: true, via: "cookie" })).status).toBe(403);
  });

  it("lets any signed-in account report a verdict it can open, and stores a reference only", async () => {
    const v = await oneSided(uid("writer"));
    const reporter = uid("rep");
    const res = await report(reporter, verdictTarget(v), "hate", "  slurs in the text  ");
    expect(res.status).toBe(200);
    expect(await body(res)).toEqual({ reported: true });
    const [row] = await rows("SELECT * FROM reports WHERE reporter_id = ?", [reporter]);
    expect(row).toMatchObject({ kind: "verdict", verdict_id: v, target_key: `verdict:${v}`, reason: "hate", note: "slurs in the text", status: "open" });
    expect(Object.keys(row).some((k) => /text|input/.test(k))).toBe(false);
    expect(row.emailed_at).not.toBeNull();
  });

  it("answers an unknown verdict 404 and a removed one 410", async () => {
    const reporter = uid();
    expect((await report(reporter, verdictTarget("nope-nope"))).status).toBe(404);
    const v = await oneSided(uid("writer"));
    await operatorRemoveVerdict(v);
    expect((await body(await report(reporter, verdictTarget(v)))).code).toBe("removed");
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id = ?", [reporter])).toHaveLength(0);
  });

  it("lets the owner and a bound side report each other's text, never their own, never a stranger", async () => {
    const c = await judgedCase();
    expect((await report(c.owner, sideTarget(c.id, "b"), "violence")).status).toBe(200);
    expect((await report(c.bob, sideTarget(c.id, "a"), "spam")).status).toBe(200);
    expect(await rows("SELECT kind, case_id, party FROM reports WHERE reporter_id IN (?, ?) ORDER BY party", [c.owner, c.bob])).toEqual([
      { kind: "side", case_id: c.id, party: "a" },
      { kind: "side", case_id: c.id, party: "b" },
    ]);
    const own = await report(c.owner, sideTarget(c.id, "a"));
    expect([own.status, (await body(own)).code]).toEqual([400, "invalid"]);
    const stranger = await report(uid("stranger"), sideTarget(c.id, "a"));
    expect([stranger.status, (await body(stranger)).code]).toEqual([404, "not_found"]);
    expect((await report(c.owner, sideTarget(c.id, "c"))).status).toBe(404);
    // The email carries the stored (anonymized) side text and the ids, not the original.
    const mail = sent.find((s) => s.text.includes(`${c.id}/b`))!;
    expect(mail.text).toContain("Party B");
    expect(mail.text).toContain(`Reporter: ${c.owner}`);
  });

  it("gives a seat that has not answered no right to report a side", async () => {
    const o = await owner();
    const made = await create(o, { sides: 3 });
    const bob = uid("bob");
    const carol = uid("carol");
    expect((await open(made.token, bob)).status).toBe(200);
    expect((await answer(made.token, carol)).status).toBe(202);
    expect((await report(bob, sideTarget(made.id, "c"))).status).toBe(404);
  });

  it("lets a person on a case verdict report it as a verdict too", async () => {
    const c = await judgedCase();
    expect((await report(c.bob, verdictTarget(c.verdictId), "other")).status).toBe(200);
  });
});

describe("report: repeats, the daily cap and the email", () => {
  it("counts the cap inside the insert, so parallel reports cannot pass it", async () => {
    const u = uid("racer");
    const ids = await Promise.all(Array.from({ length: 25 }, () => oneSided(uid("w"))));
    const made = await Promise.all(ids.map((id) => reportDb.addReport(u, { kind: "verdict", verdictId: id }, "spam", null)));
    expect(made.filter(Boolean)).toHaveLength(20);
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id = ?", [u])).toHaveLength(20);
  });

  it("treats a repeat of the same target by the same account as a quiet no-op", async () => {
    const v = await oneSided(uid("w"));
    const u = uid();
    const first = await body(await report(u, verdictTarget(v), "spam"));
    const again = await report(u, verdictTarget(v), "hate", "different");
    expect(again.status).toBe(200);
    expect(await body(again)).toEqual(first);
    const stored = await rows("SELECT reason, note FROM reports WHERE reporter_id = ?", [u]);
    expect(stored).toEqual([{ reason: "spam", note: null }]);
    expect(sent).toHaveLength(1);
    // Another account reporting the same target is its own report.
    expect((await report(uid(), verdictTarget(v), "spam")).status).toBe(200);
    expect(await rows("SELECT 1 FROM reports WHERE target_key = ?", [`verdict:${v}`])).toHaveLength(2);
  });

  it("stops an account at 20 reports a day, but still answers a repeat", async () => {
    const u = uid("busy");
    const ids = await Promise.all(Array.from({ length: 21 }, () => oneSided(uid("w"))));
    for (const id of ids.slice(0, 20)) expect((await report(u, verdictTarget(id), "spam")).status).toBe(200);
    const over = await report(u, verdictTarget(ids[20]));
    expect([over.status, (await body(over)).code]).toEqual([429, "rate_limited"]);
    expect(over.headers.get("retry-after")).toBe("3600");
    expect((await report(u, verdictTarget(ids[0]))).status).toBe(200);
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id = ?", [u])).toHaveLength(20);
    // Reports older than a day no longer count.
    const db = await getDb();
    await db.execute({ sql: "UPDATE reports SET created_at = ? WHERE reporter_id = ?", args: ["2020-01-01T00:00:00.000Z", u] });
    expect((await report(u, verdictTarget(ids[20]))).status).toBe(200);
  });

  it("marks intimate images URGENT 48h and no other reason", async () => {
    const v = await oneSided(uid("w"));
    await report(uid(), verdictTarget(v), "intimate_image", "a photo");
    await report(uid(), verdictTarget(v), "spam");
    expect(sent).toHaveLength(2);
    expect(sent[0].to).toEqual(["support@okjudge.com"]);
    expect(sent[0].subject.startsWith("URGENT 48h")).toBe(true);
    expect(sent[1].subject.startsWith("URGENT")).toBe(false);
    expect(sent[0].text).toContain("Party B says Party A owes him for the ladder");
    expect(sent[0].text).toContain(`Target: ${v}`);
    expect(sent[0].text).toContain("Reason: intimate_image");
  });

  it("pings ntfy with fixed text for an intimate image report only", async () => {
    vi.stubEnv("NTFY_TOPIC", "judge-test-topic");
    const v = await oneSided(uid("w"));
    await report(uid(), verdictTarget(v), "intimate_image", "a private note");
    await report(uid(), verdictTarget(v), "spam");
    await vi.waitFor(() => expect(pings).toHaveLength(1));
    expect(pings[0].url).toBe("https://ntfy.sh/judge-test-topic");
    expect(pings[0].init.method).toBe("POST");
    expect((pings[0].init.headers as Record<string, string>).Priority).toBe("high");
    expect(pings[0].init.body).toBe("Urgent report waiting in support@okjudge.com");
    expect(JSON.stringify(pings[0])).not.toContain(v);
  });

  it("uses NTFY_URL and NTFY_TOKEN when set", async () => {
    vi.stubEnv("NTFY_TOPIC", "t1");
    vi.stubEnv("NTFY_URL", "https://ntfy.example.org/");
    vi.stubEnv("NTFY_TOKEN", "tk_abc");
    vi.mocked(fetch).mockImplementation(async (url: unknown, init?: RequestInit) => {
      if (String(url).startsWith("https://ntfy.example.org/")) pings.push({ url: String(url), init: init! });
      return new Response("{}", { status: 200 });
    });
    const v = await oneSided(uid("w"));
    await report(uid(), verdictTarget(v), "intimate_image");
    await vi.waitFor(() => expect(pings).toHaveLength(1));
    expect(pings[0].url).toBe("https://ntfy.example.org/t1");
    expect((pings[0].init.headers as Record<string, string>).Authorization).toBe("Bearer tk_abc");
  });

  it("sends no ntfy ping without NTFY_TOPIC", async () => {
    vi.stubEnv("NTFY_TOPIC", "");
    const v = await oneSided(uid("w"));
    await report(uid(), verdictTarget(v), "intimate_image");
    await new Promise((r) => setTimeout(r, 20));
    expect(pings).toHaveLength(0);
  });

  it("keeps the report when the email fails and sends it again on a repeat", async () => {
    const v = await oneSided(uid("w"));
    const u = uid();
    mailFails = true;
    expect((await report(u, verdictTarget(v), "intimate_image")).status).toBe(200);
    expect((await rows("SELECT emailed_at FROM reports WHERE reporter_id = ?", [u]))[0].emailed_at).toBeNull();
    mailFails = false;
    expect((await report(u, verdictTarget(v), "intimate_image")).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect((await rows("SELECT emailed_at FROM reports WHERE reporter_id = ?", [u]))[0].emailed_at).not.toBeNull();
  });

  it("tells the reporter nothing about the other person", async () => {
    const c = await judgedCase();
    const res = await report(c.owner, sideTarget(c.id, "b"));
    expect(await body(res)).toEqual({ reported: true });
    expect(JSON.stringify([...res.headers])).not.toContain(c.bob);
  });
});

describe("report email: evidence and resending", () => {
  it("puts the reported side's own evidence in the email, not appeal or other sides' evidence", async () => {
    const c = await judgedCase();
    const db = await getDb();
    const ev = (id: string, party: string, appeal: string | null, t: string) =>
      db.execute({
        sql: "INSERT INTO case_evidence (id, case_id, party, appeal_id, seq, kind, transcript, created_at) VALUES (?, ?, ?, ?, 1, 'chat', ?, '2026-11-01T00:00:00.000Z')",
        args: [id, c.id, party, appeal, t],
      });
    await ev(uid("e"), "b", null, "BSIDE-EVIDENCE");
    await ev(uid("e"), "b", "appeal-1", "BAPPEAL-EVIDENCE");
    await ev(uid("e"), "a", null, "ASIDE-EVIDENCE");
    await report(c.owner, sideTarget(c.id, "b"));
    const text = sent[sent.length - 1].text;
    expect(text).toContain("BSIDE-EVIDENCE");
    expect(text).not.toContain("BAPPEAL-EVIDENCE");
    expect(text).not.toContain("ASIDE-EVIDENCE");
    const { reportContent } = await import("../lib/reports/text");
    expect((await reportContent({ kind: "side", caseId: c.id, party: "b" })).text).toContain("BSIDE-EVIDENCE");
  });

  it("sends a failed email to Sentry and resends it from the sweep, urgent first", async () => {
    const captured = vi.fn();
    vi.doMock("@sentry/nextjs", () => ({ captureException: captured }));
    vi.stubEnv("SENTRY_DSN", "https://k@o0.ingest.sentry.io/1");
    const { resendUnsentReports } = await import("../lib/reports/mail");
    await (await getDb()).execute("UPDATE reports SET emailed_at = created_at WHERE emailed_at IS NULL");
    const v = await oneSided(uid("w"));
    const u1 = uid();
    const u2 = uid();
    mailFails = true;
    await report(u1, verdictTarget(v), "spam");
    await report(u2, verdictTarget(v), "intimate_image");
    expect(captured).toHaveBeenCalledTimes(2);
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id IN (?, ?) AND emailed_at IS NULL", [u1, u2])).toHaveLength(2);
    expect(await resendUnsentReports()).toBe(0);
    mailFails = false;
    sent.length = 0;
    expect(await resendUnsentReports()).toBeGreaterThanOrEqual(2);
    const ours = sent.filter((s) => s.text.includes(`Target: ${v}`));
    expect(ours.map((s) => s.subject.startsWith("URGENT 48h"))).toEqual([true, false]);
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id IN (?, ?) AND emailed_at IS NULL", [u1, u2])).toHaveLength(0);
    vi.doUnmock("@sentry/nextjs");
  });
});

describe("removal by support", () => {
  it("removes a reported verdict through the removal path and resolves every report of it", async () => {
    const v = await oneSided(uid("w"));
    await report(uid(), verdictTarget(v), "hate");
    await report(uid(), verdictTarget(v), "spam");
    const [{ id }] = await rows("SELECT id FROM reports WHERE target_key = ? LIMIT 1", [`verdict:${v}`]);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await script.run({ kind: "remove", id: String(id) })).toBe(0);
    const [meta] = await rows("SELECT removed_at, removal_reason FROM verdict_meta WHERE verdict_id = ?", [v]);
    expect(meta.removed_at).not.toBeNull();
    expect(meta.removal_reason).toBe("operator");
    expect(await rows("SELECT 1 FROM verdicts WHERE id = ?", [v])).toHaveLength(1);
    expect(await rows("SELECT status, resolution FROM reports WHERE target_key = ?", [`verdict:${v}`])).toEqual([
      { status: "resolved", resolution: "removed" },
      { status: "resolved", resolution: "removed" },
    ]);
    // The share page now answers removed.
    expect((await body(await report(uid(), verdictTarget(v)))).code).toBe("removed");
  });

  it("refuses a case verdict and points to the side or the case", async () => {
    const c = await judgedCase();
    await report(c.bob, verdictTarget(c.verdictId), "other");
    const [{ id }] = await rows("SELECT id FROM reports WHERE verdict_id = ?", [c.verdictId]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await script.run({ kind: "remove", id: String(id) })).toBe(1);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain(`remove-case ${c.id}`);
    expect(String(err.mock.calls.at(-1)?.[0])).toContain(`reports.ts resolve ${String(id)}`);
    expect((await rows("SELECT status FROM reports WHERE id = ?", [String(id)]))[0].status).toBe("open");
    // Once the side is dealt with through originals.ts, resolve records it without acting.
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await script.run({ kind: "resolve", id: String(id) })).toBe(0);
    expect(await rows("SELECT status, resolution FROM reports WHERE id = ?", [String(id)])).toEqual([{ status: "resolved", resolution: "removed" }]);
    expect((await rows("SELECT removed_at FROM verdict_meta WHERE verdict_id = ?", [c.verdictId]))[0].removed_at).toBeNull();
  });

  it("removes the root of a reported round, takes every round, and the 30-day wipe blanks them", async () => {
    const writer = uid("w");
    const root = await oneSided(writer);
    const db = await getDb();
    const round = `${root}r1`;
    await db.execute({ sql: "INSERT INTO verdicts (id, input, framework, result) VALUES (?, 'round input text', '{}', ?)", args: [round, JSON.stringify(RESULT)] });
    await db.execute({
      sql: "INSERT INTO verdict_appeals (id, verdict_id, text, base_id, created_at, updated_at) VALUES (?, ?, 'more context', ?, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z')",
      args: [round, root, root],
    });
    expect((await report(uid(), verdictTarget(round), "hate")).status).toBe(200);
    expect((await report(uid(), verdictTarget(root), "spam")).status).toBe(200);
    const [{ id }] = await rows("SELECT id FROM reports WHERE verdict_id = ?", [round]);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await script.run({ kind: "remove", id: String(id) })).toBe(0);
    expect((await rows("SELECT removed_at FROM verdict_meta WHERE verdict_id = ?", [root]))[0].removed_at).not.toBeNull();
    // Reports on the root and on the round are both settled.
    expect(await rows("SELECT status, resolution FROM reports WHERE verdict_id IN (?, ?)", [root, round])).toEqual([
      { status: "resolved", resolution: "removed" },
      { status: "resolved", resolution: "removed" },
    ]);
    const { sweepErasures } = await import("../lib/erasure");
    await sweepErasures(new Date(Date.now() + 31 * 24 * 60 * 60_000));
    const wiped = await rows("SELECT id, input, erased_at FROM verdicts WHERE id IN (?, ?)", [root, round]);
    expect(wiped).toHaveLength(2);
    for (const w of wiped) {
      expect(w.input).toBe("");
      expect(w.erased_at).not.toBeNull();
    }
    expect((await rows("SELECT text FROM verdict_appeals WHERE id = ?", [round]))[0].text).toBe("");
  });

  it("removes a reported side and closes the case's links", async () => {
    const c = await judgedCase();
    await report(c.owner, sideTarget(c.id, "b"), "sexual");
    const [{ id }] = await rows("SELECT id FROM reports WHERE case_id = ?", [c.id]);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await script.run({ kind: "remove", id: String(id) })).toBe(0);
    const [row] = await rows("SELECT removed_at, removed_b_at FROM cases WHERE id = ?", [c.id]);
    expect(row.removed_b_at).not.toBeNull();
    expect(row.removed_at).not.toBeNull();
    expect(await rows("SELECT 1 FROM case_sides WHERE case_id = ?", [c.id])).toHaveLength(2);
    expect((await rows("SELECT status FROM reports WHERE id = ?", [String(id)]))[0].status).toBe("resolved");
  });

  it("dismisses without removing, and parses its arguments", async () => {
    const v = await oneSided(uid("w"));
    await report(uid(), verdictTarget(v), "other");
    const [{ id }] = await rows("SELECT id FROM reports WHERE target_key = ?", [`verdict:${v}`]);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await script.run({ kind: "dismiss", id: String(id) })).toBe(0);
    expect((await rows("SELECT resolution FROM reports WHERE id = ?", [String(id)]))[0].resolution).toBe("dismissed");
    expect((await rows("SELECT removed_at FROM verdict_meta WHERE verdict_id = ?", [v]))[0].removed_at).toBeNull();
    expect(script.parseReportsArgs(["remove", String(id)])).toEqual({ kind: "remove", id: String(id) });
    expect(script.parseReportsArgs(["remove"])).toHaveProperty("error");
    expect(script.parseReportsArgs(["list", "x"])).toHaveProperty("error");
  });
});

describe("block: closing a seat and refusing invites", () => {
  it("closes the blocked person's open seat, stops their answer, and leaves the others", async () => {
    const o = await owner();
    const made = await create(o, { sides: 3 });
    const bob = uid("bob");
    const carol = uid("carol");
    const opened = await body<{ case: CaseView }>(await open(made.token, bob));
    expect(opened.case.yourParty).toBe("b");
    expect((await open(made.token, carol)).status).toBe(200);

    const res = await block(o, { case: made.id, party: "b" });
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({ blocked: true, id: expect.any(String) });
    expect((await rows("SELECT party, user_id FROM case_seats WHERE case_id = ?", [made.id])).map((r) => [r.party, r.user_id])).toEqual([["c", carol]]);

    // Bob's page can't reopen it or answer it, and learns no more than a wrong link says.
    const again = await open(made.token, bob);
    const wrong = await open("x".repeat(20), bob);
    expect([again.status, await body(again)]).toEqual([wrong.status, await body(wrong)]);
    const late = await answer(made.token, bob, "Bob tries to answer after the block, with enough words to count.");
    expect([late.status, (await body(late)).code]).toEqual([404, "not_found"]);
    expect(await rows("SELECT 1 FROM case_sides WHERE case_id = ? AND party = 'b'", [made.id])).toHaveLength(0);
    // Carol still answers.
    expect((await answer(made.token, carol)).status).toBe(202);
  });

  it("closes only the seat on the case the block came from", async () => {
    const o = await owner();
    const bob = uid("bob");
    const first = await create(o);
    const second = await create(o);
    expect((await open(first.token, bob)).status).toBe(200);
    expect((await open(second.token, bob)).status).toBe(200);
    await block(o, { case: first.id, party: "b" });
    // The other case keeps the seat, so the owner's live view can't show which seats were Bob's.
    expect(await rows("SELECT 1 FROM case_seats WHERE case_id = ?", [first.id])).toHaveLength(0);
    expect(await rows("SELECT user_id FROM case_seats WHERE case_id = ?", [second.id])).toEqual([{ user_id: bob }]);
    // It still can't be answered.
    const late = await answer(second.token, bob);
    expect([late.status, (await body(late)).code]).toEqual([404, "not_found"]);
  });

  it("refuses the blocked person on the blocker's future cases, and unblock lets them back", async () => {
    const o = await owner();
    const bob = uid("bob");
    const first = await create(o);
    expect((await open(first.token, bob)).status).toBe(200);
    const made = await body<{ id: string }>(await block(o, { case: first.id, party: "b" }));
    const later = await create(o);
    const refused = await open(later.token, bob);
    expect([refused.status, (await body(refused)).code]).toEqual([404, "not_found"]);
    expect((await answer(later.token, bob)).status).toBe(404);
    expect(await rows("SELECT 1 FROM case_seats WHERE case_id = ?", [later.id])).toHaveLength(0);
    // Someone else is fine, and the block is by account: another owner's cases are not touched.
    expect((await open(later.token, uid("dan"))).status).toBe(200);
    const elsewhere = await create(await owner());
    expect((await open(elsewhere.token, bob)).status).toBe(200);

    expect((await unblock(o, made.id)).status).toBe(200);
    expect((await open(later.token, bob)).status).toBe(409);
    const third = await create(o);
    expect((await open(third.token, bob)).status).toBe(200);
  });

  it("gives the GET, the open and the answer the same response as a wrong link", async () => {
    const o = await owner();
    const bob = uid("bob");
    const dan = uid("dan");
    const made = await create(o);
    await open(made.token, bob);
    await block(o, { case: made.id, party: "b" });
    const wrong = "x".repeat(20);
    const get = (token: string, user: string) => http.respondGetHandler(req("GET", `/api/v1/respond/${token}`, { user }), token);
    const same = async (f: (token: string, user: string) => Promise<Response>) => {
      const blocked = await f(made.token, bob);
      const miss = await f(wrong, bob);
      expect([blocked.status, await body(blocked)]).toEqual([miss.status, await body(miss)]);
      expect(blocked.status).toBe(404);
    };
    await same(get);
    await same(open);
    await same((t, u) => answer(t, u));
    expect((await get(made.token, dan)).status).toBe(200);
  });

  it("answers a blocked person like a wrong link on a removed case and on an expired link", async () => {
    const { removeCaseSide } = await import("../lib/originals/removal");
    const { getCase } = await import("../lib/cases/db");
    const db = await getDb();
    const wrong = "x".repeat(20);
    const check = async (token: string, bob: string) => {
      const asBlocked = [
        await http.respondGetHandler(req("GET", `/api/v1/respond/${token}`, { user: bob }), token),
        await open(token, bob),
        await answer(token, bob),
      ];
      const asWrong = [
        await http.respondGetHandler(req("GET", `/api/v1/respond/${wrong}`, { user: bob }), wrong),
        await open(wrong, bob),
        await answer(wrong, bob),
      ];
      for (let i = 0; i < 3; i++) {
        expect([asBlocked[i].status, await body(asBlocked[i])]).toEqual([404, await body(asWrong[i])]);
      }
    };

    const o = await owner();
    const bob = uid("bob");
    const removed = await create(o);
    await open(removed.token, bob);
    await block(o, { case: removed.id, party: "b" });
    await removeCaseSide((await getCase(removed.id))!, "a", "owner");
    expect((await open(removed.token, uid("dan"))).status).toBe(410);
    await check(removed.token, bob);

    const expired = await create(o);
    await db.execute({ sql: "UPDATE cases SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", args: [expired.id] });
    expect((await open(expired.token, uid("dan"))).status).toBe(410);
    await check(expired.token, bob);
  });

  it("looks only at the owner's block on invites: an invitee who blocks the owner still answers, the blocked owner is refused on the invitee's cases", async () => {
    const o = await owner();
    const bob = await owner();
    const done = await judgedCase(o, bob);
    const waiting = await create(o);
    expect((await open(waiting.token, bob)).status).toBe(200);
    expect((await block(bob, { case: done.id, party: "a" })).status).toBe(200);
    expect(await blockDb.isBlocked(o, bob)).toBe(true);
    // Bob's seat and the owner's links are untouched by his block.
    expect(await rows("SELECT 1 FROM case_seats WHERE case_id = ? AND user_id = ?", [waiting.id, bob])).toHaveLength(1);
    expect((await open(waiting.token, bob)).status).toBe(200);
    expect((await answer(waiting.token, bob)).status).toBe(202);
    const fresh = await create(o);
    expect((await open(fresh.token, bob)).status).toBe(200);
    expect((await http.respondGetHandler(req("GET", `/api/v1/respond/${fresh.token}`, { user: bob }), fresh.token)).status).toBe(200);

    // The other way round the owner is the blocked one on bob's own cases.
    const mine = await create(bob);
    const res = await open(mine.token, o);
    expect([res.status, (await body(res)).code]).toEqual([404, "not_found"]);
    expect((await http.respondGetHandler(req("GET", `/api/v1/respond/${mine.token}`, { user: o }), mine.token)).status).toBe(404);
    expect((await answer(mine.token, o)).status).toBe(404);
  });

  it("answers a blocked viewer with the wrong-link 404 before a stale link's case_closed", async () => {
    const o = await owner();
    const bob = uid("bob");
    const made = await create(o, { sides: 3 });
    const db = await getDb();
    const { inviteToken } = await import("../lib/cases/invite");
    const [{ invite_nonce }] = await rows("SELECT invite_nonce FROM case_invites WHERE case_id = ? AND party = 'c'", [made.id]);
    const stale = inviteToken(made.id, String(invite_nonce))!;
    await db.execute({ sql: "UPDATE cases SET sides = 2 WHERE id = ?", args: [made.id] });
    const get = (user: string) => http.respondGetHandler(req("GET", `/api/v1/respond/${stale}`, { user }), stale);
    expect((await get(bob)).status).toBe(409);
    await db.execute({ sql: "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, 'side:iiiiiiiiiiii:b', ?)", args: [uid("b"), o, bob, "2026-11-28T00:00:00.000Z"] });
    const blocked = await get(bob);
    const wrong = await http.respondGetHandler(req("GET", "/api/v1/respond/xxxxxxxxxxxxxxxxxxxx", { user: bob }), "x".repeat(20));
    expect([blocked.status, await body(blocked)]).toEqual([404, await body(wrong)]);
  });

  it("applies one rule to GET, open and answer: only an answered side skips the block", async () => {
    const o = await owner();
    const erin = uid("erin");
    const made = await create(o);
    expect((await open(made.token, erin)).status).toBe(200);
    const db = await getDb();
    await db.execute({ sql: "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, 'side:jjjjjjjjjjjj:b', ?)", args: [uid("b"), o, erin, "2026-11-28T00:00:00.000Z"] });
    // A seat taken in the race is not an answered side.
    expect((await http.respondGetHandler(req("GET", `/api/v1/respond/${made.token}`, { user: erin }), made.token)).status).toBe(404);
    expect((await open(made.token, erin)).status).toBe(404);
    expect((await answer(made.token, erin)).status).toBe(404);
    // Someone who answered before the block keeps their side.
    const c = await judgedCase();
    await db.execute({ sql: "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, 'side:kkkkkkkkkkkk:b', ?)", args: [uid("b"), c.owner, c.bob, "2026-11-28T00:00:00.000Z"] });
    expect((await http.respondGetHandler(req("GET", `/api/v1/respond/${c.token}`, { user: c.bob }), c.token)).status).toBe(200);
    expect((await open(c.token, c.bob)).status).toBe(200);
  });

  it("returns the block already made from a place when the viewer no longer holds a side there", async () => {
    const o = await owner();
    const carol = uid("carol");
    const made = await create(o);
    expect((await open(made.token, carol)).status).toBe(200);
    const first = await body<{ id: string }>(await block(carol, { case: made.id, party: "a" }));
    expect(first.id).toEqual(expect.any(String));
    await (await getDb()).execute({ sql: "DELETE FROM case_seats WHERE case_id = ?", args: [made.id] });
    expect((await body<{ id: string }>(await block(carol, { case: made.id, party: "a" }))).id).toBe(first.id);
    expect((await block(uid("stranger"), { case: made.id, party: "a" })).status).toBe(404);
  });

  it("refuses a seat that is taken in a race with the block, and its answer", async () => {
    const o = await owner();
    const bob = uid("bob");
    const made = await create(o);
    const db = await getDb();
    const { getCase, loadCaseBundle } = await import("../lib/cases/db");
    const { claimSeat } = await import("../lib/cases/seats");
    const bundle = await loadCaseBundle((await getCase(made.id))!);
    // The block lands after the handler's check and before the seat insert.
    await db.execute({ sql: "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, 'side:cccccccccccc:b', ?)", args: [uid("b"), o, bob, "2026-11-28T00:00:00.000Z"] });
    expect(await claimSeat(bundle, bob, new Date())).toBeNull();
    expect(await rows("SELECT 1 FROM case_seats WHERE case_id = ?", [made.id])).toHaveLength(0);
    expect(await claimSeat(bundle, uid("dan"), new Date())).not.toBeNull();

    // A seat that was taken before the block row existed cannot answer.
    const later = await create(o);
    const erin = uid("erin");
    expect((await open(later.token, erin)).status).toBe(200);
    await db.execute({ sql: "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, 'side:dddddddddddd:b', ?)", args: [uid("b"), o, erin, "2026-11-28T00:00:00.000Z"] });
    const res = await answer(later.token, erin);
    expect([res.status, (await body(res)).code]).toEqual([404, "not_found"]);
    expect(await rows("SELECT 1 FROM case_sides WHERE case_id = ? AND party = 'b'", [later.id])).toHaveLength(0);
  });

  it("leaves a judged case as it is", async () => {
    const c = await judgedCase();
    expect((await block(c.owner, { case: c.id, party: "b" })).status).toBe(200);
    const view = await http.getCaseHandler(req("GET", `/api/v1/cases/${c.id}`, { user: c.owner }), c.id);
    expect((await body<{ case: CaseView }>(view)).case.status).toBe("judged");
    expect(await rows("SELECT 1 FROM case_sides WHERE case_id = ?", [c.id])).toHaveLength(2);
    expect(await rows("SELECT 1 FROM case_verdicts WHERE case_id = ?", [c.id])).toHaveLength(1);
    const theirs = await http.respondGetHandler(req("GET", `/api/v1/respond/${c.token}`, { user: c.bob }), c.token);
    expect(theirs.status).toBe(200);
  });

  it("does not block from a verdict at all", async () => {
    const v = await oneSided(uid("writer"));
    const viewer = uid("viewer");
    for (const b of [{ verdict: v }, { verdict: v, party: "a" }, { case: "abcdefghijkl", party: "a", verdict: v }]) {
      const res = await block(viewer, b);
      expect([res.status, (await body(res)).code]).toEqual([400, "invalid"]);
    }
    expect(await rows("SELECT 1 FROM user_blocks WHERE blocker_id = ?", [viewer])).toHaveLength(0);
  });

  it("only lets people on a case block its sides, and not themselves", async () => {
    const c = await judgedCase();
    expect((await block(uid("stranger"), { case: c.id, party: "a" })).status).toBe(404);
    expect((await body(await block(c.owner, { case: c.id, party: "a" }))).code).toBe("invalid");
    expect((await block(c.owner, { case: c.id, party: "d" })).status).toBe(404);
    expect((await block(undefined, { case: c.id, party: "b" })).status).toBe(401);
    expect((await block(c.owner, { case: c.id })).status).toBe(400);
    expect((await block(c.owner, { case: c.id, party: "b" }, { cross: true, via: "cookie" })).status).toBe(403);
  });

  it("lists blocks by the name the blocker saw, never an account id, and unblocks only its own", async () => {
    const o = await owner();
    const made = await create(o);
    const bob = uid("bob");
    await open(made.token, bob);
    const mine = await body<{ id: string }>(await block(o, { case: made.id, party: "b" }));
    const list = await body<{ blocks: { id: string; label: string | null; createdAt: string }[] }>(await listBlocks(o));
    expect(list.blocks).toEqual([{ id: mine.id, label: null, createdAt: expect.any(String) }]);
    expect(JSON.stringify(list)).not.toContain(bob);
    expect((await listBlocks(undefined)).status).toBe(401);
    expect((await listBlocks(bob).then(body<{ blocks: unknown[] }>)).blocks).toEqual([]);
    expect((await unblock(bob, mine.id)).status).toBe(404);
    expect((await unblock(o, mine.id)).status).toBe(200);
    expect((await unblock(o, mine.id)).status).toBe(404);
    expect((await body<{ blocks: unknown[] }>(await listBlocks(o))).blocks).toEqual([]);
  });

  it("gives each place its own id and row, and a repeat from the same place the same id", async () => {
    const o = await owner();
    const bob = uid("bob");
    const first = await create(o);
    const second = await judgedCase(o, bob);
    await open(first.token, bob);
    const one = await body<{ id: string }>(await block(o, { case: first.id, party: "b" }));
    const two = await body<{ id: string }>(await block(o, { case: second.id, party: "b" }));
    expect(two.id).not.toBe(one.id);
    // The seat is closed by now; the same place still answers with its own id.
    expect((await body<{ id: string }>(await block(o, { case: first.id, party: "b" }))).id).toBe(one.id);
    const list = await body<{ blocks: { id: string }[] }>(await listBlocks(o));
    expect(list.blocks.map((x) => x.id).sort()).toEqual([one.id, two.id].sort());
    expect(await rows("SELECT source FROM user_blocks WHERE blocker_id = ? ORDER BY source", [o])).toHaveLength(2);
    const x = uid("x");
    expect(await blockDb.addBlock(o, x, "side:aaaaaaaaaaaa:b")).toBe(await blockDb.addBlock(o, x, "side:aaaaaaaaaaaa:b"));
    expect(await blockDb.addBlock(o, x, "side:bbbbbbbbbbbb:b")).not.toBe(await blockDb.addBlock(o, x, "side:aaaaaaaaaaaa:b"));
    expect(await blockDb.isBlocked(o, bob)).toBe(true);
  });

  it("works the label out when listing: the name seen, null once removed or with names off", async () => {
    const o = await owner();
    const bob = uid("bob");
    const made = await create(o);
    expect(
      (await http.respondPostHandler(req("POST", `/api/v1/respond/${made.token}`, { user: bob, body: { text: SIDE_B, displayName: "Bobby", turnstileToken: "t" } }), made.token)).status,
    ).toBe(202);
    await drain();
    const id = (await body<{ id: string }>(await block(o, { case: made.id, party: "b" }))).id;
    const label = async () => (await body<{ blocks: { id: string; label: string | null }[] }>(await listBlocks(o))).blocks.find((x) => x.id === id)!.label;
    // A case-side block never stores the name; only Friends blocks keep a label.
    expect((await rows("SELECT * FROM user_blocks WHERE id = ?", [id]))[0].label).toBeNull();
    expect(await label()).toBe("Bobby");
    const db = await getDb();
    await db.execute({ sql: "UPDATE cases SET names_visible = 0 WHERE id = ?", args: [made.id] });
    expect(await label()).toBeNull();
    await db.execute({ sql: "UPDATE cases SET names_visible = 1 WHERE id = ?", args: [made.id] });
    expect(await label()).toBe("Bobby");
    const { removeCaseSide } = await import("../lib/originals/removal");
    const { getCase } = await import("../lib/cases/db");
    // A side now held by someone else never shows the blocked person's name.
    await db.execute({ sql: "UPDATE cases SET respondent_user_id = ? WHERE id = ?", args: [uid("other"), made.id] });
    expect(await label()).toBeNull();
    await db.execute({ sql: "UPDATE cases SET respondent_user_id = ? WHERE id = ?", args: [bob, made.id] });
    expect(await label()).toBe("Bobby");
    await removeCaseSide((await getCase(made.id))!, "b", "party_b");
    expect(await label()).toBeNull();
  });

  it("covers both directions in isBlocked", async () => {
    const a = uid("a");
    const b = uid("b");
    expect(await blockDb.isBlocked(a, b)).toBe(false);
    await blockDb.addBlock(a, b, "side:eeeeeeeeeeee:b");
    expect(await blockDb.isBlocked(a, b)).toBe(true);
    expect(await blockDb.isBlocked(b, a)).toBe(true);
    expect(await blockDb.isBlocked(a, a)).toBe(false);
    expect(await blockDb.isBlocked(a, uid("c"))).toBe(false);
  });
});

describe("account export", () => {
  it("lists the account's blocks and its own reports, and nothing of other people's content", async () => {
    const { safetyExport } = await import("../lib/account-export");
    const me = uid("me");
    const w = await oneSided(uid("w"));
    await report(me, verdictTarget(w), "hate", "my note");
    await blockDb.addBlock(me, uid("x"), "side:hhhhhhhhhhhh:b");
    const out = await safetyExport(me);
    expect(out.reports).toEqual([
      { id: expect.any(String), kind: "verdict", reason: "hate", note: "my note", status: "open", createdAt: expect.any(String) },
    ]);
    expect(out.blocks).toEqual([{ id: expect.any(String), label: null, createdAt: expect.any(String) }]);
    expect(JSON.stringify(out)).not.toContain("ladder");
    expect(JSON.stringify(out.reports)).not.toContain(w);
  });
});

describe("account deletion", () => {
  it("removes the account's blocks and resolved reports, unlinks its open ones, and keeps reports about it", async () => {
    const gone = uid("gone");
    const other = uid("other");
    const v1 = await oneSided(uid("w"));
    const v2 = await oneSided(gone);
    const v3 = await oneSided(uid("w"));
    await report(gone, verdictTarget(v1), "other", "a private note");
    const unsentTarget = await oneSided(uid("w"));
    mailFails = true;
    await report(gone, verdictTarget(unsentTarget), "other", "not delivered yet");
    const resolvedFirst = await oneSided(uid("w"));
    await report(gone, verdictTarget(resolvedFirst), "other", "resolved before it went out");
    mailFails = false;
    await report(gone, verdictTarget(v3));
    await reportDb.resolveReports({ kind: "verdict", verdictId: v3 }, "dismissed");
    await report(other, verdictTarget(v2));
    await blockDb.addBlock(gone, other, "side:eeeeeeeeeeee:b");
    await blockDb.addBlock(other, gone, "side:ffffffffffff:b");
    const third = uid("third");
    await blockDb.addBlock(other, third, "side:gggggggggggg:b");

    await removeUserData(gone);

    expect(await rows("SELECT 1 FROM reports WHERE reporter_id = ?", [gone])).toHaveLength(0);
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id = ?", [other])).toHaveLength(1);
    // The open report stays, unlinked from the account.
    expect(await rows("SELECT reporter_id, status FROM reports WHERE target_key = ?", [`verdict:${v1}`])).toEqual([
      { reporter_id: expect.stringMatching(/^deleted:/), status: "open" },
    ]);
    expect(await rows("SELECT note FROM reports WHERE target_key = ?", [`verdict:${v1}`])).toEqual([{ note: null }]);
    // An unsent report keeps its note so the sweep can still deliver it.
    expect(await rows("SELECT reporter_id, note FROM reports WHERE target_key = ?", [`verdict:${unsentTarget}`])).toEqual([
      { reporter_id: expect.stringMatching(/^deleted:/), note: "not delivered yet" },
    ]);
    // Once delivered, or resolved without it, the kept note goes too.
    await reportDb.resolveReports({ kind: "verdict", verdictId: resolvedFirst }, "dismissed");
    expect(await rows("SELECT note FROM reports WHERE target_key = ?", [`verdict:${resolvedFirst}`])).toEqual([{ note: null }]);
    const { resendUnsentReports } = await import("../lib/reports/mail");
    await resendUnsentReports();
    expect(await rows("SELECT note FROM reports WHERE target_key = ?", [`verdict:${unsentTarget}`])).toEqual([{ note: null }]);
    expect(await rows("SELECT 1 FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?", [gone, gone])).toHaveLength(0);
    expect(await blockDb.isBlocked(other, third)).toBe(true);
    expect(await reportDb.findReport(gone, { kind: "verdict", verdictId: v1 })).toBeNull();
    expect(await rows("SELECT 1 FROM reports WHERE target_key = ?", [`verdict:${v3}`])).toHaveLength(0);
  });
});
