import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-fcm-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
const { sendFcm, fcmConfigured } = await import("../lib/push/fcm");
const { buildPush } = await import("../lib/push/payload");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

let env: Record<string, string>;
let publicKey: CryptoKey;
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  publicKey = pair.publicKey;
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  env = {
    FCM_SERVICE_ACCOUNT: JSON.stringify({
      project_id: "judge-test",
      client_email: "push@judge-test.iam.example",
      private_key: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----\n`,
    }),
  };
});

const TEXTS = Object.fromEntries(
  ["push.answered", "push.verdict", "push.friendRequest", "push.friendCase"].flatMap((k) => [
    [`${k}.title`, { en: "Title" }],
    [`${k}.body`, { en: "Body" }],
  ]),
);
const message = buildPush("answered", "case0001", "en", TEXTS)!;
const device = { platform: "android" as const, token: "f".repeat(100), apnsHost: "production" as const };

type Call = { url: string; init: RequestInit };
type Answer = { status: number; body?: unknown } | Error;

/** Routes the token endpoint and the send endpoint to their own answers. */
function fakeFetch(send: Answer[], tokens: Answer[] = [{ status: 200, body: { access_token: "ya29.one" } }]) {
  const calls: Call[] = [];
  let s = 0;
  let t = 0;
  const fn = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    const isToken = u.includes("oauth2");
    const list = isToken ? tokens : send;
    const a = list[Math.min(isToken ? t++ : s++, list.length - 1)];
    if (a instanceof Error) throw a;
    return new Response(a.body === undefined ? "" : JSON.stringify(a.body), { status: a.status });
  }) as typeof fetch;
  return { fn, calls, sends: () => calls.filter((c) => !c.url.includes("oauth2")), exchanges: () => calls.filter((c) => c.url.includes("oauth2")) };
}
const err = (status: number, code: string, fields: string[] = []) => ({
  status,
  body: { error: { status: code, details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: code, ...(fields.length ? { fieldViolations: fields.map((field) => ({ field })) } : {}) }] } },
});

let clock = Date.parse("2026-12-02T10:00:00Z");
const nextNow = () => new Date((clock += 2 * 60 * 60_000));
const clearState = async () => void (await (await getDb()).execute("DELETE FROM push_state").catch(() => undefined));

describe("sendFcm", () => {
  it("exchanges a signed service-account JWT, posts the message and reuses the access token", async () => {
    await clearState();
    const f = fakeFetch([{ status: 200, body: { name: "projects/judge-test/messages/1" } }]);
    const now = nextNow();
    expect(await sendFcm(device, message, { fetch: f.fn, env, now })).toEqual({ kind: "ok" });
    await sendFcm(device, message, { fetch: f.fn, env, now: new Date(now.getTime() + 60_000) });
    expect(f.exchanges()).toHaveLength(1);
    const assertion = new URLSearchParams(String(f.exchanges()[0].init.body)).get("assertion")!;
    const [h, c, s] = assertion.split(".");
    expect(JSON.parse(Buffer.from(c, "base64url").toString())).toMatchObject({ iss: "push@judge-test.iam.example", scope: "https://www.googleapis.com/auth/firebase.messaging" });
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
    const sent = f.sends()[0];
    expect(sent.url).toBe("https://fcm.googleapis.com/v1/projects/judge-test/messages:send");
    expect((sent.init.headers as Record<string, string>).authorization).toBe("Bearer ya29.one");
    const body = JSON.parse(String(sent.init.body));
    expect(body.message.token).toBe(device.token);
    expect(body.message.android.collapse_key).toBe(message.collapseId);
    expect(body.message.android.notification.tag).toBe(message.collapseId);
    expect(body.message.data).toEqual({ k: "answered", p: "/c/case0001" });
  });

  it("does not post once the caller has given up", async () => {
    await clearState();
    const stop = new AbortController();
    const f = fakeFetch([{ status: 200, body: {} }]);
    const slow = (async (url: string | URL | Request, init?: RequestInit) => {
      const r = await f.fn(url, init);
      stop.abort();
      return r;
    }) as typeof fetch;
    expect(await sendFcm(device, message, { fetch: slow, env, now: nextNow(), signal: stop.signal })).toEqual({ kind: "retry", reason: "connection" });
    expect(f.sends()).toHaveLength(0);
  });

  it("deletes the token on UNREGISTERED and SENDER_ID_MISMATCH", async () => {
    await clearState();
    const now = nextNow();
    expect(await sendFcm(device, message, { fetch: fakeFetch([err(404, "UNREGISTERED")]).fn, env, now })).toEqual({ kind: "dead" });
    expect(await sendFcm(device, message, { fetch: fakeFetch([err(403, "SENDER_ID_MISMATCH")]).fn, env, now })).toEqual({ kind: "dead" });
  });

  it("blames the token for INVALID_ARGUMENT only when the error points at message.token", async () => {
    await clearState();
    const now = nextNow();
    expect(await sendFcm(device, message, { fetch: fakeFetch([err(400, "INVALID_ARGUMENT", ["message.token"])]).fn, env, now })).toMatchObject({ kind: "token_fault" });
    const other = await sendFcm(device, message, { fetch: fakeFetch([err(400, "INVALID_ARGUMENT", ["message.android.notification.tag"])]).fn, env, now });
    expect(other).toMatchObject({ kind: "fail", alert: true });
    const bare = await sendFcm(device, message, { fetch: fakeFetch([err(400, "INVALID_ARGUMENT")]).fn, env, now });
    expect(bare).toMatchObject({ kind: "fail", alert: true });
  });

  it("retries provider trouble and gives up on other client errors", async () => {
    await clearState();
    const now = nextNow();
    expect(await sendFcm(device, message, { fetch: fakeFetch([err(503, "UNAVAILABLE")]).fn, env, now })).toMatchObject({ kind: "retry" });
    expect(await sendFcm(device, message, { fetch: fakeFetch([err(429, "QUOTA_EXCEEDED")]).fn, env, now })).toMatchObject({ kind: "retry" });
    expect(await sendFcm(device, message, { fetch: fakeFetch([new Error("down")]).fn, env, now })).toEqual({ kind: "retry", reason: "connection" });
    expect(await sendFcm(device, message, { fetch: fakeFetch([err(400, "FAILED_PRECONDITION")]).fn, env, now })).toMatchObject({ kind: "fail" });
  });

  it("pauses the platform when the service account lacks the role or the project is wrong", async () => {
    await clearState();
    const plain = (status: number, code: string) => ({ status, body: { error: { status: code } } });
    expect(await sendFcm(device, message, { fetch: fakeFetch([plain(403, "PERMISSION_DENIED")]).fn, env, now: nextNow() })).toMatchObject({ kind: "auth" });
    expect(await sendFcm(device, message, { fetch: fakeFetch([plain(404, "NOT_FOUND")]).fn, env, now: nextNow() })).toMatchObject({ kind: "auth" });
  });

  it("gets a new access token once on 401, then pauses on a second", async () => {
    await clearState();
    const ok = fakeFetch([{ status: 401 }, { status: 200, body: {} }], [{ status: 200, body: { access_token: "ya29.one" } }, { status: 200, body: { access_token: "ya29.two" } }]);
    expect((await sendFcm(device, message, { fetch: ok.fn, env, now: nextNow() })).kind).toBe("ok");
    expect((ok.sends()[1].init.headers as Record<string, string>).authorization).toBe("Bearer ya29.two");
    await clearState();
    const bad = fakeFetch([{ status: 401 }], [{ status: 200, body: { access_token: "ya29.one" } }, { status: 200, body: { access_token: "ya29.two" } }]);
    expect(await sendFcm(device, message, { fetch: bad.fn, env, now: nextNow() })).toMatchObject({ kind: "auth" });
    expect(bad.sends()).toHaveLength(2);
  });

  it("pauses when Google refuses the key and retries when the token endpoint is down", async () => {
    await clearState();
    expect(await sendFcm(device, message, { fetch: fakeFetch([{ status: 200 }], [{ status: 400, body: { error: "invalid_grant" } }]).fn, env, now: nextNow() })).toMatchObject({ kind: "auth" });
    expect(await sendFcm(device, message, { fetch: fakeFetch([{ status: 200 }], [{ status: 503 }]).fn, env, now: nextNow() })).toMatchObject({ kind: "retry" });
  });

  it("fails without touching the network when unconfigured", async () => {
    await clearState();
    const f = fakeFetch([{ status: 200 }]);
    expect(fcmConfigured({})).toBe(false);
    expect(fcmConfigured({ FCM_SERVICE_ACCOUNT: "{" })).toBe(false);
    expect(await sendFcm(device, message, { fetch: f.fn, env: {}, now: nextNow() })).toMatchObject({ kind: "fail" });
    expect(f.calls).toHaveLength(0);
  });
});
