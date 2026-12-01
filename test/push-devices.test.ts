import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Push devices and switches end to end against a temporary database: the
 * routes, a token changing hands, the device cap, sign-out, deletion, the
 * download and the daily cleanup. The bearer lookup is mocked, with the real
 * age gate applied to it.
 */

const m = vi.hoisted(() => ({ getViewer: vi.fn() }));

vi.mock("@/lib/auth", async () => {
  const { getDb } = await import("../lib/db");
  return {
    getViewer: m.getViewer,
    isSameOrigin: () => true,
    authConfigured: () => true,
    premiumEnabled: () => true,
    resolveViewer: async (req: Request) => {
      const viewer = (await m.getViewer(req)) ?? null;
      if (!viewer) return { viewer: null, deadBearer: false };
      const { ageRefusal, readAge, requestPath } = await import("../lib/age");
      const gate = ageRefusal(req.method, requestPath(req), await readAge(viewer.user.id)) ?? undefined;
      return { viewer, deadBearer: false, gate };
    },
    hasDeadBearer: async () => false,
    derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
    getAuth: vi.fn(),
    welcomeClaim: (email: string) => `claim:${email}`,
    deleteAuthUser: async (id: string) => {
      await (await getDb()).execute({ sql: 'DELETE FROM "user" WHERE id = ?', args: [id] });
    },
  };
});

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-devices-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, email TEXT, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/push/http");
const db = await import("../lib/push/db");
const { pushExport } = await import("../lib/push/export");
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
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const rows = async (sql: string, args: (string | number | null)[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const run = async (sql: string, args: (string | number | null)[] = []) => void (await (await getDb()).execute({ sql, args }));
const count = async (table: string, where = "1", args: (string | number | null)[] = []) => Number((await rows(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, args))[0].n);

async function account(fields: Record<string, string> = {}): Promise<string> {
  const id = `acct-${++n}`;
  const all: Record<string, string> = { age_confirmed_at: NOW, age_dob_at: NOW, ...fields };
  const cols = ["id", "email", ...Object.keys(all)];
  await run(`INSERT INTO "user" (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, [id, `${id}@judge.local`, ...Object.values(all)]);
  return id;
}

const token = (tag: string) => `${tag}-`.padEnd(48, "f");
const body = (tag: string, extra: Record<string, unknown> = {}) => ({ platform: "ios", token: token(tag), appVersion: "1.0.0", locale: "en", ...extra });

type Opts = { user?: string; device?: string | null; session?: string; via?: string; body?: unknown };

function request(method: string, url: string, o: Opts = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": `10.9.${Math.floor(++n / 250)}.${n % 250}` };
  if (o.user) headers["x-test-user"] = o.user;
  if (o.session) headers["x-test-session"] = o.session;
  if (o.via) headers["x-test-via"] = o.via;
  if (o.device !== null) headers["device-id"] = o.device ?? "device-0001";
  return new Request(`http://localhost:3700${url}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}

const put = (o: Opts) => http.devicePutHandler(request("PUT", "/api/v1/me/push/device", o));
const del = (o: Opts) => http.deviceDeleteHandler(request("DELETE", "/api/v1/me/push/device", o));
const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;

async function outbox(deviceRowId: string, userId: string, ref = "r1") {
  await run(
    "INSERT INTO push_outbox (id, device_id, user_id, kind, ref, status, next_at, expires_at, created_at) VALUES (?, ?, ?, 'verdict', ?, 'pending', ?, ?, ?)",
    [`ob-${++n}`, deviceRowId, userId, ref, NOW, ago(-1), NOW],
  );
}

beforeEach(() => {
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return {
      user: { id, email: `${id}@judge.local`, name: "T", image: null },
      sessionId: r.headers.get("x-test-session") ?? `s-${id}`,
      via: r.headers.get("x-test-via") ?? "bearer",
    };
  });
});

describe("PUT and DELETE /me/push/device", () => {
  it("registers a device and answers ok, never the token", async () => {
    const u = await account();
    const res = await put({ user: u, body: body("reg") });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true });
    const [row] = await rows("SELECT * FROM push_devices WHERE user_id = ?", [u]);
    expect(row).toMatchObject({ platform: "ios", device_id: "device-0001", session_id: `s-${u}`, locale: "en", app_version: "1.0.0", apns_host: "production" });
  });

  it("refuses signed out, a cookie session, a missing or bad Device-Id and a bad body", async () => {
    const u = await account();
    expect((await put({ body: body("a") })).status).toBe(401);
    const cookie = await put({ user: u, via: "cookie", body: body("a") });
    expect(cookie.status).toBe(403);
    expect(await codeOf(cookie)).toBe("bad_origin");
    expect((await put({ user: u, device: null, body: body("a") })).status).toBe(400);
    expect((await put({ user: u, device: "short", body: body("a") })).status).toBe(400);
    expect((await put({ user: u, body: body("a", { platform: "windows" }) })).status).toBe(400);
    expect((await put({ user: u, body: { ...body("a"), deviceId: "device-0002" } })).status).toBe(400);
    expect((await put({ user: u, body: body("a", { token: "short" }) })).status).toBe(400);
    expect((await put({ user: u, body: body("a", { token: `${token("a")} spaced` }) })).status).toBe(400);
    expect((await put({ user: u, body: body("a", { appVersion: "1 0" }) })).status).toBe(400);
    expect((await del({ user: u, via: "cookie", body: {} })).status).toBe(403);
    expect((await del({ user: u, device: null, body: {} })).status).toBe(400);
    expect(await count("push_devices", "user_id = ?", [u])).toBe(0);
  });

  it("falls back to the request's language for an unknown locale", async () => {
    const u = await account();
    await put({ user: u, body: body("loc", { locale: "xx-unknown" }) });
    expect((await rows("SELECT locale FROM push_devices WHERE user_id = ?", [u]))[0].locale).toBe("en");
    await put({ user: u, body: body("loc", { locale: "tr" }) });
    expect((await rows("SELECT locale FROM push_devices WHERE user_id = ?", [u]))[0].locale).toBe("tr");
  });

  it("is idempotent: the same token again keeps one row and its id", async () => {
    const u = await account();
    await put({ user: u, body: body("same") });
    const [first] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [u]);
    await outbox(String(first.id), u);
    await put({ user: u, body: body("same", { appVersion: "1.0.1" }) });
    const after = await rows("SELECT id, app_version FROM push_devices WHERE user_id = ?", [u]);
    expect(after).toEqual([{ id: first.id, app_version: "1.0.1" }]);
    expect(await count("push_outbox", "device_id = ?", [String(first.id)])).toBe(1);
  });

  it("a rotated token on the same device replaces the old row and its outbox", async () => {
    const u = await account();
    await put({ user: u, body: body("old") });
    const [old] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [u]);
    await outbox(String(old.id), u);
    await put({ user: u, body: body("new") });
    const now = await rows("SELECT id, token FROM push_devices WHERE user_id = ?", [u]);
    expect(now).toHaveLength(1);
    expect(now[0].token).toBe(token("new"));
    expect(now[0].id).not.toBe(old.id);
    expect(await count("push_outbox", "device_id = ?", [String(old.id)])).toBe(0);
  });

  it("another device of the same account keeps its own row", async () => {
    const u = await account();
    await put({ user: u, device: "device-0001", body: body("one") });
    await put({ user: u, device: "device-0002", body: body("two") });
    expect(await count("push_devices", "user_id = ?", [u])).toBe(2);
  });

  it("a token that moves to another account gets a new row; the old account's queued rows never survive", async () => {
    const a = await account();
    const b = await account();
    await put({ user: a, body: body("phone") });
    const [old] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [a]);
    await outbox(String(old.id), a, "r1");
    await run("UPDATE push_outbox SET status = 'sending' WHERE device_id = ?", [String(old.id)]);
    await outbox(String(old.id), a, "r2");
    expect((await put({ user: b, body: body("phone") })).status).toBe(200);
    expect(await count("push_devices", "user_id = ?", [a])).toBe(0);
    const [fresh] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [b]);
    expect(fresh.id).not.toBe(old.id);
    expect(await count("push_outbox", "device_id = ?", [String(old.id)])).toBe(0);
    expect(await count("push_outbox", "user_id = ?", [a])).toBe(0);
    expect(await count("push_devices", "token = ?", [token("phone")])).toBe(1);
  });

  it("the same token moving back reads as a new row again", async () => {
    const a = await account();
    const b = await account();
    await put({ user: a, body: body("ping") });
    const [first] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [a]);
    await put({ user: b, body: body("ping") });
    await put({ user: a, body: body("ping") });
    const [again] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [a]);
    expect(again.id).not.toBe(first.id);
  });

  it("keeps the newest ten devices of an account", async () => {
    const u = await account();
    for (let i = 0; i < 11; i++) await db.registerDevice(u, `s-${u}`, `device-${String(i).padStart(4, "0")}`, { platform: "android", token: token(`cap${i}`), appVersion: "1", locale: "en" }, new Date(Date.now() + i * 1000));
    const left = await rows("SELECT token FROM push_devices WHERE user_id = ? ORDER BY updated_at", [u]);
    expect(left).toHaveLength(10);
    expect(left.map((r) => r.token)).not.toContain(token("cap0"));
    expect(left.map((r) => r.token)).toContain(token("cap10"));
  });

  it("DELETE removes this device and its outbox, and answers ok when nothing matched", async () => {
    const u = await account();
    await put({ user: u, device: "device-0001", body: body("d1") });
    await put({ user: u, device: "device-0002", body: body("d2") });
    const [one] = await rows("SELECT id FROM push_devices WHERE device_id = 'device-0001' AND user_id = ?", [u]);
    await outbox(String(one.id), u);
    expect((await del({ user: u, device: "device-0001" })).status).toBe(200);
    expect(await count("push_devices", "user_id = ?", [u])).toBe(1);
    expect(await count("push_outbox", "user_id = ?", [u])).toBe(0);
    expect((await del({ user: u, device: "device-0001", body: {} })).status).toBe(200);
    expect((await del({ user: u, device: "device-0009", body: { token: token("d2") } })).status).toBe(200);
    expect(await count("push_devices", "user_id = ?", [u])).toBe(0);
  });

  it("DELETE only touches the caller's own devices", async () => {
    const a = await account();
    const b = await account();
    await put({ user: a, body: body("mine") });
    expect((await del({ user: b, body: { token: token("mine") } })).status).toBe(200);
    expect(await count("push_devices", "user_id = ?", [a])).toBe(1);
  });

  it("a held account can DELETE its device but not register one", async () => {
    const u = await account();
    await put({ user: u, body: body("held") });
    await run('UPDATE "user" SET age_blocked_at = ? WHERE id = ?', [NOW, u]);
    const refused = await put({ user: u, body: body("held2") });
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe("age_blocked");
    expect((await http.settingsGetHandler(request("GET", "/api/v1/me/push", { user: u }))).status).toBe(403);
    expect((await del({ user: u })).status).toBe(200);
    expect(await count("push_devices", "user_id = ?", [u])).toBe(0);
  });

  it("a parent-pending account is refused", async () => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - 13);
    d.setUTCDate(d.getUTCDate() - 3);
    const u = await account({ age_dob: d.toISOString().slice(0, 10), age_quebec: "1", age_parent: "revoked" });
    expect((await put({ user: u, body: body("pp") })).status).toBe(403);
  });
});

describe("GET and PATCH /me/push", () => {
  const get = (u: string) => http.settingsGetHandler(request("GET", "/api/v1/me/push", { user: u }));
  const patch = (u: string, b: unknown) => http.settingsPatchHandler(request("PATCH", "/api/v1/me/push", { user: u, body: b }));
  const ALL = { answered: true, verdict: true, friend_request: true, friend_case: true };

  it("starts with every switch on and counts devices", async () => {
    const u = await account();
    expect(await (await get(u)).json()).toMatchObject({ switches: ALL, devices: 0 });
    await put({ user: u, body: body("cnt") });
    expect(((await (await get(u)).json()) as { devices: number }).devices).toBe(1);
  });

  it("changes only the switches given, teens included", async () => {
    const u = await account({ age_dob: "2012-01-01" });
    expect(await (await patch(u, { verdict: false })).json()).toMatchObject({ switches: { ...ALL, verdict: false }, devices: 0 });
    expect(await (await patch(u, { friend_case: false })).json()).toMatchObject({ switches: { ...ALL, verdict: false, friend_case: false }, devices: 0 });
    expect(await (await patch(u, { verdict: true })).json()).toMatchObject({ switches: { ...ALL, friend_case: false }, devices: 0 });
    expect(await count("push_settings", "user_id = ?", [u])).toBe(1);
  });

  it("refuses unknown fields, non-booleans, signed out and cookies", async () => {
    const u = await account();
    expect((await patch(u, { loud: true })).status).toBe(400);
    expect((await patch(u, { verdict: "off" })).status).toBe(400);
    expect((await http.settingsGetHandler(request("GET", "/api/v1/me/push"))).status).toBe(401);
    expect((await http.settingsPatchHandler(request("PATCH", "/api/v1/me/push", { user: u, via: "cookie", body: {} }))).status).toBe(403);
  });
});

describe("what ends a device", () => {
  it("signing out a session drops its devices and their outbox", async () => {
    const u = await account();
    await put({ user: u, session: "sess-a", device: "device-0001", body: body("sa") });
    await put({ user: u, session: "sess-b", device: "device-0002", body: body("sb") });
    const [a] = await rows("SELECT id FROM push_devices WHERE session_id = 'sess-a'");
    await outbox(String(a.id), u);
    await db.dropSessionDevices("sess-a");
    expect((await rows("SELECT session_id FROM push_devices WHERE user_id = ?", [u])).map((r) => r.session_id)).toEqual(["sess-b"]);
    expect(await count("push_outbox", "user_id = ?", [u])).toBe(0);
  });

  it("deleting the account removes devices, switches and outbox", async () => {
    const u = await account();
    const other = await account();
    await put({ user: u, body: body("gone") });
    await put({ user: other, device: "device-0003", body: body("stays") });
    await db.setSwitches(u, { answered: false });
    const [d] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [u]);
    await outbox(String(d.id), u);
    await removeUserData(u);
    for (const t of ["push_devices", "push_settings", "push_outbox"]) expect(await count(t, "user_id = ?", [u])).toBe(0);
    expect(await count("push_devices", "user_id = ?", [other])).toBe(1);
  });

  it("cleanup drops finished records after a week, idle devices after 90 days and devices of blocked accounts", async () => {
    const u = await account();
    const idle = await account();
    const blocked = await account();
    await put({ user: u, body: body("live") });
    await put({ user: idle, body: body("idle") });
    await put({ user: blocked, body: body("blk") });
    const [live] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [u]);
    await outbox(String(live.id), u, "old");
    await outbox(String(live.id), u, "recent");
    await outbox(String(live.id), u, "pending");
    await run("UPDATE push_outbox SET status = 'sent', done_at = ? WHERE ref = 'old'", [ago(8)]);
    await run("UPDATE push_outbox SET status = 'sent', done_at = ? WHERE ref = 'recent'", [ago(2)]);
    await run("UPDATE push_devices SET updated_at = ? WHERE user_id = ?", [ago(91), idle]);
    await run('UPDATE "user" SET age_blocked_at = ? WHERE id = ?', [NOW, blocked]);
    const counts = await runCleanup();
    expect(counts.push).toBeGreaterThan(0);
    expect((await rows("SELECT ref FROM push_outbox WHERE user_id = ? ORDER BY ref", [u])).map((r) => r.ref)).toEqual(["pending", "recent"]);
    expect(await count("push_devices", "user_id IN (?, ?)", [idle, blocked])).toBe(0);
    expect(await count("push_devices", "user_id = ?", [u])).toBe(1);
  });
});

describe("the daily cleanup of the outbox", () => {
  it("removes rows that expired unsent, whatever their platform, and keeps live ones", async () => {
    const u = await account();
    await put({ user: u, body: body("expiry") });
    const [d] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [u]);
    const add = (ref: string, expires: string) =>
      run("INSERT INTO push_outbox (id, device_id, user_id, kind, ref, actor_id, status, next_at, expires_at, created_at) VALUES (?, ?, ?, 'friend_request', ?, 'someone', 'pending', ?, ?, ?)", [`ob-${++n}`, String(d.id), u, ref, NOW, expires, NOW]);
    await add("lapsed", ago(1));
    await add("live", ago(-1));
    await db.prunePush(new Date());
    expect((await rows("SELECT ref FROM push_outbox WHERE user_id = ?", [u])).map((r) => r.ref)).toEqual(["live"]);
  });
});

describe("every push table", () => {
  it("is listed here, so a new one cannot skip the download or the deletion", async () => {
    await db.ensurePushTables();
    const names = (await rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'push%' ORDER BY name")).map((r) => String(r.name));
    expect(names).toEqual(["push_badge", "push_devices", "push_outbox", "push_settings", "push_state"]);
  });

  it("the download has the switches and the devices, without the token or the outbox", async () => {
    const u = await account();
    await put({ user: u, body: body("export") });
    await db.setSwitches(u, { friend_request: false });
    const [d] = await rows("SELECT id FROM push_devices WHERE user_id = ?", [u]);
    await outbox(String(d.id), u);
    const data = await pushExport(u);
    expect(data.switches).toEqual({ answered: true, verdict: true, friend_request: false, friend_case: true });
    expect(data.devices).toHaveLength(1);
    expect(data.devices[0]).toMatchObject({ platform: "ios", appVersion: "1.0.0", locale: "en" });
    const text = JSON.stringify(data);
    expect(text).not.toContain(token("export"));
    expect(text).not.toContain("push_outbox");
    expect(Object.keys(data)).toEqual(["switches", "events", "badge", "devices"]);
  });
});
