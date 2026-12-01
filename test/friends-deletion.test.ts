import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every table Friends keeps, checked in one place: the account's data is in
 * the download and gone after each way an account can end (its own deletion,
 * the final under-13 block, the 30 days without a parent). A new Friends
 * table fails the first test until it is listed here.
 */

const m = vi.hoisted(() => ({ getViewer: vi.fn(), isSameOrigin: vi.fn(), track: vi.fn() }));

vi.mock("@/lib/auth", async () => {
  const { getDb } = await import("../lib/db");
  return {
    getViewer: m.getViewer,
    isSameOrigin: m.isSameOrigin,
    authConfigured: () => true,
    premiumEnabled: () => true,
    resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
    hasDeadBearer: async () => false,
    derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
    getAuth: vi.fn(),
    welcomeClaim: (email: string) => `claim:${email}`,
    deleteAuthUser: async (id: string) => {
      await (await getDb()).execute({ sql: 'DELETE FROM "user" WHERE id = ?', args: [id] });
    },
  };
});
vi.mock("@/lib/analytics/track", () => ({ track: m.track }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-deletion-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, email TEXT, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const dl = await import("../lib/friends/deliveries-http");
const blockHttp = await import("../lib/blocks/http");
const reportHttp = await import("../lib/reports/http");
const { createCode } = await import("../lib/friends/codes");
const { friendsExport } = await import("../lib/friends/export");
const { ensureFriendTables } = await import("../lib/friends/db");
const { ensureCaseTables } = await import("../lib/cases/db");
const { ensureParentTables } = await import("../lib/parent-consent");
const { inviteHash, inviteToken } = await import("../lib/cases/invite");
const { removeUserData } = await import("../lib/originals/removal");
const { runCleanup } = await import("../lib/cleanup");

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
const freshIp = () => `10.8.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;
const DIGITS = "2346789";
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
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

async function member(prefix = "mem"): Promise<Member> {
  const id = `acct-${++n}`;
  await run('INSERT INTO "user" (id, email, age_confirmed_at, age_dob_at) VALUES (?, ?, ?, ?)', [id, `${id}@judge.local`, NOW, NOW]);
  const name = uname(prefix);
  expect((await http.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }))).status).toBe(200);
  return { id, name };
}

const send = (from: string, body: unknown) => rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from, body));
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;

async function makeFriends(a: Member, b: Member): Promise<string> {
  const id = await idOf(await send(a.id, { username: b.name }));
  const accepted = await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, b.id), id);
  expect(accepted.status).toBe(200);
  return ((await accepted.json()) as { friend: { id: string } }).friend.id;
}

async function waitingCase(owner: string): Promise<string> {
  await ensureCaseTables();
  const id = `case-${++n}`;
  const nonce = `nonce-${n}`;
  await run(
    `INSERT INTO cases (id, owner_id, status, framework, lang, invite_nonce, invite_hash, sides, expires_at, created_at, updated_at)
     VALUES (?, ?, 'awaiting_respondent', '{}', 'en', ?, ?, 3, ?, ?, ?)`,
    [id, owner, nonce, inviteHash(inviteToken(id, nonce)!), ago(-7), NOW, NOW],
  );
  return id;
}

/** One row in every Friends table for `x`, with people around them whose data must stay. */
async function seed(x: Member) {
  const [y, v, w, z, pest] = [await member("oth"), await member("oth"), await member("oth"), await member("oth"), await member("oth")];
  const bystanders = await makeFriends(y, v);
  expect((await send(x.id, { username: y.name })).status).toBe(200);
  expect((await send(w.id, { username: x.name })).status).toBe(200);
  const friendId = await makeFriends(x, v);
  await createCode(x.id);
  const theirCode = (await createCode(z.id))!.code;
  expect((await send(x.id, { code: theirCode })).status).toBe(200);
  await run("INSERT INTO friend_username_holds (username_key, user_id, until) VALUES (?, ?, ?)", [`held-${x.id}`, x.id, ago(-20)]);
  await run("INSERT INTO friend_leaves (user_id, left_at) VALUES (?, ?)", [x.id, ago(3)]);
  const out = await waitingCase(x.id);
  expect((await dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${out}/send`, x.id, { friend: friendId }), out)).status).toBe(200);
  const inbound = await waitingCase(v.id);
  expect((await dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${inbound}/send`, v.id, { friend: friendId }), inbound)).status).toBe(200);
  expect((await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", x.id, { username: pest.name }))).status).toBe(200);
  expect((await reportHttp.reportPostHandler(request("POST", "/api/v1/reports", w.id, { target: { type: "person", username: x.name }, reason: "harassment" }))).status).toBe(200);
  return { y, v, bystanders };
}

const TABLES: Record<string, string | null> = {
  case_deliveries: "deliveriesSent",
  friend_code_uses: null,
  friend_codes: "code",
  friend_leaves: "leftAt",
  friend_profiles: "username",
  friend_requests: "requestsSent",
  friend_username_holds: "heldUntil",
  friendships: "friends",
};

async function friendTables(): Promise<string[]> {
  await ensureFriendTables();
  const rs = await rows("SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'friend%' OR name = 'case_deliveries') ORDER BY name");
  return rs.map((r) => String(r.name));
}

/** Tables where some column holds the account's id. */
async function holding(id: string): Promise<string[]> {
  const found: string[] = [];
  for (const t of await friendTables()) {
    const all = await rows(`SELECT * FROM ${t}`);
    if (all.some((r) => Object.values(r).includes(id))) found.push(t);
  }
  return found;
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

describe("every Friends table", () => {
  it("is listed here, so a new one cannot skip the download and the deletion", async () => {
    expect(await friendTables()).toEqual(Object.keys(TABLES).sort());
  });

  it("holds a row for the account and shows it in the download", async () => {
    const x = await member("sub");
    await seed(x);
    expect((await holding(x.id)).sort()).toEqual(Object.keys(TABLES).sort());
    const data = (await friendsExport(x.id)) as Record<string, unknown>;
    for (const [table, key] of Object.entries(TABLES)) {
      if (key === null) continue;
      const value = data[key];
      expect(Array.isArray(value) ? value.length > 0 : value !== null, `${table} -> ${key}`).toBe(true);
    }
    expect(data.friends).toHaveLength(1);
    expect(data.deliveriesReceived).toHaveLength(1);
    expect(data.requestsReceived).toHaveLength(1);
    // Friend codes the account used are not listed, and nothing carries an id.
    expect(JSON.stringify(data)).not.toContain(x.id);
  });

  it("is emptied of the account by its own deletion, and keeps other people's data", async () => {
    const x = await member("sub");
    const { y, v, bystanders } = await seed(x);
    await removeUserData(x.id);
    expect(await holding(x.id)).toEqual([]);
    expect(await rows("SELECT 1 FROM friendships WHERE id = ?", [bystanders])).toHaveLength(1);
    expect(await rows("SELECT 1 FROM friend_profiles WHERE user_id IN (?, ?)", [y.id, v.id])).toHaveLength(2);
    // The name is held with no account behind it, and the report keeps its row without the reference.
    expect(await rows("SELECT user_id FROM friend_username_holds WHERE username_key = ?", [`held-${x.id}`])).toEqual([{ user_id: null }]);
    expect((await rows("SELECT reported_user_id FROM reports WHERE target_key LIKE 'person:%'")).every((r) => r.reported_user_id !== x.id)).toBe(true);
    expect(await rows("SELECT 1 FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?", [x.id, x.id])).toEqual([]);
  });
});

describe("accounts that end without being asked", () => {
  it("empties the account after the final under-13 block is 7 days old, and not before", async () => {
    const x = await member("sub");
    const { bystanders } = await seed(x);
    await run('UPDATE "user" SET age_blocked_at = ?, age_block_final = ?, age_block_final_at = ? WHERE id = ?', [ago(3), "1", ago(3), x.id]);
    await runCleanup(new Date());
    expect(await rows('SELECT 1 FROM "user" WHERE id = ?', [x.id])).toHaveLength(1);
    expect((await holding(x.id)).length).toBeGreaterThan(0);
    await run('UPDATE "user" SET age_block_final_at = ? WHERE id = ?', [ago(8), x.id]);
    expect((await runCleanup(new Date())).blocked).toBeGreaterThanOrEqual(1);
    expect(await rows('SELECT 1 FROM "user" WHERE id = ?', [x.id])).toEqual([]);
    expect(await holding(x.id)).toEqual([]);
    expect(await rows("SELECT 1 FROM friendships WHERE id = ?", [bystanders])).toHaveLength(1);
  });

  it("empties the account after 30 days without a parent, and not before", async () => {
    const x = await member("sub");
    const { bystanders } = await seed(x);
    await ensureParentTables();
    await run('UPDATE "user" SET age_dob = ?, age_quebec = ? WHERE id = ?', [yearsAgo(13), "1", x.id]);
    await run("INSERT INTO parent_consent (id, user_id, status, created_at, waiting_since) VALUES (?, ?, 'pending', ?, ?)", [`pc-${x.id}`, x.id, ago(29), ago(29)]);
    await runCleanup(new Date());
    expect(await rows('SELECT 1 FROM "user" WHERE id = ?', [x.id])).toHaveLength(1);
    expect((await holding(x.id)).length).toBeGreaterThan(0);
    await run("UPDATE parent_consent SET created_at = ?, waiting_since = ? WHERE user_id = ?", [ago(31), ago(31), x.id]);
    expect((await runCleanup(new Date())).parentless).toBeGreaterThanOrEqual(1);
    expect(await rows('SELECT 1 FROM "user" WHERE id = ?', [x.id])).toEqual([]);
    expect(await holding(x.id)).toEqual([]);
    expect(await rows("SELECT 1 FROM friendships WHERE id = ?", [bystanders])).toHaveLength(1);
  });
});
