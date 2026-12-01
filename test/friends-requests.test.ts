import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getViewer: vi.fn(), isSameOrigin: vi.fn(), track: vi.fn(), pending: [] as Promise<void>[] }));

vi.mock("@/lib/background", () => ({
  runInBackground: (_label: string, fn: () => Promise<void>) => void m.pending.push(fn().catch(() => {})),
}));

vi.mock("@/lib/auth", () => ({
  getViewer: m.getViewer,
  isSameOrigin: m.isSameOrigin,
  authConfigured: () => true,
  resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
  hasDeadBearer: async () => false,
  derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
  getAuth: vi.fn(),
}));
vi.mock("@/lib/analytics/track", () => ({ track: m.track }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-requests-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const blockHttp = await import("../lib/blocks/http");
const reportHttp = await import("../lib/reports/http");
const { createCode } = await import("../lib/friends/codes");
const { friendsExport } = await import("../lib/friends/export");
const { ensureBlockTables, addFriendBlock, friendsBlockById, isBlocked } = await import("../lib/blocks/db");
const { relationOf } = await import("../lib/friends/requests");
const { removeUserData } = await import("../lib/originals/removal");
const dl = await import("../lib/friends/deliveries-http");
const { ensureCaseTables } = await import("../lib/cases/db");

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
const freshIp = () => `10.6.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;
const DIGITS = "2346789";

const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString().slice(0, 10);
};

/** A fresh name: digits the lookalike key keeps, each after a q, so no two names collapse into one key. */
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

function request(method: string, url: string, user: string, body?: unknown, ip = freshIp()): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip, "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string };

async function member(prefix = "mem", fields?: Record<string, string>): Promise<Member> {
  const id = await account(fields);
  const name = uname(prefix);
  const res = await http.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }));
  expect(res.status, name).toBe(200);
  return { id, name };
}

const db = async () => getDb();
async function addBlock(blocker: string, blocked: string, source: string) {
  await ensureBlockTables();
  await (await getDb()).execute({
    sql: "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, ?, ?)",
    args: [`blk-${++n}`, blocker, blocked, source, NOW],
  });
}
const rows = async (sql: string, args: (string | number)[] = []) => (await (await db()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const run = async (sql: string, args: (string | number)[] = []) => void (await (await db()).execute({ sql, args }));
const errorCode = async (res: Response) => ((await res.json()) as { code: string }).code;

const send = (from: string, body: unknown) => rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from, body));
const sendTo = async (from: Member, to: Member) => (await send(from.id, { username: to.name })).json() as Promise<{ state: string; id: string }>;
const accept = (user: string, id: string) => rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, user), id);
const decline = (user: string, id: string) => rq.requestDeclineHandler(request("POST", `/api/v1/friends/requests/${id}/decline`, user), id);
const cancel = (user: string, id: string) => rq.requestDeleteHandler(request("DELETE", `/api/v1/friends/requests/${id}`, user), id);
const unfriend = (user: string, id: string) => rq.friendDeleteHandler(request("DELETE", `/api/v1/friends/${id}`, user), id);
type Lists = { incoming: { id: string; username: string; via: string }[]; outgoing: { id: string; username: string }[] };
const lists = async (user: string) => (await (await rq.requestsGetHandler(request("GET", "/api/v1/friends/requests", user))).json()) as Lists;
type Home = { friends: { id: string; username: string; since: string }[]; counts: { incoming: number } };
const home = async (user: string) => (await (await http.friendsGetHandler(request("GET", "/api/v1/friends", user))).json()) as Home;
const search = async (user: string, q: string) =>
  ((await (await http.searchGetHandler(request("GET", `/api/v1/friends/search?q=${q}`, user))).json()) as { results: { relation: string }[] }).results[0]?.relation;
const makeCode = async (owner: string) => (await createCode(owner))!.code;

/** A friendship made directly, as if it had come before whatever hides the target. */
async function befriend(a: string, b: string): Promise<string> {
  const id = `fr-${++n}`;
  const [lo, hi] = a < b ? [a, b] : [b, a];
  await run("INSERT INTO friendships (id, user_lo, user_hi, created_at) VALUES (?, ?, ?, ?)", [id, lo, hi, NOW]);
  return id;
}

async function waitingCase(owner: string): Promise<string> {
  await ensureCaseTables();
  const id = `case-${++n}`;
  const at = new Date().toISOString();
  await run(
    `INSERT INTO cases (id, owner_id, status, framework, lang, invite_nonce, invite_hash, sides, expires_at, created_at, updated_at)
     VALUES (?, ?, 'awaiting_respondent', '{}', 'en', 'n', ?, 2, ?, ?, ?)`,
    [id, owner, `h-${id}`, new Date(Date.now() + 7 * DAY).toISOString(), at, at],
  );
  return id;
}

const hold = {
  blocked: { age_blocked_at: NOW, age_block_final: "1" },
  region: { age_dob: yearsAgo(16), age_country: "BR" },
  parent: { age_dob: yearsAgo(13), age_quebec: "1" },
} as const;

async function setUser(id: string, fields: Record<string, string>) {
  for (const [k, v] of Object.entries(fields)) await run(`UPDATE "user" SET ${k} = ? WHERE id = ?`, [v, id]);
}

beforeEach(() => {
  m.track.mockClear();
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
  m.isSameOrigin.mockReturnValue(true);
});

describe("sending and answering", () => {
  it("sends by username, lists it on both sides and shows the relation", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const sent = await sendTo(a, b);
    expect(sent.state).toBe("sent");
    expect((await lists(a.id)).outgoing).toMatchObject([{ id: sent.id, username: b.name }]);
    expect((await lists(b.id)).incoming).toMatchObject([{ id: sent.id, username: a.name, via: "search" }]);
    expect((await home(b.id)).counts.incoming).toBe(1);
    expect(await search(a.id, b.name)).toBe("sent");
    expect(await search(b.id, a.name)).toBe("received");
  });

  it("accepts into a friendship both sides see, and drops the request", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    const res = await accept(b.id, id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { friend: { id: string; username: string } };
    expect(body.friend.username).toBe(a.name);
    expect((await home(a.id)).friends).toMatchObject([{ id: body.friend.id, username: b.name }]);
    expect((await home(b.id)).friends).toMatchObject([{ id: body.friend.id, username: a.name }]);
    expect(await rows("SELECT 1 FROM friend_requests WHERE from_id = ? OR to_id = ?", [a.id, a.id])).toEqual([]);
    expect(await search(a.id, b.name)).toBe("friend");
    expect(await search(b.id, a.name)).toBe("friend");
    expect(await sendTo(a, b)).toEqual({ state: "friends", id: body.friend.id });
  });

  it("only the receiver can accept or decline, and a request is answered once", async () => {
    const [a, b, c] = [await member("snd"), await member("rcv"), await member("oth")];
    const { id } = await sendTo(a, b);
    for (const who of [a.id, c.id]) {
      expect((await accept(who, id)).status).toBe(404);
      expect((await decline(who, id)).status).toBe(404);
    }
    expect((await accept(b.id, id)).status).toBe(200);
    expect((await accept(b.id, id)).status).toBe(404);
    expect((await decline(b.id, id)).status).toBe(404);
  });

  it("answers an unknown name, your own name and a malformed name alike with not_found", async () => {
    const a = await member("snd");
    const answers = [];
    for (const username of ["nobody_here_x", a.name, "no such name", "ab"]) {
      const res = await send(a.id, { username });
      answers.push([res.status, await res.json()]);
    }
    expect(answers.every((x) => x[0] === 404)).toBe(true);
    expect(new Set(answers.map((x) => JSON.stringify(x))).size).toBe(1);
  });

  it("needs a profile and a body of exactly one of username or code", async () => {
    const lone = await account();
    const res = await send(lone, { username: "someone" });
    expect([res.status, await errorCode(res)]).toEqual([403, "username_required"]);
    const a = await member("snd");
    for (const body of [{}, { username: "x", code: "y" }, { username: 3 }, { username: "x", extra: 1 }]) {
      expect(await errorCode(await send(a.id, body)), JSON.stringify(body)).toBe("invalid");
    }
  });

  it("cancels a pending request and allows a new one", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const first = await sendTo(a, b);
    const other = await member("oth");
    expect((await cancel(other.id, first.id)).status).toBe(404);
    expect(await (await cancel(a.id, first.id)).json()).toEqual({ cancelled: true });
    expect((await lists(b.id)).incoming).toEqual([]);
    expect((await lists(a.id)).outgoing).toEqual([]);
    expect((await cancel(a.id, first.id)).status).toBe(404);
    const second = await sendTo(a, b);
    expect(second.id).not.toBe(first.id);
  });

  it("unfriends for either person and tells strangers not_found", async () => {
    const [a, b, c] = [await member("snd"), await member("rcv"), await member("oth")];
    const { friend } = (await (await accept(b.id, (await sendTo(a, b)).id)).json()) as { friend: { id: string } };
    expect((await unfriend(c.id, friend.id)).status).toBe(404);
    expect(await (await unfriend(b.id, friend.id)).json()).toEqual({ removed: true });
    expect((await home(a.id)).friends).toEqual([]);
    expect((await unfriend(a.id, friend.id)).status).toBe(404);
    expect(await search(a.id, b.name)).toBe("none");
  });

  it("makes friends at once when both ask each other", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    await sendTo(a, b);
    const back = await sendTo(b, a);
    expect(back.state).toBe("friends");
    expect((await home(a.id)).friends).toHaveLength(1);
    expect(await rows("SELECT 1 FROM friend_requests WHERE from_id IN (?, ?)", [a.id, b.id])).toEqual([]);
  });

  it("settles two simultaneous mutual requests into one friendship", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const answers = await Promise.all([send(a.id, { username: b.name }), send(b.id, { username: a.name })]);
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?) AND user_hi IN (?, ?)", [a.id, b.id, a.id, b.id])).toHaveLength(1);
    expect(await rows("SELECT 1 FROM friend_requests WHERE from_id IN (?, ?)", [a.id, b.id])).toEqual([]);
  });

  it("lets only one of a simultaneous accept and cancel win", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    const [acc, can] = await Promise.all([accept(b.id, id), cancel(a.id, id)]);
    expect([acc.status, can.status].filter((s) => s === 200)).toHaveLength(1);
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toHaveLength(acc.status === 200 ? 1 : 0);
  });

  it("does not make a friendship when a block landed first", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    await addBlock(b.id, a.id, "verdict:x");
    expect((await accept(b.id, id)).status).toBe(404);
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toEqual([]);
  });
});

describe("silent decline", () => {
  it("takes a declined request out of every sender read, count and cap", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const first = await sendTo(a, b);
    expect((await decline(b.id, first.id)).status).toBe(200);
    expect((await lists(b.id)).incoming).toEqual([]);
    expect((await home(b.id)).counts.incoming).toBe(0);
    expect(await search(b.id, a.name)).toBe("none");
    expect((await lists(a.id)).outgoing).toEqual([]);
    expect(await search(a.id, b.name)).toBe("none");
    // The sender has nothing to cancel and the 20 pending are free again.
    expect((await cancel(a.id, first.id)).status).toBe(404);
    for (let i = 0; i < 19; i++) await seedRequest(a.id, `ghost-${i}-${a.id}`);
    expect((await sendTo(a, await member("fresh"))).state).toBe("sent");
    const over = await send(a.id, { username: (await member("fresh")).name });
    expect([over.status, await errorCode(over)]).toEqual([409, "friend_limit"]);
  });

  it("lets the sender ask again, quietly for a day and normally after", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const first = await sendTo(a, b);
    await decline(b.id, first.id);
    m.track.mockClear();
    const again = await sendTo(a, b);
    expect(again.state).toBe("sent");
    expect(again.id).not.toBe(first.id);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [again.id])).toEqual([{ hidden: 1 }]);
    expect(await search(a.id, b.name)).toBe("sent");
    expect((await lists(b.id)).incoming).toEqual([]);
    expect(m.track).not.toHaveBeenCalled();
    // The day passes: the decline mark is gone and a new request reaches the receiver.
    await cancel(a.id, again.id);
    await run("UPDATE friend_requests SET expires_at = ? WHERE from_id = ?", [new Date(Date.now() - 1000).toISOString(), a.id]);
    const later = await sendTo(a, b);
    expect((await lists(b.id)).incoming).toMatchObject([{ id: later.id, username: a.name }]);
  });

  it("hides a re-send only for as long as the decline mark lasts", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const first = await sendTo(a, b);
    await decline(b.id, first.id);
    const [mark] = await rows("SELECT expires_at FROM friend_requests WHERE id = ?", [first.id]);
    const again = await sendTo(a, b);
    const [quiet] = await rows("SELECT expires_at FROM friend_requests WHERE id = ?", [again.id]);
    expect(String(quiet.expires_at) <= String(mark.expires_at)).toBe(true);
    // The day passes without the sender cancelling anything: the next send reaches the receiver.
    const gone = new Date(Date.now() - 1000).toISOString();
    await run("UPDATE friend_requests SET expires_at = ? WHERE from_id = ? AND expires_at < ?", [gone, a.id, new Date(Date.now() + 2 * DAY).toISOString()]);
    const later = await sendTo(a, b);
    expect((await lists(b.id)).incoming).toMatchObject([{ id: later.id, username: a.name }]);
  });

  it("turns a request declined before the change into a day-long mark", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const at = new Date(Date.now() - 3 * DAY).toISOString();
    const far = new Date(Date.now() + 27 * DAY).toISOString();
    await run("INSERT INTO friend_requests (id, from_id, to_id, via, status, hidden, created_at, expires_at, decided_at) VALUES ('old-d', ?, ?, 'search', 'declined', 0, ?, ?, ?)", [a.id, b.id, at, far, at]);
    await run("INSERT INTO friend_requests (id, from_id, to_id, via, status, hidden, created_at, expires_at, decided_at) VALUES ('old-c', ?, ?, 'search', 'cancelled', 0, ?, ?, ?)", [b.id, a.id, at, far, at]);
    (globalThis as unknown as { __judgeFriendsReady?: unknown }).__judgeFriendsReady = undefined;
    await (await import("../lib/friends/db")).ensureFriendTables();
    expect(await search(a.id, b.name)).toBe("none");
    const later = await sendTo(a, b);
    expect((await lists(b.id)).incoming).toMatchObject([{ id: later.id, username: a.name }]);
    const [old] = await rows("SELECT expires_at FROM friend_requests WHERE id = 'old-c'");
    expect(String(old.expires_at) < new Date().toISOString()).toBe(true);
  });

  it("makes no event for a decline", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    m.track.mockClear();
    await decline(b.id, id);
    expect(m.track).not.toHaveBeenCalled();
  });
});

async function seedRequest(from: string, to: string, extra: { status?: string; hidden?: number; expires?: string } = {}) {
  await run(
    "INSERT INTO friend_requests (id, from_id, to_id, via, status, hidden, created_at, expires_at) VALUES (?, ?, ?, 'search', ?, ?, ?, ?)",
    [`seed-${++n}`, from, to, extra.status ?? "pending", extra.hidden ?? 0, NOW, extra.expires ?? new Date(Date.now() + 30 * DAY).toISOString()],
  );
}

async function seedFriends(userId: string, count: number) {
  for (let i = 0; i < count; i++) {
    const other = `zz-${++n}`;
    const [lo, hi] = userId < other ? [userId, other] : [other, userId];
    await run("INSERT INTO friendships (id, user_lo, user_hi, created_at) VALUES (?, ?, ?, ?)", [`fs-${n}`, lo, hi, NOW]);
  }
}

describe("caps", () => {
  it("refuses a 21st pending request with friend_limit, expired and hidden rows counting only while live", async () => {
    const a = await member("snd");
    for (let i = 0; i < 19; i++) await seedRequest(a.id, `ghost-${i}-${a.id}`);
    await seedRequest(a.id, `old-${a.id}`, { expires: new Date(Date.now() - 1000).toISOString() });
    const target = await member("rcv");
    expect((await send(a.id, { username: target.name })).status).toBe(200);
    const res = await send(a.id, { username: (await member("rcv")).name });
    expect([res.status, await errorCode(res)]).toEqual([409, "friend_limit"]);
    await seedRequest(a.id, `hid-${a.id}`, { hidden: 1 });
    expect(await errorCode(await send(a.id, { username: (await member("rcv")).name }))).toBe("friend_limit");
  });

  it("refuses a sender with 300 friends and an accept by a receiver with 300", async () => {
    const full = await member("full");
    await seedFriends(full.id, 299);
    expect((await sendTo(full, await member("rcv"))).state).toBe("sent");
    await seedFriends(full.id, 1);
    const other = await member("rcv");
    const res = await send(full.id, { username: other.name });
    expect([res.status, await errorCode(res)]).toEqual([409, "friend_limit"]);
    const asker = await member("snd");
    const { id } = await sendTo(asker, full);
    const accepted = await accept(full.id, id);
    expect([accepted.status, await errorCode(accepted)]).toEqual([409, "friend_limit"]);
    expect(await rows("SELECT 1 FROM friend_requests WHERE id = ?", [id])).toHaveLength(1);
  });

  it("drops an accept when the sender filled up in the meantime", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    await seedFriends(a.id, 300);
    expect((await accept(b.id, id)).status).toBe(404);
  });

  it("allows 5 requests an hour per account", async () => {
    const a = await member("snd");
    for (let i = 0; i < 5; i++) expect((await send(a.id, { username: (await member("rcv")).name })).status).toBe(200);
    const res = await send(a.id, { username: (await member("rcv")).name });
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });

  it("allows 15 requests an hour per address, whichever accounts send them", async () => {
    const ip = freshIp();
    const target = await member("rcv");
    for (let i = 0; i < 15; i++) {
      const s = await member("snd");
      expect((await rq.requestPostHandler(request("POST", "/api/v1/friends/requests", s.id, { username: target.name }, ip))).status).toBe(200);
    }
    const s = await member("snd");
    const res = await rq.requestPostHandler(request("POST", "/api/v1/friends/requests", s.id, { username: target.name }, ip));
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });
});

describe("expiry", () => {
  it("ignores an expired request everywhere and replaces it on the next send", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const old = await sendTo(a, b);
    await run("UPDATE friend_requests SET expires_at = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), old.id]);
    expect((await lists(a.id)).outgoing).toEqual([]);
    expect((await lists(b.id)).incoming).toEqual([]);
    expect((await home(b.id)).counts.incoming).toBe(0);
    expect(await search(a.id, b.name)).toBe("none");
    expect((await accept(b.id, old.id)).status).toBe(404);
    const fresh = await sendTo(a, b);
    expect(fresh.id).not.toBe(old.id);
    expect(await rows("SELECT id FROM friend_requests WHERE from_id = ?", [a.id])).toEqual([{ id: fresh.id }]);
    const days = (new Date((await rows("SELECT expires_at FROM friend_requests WHERE id = ?", [fresh.id]))[0].expires_at as string).getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });

  it("lets a sender ask again after a declined request expired", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    await decline(b.id, id);
    await run("UPDATE friend_requests SET expires_at = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), id]);
    const again = await sendTo(a, b);
    expect(again.id).not.toBe(id);
    expect((await lists(b.id)).incoming).toHaveLength(1);
  });
});

describe("hidden targets", () => {
  type Hide = (sender: Member, target: Member) => Promise<void>;
  const hides: [string, Hide][] = [
    ["blocked by the sender", async (s, t) => void (await addBlock(s.id, t.id, "friends"))],
    ["blocking the sender", async (s, t) => void (await addBlock(t.id, s.id, "verdict:h2"))],
    ["blocked by their age", async (_, t) => setUser(t.id, hold.blocked)],
    ["refused for their region", async (_, t) => setUser(t.id, hold.region)],
    ["waiting for a parent", async (_, t) => setUser(t.id, hold.parent)],
    ["with a full inbox", async (_, t) => {
      for (let i = 0; i < 100; i++) await seedRequest(`far-${i}-${t.id}`, t.id);
    }],
  ];

  for (const [label, hide] of hides) {
    it(`answers a request to someone ${label} like a normal one and keeps it from them`, async () => {
      const [a, b] = [await member("snd"), await member("rcv")];
      await hide(a, b);
      m.track.mockClear();
      const sent = await sendTo(a, b);
      expect(sent.state).toBe("sent");
      expect((await lists(a.id)).outgoing).toMatchObject([{ id: sent.id, username: b.name }]);
      expect(await search(a.id, b.name)).toBe("sent");
      expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [sent.id])).toEqual([{ hidden: 1 }]);
      expect(await rows("SELECT 1 FROM friend_requests WHERE to_id = ? AND from_id = ? AND hidden = 0", [b.id, a.id])).toEqual([]);
      expect(m.track).not.toHaveBeenCalled();
      // A repeat is the same row; the row counts as a pending one for the sender.
      expect(await sendTo(a, b)).toEqual({ state: "sent", id: sent.id });
    });
  }

  it("lists nothing for the target and cannot be accepted", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    await run("UPDATE friend_requests SET hidden = 1 WHERE id = ?", [id]);
    expect((await lists(b.id)).incoming).toEqual([]);
    expect((await home(b.id)).counts.incoming).toBe(0);
    expect((await accept(b.id, id)).status).toBe(404);
    expect((await decline(b.id, id)).status).toBe(404);
  });

  it("does not show a request from an account that got held after it asked", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    await setUser(a.id, hold.blocked);
    expect((await lists(b.id)).incoming).toEqual([]);
    expect((await accept(b.id, id)).status).toBe(404);
  });

  it("does not make friends of two people when the earlier request is hidden", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    await seedRequest(b.id, a.id, { hidden: 1 });
    const back = await sendTo(a, b);
    expect(back.state).toBe("sent");
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toEqual([]);
  });

  it("makes no friendship by mutual request across a Friends block", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    await sendTo(a, b);
    await addBlock(a.id, b.id, "friends");
    const back = await sendTo(b, a);
    expect(back.state).toBe("sent");
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toEqual([]);
  });
});

describe("friend codes", () => {
  it("sends a request through a code and labels it code", async () => {
    const [owner, a] = [await member("own"), await member("snd")];
    const code = await makeCode(owner.id);
    const res = await send(a.id, { code });
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    expect((await lists(owner.id)).incoming).toMatchObject([{ id, username: a.name, via: "code" }]);
    // The same account redeeming again changes nothing.
    expect(await (await send(a.id, { code })).json()).toEqual({ state: "sent", id });
    expect(await rows("SELECT 1 FROM friend_requests WHERE from_id = ?", [a.id])).toHaveLength(1);
  });

  it("answers dead codes with not_found and the owner's own code with own_code", async () => {
    const [owner, a] = [await member("own"), await member("snd")];
    const code = await makeCode(owner.id);
    expect((await send(a.id, { code: "ZZZZ-ZZZZ" })).status).toBe(404);
    const own = await send(owner.id, { code });
    expect([own.status, await errorCode(own)]).toEqual([409, "own_code"]);
    await run("UPDATE friend_codes SET revoked_at = ? WHERE owner_id = ?", [NOW, owner.id]);
    expect((await send(a.id, { code })).status).toBe(404);
  });

  it("has no use cap and no expiry", async () => {
    const owner = await member("own");
    const code = await makeCode(owner.id);
    await run("UPDATE friend_codes SET created_at = ? WHERE owner_id = ?", [new Date(Date.now() - 400 * DAY).toISOString(), owner.id]);
    for (let i = 0; i < 12; i++) expect((await send((await member("snd")).id, { code })).status).toBe(200);
    expect(await rows("SELECT 1 FROM friend_requests WHERE to_id = ?", [owner.id])).toHaveLength(12);
  });

  it("answers a code the same way when the owner cannot be reached", async () => {
    const [owner, a] = [await member("own"), await member("snd")];
    const code = await makeCode(owner.id);
    await setUser(owner.id, hold.blocked);
    const res = await send(a.id, { code });
    expect(res.status).toBe(200);
    expect((await lists(a.id)).outgoing).toHaveLength(1);
  });

  it("counts a redeem against the redeem limits", async () => {
    const a = await member("snd");
    for (let i = 0; i < 10; i++) await send(a.id, { code: "ZZZZ-ZZZZ" });
    const res = await send(a.id, { code: "ZZZZ-ZZZZ" });
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });
});

describe("events", () => {
  it("counts one received event per delivered request and one accepted event per accept", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const { id } = await sendTo(a, b);
    await Promise.all(m.pending.splice(0));
    expect(m.track.mock.calls.map((c) => c[0])).toEqual(["friend_request_received"]);
    expect(m.track.mock.calls[0][1]).toEqual({ userId: null });
    m.track.mockClear();
    await accept(b.id, id);
    await Promise.all(m.pending.splice(0));
    expect(m.track.mock.calls.map((c) => c[0])).toEqual(["friend_request_accepted"]);
  });

  it("counts a mutual request as one accepted event", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    await sendTo(a, b);
    m.track.mockClear();
    await sendTo(b, a);
    expect(m.track.mock.calls.map((c) => c[0])).toEqual(["friend_request_accepted"]);
  });

  it("makes no event for a teen account", async () => {
    const a = await member("snd");
    const teen = await member("teen", { age_dob: yearsAgo(15) });
    m.track.mockClear();
    await sendTo(a, teen);
    expect(m.track).not.toHaveBeenCalled();
  });

  it("does not fail the request when the event cannot be recorded", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    m.track.mockRejectedValueOnce(new Error("down"));
    expect((await send(a.id, { username: b.name })).status).toBe(200);
  });
});

describe("leaving and deleting", () => {
  it("exports friends and requests by username, never an id", async () => {
    const [a, b, c, d] = [await member("snd"), await member("rcv"), await member("oth"), await member("thr")];
    await accept(b.id, (await sendTo(a, b)).id);
    await sendTo(a, c);
    await sendTo(d, a);
    const data = await friendsExport(a.id);
    expect(data.friends).toEqual([{ username: b.name, displayName: null, since: expect.any(String) }]);
    expect(data.requestsSent).toEqual([{ username: c.name, displayName: null, createdAt: expect.any(String) }]);
    expect(data.requestsReceived).toEqual([{ username: d.name, displayName: null, createdAt: expect.any(String) }]);
    expect(JSON.stringify(data)).not.toContain(a.id);
  });

  it("removes friendships and requests when an account leaves Friends", async () => {
    const [a, b, c] = [await member("snd"), await member("rcv"), await member("oth")];
    await accept(b.id, (await sendTo(a, b)).id);
    await sendTo(a, c);
    await sendTo(c, b);
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", a.id));
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo = ? OR user_hi = ?", [a.id, a.id])).toEqual([]);
    expect(await rows("SELECT 1 FROM friend_requests WHERE from_id = ? OR to_id = ?", [a.id, a.id])).toEqual([]);
    expect((await lists(b.id)).incoming).toHaveLength(1);
  });

  it("removes them on account deletion too", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    await accept(b.id, (await sendTo(a, b)).id);
    await removeUserData(a.id);
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo = ? OR user_hi = ?", [a.id, a.id])).toEqual([]);
    expect((await home(b.id)).friends).toEqual([]);
  });
});

describe("the same answer for every target", () => {
  type Hide = (sender: Member, target: Member) => Promise<void>;
  const scenarios: [string, Hide][] = [
    ["visible", async () => {}],
    ["blocked by the sender", async (s, t) => void (await addBlock(s.id, t.id, "friends"))],
    ["blocking the sender", async (s, t) => void (await addBlock(t.id, s.id, "verdict:i2"))],
    ["blocked by age", async (_, t) => setUser(t.id, hold.blocked)],
    ["region", async (_, t) => setUser(t.id, hold.region)],
    ["parent", async (_, t) => setUser(t.id, hold.parent)],
    ["full inbox", async (_, t) => {
      for (let i = 0; i < 100; i++) await seedRequest(`far-${i}-${t.id}`, t.id);
    }],
  ];

  /** Status, headers and the body's keys and value types, with the values themselves left out. */
  async function shape(res: Response) {
    const body: unknown = await res.json();
    const mask = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(mask) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort().map(([k, x]) => [k, mask(x)])) : typeof v;
    return { status: res.status, headers: [...res.headers.entries()].sort(), body: mask(body) };
  }

  type Op = (sender: Member, target: Member) => Promise<Response>;
  const ops: [string, Op][] = [
    ["search", (s, t) => http.searchGetHandler(request("GET", `/api/v1/friends/search?q=${t.name}`, s.id))],
    ["code lookup", async (s, t) => http.codeLookupHandler(request("POST", "/api/v1/friends/code/lookup", s.id, { code: await makeCode(t.id) }))],
    ["request by username", (s, t) => send(s.id, { username: t.name })],
    ["request by code", async (s, t) => send(s.id, { code: await makeCode(t.id) })],
    ["repeat request", async (s, t) => {
      await send(s.id, { username: t.name });
      return send(s.id, { username: t.name });
    }],
    ["case send", async (s, t) => {
      const friend = await befriend(s.id, t.id);
      const caseId = await waitingCase(s.id);
      return dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${caseId}/send`, s.id, { friend }), caseId);
    }],
    ["block by username", (s, t) => blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", s.id, { username: t.name }))],
    ["report by username", (s, t) =>
      reportHttp.reportPostHandler(request("POST", "/api/v1/reports", s.id, { target: { type: "person", username: t.name }, reason: "harassment" }))],
    ["availability", (s, t) => http.usernameGetHandler(request("GET", `/api/v1/friends/username?name=${t.name}`, s.id))],
  ];

  for (const [opName, op] of ops) {
    it(`${opName}: a reachable and an unreachable target look the same`, async () => {
      const shapes: [string, unknown][] = [];
      for (const [label, hide] of scenarios) {
        const [s, t] = [await member("snd"), await member("tgt")];
        await hide(s, t);
        shapes.push([label, await shape(await op(s, t))]);
      }
      const [, visible] = shapes[0];
      for (const [label, got] of shapes) expect(got, label).toEqual(visible);
    });
  }
});

describe("review fixes", () => {
  it("a declined request is gone for the sender, a cancelled pending one too", async () => {
    const [a, b, c] = [await member("snd"), await member("rcv"), await member("rcv")];
    const waiting = await sendTo(a, b);
    const declined = await sendTo(a, c);
    expect((await decline(c.id, declined.id)).status).toBe(200);
    expect(await (await cancel(a.id, waiting.id)).json()).toEqual({ cancelled: true });
    for (const id of [waiting.id, declined.id]) expect((await cancel(a.id, id)).status).toBe(404);
    expect((await lists(a.id)).outgoing).toEqual([]);
    expect(await search(a.id, b.name)).toBe("none");
    expect(await search(a.id, c.name)).toBe("none");
    // The receiver who declined is not asked again, whatever the sender does.
    await sendTo(a, c);
    expect((await lists(c.id)).incoming).toEqual([]);
    expect((await home(c.id)).counts.incoming).toBe(0);
    expect((await sendTo(a, b)).id).not.toBe(waiting.id);
    expect((await lists(b.id)).incoming).toHaveLength(1);
  });

  it("hides a case-side blocked sender's request from the blocker", async () => {
    const [owner, x, y] = [await member("own"), await member("xav"), await member("yol")];
    const [rx, ry] = [await sendTo(x, owner), await sendTo(y, owner)];
    await addBlock(owner.id, x.id, "side:case-1:b");
    expect((await lists(owner.id)).incoming).toMatchObject([{ id: ry.id }]);
    expect((await home(owner.id)).counts.incoming).toBe(1);
    expect(await search(owner.id, x.name)).toBe("none");
    expect((await accept(owner.id, rx.id)).status).toBe(404);
    expect((await accept(owner.id, ry.id)).status).toBe(200);
  });

  it("shows no received relation for an age-held sender", async () => {
    const [v, t] = [await member("vic"), await member("tin")];
    await sendTo(t, v);
    expect(await relationOf(v.id, t.id)).toBe("received");
    await setUser(t.id, hold.blocked);
    expect(await relationOf(v.id, t.id)).toBe("none");
    expect((await lists(v.id)).incoming).toEqual([]);
  });

  it("stores a refused visible request as a hidden row instead of a made-up id", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    await seedRequest(b.id, a.id);
    await seedFriends(b.id, 300);
    const sent = await sendTo(a, b);
    expect(sent.state).toBe("sent");
    expect(await rows("SELECT hidden, status FROM friend_requests WHERE id = ?", [sent.id])).toEqual([{ hidden: 1, status: "pending" }]);
    expect((await lists(a.id)).outgoing).toMatchObject([{ id: sent.id }]);
    expect(await (await cancel(a.id, sent.id)).json()).toEqual({ cancelled: true });
  });

  it("makes friends when the other side asked after your request was declined", async () => {
    const [a, b] = [await member("snd"), await member("rcv")];
    const first = await sendTo(a, b);
    await decline(b.id, first.id);
    expect((await sendTo(b, a)).state).toBe("sent");
    expect((await sendTo(a, b)).state).toBe("friends");
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toHaveLength(1);
    expect(await rows("SELECT 1 FROM friend_requests WHERE from_id IN (?, ?)", [a.id, b.id])).toEqual([]);
  });

  it("answers a code that died before the insert like a dead code and stores nothing", async () => {
    const { sendRequest } = await import("../lib/friends/requests");
    const { getProfile } = await import("../lib/friends/db");
    const [owner, a] = [await member("own"), await member("snd")];
    await makeCode(owner.id);
    const codeId = String((await rows("SELECT id FROM friend_codes WHERE owner_id = ?", [owner.id]))[0].id);
    await run("UPDATE friend_codes SET revoked_at = ? WHERE id = ?", [NOW, codeId]);
    const target = (await getProfile(owner.id))!;
    expect(await sendRequest(a.id, target, "code", codeId)).toEqual({ ok: false, code: "not_found" });
    expect(await rows("SELECT 1 FROM friend_requests WHERE from_id = ?", [a.id])).toEqual([]);
  });

  it("does not count blocked or age-held senders against an inbox", async () => {
    const t = await member("tgt");
    for (let i = 0; i < 100; i++) {
      const s = await member("far");
      await seedRequest(s.id, t.id);
      if (i % 2) await addBlock(t.id, s.id, `verdict:cap${i}`);
      else await setUser(s.id, hold.blocked);
    }
    expect((await home(t.id)).counts.incoming).toBe(0);
    expect((await lists(t.id)).incoming).toEqual([]);
    const a = await member("snd");
    const sent = await sendTo(a, t);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [sent.id])).toEqual([{ hidden: 0 }]);
    expect((await lists(t.id)).incoming).toHaveLength(1);
  });

  it("does not bring a request back when a case-side block is removed", async () => {
    const { addBlock: realAddBlock, removeBlock } = await import("../lib/blocks/db");
    const [owner, y] = [await member("own"), await member("yol")];
    const ry = await sendTo(y, owner);
    const id = await realAddBlock(owner.id, y.id, "verdict:case-9:b");
    expect((await lists(owner.id)).incoming).toEqual([]);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [ry.id])).toEqual([{ hidden: 1 }]);
    expect(await removeBlock(owner.id, id)).toBe(true);
    expect((await lists(owner.id)).incoming).toEqual([]);
    expect((await home(owner.id)).counts.incoming).toBe(0);
  });

  it("leaves the blocker's own outgoing request alone on a case-side block", async () => {
    const { addBlock: realAddBlock } = await import("../lib/blocks/db");
    const [owner, y] = [await member("own"), await member("yol")];
    const out = await sendTo(owner, y);
    await realAddBlock(owner.id, y.id, "verdict:case-8:b");
    expect(await rows("SELECT status, hidden FROM friend_requests WHERE id = ?", [out.id])).toEqual([{ status: "pending", hidden: 0 }]);
  });

  it("keeps both blocks when two friends block each other at once", async () => {
    const [p, q] = [await member("pat"), await member("qui")];
    const { id: friendship } = (await (async () => {
      const r = await sendTo(p, q);
      return (await (await accept(q.id, r.id)).json()) as { friend: { id: string } };
    })()).friend;
    const [i1, i2] = await Promise.all([
      addFriendBlock(p.id, q.id, q.name, friendship),
      addFriendBlock(q.id, p.id, p.name, friendship),
    ]);
    expect(i1).not.toBe(i2);
    expect(await rows("SELECT blocker_id FROM user_blocks WHERE source = 'friends' AND blocker_id IN (?, ?) ORDER BY blocker_id", [p.id, q.id])).toHaveLength(2);
    expect(await friendsBlockById(p.id, friendship)).toBe(i1);
    expect(await friendsBlockById(q.id, friendship)).toBe(i2);
    expect(await isBlocked(p.id, q.id)).toBe(true);
  });

});

describe("the same answer whatever the history", () => {
  type History = (s: Member, t: Member) => Promise<void>;
  const histories: [string, History][] = [
    ["normal", async () => {}],
    ["declined", async (s, t) => void (await decline(t.id, (await sendTo(s, t)).id))],
  ];
  const holds: [string, History][] = [
    ["blocked", async (s, t) => void (await addBlock(s.id, t.id, "verdict:hh1"))],
    ["age-held", async (_, t) => setUser(t.id, hold.blocked)],
  ];
  const outcome = async (res: Response) => {
    const body = (await res.json()) as { state: string; id: unknown };
    return { status: res.status, state: body.state, id: typeof body.id };
  };

  it("a send looks the same after any earlier request, and to a held target", async () => {
    const got: [string, unknown][] = [];
    for (const [label, past] of [...histories, ...holds]) {
      const [s, t] = [await member("snd"), await member("tgt")];
      await past(s, t);
      got.push([label, await outcome(await send(s.id, { username: t.name }))]);
    }
    for (const [label, x] of got) expect(x, label).toEqual(got[0][1]);
  });

  it("a mutual send after any earlier request answers the same", async () => {
    const got: [string, unknown][] = [];
    for (const [label, past] of histories) {
      const [s, t] = [await member("snd"), await member("tgt")];
      await past(s, t);
      await send(t.id, { username: s.name });
      got.push([label, (await outcome(await send(s.id, { username: t.name }))).state]);
    }
    for (const [label, x] of got) expect(x, label).toBe("friends");
  });
});

describe("retention", () => {
  it("drops expired requests and old leave marks, and keeps live ones", async () => {
    const { pruneFriends } = await import("../lib/friends/db");
    const [a, b] = [await member("snd"), await member("rcv")];
    const past = new Date(Date.now() - 1000).toISOString();
    const live = await sendTo(a, b);
    await seedRequest(a.id, `gone1-${a.id}`, { expires: past });
    await seedRequest(a.id, `gone2-${a.id}`, { status: "declined", expires: past });
    await seedRequest(a.id, `gone3-${a.id}`, { status: "cancelled", expires: past });
    await seedRequest(a.id, `gone4-${a.id}`, { hidden: 1, expires: past });
    await seedRequest(a.id, `kept-${a.id}`, { status: "cancelled" });
    const stale = `leave-old-${a.id}`;
    const fresh = `leave-new-${a.id}`;
    await run("INSERT INTO friend_leaves (user_id, left_at) VALUES (?, ?)", [stale, new Date(Date.now() - 15 * DAY).toISOString()]);
    await run("INSERT INTO friend_leaves (user_id, left_at) VALUES (?, ?)", [fresh, new Date(Date.now() - 13 * DAY).toISOString()]);
    expect(await pruneFriends(new Date())).toBeGreaterThanOrEqual(5);
    const left = await rows("SELECT id FROM friend_requests WHERE from_id = ?", [a.id]);
    expect(left).toHaveLength(2);
    expect(left.map((r) => r.id)).toContain(live.id);
    expect(await rows("SELECT user_id FROM friend_leaves WHERE user_id IN (?, ?)", [stale, fresh])).toEqual([{ user_id: fresh }]);
  });
});

describe("case-side blocks in Friends", () => {
  it("leaves the blocker's own request standing for the blocked person", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    const sent = await sendTo(a, b);
    await addBlock(a.id, b.id, "side:case-9:b");
    expect((await lists(b.id)).incoming).toMatchObject([{ id: sent.id, username: a.name }]);
    expect((await home(b.id)).counts.incoming).toBe(1);
    expect(await relationOf(b.id, a.id)).toBe("received");
    expect(await search(b.id, a.name)).toBe("received");
    await run("DELETE FROM user_blocks WHERE blocker_id = ?", [a.id]);
    expect((await lists(b.id)).incoming).toMatchObject([{ id: sent.id }]);
    expect(await relationOf(b.id, a.id)).toBe("received");
  });

  it("lets the blocked person accept the blocker's request", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    const sent = await sendTo(a, b);
    await addBlock(a.id, b.id, "verdict:case-10");
    expect((await accept(b.id, sent.id)).status).toBe(200);
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toHaveLength(1);
  });

  it("makes friends when the blocked person asks back, as with no block", async () => {
    for (const source of ["side:case-13:b", "verdict:case-14"]) {
      const [a, b] = [await member("blk"), await member("tgt")];
      await sendTo(a, b);
      await addBlock(a.id, b.id, source);
      expect((await sendTo(b, a)).state, source).toBe("friends");
      expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toHaveLength(1);
    }
  });

  it("lets the blocker send to the blocked person as usual", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    await addBlock(a.id, b.id, "side:case-11:c");
    const sent = await sendTo(a, b);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [sent.id])).toEqual([{ hidden: 0 }]);
    expect((await lists(b.id)).incoming).toMatchObject([{ id: sent.id }]);
  });

  it("hides the blocked person's requests to the blocker and answers like a normal send", async () => {
    const [a, b, c] = [await member("blk"), await member("tgt"), await member("oth")];
    await addBlock(a.id, b.id, "side:case-12:b");
    const hidden = await sendTo(b, a);
    const normal = await sendTo(c, a);
    expect(hidden.state).toBe(normal.state);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [hidden.id])).toEqual([{ hidden: 1 }]);
    expect((await lists(a.id)).incoming).toMatchObject([{ id: normal.id }]);
    expect(await search(b.id, a.name)).toBe("sent");
  });

  it("keeps a Friends block two-way", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    const sent = await sendTo(a, b);
    await addBlock(a.id, b.id, "friends");
    expect((await lists(b.id)).incoming).toEqual([]);
    expect(await relationOf(b.id, a.id)).toBe("none");
    expect((await accept(b.id, sent.id)).status).toBe(404);
    const c = await member("oth");
    await addBlock(c.id, a.id, "friends");
    const toBlocker = await sendTo(a, c);
    const fromBlocker = await sendTo(c, a);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id IN (?, ?)", [toBlocker.id, fromBlocker.id])).toEqual([{ hidden: 1 }, { hidden: 1 }]);
  });
});

describe("cap guard with held senders", () => {
  it("still takes a request when more than 100 senders are held by their age", async () => {
    const [target, sender] = [await member("tgt"), await member("snd")];
    for (let i = 0; i < 101; i++) {
      const h = await member("hld");
      await sendTo(h, target);
      await setUser(h.id, hold.blocked);
    }
    const sent = await sendTo(sender, target);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [sent.id])).toEqual([{ hidden: 0 }]);
    expect((await lists(target.id)).incoming).toMatchObject([{ id: sent.id }]);
  });
});
