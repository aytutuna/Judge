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
const blockDb = await import("../lib/blocks/db");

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
const blockList = async (user: string) =>
  ((await (await blockHttp.blockListHandler(request("GET", "/api/v1/blocks", user))).json()) as { blocks: { id: string; label: string | null }[] }).blocks;
const homeFriends = async (user: string) =>
  ((await (await friends.friendsGetHandler(request("GET", "/api/v1/friends", user))).json()) as { friends: unknown[] }).friends;

beforeEach(() => {
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
  m.isSameOrigin.mockReturnValue(true);
});

describe("blocking from Friends", () => {
  it("blocks a friend by id, ends the friendship and answers with a block id", async () => {
    const { a, b, friendship } = await friendsPair();
    const res = await block(a.id, { friend: friendship });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { blocked: boolean; id: string };
    expect(body.blocked).toBe(true);
    expect(await homeFriends(a.id)).toEqual([]);
    expect(await homeFriends(b.id)).toEqual([]);
    expect(await blockList(a.id)).toEqual([{ id: body.id, label: b.name, createdAt: expect.any(String) }]);
    expect(await blockDb.isBlocked(a.id, b.id)).toBe(true);
  });

  it("blocks by exact username in any case, friends or not", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    const res = await block(a.id, { username: b.name.toUpperCase() });
    expect(res.status).toBe(200);
    expect(await blockList(a.id)).toMatchObject([{ label: b.name }]);
  });

  it("removes requests the blocker sent and hides the one it received, which stays sent for the other", async () => {
    const [a, b, c] = [await member("blk"), await member("tgt"), await member("oth")];
    const out = await sendTo(a, b);
    const inn = await sendTo(c, a);
    const back = await sendTo(b, c);
    await block(a.id, { username: b.name });
    await block(a.id, { username: c.name });
    expect(await rows("SELECT id FROM friend_requests WHERE id = ?", [out.id])).toEqual([]);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [inn.id])).toEqual([{ hidden: 1 }]);
    expect(await rows("SELECT hidden FROM friend_requests WHERE id = ?", [back.id])).toEqual([{ hidden: 0 }]);
    const mine = (await (await rq.requestsGetHandler(request("GET", "/api/v1/friends/requests", a.id))).json()) as { incoming: unknown[]; outgoing: unknown[] };
    expect(mine).toEqual({ incoming: [], outgoing: [] });
    const theirs = (await (await rq.requestsGetHandler(request("GET", "/api/v1/friends/requests", c.id))).json()) as { outgoing: { id: string }[] };
    expect(theirs.outgoing.map((r) => r.id)).toEqual([inn.id]);
  });

  it("returns the earlier block for a repeat, by username or by the old friendship id", async () => {
    const { a, b, friendship } = await friendsPair();
    const first = (await (await block(a.id, { friend: friendship })).json()) as { id: string };
    for (const body of [{ friend: friendship }, { username: b.name }, { username: b.name }]) {
      expect(await (await block(a.id, body)).json(), JSON.stringify(body)).toEqual({ blocked: true, id: first.id });
    }
    expect(await rows("SELECT 1 FROM user_blocks WHERE blocker_id = ?", [a.id])).toHaveLength(1);
  });

  it("returns the earlier block for a username repeat when the pair never were friends", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    const first = (await (await block(a.id, { username: b.name })).json()) as { id: string };
    expect(await (await block(a.id, { username: b.name })).json()).toEqual({ blocked: true, id: first.id });
  });

  it("keeps the label when the blocked person renames", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    await block(a.id, { username: b.name });
    const renamed = uname("new");
    expect((await friends.profilePutHandler(request("PUT", "/api/v1/friends/profile", b.id, { username: renamed }))).status).toBe(200);
    expect(await blockList(a.id)).toMatchObject([{ label: b.name }]);
  });

  it("keeps one row per person from Friends next to the case-side block of the same person", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    await blockDb.ensureBlockTables();
    await (await getDb()).execute({
      sql: "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES ('old-side-block', ?, ?, 'side:CASEIDCASEID:b', ?)",
      args: [a.id, b.id, NOW],
    });
    const id = ((await (await block(a.id, { username: b.name })).json()) as { id: string }).id;
    const list = await blockList(a.id);
    expect(list).toHaveLength(2);
    expect(list.find((x) => x.id === id)?.label).toBe(b.name);
    expect(list.find((x) => x.id !== id)?.label).toBeNull();
    expect(await rows("SELECT source FROM user_blocks WHERE id = ?", [id])).toEqual([{ source: "friends" }]);
  });

  it("restores nothing on unblock", async () => {
    const { a, b, friendship } = await friendsPair();
    const { id } = (await (await block(a.id, { friend: friendship })).json()) as { id: string };
    expect((await blockHttp.blockDeleteHandler(request("DELETE", `/api/v1/blocks/${id}`, a.id), id)).status).toBe(200);
    expect(await blockDb.isBlocked(a.id, b.id)).toBe(false);
    expect(await homeFriends(a.id)).toEqual([]);
    const again = (await (await block(a.id, { username: b.name })).json()) as { id: string };
    expect(again.id).not.toBe(id);
  });

  it("answers a block of yourself like a block and keeps nothing", async () => {
    const a = await member("blk");
    const res = await block(a.id, { username: a.name });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { blocked: boolean }).blocked).toBe(true);
    expect(await rows("SELECT 1 FROM user_blocks WHERE blocker_id = ?", [a.id])).toEqual([]);
  });

  it("refuses an unknown name, an unknown or foreign friendship and a bad body", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    const other = await friendsPair();
    expect((await block(a.id, { username: "nobody_known_x" })).status).toBe(404);
    expect((await block(a.id, { friend: "nope" })).status).toBe(404);
    expect((await block(a.id, { friend: other.friendship })).status).toBe(404);
    for (const body of [{}, { friend: "a", username: "b" }, { username: 5 }, { friend: "x", extra: 1 }]) {
      expect(await errorCode(await block(a.id, body)), JSON.stringify(body)).toBe("invalid");
    }
    expect(b.id).toBeTruthy();
  });

  it("needs a profile and a given date of birth to block by username, but not to block a friend", async () => {
    const lone = await account();
    const res = await block(lone, { username: "someone" });
    expect([res.status, await errorCode(res)]).toEqual([403, "username_required"]);
    const undated = await account();
    await (await getDb()).execute({ sql: 'UPDATE "user" SET age_dob_at = NULL WHERE id = ?', args: [undated] });
    expect(await errorCode(await block(undated, { username: "someone" }))).toBe("age_unconfirmed");
  });

  it("lets an account held by its age block a friend", async () => {
    const { a, friendship } = await friendsPair();
    await (await getDb()).execute({ sql: 'UPDATE "user" SET age_blocked_at = ?, age_block_final = ? WHERE id = ?', args: [NOW, "1", a.id] });
    expect((await block(a.id, { friend: friendship })).status).toBe(200);
  });

  it("stops a simultaneous accept from leaving a friendship behind a block", async () => {
    const [a, b] = [await member("blk"), await member("tgt")];
    const { id } = await sendTo(b, a);
    await Promise.all([
      rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, a.id), id),
      block(a.id, { username: b.name }),
    ]);
    expect(await rows("SELECT 1 FROM friendships WHERE user_lo IN (?, ?)", [a.id, b.id])).toEqual([]);
    expect(await blockDb.isBlocked(a.id, b.id)).toBe(true);
  });

  it("allows 30 name lookups per 10 minutes through the search limit", async () => {
    const a = await member("blk");
    for (let i = 0; i < 30; i++) await block(a.id, { username: "nobody_known_x" });
    const res = await block(a.id, { username: "nobody_known_x" });
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });
});
