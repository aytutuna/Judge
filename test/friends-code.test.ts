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

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-code-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/friends/http");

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
const freshIp = () => `10.4.${Math.floor(++n / 250)}.${n % 250}`;
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;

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

async function member(name: string, fields?: Record<string, string>): Promise<string> {
  const id = await account(fields);
  expect((await http.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }))).status).toBe(200);
  return id;
}

const search = (user: string, q: string, ip?: string) =>
  http.searchGetHandler(request("GET", `/api/v1/friends/search?q=${encodeURIComponent(q)}`, user, undefined, ip));
const lookup = (user: string, code: unknown, ip?: string) =>
  http.codeLookupHandler(request("POST", "/api/v1/friends/code/lookup", user, { code }, ip));
const makeCode = async (user: string) =>
  (await (await http.codePostHandler(request("POST", "/api/v1/friends/code", user))).json()) as { code: string; url: string };
const rows = async (sql: string, args: string[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const errorCode = async (res: Response) => ((await res.json()) as { code: string }).code;

beforeEach(() => {
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
  m.isSameOrigin.mockReturnValue(true);
});

describe("search", () => {
  it("finds an account by its exact username in any case", async () => {
    const me = await member("searcher_one");
    await member("findable_one");
    for (const q of ["findable_one", "FINDABLE_One"]) {
      const res = await search(me, q);
      expect(await res.json(), q).toEqual({ results: [{ username: "findable_one", displayName: null, relation: "none" }] });
    }
  });

  it("returns nothing for a prefix, a lookalike, yourself or a malformed name", async () => {
    const me = await member("searcher_two");
    await member("exactly_this");
    for (const q of ["exactly_thi", "exact", "exactly_th1s", "searcher_two", "no-such name", "ünal", "ab"]) {
      expect(await (await search(me, q)).json(), q).toEqual({ results: [] });
    }
  });

  it("answers a name nobody has like an account that is not in Friends", async () => {
    const me = await member("searcher_three");
    const outsider = await account();
    const leaver = await member("short_stay");
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", leaver));
    const answers = [];
    for (const q of ["never_existed", "short_stay"]) answers.push(await (await search(me, q)).json());
    expect(answers[0]).toEqual(answers[1]);
    expect(outsider).toBeTruthy();
  });

  it("shows a teen and an adult in the same shape", async () => {
    const me = await member("searcher_four");
    const teenDob = new Date(Date.now() - 15 * 365 * DAY).toISOString().slice(0, 10);
    await member("teen_account", { age_dob: teenDob });
    await member("adult_account");
    const teen = (await (await search(me, "teen_account")).json()) as { results: Record<string, unknown>[] };
    const adult = (await (await search(me, "adult_account")).json()) as { results: Record<string, unknown>[] };
    expect(Object.keys(teen.results[0]).sort()).toEqual(Object.keys(adult.results[0]).sort());
    expect(Object.keys(teen.results[0]).sort()).toEqual(["displayName", "relation", "username"]);
  });

  it("still shows an account that is blocked or held by its age", async () => {
    const me = await member("searcher_five");
    const held = await member("age_held");
    await (await getDb()).execute({ sql: 'UPDATE "user" SET age_blocked_at = ?, age_block_final = ? WHERE id = ?', args: [NOW, "1", held] });
    expect(((await (await search(me, "age_held")).json()) as { results: unknown[] }).results).toHaveLength(1);
  });

  it("needs a profile and a query", async () => {
    const lone = await account();
    const res = await search(lone, "anyone");
    expect([res.status, await errorCode(res)]).toEqual([403, "username_required"]);
    const me = await member("searcher_six");
    const missing = await http.searchGetHandler(request("GET", "/api/v1/friends/search", me));
    expect([missing.status, await errorCode(missing)]).toEqual([400, "invalid"]);
  });

  it("allows 30 searches per 10 minutes per account", async () => {
    const me = await member("searcher_seven");
    for (let i = 0; i < 30; i++) expect((await search(me, "nobody_here")).status).toBe(200);
    const res = await search(me, "nobody_here");
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });

  it("allows 90 searches per 10 minutes per address, whichever accounts ask", async () => {
    const ip = freshIp();
    for (let i = 0; i < 90; i++) await search(await account(), "nobody_here", ip);
    const res = await search(await account(), "nobody_here", ip);
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });
});

describe("friend code", () => {
  it("is shown once as XXXX-XXXX with a link, and only its hash is stored", async () => {
    const owner = await member("code_owner_one");
    const made = await makeCode(owner);
    expect(made.code).toMatch(/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
    expect(made.url).toBe(`http://localhost:3700/f/${made.code.replace("-", "")}`);
    expect(Object.keys(made).sort()).toEqual(["code", "url"]);
    const stored = JSON.stringify(await rows("SELECT * FROM friend_codes WHERE owner_id = ?", [owner]));
    expect(stored).not.toContain(made.code.replace("-", ""));
    const state = await (await http.codeGetHandler(request("GET", "/api/v1/friends/code", owner))).json();
    expect(state).toEqual({ active: true });
  });

  it("needs a profile, and shows an empty state before one is made", async () => {
    const lone = await account();
    const res = await http.codePostHandler(request("POST", "/api/v1/friends/code", lone));
    expect([res.status, await errorCode(res)]).toEqual([403, "username_required"]);
    const owner = await member("code_owner_two");
    const none = await http.codeGetHandler(request("GET", "/api/v1/friends/code", owner));
    expect(await none.json()).toEqual({ active: false });
  });

  it("never expires and has no use cap, like a profile link", async () => {
    const owner = await member("code_owner_open");
    const { code } = await makeCode(owner);
    await (await getDb()).execute({ sql: "UPDATE friend_codes SET created_at = ? WHERE owner_id = ?", args: [new Date(Date.now() - 400 * DAY).toISOString(), owner] });
    // A far past expiry and a spent use count, as an old-format row would carry, change nothing.
    await (await getDb()).execute({ sql: "UPDATE friend_codes SET expires_at = ?, uses = 50 WHERE owner_id = ?", args: [new Date(Date.now() - DAY).toISOString(), owner] });
    for (let i = 0; i < 12; i++) expect((await lookup(await member(`code_taker_o${"abcdefghjkmn"[i]}`), code, `10.9.0.${i + 1}`)).status).toBe(200);
    expect(await (await http.codeGetHandler(request("GET", "/api/v1/friends/code", owner))).json()).toEqual({ active: true });
  });

  it("revokes a code made under the old expiry and drops the redemption table", async () => {
    const db = await getDb();
    const owner = await member("code_owner_oldfmt");
    const legacy = await member("code_owner_oldfmt_b");
    const { code } = await makeCode(owner);
    await db.execute({
      sql: "INSERT INTO friend_codes (id, owner_id, hash, expires_at, max_uses, uses, created_at) VALUES ('old-code', ?, 'old-hash', ?, 10, 2, ?)",
      args: [legacy, new Date(Date.now() + 5 * DAY).toISOString(), NOW],
    });
    await db.execute("CREATE TABLE friend_code_uses (code_id TEXT NOT NULL, user_id TEXT NOT NULL)");
    await db.execute({ sql: "INSERT INTO friend_code_uses (code_id, user_id) VALUES ('old-code', ?)", args: [owner] });
    (globalThis as unknown as { __judgeFriendsReady?: unknown }).__judgeFriendsReady = undefined;
    await (await import("../lib/friends/db")).ensureFriendTables();
    expect(await rows("SELECT revoked_at FROM friend_codes WHERE id = 'old-code'")).not.toEqual([{ revoked_at: null }]);
    expect(await rows("SELECT 1 FROM friend_codes WHERE owner_id = ? AND revoked_at IS NULL", [owner])).toHaveLength(1);
    expect(await rows("SELECT name FROM sqlite_master WHERE name = 'friend_code_uses'")).toEqual([]);
    expect((await lookup(await member("code_taker_oldfmt"), code, "10.9.1.1")).status).toBe(200);
  });

  it("keeps one live code: making a new one revokes the old", async () => {
    const owner = await member("code_owner_three");
    const other = await member("code_taker_three");
    const first = await makeCode(owner);
    const second = await makeCode(owner);
    expect(first.code).not.toBe(second.code);
    expect((await lookup(other, first.code)).status).toBe(404);
    expect((await lookup(other, second.code)).status).toBe(200);
    expect(await rows("SELECT 1 FROM friend_codes WHERE owner_id = ? AND revoked_at IS NULL", [owner])).toHaveLength(1);
  });

  it("looks up a code however it is typed", async () => {
    const owner = await member("code_owner_four");
    const other = await member("code_taker_four");
    const { code } = await makeCode(owner);
    for (const typed of [code, code.replace("-", ""), code.toLowerCase(), ` ${code.replace("-", " ")} `]) {
      const res = await lookup(other, typed);
      expect([res.status, await res.json()], typed).toEqual([200, { username: "code_owner_four", displayName: null, relation: "none" }]);
    }
  });

  it("tells only the owner that it is their own code", async () => {
    const owner = await member("code_owner_five");
    const { code } = await makeCode(owner);
    const res = await lookup(owner, code);
    expect([res.status, await errorCode(res)]).toEqual([409, "own_code"]);
  });

  it("answers every dead code the same way", async () => {
    const [revoked, left, unknownOwner] = [
      await member("dead_revoked"),
      await member("dead_left"),
      await member("dead_nobody"),
    ];
    const other = await member("code_taker_six");
    const codes = { revoked: await makeCode(revoked), left: await makeCode(left) };
    await http.codeDeleteHandler(request("DELETE", "/api/v1/friends/code", revoked));
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", left));
    expect(unknownOwner).toBeTruthy();
    const answers = [];
    for (const code of [codes.revoked.code, codes.left.code, "ZZZZ-ZZZZ", "not a code", ""]) {
      const res = await lookup(other, code);
      answers.push([res.status, await res.json()]);
    }
    expect(answers.every((a) => a[0] === 404)).toBe(true);
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
  });

  it("still resolves a code whose owner is blocked or held by their age", async () => {
    const owner = await member("code_owner_seven");
    const other = await member("code_taker_seven");
    const { code } = await makeCode(owner);
    await (await getDb()).execute({ sql: 'UPDATE "user" SET age_blocked_at = ?, age_block_final = ? WHERE id = ?', args: [NOW, "1", owner] });
    expect((await lookup(other, code)).status).toBe(200);
  });

  it("revokes on DELETE and when the owner leaves or is deleted", async () => {
    const owner = await member("code_owner_eight");
    const other = await member("code_taker_eight");
    const { code } = await makeCode(owner);
    expect(await (await http.codeDeleteHandler(request("DELETE", "/api/v1/friends/code", owner))).json()).toEqual({ revoked: true });
    expect((await lookup(other, code)).status).toBe(404);
    const again = await makeCode(owner);
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", owner));
    expect((await lookup(other, again.code)).status).toBe(404);
    expect(await rows("SELECT 1 FROM friend_codes WHERE owner_id = ?", [owner])).toEqual([]);
  });

  it("refuses a body that is not { code }", async () => {
    const other = await member("code_taker_nine");
    for (const body of [{}, { code: 5 }, { code: "A", extra: 1 }, { code: "x".repeat(40) }]) {
      const res = await http.codeLookupHandler(request("POST", "/api/v1/friends/code/lookup", other, body));
      expect([res.status, await errorCode(res)]).toEqual([400, "invalid"]);
    }
  });

  it("allows 10 lookups an hour per account", async () => {
    const other = await member("code_taker_ten");
    for (let i = 0; i < 10; i++) expect((await lookup(other, "ZZZZ-ZZZZ")).status).toBe(404);
    const res = await lookup(other, "ZZZZ-ZZZZ");
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });

  it("allows 30 lookups an hour per address, whichever accounts ask", async () => {
    const ip = freshIp();
    for (let i = 0; i < 30; i++) await lookup(await account(), "ZZZZ-ZZZZ", ip);
    const res = await lookup(await account(), "ZZZZ-ZZZZ", ip);
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });

  it("allows 10 code writes an hour per account", async () => {
    const owner = await member("code_owner_eleven");
    for (let i = 0; i < 10; i++) expect((await http.codePostHandler(request("POST", "/api/v1/friends/code", owner))).status).toBe(200);
    const res = await http.codePostHandler(request("POST", "/api/v1/friends/code", owner));
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });
});
