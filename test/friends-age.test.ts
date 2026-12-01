import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/** What a change of age state does to an account that is already in Friends. */

const m = vi.hoisted(() => ({ getViewer: vi.fn(), isSameOrigin: vi.fn(), track: vi.fn(), pending: [] as Promise<void>[] }));

vi.mock("@/lib/background", () => ({
  runInBackground: (_label: string, fn: () => Promise<void>) => void m.pending.push(fn().catch(() => {})),
}));

vi.mock("@/lib/auth", () => ({
  getViewer: m.getViewer,
  isSameOrigin: m.isSameOrigin,
  authConfigured: () => true,
  premiumEnabled: () => true,
  resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
  hasDeadBearer: async () => false,
  derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
  getAuth: vi.fn(),
}));
vi.mock("@/lib/analytics/track", () => ({ track: m.track }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-age-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const dl = await import("../lib/friends/deliveries-http");
const { readAge } = await import("../lib/age");
const { createCode, liveCode } = await import("../lib/friends/codes");
const { ensureCaseTables } = await import("../lib/cases/db");
const { inviteHash, inviteToken } = await import("../lib/cases/invite");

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
const freshIp = () => `10.9.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;
const DIGITS = "2346789";
const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString().slice(0, 10);
};

function uname(prefix: string): string {
  let k = ++n;
  let tail = "";
  do {
    tail = `q${DIGITS[k % DIGITS.length]}${tail}`;
    k = Math.floor(k / DIGITS.length);
  } while (k > 0);
  return `${prefix}${tail}`;
}

const rows = async (sql: string, args: (string | number | null)[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const run = async (sql: string, args: (string | number | null)[] = []) => void (await (await getDb()).execute({ sql, args }));

function request(method: string, url: string, user: string, body?: unknown): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": freshIp(), "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string };

async function member(fields: Record<string, string> = {}): Promise<Member> {
  const id = `acct-${++n}`;
  const all = { id, age_confirmed_at: NOW, age_dob_at: NOW, age_dob: yearsAgo(30), ...fields };
  await run(`INSERT INTO "user" (${Object.keys(all).join(", ")}) VALUES (${Object.keys(all).map(() => "?").join(", ")})`, Object.values(all));
  const name = uname("mem");
  expect((await http.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }))).status).toBe(200);
  return { id, name };
}

const send = (from: string, to: Member) => rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from, { username: to.name }));
const sendId = async (from: Member, to: Member) => ((await (await send(from.id, to)).json()) as { id: string }).id;
const accept = (user: string, id: string) => rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, user), id);
type Home = { friends: { id: string; username: string }[]; counts: { incoming: number; casesWaiting: number } };
const home = (user: string) => http.friendsGetHandler(request("GET", "/api/v1/friends", user));
const homeOf = async (user: string) => (await (await home(user)).json()) as Home;
const incoming = async (user: string) =>
  ((await (await rq.requestsGetHandler(request("GET", "/api/v1/friends/requests", user))).json()) as { incoming: { username: string }[] }).incoming.map((r) => r.username);

async function befriend(a: Member, b: Member): Promise<string> {
  const id = await sendId(a, b);
  const res = await accept(b.id, id);
  expect(res.status).toBe(200);
  return ((await res.json()) as { friend: { id: string } }).friend.id;
}

async function waitingCase(owner: string): Promise<string> {
  await ensureCaseTables();
  const id = `case-${++n}`;
  const nonce = `nonce-${n}`;
  await run(
    `INSERT INTO cases (id, owner_id, status, framework, lang, invite_nonce, invite_hash, sides, expires_at, created_at, updated_at)
     VALUES (?, ?, 'awaiting_respondent', '{}', 'en', ?, ?, 3, ?, ?, ?)`,
    [id, owner, nonce, inviteHash(inviteToken(id, nonce)!), new Date(Date.now() + 7 * DAY).toISOString(), NOW, NOW],
  );
  return id;
}

const setUser = (id: string, fields: Record<string, string>) =>
  Promise.all(Object.entries(fields).map(([k, v]) => run(`UPDATE "user" SET ${k} = ? WHERE id = ?`, [v, id])));

const events = async (name: string) => {
  await Promise.all(m.pending.splice(0));
  return m.track.mock.calls.filter((c) => c[0] === name).length;
};

beforeEach(() => {
  m.track.mockClear();
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
  m.isSameOrigin.mockReturnValue(true);
});

describe("turning 18", () => {
  it("keeps the profile, friends, requests and code, and turns events on", async () => {
    const [teen, adult, other] = [await member({ age_dob: yearsAgo(16) }), await member(), await member()];
    expect((await readAge(teen.id)).teen).toBe(true);
    const friendship = await befriend(adult, teen);
    const pending = await sendId(other, teen);
    await createCode(teen.id);
    // A teen's events are off.
    m.track.mockClear();
    await send(adult.id, teen);
    expect(await events("friend_request_received")).toBe(0);

    await setUser(teen.id, { age_dob: yearsAgo(19) });
    expect((await readAge(teen.id)).teen).toBe(false);
    const after = await homeOf(teen.id);
    expect(after.friends).toMatchObject([{ id: friendship, username: adult.name }]);
    expect(await incoming(teen.id)).toEqual([other.name]);
    expect(await liveCode(teen.id)).toBe(true);
    expect((await accept(teen.id, pending)).status).toBe(200);
    m.track.mockClear();
    const third = await member();
    await send(third.id, teen);
    expect(await events("friend_request_received")).toBe(1);
  });
});

describe("a parent's consent revoked and then released", () => {
  it("makes the account dormant for others while held, and brings everything back after", async () => {
    const x = await member({ age_dob: yearsAgo(13), age_quebec: "1", age_parent: "approved" });
    const [v, w, y, z] = [await member(), await member(), await member(), await member()];
    await befriend(v, x);
    await send(w.id, x);
    const outgoing = await sendId(x, y);
    const caseId = await waitingCase(v.id);
    const delivery = (await (await dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${caseId}/send`, v.id, { friend: (await homeOf(x.id)).friends[0].id }), caseId)).json()) as { id: string };
    expect((await homeOf(x.id)).counts).toEqual({ incoming: 1, casesWaiting: 1 });
    expect(await incoming(y.id)).toEqual([x.name]);

    await setUser(x.id, { age_parent: "revoked" });
    expect((await home(x.id)).status).toBe(403);
    expect(await incoming(y.id)).toEqual([]);
    // A send to the held account answers like any other and is shown to nobody.
    const hiddenSend = await send(z.id, x);
    expect(hiddenSend.status).toBe(200);
    expect(await rows("SELECT hidden FROM friend_requests WHERE from_id = ? AND to_id = ?", [z.id, x.id])).toEqual([{ hidden: 1 }]);
    const sent = (await (await dl.sentGetHandler(request("GET", `/api/v1/friends/cases/${caseId}/send`, v.id), caseId)).json()) as { sent: { state: string }[] };
    expect(sent.sent).toEqual([{ id: delivery.id, friend: x.name, friendDisplayName: null, state: "sent" }]);
    // The rows themselves stay.
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo = ? OR user_hi = ?", [x.id, x.id])).toHaveLength(1);
    expect(await rows("SELECT 1 FROM friend_requests WHERE id = ?", [outgoing])).toHaveLength(1);

    await setUser(x.id, { age_parent: "approved" });
    const back = await homeOf(x.id);
    expect(back.friends).toMatchObject([{ username: v.name }]);
    expect(back.counts).toEqual({ incoming: 1, casesWaiting: 1 });
    expect(await incoming(x.id)).toEqual([w.name]);
    expect(await incoming(y.id)).toEqual([x.name]);
  });
});

describe("an adult becoming a teen through a store signal", () => {
  it("keeps what the account has and turns events off", async () => {
    const [x, v, w, z] = [await member(), await member(), await member(), await member()];
    const friendship = await befriend(v, x);
    m.track.mockClear();
    await send(w.id, x);
    expect(await events("friend_request_received")).toBe(1);
    expect((await readAge(x.id)).teen).toBe(false);

    await setUser(x.id, { age_signal: "minor", age_signal_at: new Date().toISOString() });
    expect((await readAge(x.id)).teen).toBe(true);
    const after = await homeOf(x.id);
    expect(after.friends).toMatchObject([{ id: friendship, username: v.name }]);
    expect(await incoming(x.id)).toEqual([w.name]);
    m.track.mockClear();
    await send(z.id, x);
    expect(await events("friend_request_received")).toBe(0);
    expect((await accept(x.id, (await rows("SELECT id FROM friend_requests WHERE from_id = ? AND to_id = ?", [w.id, x.id]))[0].id as string)).status).toBe(200);
  });
});
