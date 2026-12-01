import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "verdict-apple-android-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;
process.env.BETTER_AUTH_SECRET = "test-secret-".padEnd(48, "x");
process.env.BETTER_AUTH_URL = "http://localhost:3600";
process.env.APPLE_TEAM_ID = "TEAM123456";
process.env.APPLE_KEY_ID = "KEY1234567";
process.env.APPLE_CLIENT_ID = "org.verdict.web";
process.env.APPLE_PRIVATE_KEY_BASE64 = Buffer.from(
  generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
).toString("base64");

const auth = await import("../lib/auth");
const handoff = await import("../lib/apple-handoff");
const start = await import("../app/api/v1/auth/apple/android/start/route");
const done = await import("../app/api/v1/auth/apple/android/done/route");
const exchange = await import("../app/api/v1/auth/apple/android/exchange/route");
const ret = await import("../app/api/v1/auth/apple/android/return/route");
const { analyticsDb } = await import("../lib/analytics/db");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

const ORIGIN = "http://localhost:3600";
let ipCounter = 0;
const nextIp = () => `198.51.100.${++ipCounter}`;

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: handoff.challengeOf(verifier) };
}

const startReq = (query: string, ip = nextIp()) =>
  new Request(`${ORIGIN}/api/v1/auth/apple/android/start${query}`, { headers: { "x-forwarded-for": ip } });

const cookiePair = (setCookie: string) => setCookie.split(";")[0];

async function makeUser(name: string) {
  const found = await auth.findOrCreateUserByEmail(`${name}@example.com`, true);
  return found!.user.id;
}

const noHeaders = () => new Headers();

/** A done request as the browser would send it after Apple's callback: the start mark and a session cookie. */
async function doneReq(
  challenge: string,
  userId: string,
  opts: { mark?: string | null; extra?: string; sessionAgeMs?: number; apple?: boolean } = {},
) {
  const ctx = await (await auth.getAuth()).$context;
  if (opts.apple !== false) await ctx.internalAdapter.createAccount({ userId, providerId: "apple", accountId: `apple-${userId}` });
  const mark = opts.mark === undefined ? handoff.startMark(challenge) : opts.mark;
  const session = await ctx.internalAdapter.createSession(userId, false, { createdAt: new Date(Date.now() - (opts.sessionAgeMs ?? 0)) }, true);
  const cookies = [cookiePair(await auth.sessionCookieHeader(session.token))];
  if (mark) cookies.push(cookiePair(handoff.markCookie(mark, false)));
  const req = new Request(`${ORIGIN}/api/v1/auth/apple/android/done?c=${challenge}${opts.extra ?? ""}`, {
    headers: { cookie: cookies.join("; ") },
  });
  return { req, session };
}

const exchangeReq = (body: unknown, ip = nextIp()) =>
  new Request(`${ORIGIN}/api/v1/auth/apple/android/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });

const returnedCode = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("code")!;
const returnedError = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("error");

describe("providers", () => {
  it("offers the Android web flow only when Apple is configured", () => {
    const r = new Request(`${ORIGIN}/api/v1/config`);
    expect(auth.authProviders(r).appleWeb).toBe(true);
    const bare = { NODE_ENV: "production", BETTER_AUTH_SECRET: "s".repeat(32) };
    expect(auth.authProviders(r, bare).appleWeb).toBe(false);
  });
});

describe("start", () => {
  it("sends the browser to Apple with the website's Services ID and return URL", async () => {
    const { challenge } = pkce();
    const res = await start.GET(startReq(`?challenge=${challenge}`));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin).toBe("https://appleid.apple.com");
    expect(loc.searchParams.get("client_id")).toBe("org.verdict.web");
    expect(loc.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback/apple`);
    const cookies = res.headers.getSetCookie().join("\n");
    expect(cookies).toContain("verdict.state=");
    expect(cookies).toContain("verdict.apple_handoff=");
    expect(cookies).toContain("HttpOnly");
    expect(handoff.isHandoffCallback(new Headers({ cookie: cookiePair(res.headers.getSetCookie().find((c) => c.startsWith("verdict.apple_handoff="))!) }), "/callback/apple")).toBe(true);
    expect(handoff.isHandoffCallback(new Headers({ cookie: "other=1" }), "/callback/apple")).toBe(false);
  });

  it("counts a callback as this flow's only with a valid fresh mark, on the Apple path, under this deployment's cookie name", () => {
    const { challenge } = pkce();
    const mark = handoff.startMark(challenge)!;
    const at = (cookie: string, path = "/callback/apple") => handoff.isHandoffCallback(new Headers({ cookie }), path);
    expect(at(`verdict.apple_handoff=${mark}`)).toBe(true);
    expect(at(`verdict.apple_handoff=${mark}`, "/callback/google")).toBe(false);
    expect(at(`verdict.apple_handoff=junk`)).toBe(false);
    expect(at(`verdict.apple_handoff=${mark}x`)).toBe(false);
    expect(at(`verdict.apple_handoff=${handoff.startMark(challenge, Date.now() - 16 * 60 * 1000)}`)).toBe(false);
    expect(at(`verdict.apple_handoff=${mark.replace(challenge, pkce().challenge)}`)).toBe(false);
    // http here, so the __Secure- name is not this deployment's
    expect(at(`__Secure-verdict.apple_handoff=${mark}`)).toBe(false);
  });

  it("keeps the mark good past Better Auth's 10 minute state", () => {
    const { challenge } = pkce();
    expect(handoff.markStartedAt(challenge, handoff.startMark(challenge, Date.now() - 11 * 60 * 1000)!)).not.toBeNull();
  });

  it("refuses a missing or malformed challenge without starting Apple", async () => {
    for (const q of ["", "?challenge=short", `?challenge=${"a".repeat(44)}`, `?challenge=${"a".repeat(42)}%0d`]) {
      const res = await start.GET(startReq(q));
      expect(new URL(res.headers.get("location")!).pathname, q).toBe(handoff.RETURN_PATH);
      expect(returnedError(res), q).toBe("failed");
    }
  });

  it("is no open redirect: only Apple or the app's own return link, whatever the query says", async () => {
    const { challenge } = pkce();
    const evil = encodeURIComponent("https://evil.example/steal");
    for (const q of [
      `?challenge=${challenge}&redirect=${evil}&callbackURL=${evil}&return=${evil}&next=${evil}`,
      `?challenge=${evil}`,
      `?challenge=${challenge}&callbackURL=//evil.example`,
    ]) {
      const res = await start.GET(startReq(q));
      const loc = new URL(res.headers.get("location")!);
      expect(["https://appleid.apple.com", ORIGIN], q).toContain(loc.origin);
      expect(res.headers.get("location")).not.toContain("evil");
      expect(loc.searchParams.get("state") ?? "ok").not.toContain("evil");
    }
  });

  it("is limited per address", async () => {
    const ip = nextIp();
    const { challenge } = pkce();
    let last = "";
    for (let i = 0; i < 11; i++) last = returnedError(await start.GET(startReq(`?challenge=${challenge}`, ip))) ?? "";
    expect(last).toBe("rate_limited");
  });
});

describe("done", () => {
  it("trades the browser session for a code and ends that session", async () => {
    const userId = await makeUser("done-ok");
    const { challenge } = pkce();
    const { req, session } = await doneReq(challenge, userId);
    const res = await done.GET(req);
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(`${ORIGIN}${handoff.RETURN_PATH}`);
    expect(handoff.isHandoffCode(loc.searchParams.get("code"))).toBe(true);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const cleared = res.headers.getSetCookie().filter((c) => c.includes("Max-Age=0"));
    expect(cleared.some((c) => c.startsWith("verdict.session_token="))).toBe(true);
    expect(cleared.some((c) => c.startsWith("verdict.apple_handoff="))).toBe(true);
    // The cookie session is gone: no second live session.
    const ctx = await (await auth.getAuth()).$context;
    expect(await ctx.internalAdapter.findSession(session.token)).toBeNull();
  });

  it("does nothing without the mark the start step left", async () => {
    const userId = await makeUser("done-nomark");
    const { challenge } = pkce();
    const { req, session } = await doneReq(challenge, userId, { mark: null });
    expect(returnedError(await done.GET(req))).toBe("failed");
    const other = pkce().challenge;
    const { req: wrong } = await doneReq(challenge, userId, { mark: handoff.startMark(other) });
    expect(returnedError(await done.GET(wrong))).toBe("failed");
    const ctx = await (await auth.getAuth()).$context;
    expect(await ctx.internalAdapter.findSession(session.token)).not.toBeNull();
  });

  it("reports Apple's Cancel as cancelled and other errors as failed, with no session read", async () => {
    const userId = await makeUser("done-cancel");
    const { challenge } = pkce();
    const cancelled = await doneReq(challenge, userId, { extra: "&error=user_cancelled_authorize&error_description=x" });
    expect(returnedError(await done.GET(cancelled.req))).toBe("cancelled");
    const other = await doneReq(challenge, userId, { extra: "&error=invalid_code" });
    const res = await done.GET(other.req);
    expect(returnedError(res)).toBe("failed");
    expect(res.headers.get("location")).not.toContain("invalid_code");
  });

  it("will not turn an older website session into a code", async () => {
    const userId = await makeUser("done-old");
    const { challenge } = pkce();
    const { req, session } = await doneReq(challenge, userId, { sessionAgeMs: 60_000 });
    expect(returnedError(await done.GET(req))).toBe("failed");
    const ctx = await (await auth.getAuth()).$context;
    expect(await ctx.internalAdapter.findSession(session.token)).not.toBeNull();
  });

  it("will not take a session of an account that never signed in with Apple", async () => {
    const userId = await makeUser("done-noapple");
    const { challenge } = pkce();
    const { req, session } = await doneReq(challenge, userId, { apple: false });
    const res = await done.GET(req);
    expect(returnedError(res)).toBe("failed");
    expect(res.headers.getSetCookie().some((c) => c.startsWith("verdict.session_token="))).toBe(false);
    const ctx = await (await auth.getAuth()).$context;
    expect(await ctx.internalAdapter.findSession(session.token)).not.toBeNull();
  });

  it("refuses a mark that is stale, from the future, or has its time changed", async () => {
    const userId = await makeUser("done-mark");
    const { challenge } = pkce();
    const stale = handoff.startMark(challenge, Date.now() - 16 * 60 * 1000)!;
    expect(returnedError(await done.GET((await doneReq(challenge, userId, { mark: stale })).req))).toBe("failed");
    const future = handoff.startMark(challenge, Date.now() + 60_000)!;
    expect(returnedError(await done.GET((await doneReq(challenge, userId, { mark: future })).req))).toBe("failed");
    const [, , mac] = handoff.startMark(challenge)!.split(".");
    const moved = `${Date.now() - 1000}.${challenge}.${mac}`;
    expect(returnedError(await done.GET((await doneReq(challenge, userId, { mark: moved })).req))).toBe("failed");
  });

  it("still ends the browser session when the code cannot be made", async () => {
    const userId = await makeUser("done-dbfail");
    const { challenge } = pkce();
    const { req, session } = await doneReq(challenge, userId);
    const db = await (await import("../lib/db")).getDb();
    await handoff.createHandoff(userId, pkce().challenge); // makes sure the table exists
    await db.execute("DROP TABLE apple_handoffs");
    try {
      const res = await done.GET(req);
      expect(returnedError(res)).toBe("unavailable");
      expect(res.headers.getSetCookie().some((c) => c.startsWith("verdict.session_token=") && c.includes("Max-Age=0"))).toBe(true);
      const ctx = await (await auth.getAuth()).$context;
      expect(await ctx.internalAdapter.findSession(session.token)).toBeNull();
    } finally {
      (globalThis as unknown as { __verdictAppleHandoffReady?: unknown }).__verdictAppleHandoffReady = undefined;
    }
  });

  it("fails without a session", async () => {
    const { challenge } = pkce();
    const req = new Request(`${ORIGIN}/api/v1/auth/apple/android/done?c=${challenge}`, {
      headers: { cookie: cookiePair(handoff.markCookie(handoff.startMark(challenge)!, false)) },
    });
    expect(returnedError(await done.GET(req))).toBe("failed");
  });
});

describe("exchange", () => {
  async function codeFor(name: string) {
    const userId = await makeUser(name);
    const p = pkce();
    const code = await handoff.createHandoff(userId, p.challenge);
    return { userId, code, ...p };
  }

  it("gives a bearer session that works, and sets no cookie", async () => {
    const { userId, code, verifier } = await codeFor("ex-ok");
    const res = await exchange.POST(exchangeReq({ code, verifier }));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    const body = (await res.json()) as { token: string; user: { id: string; email: string } };
    expect(body.user.id).toBe(userId);
    const lookup = await auth.resolveViewer(
      new Request(`${ORIGIN}/api/v1/me`, { headers: { authorization: `Bearer ${body.token}` } }),
    );
    expect(lookup.viewer?.user.id).toBe(userId);
  });

  it("marks the session as an app session and counts one sign-in", async () => {
    const { userId, code, verifier } = await codeFor("ex-analytics");
    const device = "a".repeat(16);
    const req = new Request(`${ORIGIN}/api/v1/auth/apple/android/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": nextIp(), "device-id": device, "device-platform": "android" },
      body: JSON.stringify({ code, verifier }),
    });
    const res = await exchange.POST(req);
    const { token } = (await res.json()) as { token: string };
    const ctx = await (await auth.getAuth()).$context;
    expect((await ctx.internalAdapter.findSession(token))?.session.userAgent).toBe("app");
    const db = await analyticsDb();
    const rows = (await db.execute({ sql: "SELECT platform, device_id FROM events WHERE user_id = ? AND name = 'sign_in'", args: [userId] })).rows;
    expect(rows.map((r) => [r.platform, r.device_id])).toEqual([["android", device]]);
  });

  it("is single use", async () => {
    const { code, verifier } = await codeFor("ex-replay");
    expect((await exchange.POST(exchangeReq({ code, verifier }))).status).toBe(200);
    const again = await exchange.POST(exchangeReq({ code, verifier }));
    expect(again.status).toBe(400);
  });

  it("rejects the wrong verifier and burns the code", async () => {
    const { code, verifier } = await codeFor("ex-wrong");
    const wrong = await exchange.POST(exchangeReq({ code, verifier: pkce().verifier }));
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { token?: string }).token).toBeUndefined();
    expect((await exchange.POST(exchangeReq({ code, verifier }))).status).toBe(400);
  });

  it("rejects an unknown code and malformed bodies", async () => {
    const { verifier } = pkce();
    const unknown = randomBytes(32).toString("base64url");
    expect((await exchange.POST(exchangeReq({ code: unknown, verifier }))).status).toBe(400);
    for (const body of [{}, { code: unknown }, { verifier }, { code: 1, verifier }, { code: unknown, verifier: "short" }]) {
      expect((await exchange.POST(exchangeReq(body))).status).toBe(400);
    }
    const notJson = new Request(`${ORIGIN}/api/v1/auth/apple/android/exchange`, {
      method: "POST",
      headers: { "x-forwarded-for": nextIp() },
      body: "nope",
    });
    expect((await exchange.POST(notJson)).status).toBe(400);
  });

  it("rejects an expired code", async () => {
    const userId = await makeUser("ex-expired");
    const { verifier, challenge } = pkce();
    const code = await handoff.createHandoff(userId, challenge, Date.now() - 3 * 60 * 1000);
    expect((await exchange.POST(exchangeReq({ code, verifier }))).status).toBe(400);
  });

  it("rejects a code whose account is gone", async () => {
    const { userId, code, verifier } = await codeFor("ex-gone");
    await auth.deleteAuthUser(userId);
    expect((await exchange.POST(exchangeReq({ code, verifier }))).status).toBe(400);
  });

  it("is limited per address", async () => {
    const ip = nextIp();
    const { verifier } = pkce();
    let status = 0;
    for (let i = 0; i < 21; i++) {
      status = (await exchange.POST(exchangeReq({ code: randomBytes(32).toString("base64url"), verifier }, ip))).status;
    }
    expect(status).toBe(429);
  });

  it("works end to end from start through done", async () => {
    const userId = await makeUser("ex-flow");
    const { verifier, challenge } = pkce();
    const started = await start.GET(startReq(`?challenge=${challenge}`));
    const mark = started.headers.getSetCookie().find((c) => c.startsWith("verdict.apple_handoff="))!;
    const ctx = await (await auth.getAuth()).$context;
    await ctx.internalAdapter.createAccount({ userId, providerId: "apple", accountId: `apple-${userId}` });
    const session = (await auth.createSessionFor(userId, noHeaders()))!;
    const req = new Request(`${ORIGIN}/api/v1/auth/apple/android/done?c=${challenge}`, {
      headers: { cookie: `${cookiePair(mark)}; ${cookiePair(await auth.sessionCookieHeader(session.token))}` },
    });
    const code = returnedCode(await done.GET(req));
    const res = await exchange.POST(exchangeReq({ code, verifier }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { id: string } }).user.id).toBe(userId);
  });
});

describe("return", () => {
  it("sends a browser on to the sign-in page without the code", () => {
    const res = ret.GET(new Request(`${ORIGIN}/api/v1/auth/apple/android/return?code=abc`));
    expect(res.headers.get("location")).toBe(`${ORIGIN}/signin`);
  });
});
