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

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-gate-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const { friendsGetHandler } = await import("../lib/friends/http");
const { friendsGate } = await import("../lib/friends/gate");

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
const ip = () => `10.2.${Math.floor(++n / 250)}.${n % 250}`;
const NOW = new Date().toISOString();

const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString().slice(0, 10);
};

type Fields = Partial<Record<string, string>>;

async function account(fields: Fields): Promise<string> {
  const id = `acct-${++n}`;
  const cols = ["id", ...Object.keys(fields)];
  await (await getDb()).execute({
    sql: `INSERT INTO "user" (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
    args: [id, ...Object.values(fields).map((v) => v ?? null)],
  });
  return id;
}

function request(method: string, url: string, o: { user?: string; via?: "cookie" | "bearer"; cross?: boolean; body?: unknown } = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": ip() };
  if (o.user) headers["x-test-user"] = o.user;
  if (o.via) headers["x-test-via"] = o.via;
  if (o.cross) headers["x-test-cross"] = "1";
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers,
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
}

beforeEach(() => {
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return {
      user: { id, email: `${id}@judge.local`, name: "T", image: null },
      sessionId: `s-${id}`,
      via: r.headers.get("x-test-via") ?? "bearer",
    };
  });
  m.isSameOrigin.mockImplementation((r: Request) => !r.headers.get("x-test-cross"));
});

const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;

describe("the Friends gate", () => {
  const cases: [string, Fields, number, string | undefined][] = [
    ["no date and no tick", {}, 403, "age_unconfirmed"],
    ["only the old 18+ tick", { age_confirmed_at: NOW }, 403, "age_unconfirmed"],
    ["only a store adult signal", { age_confirmed_at: NOW, age_signal: "adult", age_signal_at: NOW }, 403, "age_unconfirmed"],
    ["an adult with a date", { age_confirmed_at: NOW, age_dob_at: NOW }, 200, undefined],
    ["a teen with a date", { age_confirmed_at: NOW, age_dob_at: NOW, age_dob: yearsAgo(15) }, 200, undefined],
    ["blocked", { age_blocked_at: NOW, age_block_final: "1", age_dob_at: NOW }, 403, "age_blocked"],
    ["refused for the region", { age_confirmed_at: NOW, age_dob_at: NOW, age_dob: yearsAgo(16), age_country: "BR" }, 403, "age_region"],
    ["waiting for a parent", { age_confirmed_at: NOW, age_dob_at: NOW, age_dob: yearsAgo(13), age_quebec: "1" }, 403, "age_parent_pending"],
  ];

  for (const via of ["cookie", "bearer"] as const) {
    for (const [name, fields, status, code] of cases) {
      it(`${name}, ${via}: ${status}${code ? ` ${code}` : ""}`, async () => {
        const user = await account(fields);
        const res = await friendsGetHandler(request("GET", "/api/v1/friends", { user, via }));
        expect(res.status).toBe(status);
        expect(await codeOf(res)).toBe(code);
        expect(res.headers.get("cache-control")).toBe("no-store");
      });
    }
  }

  it("answers 401 signin_required when signed out", async () => {
    const res = await friendsGetHandler(request("GET", "/api/v1/friends"));
    expect(res.status).toBe(401);
    expect(await codeOf(res)).toBe("signin_required");
  });

  it("gives a gated account the empty home", async () => {
    const user = await account({ age_confirmed_at: NOW, age_dob_at: NOW });
    const res = await friendsGetHandler(request("GET", "/api/v1/friends", { user }));
    expect(await res.json()).toEqual({ profile: null, canJoinAt: null, friends: [], counts: { incoming: 0, casesWaiting: 0 } });
  });
});

describe("DELETE on other Friends paths", () => {
  it("stays behind the age gate", async () => {
    const undated = await account({ age_confirmed_at: NOW });
    for (const url of ["/api/v1/friends/other", "/api/v1/friends/profile/x", "/api/v1/friends"]) {
      const who = await friendsGate(request("DELETE", url, { user: undated }), true);
      expect("response" in who, url).toBe(true);
    }
    const open = await friendsGate(request("DELETE", "/api/v1/friends/code", { user: undated }), true);
    expect("viewer" in open).toBe(true);
  });
});

describe("every Friends route", () => {
  const routes = import.meta.glob<Record<string, unknown>>("../app/api/v1/friends/**/route.ts", { eager: true });
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
  const OPEN_DELETES = ["/api/v1/friends/profile", "/api/v1/friends/code"];
  const calls = Object.entries(routes).flatMap(([file, mod]) => {
    const url = "/api/v1/friends" + file.replace(/^.*\/api\/v1\/friends/, "").replace(/\/route\.ts$/, "").replace(/\[[^\]]+\]/g, "x");
    return METHODS.filter((method) => typeof mod[method] === "function").map((method) => ({ url, method, handler: mod[method] as (req: Request, ctx: unknown) => Promise<Response> }));
  });

  it("finds the routes", () => {
    expect(calls.length).toBeGreaterThan(0);
  });

  for (const { url, method, handler } of calls) {
    const send = (user?: string) =>
      handler(request(method, url, { user, body: method === "GET" ? undefined : {} }), { params: Promise.resolve({}) });
    if (method === "DELETE" && OPEN_DELETES.includes(url)) {
      it(`DELETE ${url} needs a sign-in but stays open to undated and held accounts`, async () => {
        expect((await send()).status).toBe(401);
        for (const row of [
          { age_confirmed_at: NOW },
          { age_blocked_at: NOW, age_block_final: "1", age_dob_at: NOW },
          { age_confirmed_at: NOW, age_dob_at: NOW, age_dob: yearsAgo(13), age_quebec: "1" },
        ]) {
          expect((await send(await account(row))).status).toBe(200);
        }
      });
      continue;
    }
    it(`${method} ${url} refuses a signed-out request, an undated account and a held one`, async () => {
      expect((await send()).status).toBe(401);
      const undated = await send(await account({ age_confirmed_at: NOW }));
      expect(undated.status).toBe(403);
      expect(await codeOf(undated)).toBe("age_unconfirmed");
      const blocked = await send(await account({ age_blocked_at: NOW, age_block_final: "1", age_dob_at: NOW }));
      expect(await codeOf(blocked)).toBe("age_blocked");
      const held = await send(await account({ age_confirmed_at: NOW, age_dob_at: NOW, age_dob: yearsAgo(13), age_quebec: "1" }));
      expect(await codeOf(held)).toBe("age_parent_pending");
    });
  }
});
