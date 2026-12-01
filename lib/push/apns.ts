/**
 * The APNs sender: token auth (ES256 key from the environment), one HTTP/2
 * request per push through a transport the caller can swap, so Workers can
 * plug in another later and tests never reach Apple. Server only.
 */

import http2, { type ClientHttp2Session } from "node:http2";
import type { PushMessage } from "./payload";
import { apnsBody } from "./payload";
import type { PushDevice, SendResult } from "./result";
import { MIN_REFRESH_MS, providerToken, signJwt } from "./token";

type Env = Record<string, string | undefined>;

export const APNS_HOSTS = { production: "api.push.apple.com", sandbox: "api.sandbox.push.apple.com" } as const;
export const SEND_TIMEOUT_MS = 5000;
const IDLE_MS = 5 * 60_000;
const PING_MS = 2000;

export type ApnsRequest = { host: string; path: string; headers: Record<string, string>; body: string; timeoutMs: number; signal?: AbortSignal };
export type ApnsResponse = { status: number; apnsId?: string; body: string };

/** Resolves with any HTTP answer; rejects on a connection error or a timeout. */
export type ApnsTransport = { request(r: ApnsRequest): Promise<ApnsResponse> };

export function apnsConfigured(env: Env = process.env): boolean {
  return Boolean(env.APNS_KEY_ID?.trim() && env.APNS_PRIVATE_KEY?.trim() && env.APPLE_TEAM_ID?.trim() && env.APPLE_APP_BUNDLE_ID?.trim());
}

const RETRY_ON_NEW_SESSION = new Set(["ERR_HTTP2_GOAWAY_SESSION", "ERR_HTTP2_INVALID_SESSION", "ERR_HTTP2_STREAM_CANCEL", "ERR_HTTP2_STREAM_ERROR", "ECONNRESET", "EPIPE", "ERR_HTTP2_ERROR"]);

class TimedOut extends Error {}

/**
 * A long-lived HTTP/2 session per host. A session that says goaway or goes
 * idle is closed gracefully, so requests already taken keep their answer, and
 * one that errors is destroyed; the next send reconnects. A timeout cancels
 * only its own stream and pings the session, which is destroyed if the ping
 * goes unanswered. A request that dies with its session before any answer
 * is repeated once on a fresh one. Sessions are
 * unref'd (an idle connection never keeps the process alive) and close after
 * five idle minutes. `connect` is only swapped by tests.
 */
export function createH2Transport(connect: (host: string) => ClientHttp2Session = (host) => http2.connect(`https://${host}`)): ApnsTransport & { close(): void } {
  const sessions = new Map<string, ClientHttp2Session>();

  const drop = (host: string, s: ClientHttp2Session, graceful = false) => {
    if (sessions.get(host) === s) sessions.delete(host);
    if (s.destroyed) return;
    if (graceful) s.close();
    else s.destroy();
  };

  const sessionFor = (host: string): ClientHttp2Session => {
    const have = sessions.get(host);
    if (have && !have.closed && !have.destroyed) return have;
    const s = connect(host);
    sessions.set(host, s);
    s.unref();
    s.setTimeout(IDLE_MS, () => drop(host, s, true));
    s.on("goaway", () => drop(host, s, true));
    s.on("close", () => drop(host, s));
    s.on("error", () => drop(host, s));
    return s;
  };

  // A timeout may mean the connection is dead, not just the stream. Ping the
  // session; no ack in time and it is destroyed. Later sends wait for the verdict.
  const probes = new Map<ClientHttp2Session, Promise<void>>();
  const probe = (host: string, s: ClientHttp2Session) => {
    if (probes.has(s) || s.closed || s.destroyed) return;
    const p = new Promise<void>((done) => {
      const timer = setTimeout(() => {
        drop(host, s);
        done();
      }, PING_MS);
      try {
        s.ping((err) => {
          clearTimeout(timer);
          if (err) drop(host, s);
          done();
        });
      } catch {
        clearTimeout(timer);
        drop(host, s);
        done();
      }
    }).finally(() => probes.delete(s));
    probes.set(s, p);
  };

  const once = async (r: ApnsRequest): Promise<ApnsResponse> => {
    let session = sessionFor(r.host);
    while (probes.has(session)) {
      await probes.get(session);
      session = sessionFor(r.host);
    }
    return new Promise((resolve, reject) => {
      if (r.signal?.aborted) return reject(new TimedOut("aborted"));
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        r.signal?.removeEventListener("abort", onAbort);
        fn();
      };
      let req: ReturnType<ClientHttp2Session["request"]>;
      try {
        req = session.request({ ":method": "POST", ":path": r.path, ...r.headers });
      } catch (e) {
        drop(r.host, session);
        return reject(e);
      }
      const cancel = (why: Error) => {
        finish(() => reject(why));
        req.close(http2.constants.NGHTTP2_CANCEL);
      };
      const timer = setTimeout(() => {
        cancel(new TimedOut("timeout"));
        probe(r.host, session);
      }, r.timeoutMs);
      const onAbort = () => cancel(new TimedOut("aborted"));
      r.signal?.addEventListener("abort", onAbort, { once: true });
      let status = 0;
      let apnsId: string | undefined;
      const chunks: Buffer[] = [];
      req.on("response", (h) => {
        status = Number(h[":status"]);
        const id = h["apns-id"];
        apnsId = Array.isArray(id) ? id[0] : id;
      });
      req.on("data", (c: Buffer) => chunks.push(c));
      const complete = () =>
        finish(() => {
          if (status === 0) {
            if (session.closed || session.destroyed) drop(r.host, session);
            reject(Object.assign(new Error("session closed"), { code: "ERR_HTTP2_GOAWAY_SESSION" }));
          } else resolve({ status, apnsId, body: Buffer.concat(chunks).toString("utf8") });
        });
      req.on("end", complete);
      req.on("close", complete);
      req.on("error", (e) => finish(() => reject(e)));
      req.end(r.body);
    });
  };

  return {
    async request(r) {
      try {
        return await once(r);
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (e instanceof TimedOut || !code || !RETRY_ON_NEW_SESSION.has(code)) throw e;
        return once(r);
      }
    },
    close() {
      for (const s of sessions.values()) s.destroy();
      sessions.clear();
    },
  };
}

let shared: ReturnType<typeof createH2Transport> | undefined;
export const defaultApnsTransport = (): ApnsTransport => (shared ??= createH2Transport());

const mintJwt = (env: Env, now: Date) =>
  signJwt("ES256", env.APNS_PRIVATE_KEY!, { kid: env.APNS_KEY_ID!.trim() }, { iss: env.APPLE_TEAM_ID!.trim(), iat: Math.floor(now.getTime() / 1000) });

function reasonOf(body: string): string {
  try {
    const r = (JSON.parse(body) as { reason?: unknown }).reason;
    return typeof r === "string" ? r : "";
  } catch {
    return "";
  }
}

export type ApnsDeps = { transport?: ApnsTransport; env?: Env; now?: Date; signal?: AbortSignal };

/** One push to one device. Never throws. */
export async function sendApns(device: PushDevice, m: PushMessage, deps: ApnsDeps = {}): Promise<SendResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? new Date();
  const transport = deps.transport ?? defaultApnsTransport();
  if (!apnsConfigured(env)) return { kind: "fail", reason: "apns_unconfigured" };
  const body = JSON.stringify(apnsBody(m));
  const expiration = Math.floor(now.getTime() / 1000) + m.ttlSec;

  const attempt = async (host: "production" | "sandbox", jwt: string): Promise<ApnsResponse | { error: string }> => {
    if (deps.signal?.aborted) return { error: "timeout" };
    try {
      return await transport.request({
        signal: deps.signal,
        host: APNS_HOSTS[host],
        path: `/3/device/${device.token}`,
        timeoutMs: SEND_TIMEOUT_MS,
        body,
        headers: {
          authorization: `bearer ${jwt}`,
          "apns-push-type": "alert",
          "apns-priority": "10",
          "apns-topic": env.APPLE_APP_BUNDLE_ID!.trim(),
          "apns-collapse-id": m.collapseId,
          "apns-expiration": String(expiration),
          "content-type": "application/json",
        },
      });
    } catch (e) {
      return { error: e instanceof TimedOut || (e as Error).message === "timeout" ? "timeout" : "connection" };
    }
  };

  try {
    let jwt = await providerToken("apns", () => mintJwt(env, now), now);
    let host = device.apnsHost;
    let res = await attempt(host, jwt);
    if ("status" in res && res.status === 403 && /^(Invalid|Expired)ProviderToken$/.test(reasonOf(res.body))) {
      const fresh = await providerToken("apns", () => mintJwt(env, now), now, jwt, MIN_REFRESH_MS, env.APNS_KEY_ID!.trim());
      if (fresh !== jwt) {
        jwt = fresh;
        res = await attempt(host, jwt);
      }
    }
    if ("status" in res && res.status === 400 && reasonOf(res.body) === "BadDeviceToken") {
      // A token belongs to one host: try the other, and keep the one that takes it.
      host = host === "production" ? "sandbox" : "production";
      res = await attempt(host, jwt);
      if ("status" in res && res.status === 400 && reasonOf(res.body) === "BadDeviceToken") return { kind: "token_fault", reason: "bad_device_token" };
    }
    if ("error" in res) return { kind: "retry", reason: res.error };
    const reason = reasonOf(res.body);
    if (res.status === 200) return { kind: "ok", apnsHost: host };
    if (res.status === 410 || reason === "Unregistered") return { kind: "dead" };
    if ((res.status === 403 && /^(Invalid|Expired)ProviderToken$|^MissingProviderToken$/.test(reason)) || reason === "TooManyProviderTokenUpdates") return { kind: "auth", reason: reason || "auth" };
    if (res.status === 400 && reason === "DeviceTokenNotForTopic") return { kind: "token_fault", reason: "wrong_topic" };
    if (res.status === 429 || res.status >= 500) return { kind: "retry", reason: String(res.status) };
    return { kind: "fail", reason: `${res.status}${reason ? ` ${reason}` : ""}` };
  } catch (e) {
    // Minting or reading the cached token failed: ours, not the provider's.
    return { kind: "auth", reason: e instanceof Error ? e.name : "token" };
  }
}
