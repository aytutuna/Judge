import { mkdtempSync, rmSync } from "node:fs";
import http2 from "node:http2";
import net, { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-apns-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
const { sendApns, APNS_HOSTS } = await import("../lib/push/apns");
const { createH2Transport } = await import("../lib/push/apns-h2");
const { buildPush } = await import("../lib/push/payload");
type Req = import("../lib/push/apns").ApnsRequest;
type Res = import("../lib/push/apns").ApnsResponse;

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
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  publicKey = pair.publicKey;
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  env = {
    APNS_KEY_ID: "KEY123",
    APNS_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----`,
    APPLE_TEAM_ID: "TEAM123",
    APPLE_APP_BUNDLE_ID: "com.example.judge",
  };
});

const TEXTS = Object.fromEntries(
  ["push.answered", "push.verdict", "push.friendRequest", "push.friendCase"].flatMap((k) => [
    [`${k}.title`, { en: "Title" }],
    [`${k}.body`, { en: "Body" }],
  ]),
);
const message = buildPush("verdict", "c:case0001:r1", "en", TEXTS)!;
const device = { platform: "ios" as const, token: "a".repeat(64), apnsHost: "production" as const };

function fake(answers: (Res | Error)[]) {
  const seen: Req[] = [];
  return {
    seen,
    request: async (r: Req) => {
      seen.push(r);
      const a = answers[Math.min(seen.length - 1, answers.length - 1)];
      if (a instanceof Error) throw a;
      return a;
    },
  };
}
const res = (status: number, reason?: string): Res => ({ status, apnsId: "id", body: reason ? JSON.stringify({ reason }) : "" });

let clock = Date.parse("2026-12-02T10:00:00Z");
// Each test gets a stored token older than the reuse window unless it wants one.
const nextNow = () => new Date((clock += 2 * 60 * 60_000));
async function clearState() {
  await (await getDb()).execute("DELETE FROM push_state").catch(() => undefined);
}

describe("sendApns", () => {
  it("sends the request Apple expects and reports ok with the host that worked", async () => {
    await clearState();
    const t = fake([res(200)]);
    const now = nextNow();
    const r = await sendApns(device, message, { transport: t, env, now });
    expect(r).toEqual({ kind: "ok", apnsHost: "production" });
    const q = t.seen[0];
    expect(q.host).toBe(APNS_HOSTS.production);
    expect(q.path).toBe(`/3/device/${device.token}`);
    expect(q.timeoutMs).toBe(5000);
    expect(q.headers).toMatchObject({
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-topic": "com.example.judge",
      "apns-collapse-id": message.collapseId,
      "apns-expiration": String(Math.floor(now.getTime() / 1000) + 24 * 3600),
    });
    const jwt = q.headers.authorization.replace(/^bearer /, "");
    const [h, c, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toMatchObject({ alg: "ES256", kid: "KEY123" });
    expect(JSON.parse(Buffer.from(c, "base64url").toString())).toEqual({ iss: "TEAM123", iat: Math.floor(now.getTime() / 1000) });
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
    expect(JSON.parse(q.body)).toEqual({ aps: { alert: { title: "Title", body: "Body" }, sound: "default", "thread-id": "c:case0001" }, k: "verdict", p: "/c/case0001" });
  });

  it("reuses one provider token across sends", async () => {
    await clearState();
    const t = fake([res(200)]);
    const now = nextNow();
    await sendApns(device, message, { transport: t, env, now });
    await sendApns(device, message, { transport: t, env, now: new Date(now.getTime() + 60_000) });
    expect(t.seen[1].headers.authorization).toBe(t.seen[0].headers.authorization);
  });

  it("maps a dead token, wrong topic, provider trouble and final errors", async () => {
    await clearState();
    const now = nextNow();
    expect(await sendApns(device, message, { transport: fake([res(410, "Unregistered")]), env, now })).toEqual({ kind: "dead" });
    expect(await sendApns(device, message, { transport: fake([res(400, "DeviceTokenNotForTopic")]), env, now })).toMatchObject({ kind: "token_fault", reason: "wrong_topic" });
    expect(await sendApns(device, message, { transport: fake([res(429, "TooManyRequests")]), env, now })).toMatchObject({ kind: "retry" });
    expect(await sendApns(device, message, { transport: fake([res(503, "ServiceUnavailable")]), env, now })).toMatchObject({ kind: "retry" });
    expect(await sendApns(device, message, { transport: fake([new Error("boom")]), env, now })).toEqual({ kind: "retry", reason: "connection" });
    expect(await sendApns(device, message, { transport: fake([res(400, "PayloadTooLarge")]), env, now })).toMatchObject({ kind: "fail" });
  });

  it("tries the other host on BadDeviceToken and reports the one that worked", async () => {
    await clearState();
    const t = fake([res(400, "BadDeviceToken"), res(200)]);
    const r = await sendApns(device, message, { transport: t, env, now: nextNow() });
    expect(r).toEqual({ kind: "ok", apnsHost: "sandbox" });
    expect(t.seen.map((q) => q.host)).toEqual([APNS_HOSTS.production, APNS_HOSTS.sandbox]);
    const back = fake([res(400, "BadDeviceToken"), res(200)]);
    expect(await sendApns({ ...device, apnsHost: "sandbox" }, message, { transport: back, env, now: nextNow() })).toEqual({ kind: "ok", apnsHost: "production" });
    expect(back.seen.map((q) => q.host)).toEqual([APNS_HOSTS.sandbox, APNS_HOSTS.production]);
  });

  it("makes no further request once the caller has given up", async () => {
    await clearState();
    const stop = new AbortController();
    const seen: Req[] = [];
    const t = {
      request: async (r: Req): Promise<Res> => {
        seen.push(r);
        stop.abort();
        return res(400, "BadDeviceToken");
      },
    };
    expect(await sendApns(device, message, { transport: t, env, now: nextNow(), signal: stop.signal })).toEqual({ kind: "retry", reason: "timeout" });
    expect(seen).toHaveLength(1);
  });

  it("counts a failure on the token only after both hosts refuse it", async () => {
    await clearState();
    const t = fake([res(400, "BadDeviceToken")]);
    expect(await sendApns(device, message, { transport: t, env, now: nextNow() })).toMatchObject({ kind: "token_fault" });
    expect(t.seen).toHaveLength(2);
  });

  it("mints a new provider token once on an expired one, then pauses on a second refusal", async () => {
    await clearState();
    const t0 = nextNow();
    await sendApns(device, message, { transport: fake([res(200)]), env, now: t0 });
    const later = new Date(t0.getTime() + 30 * 60_000);
    const ok = fake([res(403, "ExpiredProviderToken"), res(200)]);
    expect((await sendApns(device, message, { transport: ok, env, now: later })).kind).toBe("ok");
    expect(ok.seen[1].headers.authorization).not.toBe(ok.seen[0].headers.authorization);
    await clearState();
    const bad = fake([res(403, "InvalidProviderToken")]);
    expect(await sendApns(device, message, { transport: bad, env, now: nextNow() })).toMatchObject({ kind: "auth" });
    expect(bad.seen).toHaveLength(1);
  });

  it("never mints a provider token more often than Apple allows when the key stays bad", async () => {
    await clearState();
    const t0 = nextNow();
    const bad = fake([res(403, "InvalidProviderToken")]);
    for (let i = 0; i < 6; i++) {
      const r = await sendApns(device, message, { transport: bad, env, now: new Date(t0.getTime() + i * 3 * 60_000) });
      expect(r).toMatchObject({ kind: "auth" });
    }
    expect(new Set(bad.seen.map((q) => q.headers.authorization)).size).toBe(1);
  });

  it("pauses instead of retrying when Apple says provider tokens were refreshed too often", async () => {
    await clearState();
    const t = fake([res(429, "TooManyProviderTokenUpdates")]);
    expect(await sendApns(device, message, { transport: t, env, now: nextNow() })).toMatchObject({ kind: "auth" });
  });

  it("is a final failure, not a crash, when the key is missing or unreadable", async () => {
    await clearState();
    expect(await sendApns(device, message, { transport: fake([res(200)]), env: {}, now: nextNow() })).toMatchObject({ kind: "fail" });
    expect(await sendApns(device, message, { transport: fake([res(200)]), env: { ...env, APNS_PRIVATE_KEY: "not a key" }, now: nextNow() })).toMatchObject({ kind: "auth" });
  });
});

describe("the HTTP/2 transport", () => {
  type Handler = (stream: http2.ServerHttp2Stream, headers: http2.IncomingHttpHeaders, n: number) => void;
  async function serve(handler: Handler) {
    let n = 0;
    const server = http2.createServer();
    let connections = 0;
    server.on("session", () => (connections += 1));
    server.on("stream", (stream, headers) => handler(stream, headers, ++n));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const transport = createH2Transport(() => http2.connect(`http://127.0.0.1:${port}`));
    return {
      transport,
      count: () => n,
      connections: () => connections,
      stop: () => {
        transport.close();
        server.close();
      },
    };
  }
  const req = (timeoutMs = 2000): Req => ({ host: "x", path: "/3/device/t", headers: { authorization: "bearer x" }, body: "{}", timeoutMs });
  const ok200: Handler = (stream) => {
    stream.respond({ ":status": 200, "apns-id": "abc" });
    stream.end();
  };

  it("sends a request and reads status, apns-id and body", async () => {
    const s = await serve((stream) => {
      stream.respond({ ":status": 410, "apns-id": "abc" });
      stream.end('{"reason":"Unregistered"}');
    });
    expect(await s.transport.request(req())).toEqual({ status: 410, apnsId: "abc", body: '{"reason":"Unregistered"}' });
    s.stop();
  });

  it("reconnects after the server says goaway and closes", async () => {
    const s = await serve((stream, _h, n) => {
      ok200(stream, _h, n);
      if (n === 1) {
        stream.session?.goaway();
        setTimeout(() => stream.session?.close(), 10);
      }
    });
    expect((await s.transport.request(req())).status).toBe(200);
    await new Promise((r) => setTimeout(r, 60));
    expect((await s.transport.request(req())).status).toBe(200);
    s.stop();
  });

  it("repeats a request once on a new session when the connection dies before any answer", async () => {
    const s = await serve((stream, h, n) => {
      if (n === 1) stream.session?.destroy();
      else ok200(stream, h, n);
    });
    expect((await s.transport.request(req())).status).toBe(200);
    expect(s.count()).toBe(2);
    s.stop();
  });

  it("gives up after one repeat", async () => {
    const s = await serve((stream) => stream.session?.destroy());
    await expect(s.transport.request(req())).rejects.toBeTruthy();
    expect(s.count()).toBe(2);
    s.stop();
  });

  it("a timed-out request does not make its siblings on the session run twice", async () => {
    const seen: Record<string, number> = {};
    const s = await serve((stream, h) => {
      const p = String(h[":path"]);
      seen[p] = (seen[p] ?? 0) + 1;
      if (p === "/hang") return;
      setTimeout(() => ok200(stream, h, 0), 600);
    });
    const [a, b] = await Promise.allSettled([s.transport.request({ ...req(250), path: "/hang" }), s.transport.request({ ...req(3000), path: "/sib" })]);
    expect(a.status).toBe("rejected");
    expect(b).toMatchObject({ status: "fulfilled", value: { status: 200 } });
    expect(seen).toEqual({ "/hang": 1, "/sib": 1 });
    s.stop();
  });

  it("a graceful goaway lets the open request finish without repeating it", async () => {
    const seen: Record<string, number> = {};
    const s = await serve((stream, h) => {
      const p = String(h[":path"]);
      seen[p] = (seen[p] ?? 0) + 1;
      stream.session?.goaway(0, stream.id);
      setTimeout(() => ok200(stream, h, 0), 300);
    });
    expect((await s.transport.request({ ...req(3000), path: "/one" })).status).toBe(200);
    expect(seen).toEqual({ "/one": 1 });
    s.stop();
  });

  it("opens a new session after a timeout on a connection that is silently dead", async () => {
    let conns = 0;
    const sockets: net.Socket[] = [];
    const dead = net.createServer((sock) => {
      conns += 1;
      sockets.push(sock);
      sock.on("error", () => undefined);
    });
    await new Promise<void>((r) => dead.listen(0, "127.0.0.1", r));
    const port = (dead.address() as AddressInfo).port;
    const transport = createH2Transport(() => http2.connect(`http://127.0.0.1:${port}`));
    await expect(transport.request(req(150))).rejects.toThrow("timeout");
    await expect(transport.request(req(150))).rejects.toThrow("timeout");
    expect(conns).toBe(2);
    transport.close();
    sockets.forEach((x) => x.destroy());
    dead.close();
  });

  it("keeps a healthy session when one stream on it hangs", async () => {
    const s = await serve((stream, h) => {
      if (String(h[":path"]) === "/hang") return;
      ok200(stream, h, 0);
    });
    const [a, b] = await Promise.allSettled([s.transport.request({ ...req(150), path: "/hang" }), s.transport.request({ ...req(3000), path: "/sib" })]);
    expect(a.status).toBe("rejected");
    expect(b).toMatchObject({ status: "fulfilled", value: { status: 200 } });
    expect((await s.transport.request(req())).status).toBe(200);
    expect(s.connections()).toBe(1);
    s.stop();
  });

  it("times out a server that never answers", async () => {
    const s = await serve(() => undefined);
    const t0 = Date.now();
    await expect(s.transport.request(req(150))).rejects.toThrow("timeout");
    expect(Date.now() - t0).toBeLessThan(2000);
    s.stop();
  });
});

describe("rotated apns key", () => {
  it("does not reuse a refused token minted with the old key", async () => {
    await clearState();
    const keyFor = async (kid: string) => {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
      return { ...env, APNS_KEY_ID: kid, APNS_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----` };
    };
    const oldEnv = await keyFor("OLDKEY");
    const newEnv = await keyFor("NEWKEY");
    const t0 = nextNow();
    await sendApns(device, message, { transport: fake([res(200)]), env: oldEnv, now: t0 });
    const t = fake([res(403, "InvalidProviderToken"), res(200)]);
    const r = await sendApns(device, message, { transport: t, env: newEnv, now: new Date(t0.getTime() + 5 * 60_000) });
    expect(r.kind).toBe("ok");
    const kid = (h: string) => JSON.parse(Buffer.from(h.split(" ")[1].split(".")[0], "base64url").toString()).kid;
    expect(t.seen.map((q) => kid(q.headers.authorization))).toEqual(["OLDKEY", "NEWKEY"]);
  });
});
