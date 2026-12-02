import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Per-event switches for push and email, the badge switch and the unseen
 * counter, through the real routes against a temporary database.
 */

const m = vi.hoisted(() => ({ getViewer: vi.fn(), sameOrigin: vi.fn(() => true) }));

vi.mock("@/lib/auth", async () => {
  const { getDb } = await import("../lib/db");
  return {
    getViewer: m.getViewer,
    isSameOrigin: m.sameOrigin,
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

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-settings-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, email TEXT, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/push/http");
const db = await import("../lib/push/db");
const { pushExport } = await import("../lib/push/export");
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
const NOW = new Date().toISOString();
const rows = async (sql: string, args: (string | number | null)[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const run = async (sql: string, args: (string | number | null)[] = []) => void (await (await getDb()).execute({ sql, args }));

async function account(): Promise<string> {
  const id = `acct-${++n}`;
  await run('INSERT INTO "user" (id, email, age_confirmed_at, age_dob_at) VALUES (?, ?, ?, ?)', [id, `${id}@judge.local`, NOW, NOW]);
  return id;
}

type Opts = { user?: string; via?: string; body?: unknown };
function request(method: string, url: string, o: Opts = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": `10.8.${Math.floor(++n / 250)}.${n % 250}` };
  if (o.user) headers["x-test-user"] = o.user;
  if (o.via) headers["x-test-via"] = o.via;
  return new Request(`http://localhost:3700${url}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const get = (user: string) => http.settingsGetHandler(request("GET", "/api/v1/me/push", { user }));
const patch = (user: string, body: unknown) => http.settingsPatchHandler(request("PATCH", "/api/v1/me/push", { user, body }));
const seen = (o: Opts) => http.seenPostHandler(request("POST", "/api/v1/me/push/seen", o));

const ALL_ON = { push: true, email: true };
const EVENTS_ON = { answered: ALL_ON, verdict: ALL_ON, failed: ALL_ON, friend_request: ALL_ON, accepted: ALL_ON, friend_case: ALL_ON };
const LEGACY_ON = { answered: true, verdict: true, friend_request: true, friend_case: true };

beforeEach(() => {
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: r.headers.get("x-test-via") ?? "bearer" };
  });
});

describe("per-event switches", () => {
  it("start with push and email on for every event, and the badge on", async () => {
    const u = await account();
    expect(await (await get(u)).json()).toEqual({ switches: LEGACY_ON, events: EVENTS_ON, badge: true, devices: 0 });
  });

  it("change one channel of one event and leave the rest", async () => {
    const u = await account();
    const res = await patch(u, { events: { failed: { push: false }, verdict: { email: false } } });
    expect(await res.json()).toEqual({
      switches: LEGACY_ON,
      events: { ...EVENTS_ON, failed: { push: false, email: true }, verdict: { push: true, email: false } },
      badge: true,
      devices: 0,
    });
    expect(await (await patch(u, { events: { failed: { push: true } } })).json()).toMatchObject({ events: { failed: ALL_ON, verdict: { push: true, email: false } } });
    expect(await rows("SELECT COUNT(*) AS n FROM push_settings WHERE user_id = ?", [u])).toEqual([{ n: 1 }]);
  });

  it("the four old push switches still work and are the events' push channel", async () => {
    const u = await account();
    expect(await (await patch(u, { friend_request: false, answered: false })).json()).toMatchObject({
      switches: { ...LEGACY_ON, friend_request: false, answered: false },
      events: { friend_request: { push: false, email: true }, answered: { push: false, email: true } },
    });
    await patch(u, { events: { friend_request: { push: true } } });
    expect(await (await get(u)).json()).toMatchObject({ switches: { ...LEGACY_ON, answered: false } });
  });

  it("the badge switch is its own", async () => {
    const u = await account();
    expect(await (await patch(u, { badge: false })).json()).toMatchObject({ badge: false, events: EVENTS_ON });
    expect(await (await patch(u, { badge: true })).json()).toMatchObject({ badge: true });
  });

  it("teens have the same switches", async () => {
    const u = await account();
    await run('UPDATE "user" SET age_dob = ? WHERE id = ?', ["2012-01-01", u]);
    expect(await (await patch(u, { events: { accepted: { email: false } } })).json()).toMatchObject({ events: { accepted: { push: true, email: false } } });
  });

  it("the website's cookie session reads and changes the switches", async () => {
    const u = await account();
    const read = await http.settingsGetHandler(request("GET", "/api/v1/me/push", { user: u, via: "cookie" }));
    expect(read.status).toBe(200);
    const res = await http.settingsPatchHandler(request("PATCH", "/api/v1/me/push", { user: u, via: "cookie", body: { events: { friend_case: { email: false } } } }));
    expect(await res.json()).toMatchObject({ events: { friend_case: { push: true, email: false } } });
    // Registering a device and clearing the badge stay with the apps.
    expect((await seen({ user: u, via: "cookie" })).status).toBe(403);
  });

  it("refuses a cross-site cookie PATCH but still lets the cookie read", async () => {
    const u = await account();
    m.sameOrigin.mockReturnValueOnce(false);
    const res = await http.settingsPatchHandler(request("PATCH", "/api/v1/me/push", { user: u, via: "cookie", body: { events: { friend_case: { email: false } } } }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe("bad_origin");
    m.sameOrigin.mockReturnValue(false);
    try {
      expect((await http.settingsGetHandler(request("GET", "/api/v1/me/push", { user: u, via: "cookie" }))).status).toBe(200);
    } finally {
      m.sameOrigin.mockReturnValue(true);
    }
    const after = await http.settingsGetHandler(request("GET", "/api/v1/me/push", { user: u, via: "cookie" }));
    expect(await after.json()).toMatchObject({ events: { friend_case: { email: true } } });
  });

  it("refuses an unknown event or channel, a non-boolean and signed out", async () => {
    const u = await account();
    expect((await patch(u, { events: { loud: { push: true } } })).status).toBe(400);
    expect((await patch(u, { events: { verdict: { sms: true } } })).status).toBe(400);
    expect((await patch(u, { events: { verdict: { push: "no" } } })).status).toBe(400);
    expect((await patch(u, { badge: "off" })).status).toBe(400);
    expect((await http.settingsGetHandler(request("GET", "/api/v1/me/push"))).status).toBe(401);
  });

  it("emailOn reads the email channel, on by default", async () => {
    const u = await account();
    expect(await db.emailOn(u, "answered")).toBe(true);
    await patch(u, { events: { answered: { email: false } } });
    expect(await db.emailOn(u, "answered")).toBe(false);
    expect(await db.emailOn(u, "verdict")).toBe(true);
    expect(await db.emailOn("nobody", "verdict")).toBe(true);
  });
});

describe("the unseen counter", () => {
  const unseen = async (u: string) => Number((await rows("SELECT unseen FROM push_badge WHERE user_id = ?", [u]))[0]?.unseen ?? 0);

  it("POST /me/push/seen sets it to zero for the caller only", async () => {
    const [a, b] = [await account(), await account()];
    await db.ensurePushTables();
    await run("INSERT INTO push_badge (user_id, unseen, updated_at) VALUES (?, 3, ?), (?, 5, ?)", [a, NOW, b, NOW]);
    const res = await seen({ user: a });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await unseen(a)).toBe(0);
    expect(await unseen(b)).toBe(5);
  });

  it("has its own rate budget, apart from the settings screen's", async () => {
    const u = await account();
    for (let i = 0; i < 30; i++) await patch(u, { badge: i % 2 === 0 });
    expect((await patch(u, { badge: true })).status).toBe(429);
    expect((await seen({ user: u })).status).toBe(200);
  });

  it("is bearer only, and answers ok when there is nothing to reset", async () => {
    const u = await account();
    expect((await seen({})).status).toBe(401);
    expect((await seen({ user: u, via: "cookie" })).status).toBe(403);
    expect((await seen({ user: u })).status).toBe(200);
  });

  it("is in the download, and deleted with the account", async () => {
    const u = await account();
    await db.ensurePushTables();
    await run("INSERT INTO push_badge (user_id, unseen, updated_at) VALUES (?, 4, ?)", [u, NOW]);
    await patch(u, { badge: false, events: { accepted: { email: false } } });
    const data = await pushExport(u);
    expect(data.badge).toEqual({ on: false, unseen: 4 });
    expect(data.events.accepted).toEqual({ push: true, email: false });
    expect(Object.keys(data)).toEqual(["switches", "events", "badge", "devices"]);
    await removeUserData(u);
    expect(await rows("SELECT * FROM push_badge WHERE user_id = ?", [u])).toEqual([]);
    expect(await rows("SELECT * FROM push_settings WHERE user_id = ?", [u])).toEqual([]);
  });
});
