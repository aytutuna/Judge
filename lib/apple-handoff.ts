/**
 * Sign in with Apple for the Android app, through the website's web flow in a
 * Custom Tab (routes under /api/v1/auth/apple/android). The app makes a random
 * verifier and sends its S256 challenge; once Apple's web sign-in has landed,
 * the server trades the browser session for a one-time code bound to that
 * challenge and sends the browser to the app's return link. Only the app that
 * holds the verifier can trade the code for a bearer session. Server only.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { derivedSecret } from "./auth";
import { getDb } from "./db";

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

/** What the start step leaves in the browser, so only a browser that started
 * for this challenge can finish for it. Null when accounts are not configured. */
export function startMark(challenge: string): string | null {
  const key = derivedSecret("apple-handoff");
  return key && createHmac("sha256", key).update(challenge).digest("base64url");
}

export function markMatches(challenge: string, mark: string | undefined): boolean {
  const want = startMark(challenge);
  if (!want || !mark) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(mark);
  return a.length === b.length && timingSafeEqual(a, b);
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

export function markCookieName(secure: boolean): string {
  return secure ? `__Secure-${MARK_COOKIE}` : MARK_COOKIE;
}

/** Set-Cookie for the start mark (value null clears it). Only the done step reads it. */
export function markCookie(value: string | null, secure: boolean): string {
  const parts = [`${markCookieName(secure)}=${value ?? ""}`, `Path=${DONE_PATH}`, "HttpOnly", "SameSite=Lax"];
  parts.push(value === null ? "Max-Age=0" : "Max-Age=600");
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
