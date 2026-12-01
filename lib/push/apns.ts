/**
 * The APNs sender: token auth (ES256 key from the environment), one HTTP/2
 * request per push through a transport the caller can swap: Node keeps an
 * HTTP/2 session (apns-h2.ts), Workers use fetch, and tests never reach Apple.
 * Server only.
 */

import type { PushMessage } from "./payload";
import { apnsBody } from "./payload";
import type { PushDevice, SendResult } from "./result";
import { workerEnv } from "../worker-env";
import { MIN_REFRESH_MS, providerToken, signJwt } from "./token";

type Env = Record<string, string | undefined>;

export const APNS_HOSTS = { production: "api.push.apple.com", sandbox: "api.sandbox.push.apple.com" } as const;
export const SEND_TIMEOUT_MS = 5000;

export type ApnsRequest = { host: string; path: string; headers: Record<string, string>; body: string; timeoutMs: number; signal?: AbortSignal };
export type ApnsResponse = { status: number; apnsId?: string; body: string };

/** Resolves with any HTTP answer; rejects on a connection error or a timeout. */
export type ApnsTransport = { request(r: ApnsRequest): Promise<ApnsResponse> };

export function apnsConfigured(env: Env = process.env): boolean {
  return Boolean(env.APNS_KEY_ID?.trim() && env.APNS_PRIVATE_KEY?.trim() && env.APPLE_TEAM_ID?.trim() && env.APPLE_APP_BUNDLE_ID?.trim());
}

export class TimedOut extends Error {}

/** Workers speak HTTP/2 to Apple through fetch, which keeps its own connections. */
export const fetchTransport: ApnsTransport = {
  async request(r) {
    const cut = new AbortController();
    const timer = setTimeout(() => cut.abort(new TimedOut("timeout")), r.timeoutMs);
    const onAbort = () => cut.abort(new TimedOut("aborted"));
    if (r.signal?.aborted) onAbort();
    r.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await fetch(`https://${r.host}${r.path}`, { method: "POST", headers: r.headers, body: r.body, signal: cut.signal });
      return { status: res.status, apnsId: res.headers.get("apns-id") ?? undefined, body: await res.text() };
    } catch (e) {
      throw cut.signal.aborted && cut.signal.reason instanceof TimedOut ? cut.signal.reason : e;
    } finally {
      clearTimeout(timer);
      r.signal?.removeEventListener("abort", onAbort);
    }
  },
};

let shared: ApnsTransport | undefined;
/** The Node HTTP/2 transport is loaded on first use, so Workers never load node:http2. */
const nodeTransport: ApnsTransport = {
  async request(r) {
    shared ??= (await import("./apns-h2")).createH2Transport();
    return shared.request(r);
  },
};
export const defaultApnsTransport = (): ApnsTransport => (workerEnv() ? fetchTransport : nodeTransport);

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
