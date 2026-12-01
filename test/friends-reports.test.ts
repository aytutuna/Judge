import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getViewer: vi.fn(), isSameOrigin: vi.fn() }));

vi.mock("@/lib/auth", () => ({
  getViewer: m.getViewer,
  isSameOrigin: m.isSameOrigin,
  authConfigured: () => true,
  resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
  hasDeadBearer: async () => false,
  derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
  getAuth: vi.fn(),
}));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-blocks-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const friends = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const blockHttp = await import("../lib/blocks/http");
const reportHttp = await import("../lib/reports/http");
const reportDb = await import("../lib/reports/db");
const { reportContent } = await import("../lib/reports/text");
const { removeUserData } = await import("../lib/originals/removal");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

let n = 0;
let ipn = 0;
const freshIp = () => `10.7.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const NOW = new Date().toISOString();
const DIGITS = "2346789";

function uname(prefix: string): string {
  let k = ++n;
  let tail = "";
  do {
    tail = `q${DIGITS[k % DIGITS.length]}${tail}`;
    k = Math.floor(k / DIGITS.length);
  } while (k > 0);
  return `${prefix}${tail}`;
}

async function account(fields: Record<string, string> = {}): Promise<string> {
  const id = `acct-${++n}`;
  const all = { id, age_confirmed_at: NOW, age_dob_at: NOW, ...fields };
  await (await getDb()).execute({
    sql: `INSERT INTO "user" (${Object.keys(all).join(", ")}) VALUES (${Object.keys(all).map(() => "?").join(", ")})`,
    args: Object.values(all),
  });
  return id;
}

function request(method: string, url: string, user: string, body?: unknown): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": freshIp(), "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string };

async function member(prefix = "mem", fields?: Record<string, string>): Promise<Member> {
  const id = await account(fields);
  const name = uname(prefix);
  expect((await friends.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }))).status, name).toBe(200);
  return { id, name };
}

const rows = async (sql: string, args: (string | number)[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const errorCode = async (res: Response) => ((await res.json()) as { code: string }).code;
const sendTo = async (from: Member, to: Member) =>
  (await (await rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from.id, { username: to.name }))).json()) as { state: string; id: string };

/** Two accounts that are friends, with the friendship id. */
async function friendsPair(prefixA = "fra", prefixB = "frb") {
  const [a, b] = [await member(prefixA), await member(prefixB)];
  const { id } = await sendTo(a, b);
  const res = await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, b.id), id);
  const { friend } = (await res.json()) as { friend: { id: string } };
  return { a, b, friendship: friend.id };
}

const block = (user: string, body: unknown) => blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", user, body));
const report = (user: string, target: unknown, reason = "harassment", note?: string) =>
  reportHttp.reportPostHandler(request("POST", "/api/v1/reports", user, { target, reason, ...(note ? { note } : {}) }));

beforeEach(() => {
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
  m.isSameOrigin.mockReturnValue(true);
});

describe("reporting a person", () => {
  it("reports a friend, a received request and an exact username by the profile's key", async () => {
    const { a, b, friendship } = await friendsPair();
    const [c, d] = [await member("oth"), await member("thr")];
    const sent = await sendTo(c, a);
    expect(await (await report(a.id, { type: "person", friend: friendship })).json()).toEqual({ reported: true });
    expect((await report(a.id, { type: "person", request: sent.id }, "spam")).status).toBe(200);
    expect((await report(a.id, { type: "person", username: d.name.toUpperCase() }, "username", "looks like staff")).status).toBe(200);
    const stored = await rows("SELECT kind, target_key, reason, note, reported_user_id, verdict_id, case_id FROM reports WHERE reporter_id = ? ORDER BY reason", [a.id]);
    const keys = await rows("SELECT user_id, report_key FROM friend_profiles WHERE user_id IN (?, ?, ?)", [b.id, c.id, d.id]);
    const key = (id: string) => String(keys.find((k) => k.user_id === id)!.report_key);
    expect(stored).toEqual([
      { kind: "person", target_key: `person:${key(b.id)}`, reason: "harassment", note: null, reported_user_id: b.id, verdict_id: null, case_id: null },
      { kind: "person", target_key: `person:${key(c.id)}`, reason: "spam", note: null, reported_user_id: c.id, verdict_id: null, case_id: null },
      { kind: "person", target_key: `person:${key(d.id)}`, reason: "username", note: "looks like staff", reported_user_id: d.id, verdict_id: null, case_id: null },
    ]);
    expect(stored.some((r) => String(r.target_key).includes(b.id))).toBe(false);
  });

  it("uses a random key per profile, not an account id, and keeps it through a rename", async () => {
    const [a, b] = [await member("rep"), await member("tgt")];
    const before = (await rows("SELECT report_key FROM friend_profiles WHERE user_id = ?", [b.id]))[0].report_key as string;
    expect(before).toMatch(/^[A-Za-z0-9_-]{16}$/);
    await report(a.id, { type: "person", username: b.name });
    const renamed = uname("new");
    await friends.profilePutHandler(request("PUT", "/api/v1/friends/profile", b.id, { username: renamed }));
    expect((await rows("SELECT report_key FROM friend_profiles WHERE user_id = ?", [b.id]))[0].report_key).toBe(before);
    // The old name finds nobody, the new one is the same report: one row.
    expect((await report(a.id, { type: "person", username: b.name })).status).toBe(404);
    expect((await report(a.id, { type: "person", username: renamed })).status).toBe(200);
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id = ?", [a.id])).toHaveLength(1);
    const other = await member("rep");
    await report(other.id, { type: "person", username: renamed });
    expect(await rows("SELECT DISTINCT target_key FROM reports WHERE reported_user_id = ?", [b.id])).toHaveLength(1);
  });

  it("answers a repeat like a first report and stores it once", async () => {
    const [a, b] = [await member("rep"), await member("tgt")];
    const first = await (await report(a.id, { type: "person", username: b.name })).json();
    const second = await (await report(a.id, { type: "person", username: b.name }, "hate")).json();
    expect(second).toEqual(first);
    expect(await rows("SELECT reason FROM reports WHERE reporter_id = ?", [a.id])).toEqual([{ reason: "harassment" }]);
  });

  it("stores a report of someone blocked, held by their age, or who blocked the reporter", async () => {
    const a = await member("rep");
    const [blocked, held, blocker] = [await member("tgt"), await member("tgt"), await member("tgt")];
    await block(a.id, { username: blocked.name });
    await (await getDb()).execute({ sql: 'UPDATE "user" SET age_blocked_at = ?, age_block_final = ? WHERE id = ?', args: [NOW, "1", held.id] });
    await block(blocker.id, { username: a.name });
    for (const t of [blocked, held, blocker]) {
      expect(await (await report(a.id, { type: "person", username: t.name })).json(), t.name).toEqual({ reported: true });
    }
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id = ?", [a.id])).toHaveLength(3);
  });

  it("refuses unknown people, yourself, a hidden request and a body naming no one or two", async () => {
    const [a, b, c] = [await member("rep"), await member("tgt"), await member("oth")];
    const sent = await sendTo(b, a);
    await (await getDb()).execute({ sql: "UPDATE friend_requests SET hidden = 1 WHERE id = ?", args: [sent.id] });
    expect((await report(a.id, { type: "person", username: "nobody_known_x" })).status).toBe(404);
    expect((await report(a.id, { type: "person", username: a.name })).status).toBe(404);
    expect((await report(a.id, { type: "person", friend: "nope" })).status).toBe(404);
    expect((await report(a.id, { type: "person", request: sent.id })).status).toBe(404);
    expect((await report(c.id, { type: "person", request: sent.id })).status).toBe(404);
    expect(await errorCode(await report(a.id, { type: "person" }))).toBe("invalid");
    expect(await errorCode(await report(a.id, { type: "person", friend: "x", username: b.name }))).toBe("invalid");
    expect(await rows("SELECT 1 FROM reports WHERE reporter_id IN (?, ?)", [a.id, c.id])).toEqual([]);
  });

  it("takes the username reason for people only", async () => {
    const a = await member("rep");
    const res = await report(a.id, { type: "verdict", id: "someverdict" }, "username");
    expect([res.status, await errorCode(res)]).toEqual([400, "invalid"]);
  });

  it("needs a profile to report by username", async () => {
    const lone = await account();
    const res = await report(lone, { type: "person", username: "someone" });
    expect([res.status, await errorCode(res)]).toEqual([403, "username_required"]);
  });

  it("clears the link to the reported account on its deletion and keeps the report", async () => {
    const [a, b] = [await member("rep"), await member("tgt")];
    await report(a.id, { type: "person", username: b.name });
    const before = (await rows("SELECT target_key FROM reports WHERE reporter_id = ?", [a.id]))[0].target_key;
    await removeUserData(b.id);
    expect(await rows("SELECT target_key, reported_user_id FROM reports WHERE reporter_id = ?", [a.id])).toEqual([
      { target_key: before, reported_user_id: null },
    ]);
  });

  it("gives support the username and profile dates, or says the profile is gone", async () => {
    const [a, b] = [await member("rep"), await member("tgt")];
    await report(a.id, { type: "person", username: b.name });
    const key = (await rows("SELECT report_key FROM friend_profiles WHERE user_id = ?", [b.id]))[0].report_key as string;
    const content = await reportContent({ kind: "person", key });
    expect(content.label).toBe(`person:${key}`);
    expect(content.text).toContain(`Username: ${b.name}`);
    expect(content.text).toContain("Profile created:");
    await friends.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", b.id));
    expect((await reportContent({ kind: "person", key })).text).toBe("(profile not found)");
  });

  it("shows support the display name and lets them clear it", async () => {
    const [a, b] = [await member("rep"), await member("tgt")];
    expect((await friends.profilePutHandler(request("PUT", "/api/v1/friends/profile", b.id, { displayName: "Sam Rivera" }))).status).toBe(200);
    await report(a.id, { type: "person", username: b.name }, "username");
    const key = (await rows("SELECT report_key FROM friend_profiles WHERE user_id = ?", [b.id]))[0].report_key as string;
    expect((await reportContent({ kind: "person", key })).text).toContain("Display name: Sam Rivera");
    const [{ id }] = await rows("SELECT id FROM reports WHERE reporter_id = ? AND target_key = ?", [a.id, `person:${key}`]);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await (await import("../scripts/reports")).run({ kind: "clear-name", id: String(id) })).toBe(0);
    expect((await reportContent({ kind: "person", key })).text).toContain("Display name: none");
    expect((await rows("SELECT status, resolution FROM reports WHERE id = ?", [String(id)]))[0]).toEqual({ status: "resolved", resolution: "removed" });
  });

  it("lists the report with its person target", async () => {
    const [a, b] = [await member("rep"), await member("tgt")];
    await report(a.id, { type: "person", username: b.name }, "username");
    const open = await reportDb.listOpenReports(500);
    const mine = open.find((r) => r.reporterId === a.id)!;
    expect(mine.target).toEqual({ kind: "person", key: expect.any(String) });
    expect(mine.reason).toBe("username");
    expect(mine.reportedUserId).toBe(b.id);
  });

  it("throws on a report kind it does not know", () => {
    const row = { id: "x", reporter_id: "r", kind: "other", reason: "spam", status: "open", created_at: NOW, target_key: "other:1" };
    expect(() => reportDb.mapReport(row)).toThrow(/unknown report kind/);
    expect(() => reportDb.mapReport({ ...row, kind: "verdict", verdict_id: "v1" })).not.toThrow();
  });
});
