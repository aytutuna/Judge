/**
 * The FCM HTTP v1 sender: a service-account JWT (RS256) is exchanged for an
 * access token, kept in push_state like Apple's, and each push is one POST.
 * `fetch` is injectable, so tests never reach Google. Server only.
 */

import { fcmMessage, type PushMessage } from "./payload";
import type { PushDevice, SendResult } from "./result";
import { providerToken, signJwt } from "./token";

type Env = Record<string, string | undefined>;

const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const TIMEOUT_MS = 5000;

const limit = (outer?: AbortSignal) => (outer ? AbortSignal.any([outer, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS));

type Account = { project_id: string; client_email: string; private_key: string; token_uri?: string };

function account(env: Env): Account | null {
  const raw = env.FCM_SERVICE_ACCOUNT?.trim();
  if (!raw) return null;
  try {
    const a = JSON.parse(raw) as Partial<Account>;
    return a.project_id && a.client_email && a.private_key ? (a as Account) : null;
  } catch {
    return null;
  }
}

export const fcmConfigured = (env: Env = process.env): boolean => account(env) !== null;

export type FcmDeps = { fetch?: typeof fetch; env?: Env; now?: Date; signal?: AbortSignal };

class Exchange extends Error {
  constructor(readonly transient: boolean) {
    super("token exchange failed");
  }
}

async function mintAccessToken(a: Account, doFetch: typeof fetch, now: Date, outer?: AbortSignal): Promise<string> {
  const uri = a.token_uri ?? DEFAULT_TOKEN_URI;
  const iat = Math.floor(now.getTime() / 1000);
  const assertion = await signJwt("RS256", a.private_key, {}, { iss: a.client_email, scope: SCOPE, aud: uri, iat, exp: iat + 3600 });
  let res: Response;
  try {
    res = await doFetch(uri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: limit(outer),
    });
  } catch {
    throw new Exchange(true);
  }
  if (!res.ok) throw new Exchange(res.status === 429 || res.status >= 500);
  const token = ((await res.json().catch(() => null)) as { access_token?: unknown } | null)?.access_token;
  if (typeof token !== "string" || token === "") throw new Exchange(false);
  return token;
}

type FcmError = { error?: { status?: string; details?: { errorCode?: string; fieldViolations?: { field?: string }[] }[] } };

async function readError(res: Response): Promise<{ code: string; fields: string[] }> {
  const body = (await res.json().catch(() => null)) as FcmError | null;
  const details = body?.error?.details ?? [];
  const code = details.find((d) => d.errorCode)?.errorCode ?? body?.error?.status ?? "";
  const fields = details.flatMap((d) => (d.fieldViolations ?? []).map((v) => v.field ?? ""));
  return { code, fields };
}

/** One push to one device. Never throws. */
export async function sendFcm(device: PushDevice, m: PushMessage, deps: FcmDeps = {}): Promise<SendResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? new Date();
  const doFetch = deps.fetch ?? fetch;
  const a = account(env);
  if (!a) return { kind: "fail", reason: "fcm_unconfigured" };
  const post = async (access: string): Promise<Response | null> => {
    if (deps.signal?.aborted) return null;
    try {
      return await doFetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.project_id)}/messages:send`, {
        method: "POST",
        headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
        body: JSON.stringify(fcmMessage(m, device.token)),
        signal: limit(deps.signal),
      });
    } catch {
      return null;
    }
  };

  let access: string;
  try {
    access = await providerToken("fcm", () => mintAccessToken(a, doFetch, now, deps.signal), now);
  } catch (e) {
    return e instanceof Exchange && e.transient ? { kind: "retry", reason: "token_exchange" } : { kind: "auth", reason: "token_exchange" };
  }
  let res = await post(access);
  if (res?.status === 401) {
    try {
      access = await providerToken("fcm", () => mintAccessToken(a, doFetch, now, deps.signal), now, access);
    } catch (e) {
      return e instanceof Exchange && e.transient ? { kind: "retry", reason: "token_exchange" } : { kind: "auth", reason: "token_exchange" };
    }
    res = await post(access);
    if (res?.status === 401) return { kind: "auth", reason: "401" };
  }
  if (!res) return { kind: "retry", reason: "connection" };
  if (res.ok) return { kind: "ok" };
  if (res.status === 429 || res.status >= 500) return { kind: "retry", reason: String(res.status) };
  const { code, fields } = await readError(res);
  if (code === "UNREGISTERED" || code === "SENDER_ID_MISMATCH") return { kind: "dead" };
  if (code === "INVALID_ARGUMENT") {
    // Only an error that points at the token says the token is bad; any other field is our request.
    return fields.includes("message.token") ? { kind: "token_fault", reason: "invalid_token" } : { kind: "fail", reason: "invalid_argument", alert: true };
  }
  // Without a token-specific errorCode these name our side: the service account lacks the FCM role
  // (403) or the project id in the URL is wrong (404; a dead token comes as UNREGISTERED).
  if (code === "PERMISSION_DENIED" || code === "NOT_FOUND") return { kind: "auth", reason: code.toLowerCase() };
  return { kind: "fail", reason: `${res.status}${code ? ` ${code}` : ""}` };
}
