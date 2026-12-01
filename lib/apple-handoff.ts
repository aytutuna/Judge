/**
 * Sign in with Apple for the Android app, through the website's web flow in a
 * Custom Tab (routes under /api/v1/auth/apple/android). The app makes a random
 * verifier and sends its S256 challenge; once Apple's web sign-in has landed,
 * the server trades the browser session for a one-time code bound to that
 * challenge and sends the browser to the app's return link. Only the app that
 * holds the verifier can trade the code for a bearer session. Server only.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { configuredOrigin, derivedSecret } from "./auth";
import { getDb, schemaManaged } from "./db";

const CODE_TTL_MS = 2 * 60 * 1000;

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9_-]{43,128}$/;
const CODE = /^[A-Za-z0-9_-]{43}$/;

export const isChallenge = (v: unknown): v is string => typeof v === "string" && CHALLENGE.test(v);
export const isVerifier = (v: unknown): v is string => typeof v === "string" && VERIFIER.test(v);
export const isHandoffCode = (v: unknown): v is string => typeof v === "string" && CODE.test(v);

export const challengeOf = (verifier: string): string =>
  createHash("sha256").update(verifier).digest("base64url");

const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");

// Better Auth's state lives 10 minutes from the moment the start step makes it,
// a little after the mark; the extra minutes keep the mark good for a callback
// that arrives right at the state's limit.
const MARK_TTL_MS = 15 * 60 * 1000;

const markMac = (challenge: string, at: string): string | null => {
  const key = derivedSecret("apple-handoff");
  return key && createHmac("sha256", key).update(`${challenge}.${at}`).digest("base64url");
};

/** What the start step leaves in the browser: the start time, the challenge and
 * a MAC of both, so only a browser that started for this challenge can
 * finish for it, and the done step can tell which session is newer than the
 * start. Null when accounts are not configured. */
export function startMark(challenge: string, now = Date.now()): string | null {
  const mac = markMac(challenge, String(now));
  return mac && `${now}.${challenge}.${mac}`;
}

/** When the start step ran, if [mark] is its mark for this challenge and still fresh. */
export function markStartedAt(challenge: string, mark: string | undefined, now = Date.now()): number | null {
  const parts = mark?.split(".");
  if (!parts || parts.length !== 3 || parts[1] !== challenge) return null;
  const [at, , sig] = parts;
  if (!/^[0-9]{1,15}$/.test(at)) return null;
  const want = markMac(challenge, at);
  if (!want) return null;
  const x = Buffer.from(want);
  const y = Buffer.from(sig);
  if (x.length !== y.length || !timingSafeEqual(x, y)) return null;
  const started = Number(at);
  return started <= now + 5000 && now - started <= MARK_TTL_MS ? started : null;
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS apple_handoffs (
  code_hash  TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  challenge  TEXT NOT NULL,
  expires_at INTEGER NOT NULL
)`;

const g = globalThis as unknown as { __verdictAppleHandoffReady?: Promise<unknown> };

async function table() {
  const db = await getDb();
  if (schemaManaged()) return db;
  g.__verdictAppleHandoffReady ??= db.execute(SCHEMA).catch((e: unknown) => {
    g.__verdictAppleHandoffReady = undefined;
    throw e;
  });
  await g.__verdictAppleHandoffReady;
  return db;
}

/** A fresh single-use code for this account and challenge. Only its hash is stored. */
export async function createHandoff(userId: string, challenge: string, now = Date.now()): Promise<string> {
  const db = await table();
  const code = randomBytes(32).toString("base64url");
  await db.execute({ sql: "DELETE FROM apple_handoffs WHERE expires_at < ?", args: [now] });
  await db.execute({
    sql: "INSERT INTO apple_handoffs (code_hash, user_id, challenge, expires_at) VALUES (?, ?, ?, ?)",
    args: [hashCode(code), userId, challenge, now + CODE_TTL_MS],
  });
  return code;
}

/** The account the code was made for when it is live and the verifier fits its
 * challenge. The code is used up by any attempt, right or wrong. */
export async function consumeHandoff(code: string, verifier: string, now = Date.now()): Promise<string | null> {
  const db = await table();
  const rs = await db.execute({
    sql: "DELETE FROM apple_handoffs WHERE code_hash = ? RETURNING user_id, challenge, expires_at",
    args: [hashCode(code)],
  });
  const row = rs.rows[0];
  if (!row || Number(row.expires_at) < now) return null;
  const want = Buffer.from(String(row.challenge));
  const got = Buffer.from(challengeOf(verifier));
  return want.length === got.length && timingSafeEqual(want, got) ? String(row.user_id) : null;
}

const ROUTE_BASE = "/api/v1/auth/apple/android";
export const DONE_PATH = `${ROUTE_BASE}/done`;
/** The https link the app claims (App Link). A browser that lands here means
 * the app did not take it. */
export const RETURN_PATH = `${ROUTE_BASE}/return`;

export type ReturnError = "cancelled" | "rate_limited" | "unavailable" | "failed";

/** Where the browser goes at the end: the app's link, with a code or one of a few fixed error words. */
export function returnUrl(origin: string, result: { code: string } | { error: ReturnError }): string {
  const url = new URL(RETURN_PATH, origin);
  if ("code" in result) url.searchParams.set("code", result.code);
  else url.searchParams.set("error", result.error);
  return url.toString();
}

const MARK_COOKIE = "verdict.apple_handoff";
// Wide enough to reach Better Auth's callback under /api/auth as well, so the
// sign-in that callback opens can be told apart (isHandoffCallback).
const MARK_PATH = "/api";

export function markCookieName(secure: boolean): string {
  return secure ? `__Secure-${MARK_COOKIE}` : MARK_COOKIE;
}

/** Set-Cookie for the start mark (value null clears it). */
export function markCookie(value: string | null, secure: boolean): string {
  const parts = [`${markCookieName(secure)}=${value ?? ""}`, `Path=${MARK_PATH}`, "HttpOnly", "SameSite=Lax"];
  parts.push(value === null ? "Max-Age=0" : `Max-Age=${MARK_TTL_MS / 1000}`);
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function readMark(req: Request, secure: boolean): string | undefined {
  const name = markCookieName(secure);
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/** True for the request Better Auth's Apple callback runs in when it carries a
 * valid, fresh start mark of this flow (the cookie name for this deployment only). */
export function isHandoffCallback(headers: Headers | undefined, path: string | undefined, now = Date.now()): boolean {
  if (!headers || path !== "/callback/apple") return false;
  const origin = configuredOrigin(process.env);
  const name = markCookieName(!!origin?.startsWith("https:"));
  for (const part of (headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      const mark = part.slice(i + 1).trim();
      return markStartedAt(mark.split(".")[1] ?? "", mark, now) !== null;
    }
  }
  return false;
}
