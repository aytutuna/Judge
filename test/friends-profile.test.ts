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

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-profile-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/friends/http");
const { lookalikeKey } = await import("../lib/friends/username");
const friendsDb = await import("../lib/friends/db");
const { friendsExport } = await import("../lib/friends/export");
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
const ip = () => `10.3.${Math.floor(++n / 250)}.${n % 250}`;
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;

async function account(): Promise<string> {
  const id = `acct-${++n}`;
  await (await getDb()).execute({ sql: 'INSERT INTO "user" (id, age_confirmed_at, age_dob_at) VALUES (?, ?, ?)', args: [id, NOW, NOW] });
  return id;
}

function request(method: string, url: string, user: string, body?: unknown): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip(), "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const put = (user: string, username: unknown) => http.profilePutHandler(request("PUT", "/api/v1/friends/profile", user, { username }));
const available = async (user: string, name: string) =>
  ((await (await http.usernameGetHandler(request("GET", `/api/v1/friends/username?name=${encodeURIComponent(name)}`, user))).json()) as { available: boolean }).available;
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

describe("choosing a username", () => {
  it("joins Friends with the first choice, folded to lower case", async () => {
    const user = await account();
    const res = await put(user, "Alice_01");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ profile: { username: "alice_01", displayName: null, canChangeAt: null } });
    const home = await http.friendsGetHandler(request("GET", "/api/v1/friends", user));
    expect(((await home.json()) as { profile: unknown }).profile).toEqual({ username: "alice_01", displayName: null, canChangeAt: null });
  });

  it("answers the same name again with the same profile", async () => {
    const user = await account();
    await put(user, "repeat_me");
    const res = await put(user, "REPEAT_ME");
    expect(res.status).toBe(200);
  });

  it("refuses a bad shape, a reserved word and an offensive name with the right codes", async () => {
    const user = await account();
    for (const bad of ["ab", "1abc", "a__b", "ünal"]) {
      const res = await put(user, bad);
      expect([res.status, await errorCode(res)], bad).toEqual([400, "username_invalid"]);
    }
    for (const bad of ["judge_fan", "staff", "fuck_you"]) {
      const res = await put(user, bad);
      expect([res.status, await errorCode(res)], bad).toEqual([400, "username_unavailable"]);
    }
    const notText = await put(user, 42);
    expect([notText.status, await errorCode(notText)]).toEqual([400, "invalid"]);
    expect(await rows("SELECT 1 FROM friend_profiles WHERE user_id = ?", [user])).toEqual([]);
  });

  it("refuses a taken name and a lookalike of one with 409", async () => {
    const first = await account();
    const second = await account();
    await put(first, "lookalike_o1");
    for (const name of ["lookalike_o1", "LOOKALIKE_01", "l00kalike_ol", "lookalike__o1".replace("__", "_")]) {
      const res = await put(second, name);
      expect([res.status, await errorCode(res)], name).toEqual([409, "username_taken"]);
    }
  });

  it("gives one of two simultaneous requests for a name the 409", async () => {
    const [a, b] = [await account(), await account()];
    const results = await Promise.all([put(a, "photo_finish"), put(b, "photo_finish")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await rows("SELECT 1 FROM friend_profiles WHERE username = 'photo_finish'")).toHaveLength(1);
  });

  it("limits changes to one every 14 days, the first one free", async () => {
    const user = await account();
    await put(user, "first_name");
    expect((await put(user, "second_name")).status).toBe(200);
    const early = await put(user, "third_name");
    expect([early.status, await errorCode(early.clone())]).toEqual([429, "username_wait"]);
    const body = (await early.json()) as { retryAfterSec: number };
    expect(body.retryAfterSec).toBeGreaterThan(13 * 24 * 3600);
    expect(Number(early.headers.get("retry-after"))).toBe(body.retryAfterSec);
    const home = await http.friendsGetHandler(request("GET", "/api/v1/friends", user));
    expect(((await home.json()) as { profile: { canChangeAt: string } }).profile.canChangeAt).not.toBeNull();

    await (await getDb()).execute({ sql: "UPDATE friend_profiles SET username_changed_at = ? WHERE user_id = ?", args: [new Date(Date.now() - 15 * DAY).toISOString(), user] });
    expect((await put(user, "third_name")).status).toBe(200);
  });

  it("holds the old name for nobody, its owner included, then frees it", async () => {
    const user = await account();
    const other = await account();
    await put(user, "old_name");
    await put(user, "new_name");
    expect(await available(other, "old_name")).toBe(false);
    expect([(await put(other, "old_name")).status]).toEqual([409]);
    expect(await available(other, "Old_Name")).toBe(false);

    await (await getDb()).execute({ sql: "UPDATE friend_profiles SET username_changed_at = ? WHERE user_id = ?", args: [new Date(Date.now() - 15 * DAY).toISOString(), user] });
    const back = await put(user, "old_name");
    expect([back.status, await errorCode(back)]).toEqual([409, "username_taken"]);

    await (await getDb()).execute("UPDATE friend_username_holds SET until = '2000-01-01T00:00:00.000Z'");
    expect(await available(other, "old_name")).toBe(true);
    expect((await put(other, "old_name")).status).toBe(200);
  });

  it("changes the spelling of a name without holding anything when its key stays the same", async () => {
    const user = await account();
    await put(user, "same_key");
    expect((await put(user, "samekey")).status).toBe(200);
    expect((await friendsDb.getProfile(user))!.username).toBe("samekey");
    expect(await rows("SELECT 1 FROM friend_username_holds WHERE user_id = ?", [user])).toEqual([]);
  });
});
describe("availability", () => {
  it("says only whether a name is free", async () => {
    const user = await account();
    const other = await account();
    await put(other, "someone_else");
    expect(await available(user, "brand_new_name")).toBe(true);
    expect(await available(user, "someone_else")).toBe(false);
    expect(await available(user, "SOMEONE_ELSE")).toBe(false);
    for (const unavailable of ["ab", "judge", "fuck_you", "ünal"]) expect(await available(user, unavailable), unavailable).toBe(false);
    await put(user, "my_own_name");
    expect(await available(user, "my_own_name")).toBe(true);
    const res = await http.usernameGetHandler(request("GET", "/api/v1/friends/username", user));
    expect([res.status, await errorCode(res)]).toEqual([400, "invalid"]);
  });
});

describe("leaving and deleting", () => {
  it("DELETE profile leaves Friends and holds the name", async () => {
    const user = await account();
    const other = await account();
    await put(user, "leaving_soon");
    const res = await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", user));
    expect(await res.json()).toEqual({ left: true });
    const home = await http.friendsGetHandler(request("GET", "/api/v1/friends", user));
    expect(((await home.json()) as { profile: unknown }).profile).toBeNull();
    const taken = await put(other, "leaving_soon");
    expect(taken.status).toBe(409);
    const hold = await rows("SELECT user_id FROM friend_username_holds");
    expect(hold.every((h) => h.user_id === null || typeof h.user_id === "string")).toBe(true);
    expect(await errorCode(await put(user, "leaving_soon"))).toBe("username_wait");
    const later = await friendsDb.saveUsername(user, "leaving_soon", lookalikeKey("leaving_soon"), new Date(Date.now() + 15 * DAY));
    expect(later).toEqual({ ok: false, code: "username_taken" });
  });

  it("rejoining keeps the wait from the leave, and a leave without a profile starts none", async () => {
    const user = await account();
    await put(user, "squat_one");
    await put(user, "squat_two");
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", user));
    expect(await errorCode(await put(user, "squat_three"))).toBe("username_wait");
    const result = await friendsDb.saveUsername(user, "squat_three", lookalikeKey("squat_three"), new Date(Date.now() + 15 * DAY));
    expect(result.ok).toBe(true);
    const never = await account();
    await friendsDb.leaveFriends(never);
    expect((await put(never, "never_joined")).status).toBe(200);
  });

  it("a second leave keeps the wait, and the home says when the person may rejoin", async () => {
    const user = await account();
    await put(user, "first_name");
    await put(user, "second_name");
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", user));
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", user));
    expect(await errorCode(await put(user, "third_name"))).toBe("username_wait");
    const home = (await (await http.friendsGetHandler(request("GET", "/api/v1/friends", user))).json()) as { canJoinAt: string | null };
    expect(new Date(home.canJoinAt!).getTime()).toBeGreaterThan(Date.now() + 13 * DAY);
    const free = (await (await http.friendsGetHandler(request("GET", "/api/v1/friends", await account()))).json()) as { canJoinAt: string | null };
    expect(free.canJoinAt).toBeNull();
  });

  it("an exact search reads through the key index", async () => {
    const plan = await rows("EXPLAIN QUERY PLAN SELECT * FROM friend_profiles WHERE username_key = ? AND username = ?", ["k", "k"]);
    expect(JSON.stringify(plan)).toContain("friend_profiles_key");
  });

  it("account deletion removes the profile and holds the name with no account behind it", async () => {
    const user = await account();
    const other = await account();
    await put(user, "doomed_name");
    const key = (await friendsDb.getProfile(user))!.key;
    await removeUserData(user);
    expect(await friendsDb.getProfile(user)).toBeNull();
    expect(await rows("SELECT 1 FROM friend_username_holds WHERE user_id = ?", [user])).toEqual([]);
    expect((await put(other, "doomed_name")).status).toBe(409);
    const hold = (await rows("SELECT until, user_id FROM friend_username_holds WHERE username_key = ?", [key]))[0];
    expect(hold.user_id).toBeNull();
    expect(new Date(String(hold.until)).getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
  });

  it("never shortens a permanent hold", async () => {
    const user = await account();
    await put(user, "kept_forever");
    const key = (await friendsDb.getProfile(user))!.key;
    await (await getDb()).execute({ sql: "INSERT INTO friend_username_holds (username_key, user_id, until) VALUES (?, NULL, NULL)", args: [key] });
    await friendsDb.leaveFriends(user);
    expect((await rows("SELECT until FROM friend_username_holds WHERE username_key = ?", [key]))[0].until).toBeNull();
  });
  it("the data download lists the leave time", async () => {
    const user = await account();
    await put(user, "leave_export");
    await friendsDb.leaveFriends(user);
    expect((await friendsExport(user)).leftAt).not.toBeNull();
    await removeUserData(user);
    expect((await friendsExport(user)).leftAt).toBeNull();
  });
  it("the data download lists the username, its dates and held names without their keys", async () => {
    const user = await account();
    await put(user, "export_me");
    await put(user, "export_me_two");
    const data = await friendsExport(user);
    expect(data.username).toBe("export_me_two");
    expect(data.usernameChangedAt).not.toBeNull();
    expect(data.heldUntil).toHaveLength(1);
    expect(JSON.stringify(data)).not.toMatch(/export_me\b(?!_two)/);
    expect(await friendsExport(await account())).toEqual({
      username: null,
      displayName: null,
      usernameChangedAt: null,
      friends: [],
      requestsReceived: [],
      deliveriesSent: [],
      deliveriesReceived: [],
      requestsSent: [],
      hasCode: false,
      leftAt: null,
      heldUntil: [],
    });
  });
});

describe("limits", () => {
  it("allows 10 profile writes an hour", async () => {
    const user = await account();
    for (let i = 0; i < 10; i++) await put(user, "ab");
    const res = await put(user, "abc");
    expect([res.status, await errorCode(res)]).toEqual([429, "rate_limited"]);
  });
});
