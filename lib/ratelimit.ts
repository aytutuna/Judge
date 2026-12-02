/**
 * Abuse and cost limits, checked before any model call: per account and per
 * IP sliding windows, and the site-wide premium cap (PREMIUM_DAILY_CAP).
 *
 * Backed by a Durable Object per subject on Workers (cloudflare/rate-limiter.ts),
 * by Upstash Redis when UPSTASH_REDIS_REST_URL/TOKEN are set, so the limits
 * hold across every serverless instance. Without any of them an in-memory
 * store is used, per process only.
 *
 * Fails closed: if Redis errors or is slow, the request is refused as
 * "unavailable" rather than let through unmetered.
 */

import { createHmac, randomBytes } from "node:crypto";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { analyticsDb } from "./analytics/db";
import { isDeviceId } from "./analytics/validate";
import { rateLimitSubject } from "./client-ip";
import { signal } from "./signals";
import { placed, workerEnv } from "./worker-env";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Per Redis HTTP attempt, and for the whole check. Keeps a sick Redis from
 * stalling the request; the verdict is refused instead. */
const REDIS_ATTEMPT_TIMEOUT_MS = 1_500;
const REDIS_TOTAL_TIMEOUT_MS = 3_000;

export type LimitDecision =
  | { ok: true }
  | { ok: false; code: "rate_limited" | "daily_cap" | "free_device"; retryAfterSec: number }
  | { ok: false; code: "unavailable"; error: string };

export function redisConfigured(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

function retryAfterSec(resetAtMs: number, now: number): number {
  return Math.max(1, Math.ceil((resetAtMs - now) / 1000));
}

/**
 * Store key for one visitor: a keyed hash (HMAC-SHA256) of the rate-limit
 * subject (the IPv4 address or the IPv6 /64). A plain hash of an IPv4 address
 * can be reversed by trying all 2^32 of them, so the key needs a server-only
 * secret: RATE_LIMIT_SALT, else the Upstash token (already secret, and only
 * present when keys leave the process). Changing the secret just restarts
 * every visitor's windows.
 */
export function visitorKey(ip: string, env: Record<string, string | undefined> = process.env): string {
  const secret = env.RATE_LIMIT_SALT || env.UPSTASH_REDIS_REST_TOKEN || "";
  return createHmac("sha256", secret).update(rateLimitSubject(ip)).digest("hex").slice(0, 32);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`rate limit check exceeded ${ms}ms`)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/** A refusal for going over the limit also goes to the log, for the watcher. */
function noteLimited(bucket: string, decision: LimitDecision): LimitDecision {
  if (!decision.ok && decision.code === "rate_limited") signal("rate_limited", `bucket=${bucket}`);
  return decision;
}

/** New translations per visitor IP per 10 minutes. Separate from the verdict
 * limits: one translation is a single cheap call and each (verdict,
 * language) pair is translated at most once, ever. */
export const TRANSLATE_LIMIT = 30;
export const TRANSLATE_WINDOW_MS = 10 * MINUTE_MS;

/** Single sliding window per visitor, in memory. Checks before recording,
 * so a refused request costs nothing. */
export class WindowLimiter {
  private visits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  check(visitor: string, now = Date.now()): LimitDecision {
    const recent = (this.visits.get(visitor) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length >= this.limit) {
      return {
        ok: false,
        code: "rate_limited",
        retryAfterSec: retryAfterSec(recent[0] + this.windowMs, now),
      };
    }
    recent.push(now);
    this.visits.set(visitor, recent);
    if (this.visits.size > 10_000) {
      for (const [key, times] of this.visits) {
        if (!times.some((t) => t > now - this.windowMs)) this.visits.delete(key);
      }
    }
    return { ok: true };
  }
}

/** The Durable Object limiter on Workers: every window of the bucket for one
 * subject is checked and recorded in one call, so the limit holds across
 * isolates. Fails closed like the Redis path. */
async function checkDurable(
  namespace: NonNullable<ReturnType<typeof workerEnv>>["RATE_LIMITER"],
  name: string,
  windows: readonly { limit: number; windowMs: number }[],
): Promise<LimitDecision> {
  try {
    const placedIn = placed(namespace);
    const stub = placedIn.get(placedIn.idFromName(name));
    const answer = await withTimeout(stub.check(windows.map(({ limit, windowMs }) => ({ limit, windowMs }))), REDIS_TOTAL_TIMEOUT_MS);
    if (answer.ok) return { ok: true };
    return { ok: false, code: "rate_limited", retryAfterSec: retryAfterSec(answer.resetAtMs, Date.now()) };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[ratelimit] limiter check failed, refusing request:", error);
    return { ok: false, code: "unavailable", error };
  }
}

const globalForTranslateLimits = globalThis as unknown as {
  __verdictTranslateLimiter?: WindowLimiter;
  __verdictTranslateRedis?: Ratelimit;
};

/**
 * Counts one NEW translation for this IP, or says why it is refused. Redis
 * when configured (shared across instances), else memory. The memory window
 * is not persisted across restarts: a restart can at most grant one fresh
 * window of cheap, once-per-pair calls. Fails closed like the verdict limits.
 */
export async function checkTranslateLimits(ip: string): Promise<LimitDecision> {
  const visitor = visitorKey(ip);
  const durable = workerEnv()?.RATE_LIMITER;
  if (durable) {
    return noteLimited(
      "translate",
      await checkDurable(durable, `translate|${visitor}`, [{ limit: TRANSLATE_LIMIT, windowMs: TRANSLATE_WINDOW_MS }]),
    );
  }
  if (!redisConfigured()) {
    globalForTranslateLimits.__verdictTranslateLimiter ??= new WindowLimiter(
      TRANSLATE_LIMIT,
      TRANSLATE_WINDOW_MS,
    );
    return noteLimited("translate", globalForTranslateLimits.__verdictTranslateLimiter.check(visitor));
  }
  try {
    globalForTranslateLimits.__verdictTranslateRedis ??= new Ratelimit({
      redis: new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL,
        token: process.env.UPSTASH_REDIS_REST_TOKEN,
        retry: { retries: 1, backoff: () => 100 },
        signal: () => AbortSignal.timeout(REDIS_ATTEMPT_TIMEOUT_MS),
      }),
      timeout: 0,
      analytics: false,
      prefix: "verdict:tr10m",
      limiter: Ratelimit.slidingWindow(TRANSLATE_LIMIT, "10 m"),
    });
    const limiter = globalForTranslateLimits.__verdictTranslateRedis;
    const res = await withTimeout(limiter.limit(visitor), REDIS_TOTAL_TIMEOUT_MS);
    if (res.reason === "timeout") throw new Error("rate limit check timed out");
    if (!res.success) {
      return noteLimited("translate", {
        ok: false,
        code: "rate_limited",
        retryAfterSec: retryAfterSec(res.reset, Date.now()),
      });
    }
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[ratelimit] Redis translate check failed, refusing request:", error);
    return { ok: false, code: "unavailable", error };
  }
}

// --- Per-user limits (premium) --------------------------------------------------

/** Per-account buckets for signed-in features. Premium verdicts: 10 per 10
 * minutes and 60 per 24 hours; clarifying questions: 20 per 10 minutes and
 * 100 per 24 hours (they spend no credit, so the daily window is what bounds
 * their cost per account). An account that never had anything but its
 * welcome credit gets the welcome_ buckets instead: it may keep that credit
 * unspent forever, and every sign-up has one. */
export type UserBucket =
  | "premium_verdict"
  | "clarify"
  | "welcome_clarify"
  | "case_create"
  | "evidence"
  | "welcome_evidence"
  | "case_evidence"
  | "case_typing"
  | "case_live"
  | "verdict_owner"
  | "history_list"
  | "apple_code"
  | "password_signin"
  | "code_send"
  | "code_send_any"
  | "code_send_ip"
  | "code_attempt_review"
  | "code_attempt"
  | "code_attempt_any"
  | "signin_lookup"
  | "signin_lookup_any"
  | "password_set"
  | "account_delete"
  | "purchase_sync"
  | "checkout"
  | "events"
  | "data_export"
  | "parent_request"
  | "parent_address"
  | "friend_read"
  | "friend_search"
  | "friend_username"
  | "friend_profile"
  | "friend_display_name"
  | "friend_code"
  | "friend_code_redeem"
  | "friend_request"
  | "friend_send"
  | "push_device"
  | "push_settings"
  | "push_seen";

type UserWindow = { limit: number; windowMs: number; redisWindow: `${number} ${"m" | "h" | "d"}`; prefix: string };

export const USER_LIMITS: Record<UserBucket, readonly UserWindow[]> = {
  premium_verdict: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:pv10m" },
    { limit: 60, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:pvday" },
  ],
  clarify: [
    { limit: 20, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:cl10m" },
    { limit: 100, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:clday" },
  ],
  welcome_clarify: [{ limit: 5, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:wclday" }],
  case_create: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:cc10m" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:ccday" },
  ],
  evidence: [
    { limit: 30, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:ev10m" },
    { limit: 150, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:evday" },
  ],
  welcome_evidence: [{ limit: 5, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:wevday" }],
  /** Keyed "case:<id>:b": respondent uploads per case. */
  case_evidence: [{ limit: 12, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:c:evday" }],
  /** Keyed "case:<id>:<party>": the typing heartbeat, one every 3 seconds at most. */
  case_typing: [{ limit: 30, windowMs: MINUTE_MS, redisWindow: "1 m", prefix: "verdict:c:ty1m" }],
  /** The owner's live states of the cases still waiting, polled while the menu is open. */
  case_live: [
    { limit: 300, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:lv10m" },
    { limit: 3000, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:lvday" },
  ],
  /** A writer reading or changing their own verdicts and case sides (session). */
  verdict_owner: [
    { limit: 60, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:vo10m" },
    { limit: 300, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:voday" },
  ],
  /** The Verdicts list (GET /api/v1/me/history), refreshed while rows are being judged. */
  history_list: [
    { limit: 120, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:hl10m" },
    { limit: 1500, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:hlday" },
  ],
  /** The app sending an Apple authorization code (one Apple round trip each). */
  apple_code: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:ac10m" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:acday" },
  ],
  /** Password sign-ins, keyed by a hash of the address (known or not). */
  password_signin: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:ps10m" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:psday" },
  ],
  /** Sign-in code emails, keyed canonical address and visitor IP. */
  code_send: [{ limit: 5, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:cs1h" }],
  /** Sign-in code emails per canonical address from anywhere: a looser
   * ceiling, since a tight one by address alone would lock the owner out. */
  code_send_any: [{ limit: 10, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:csaday" }],
  /** Sign-in code requests per visitor IP across all addresses, so one IP
   * cannot use up the site-wide hourly cap. */
  code_send_ip: [
    { limit: 10, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:csip1h" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:csipday" },
  ],
  /** Guesses at the review account's fixed code from anywhere (key "review"). */
  code_attempt_review: [{ limit: 300, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:car1h" }],
  /** Sign-in code guesses, keyed canonical address and visitor IP. A resend
   * issues a new code and resets the per-code count, so this is the cap that
   * survives it. */
  code_attempt: [{ limit: 10, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:ca1h" }],
  /** Sign-in code guesses per canonical address from anywhere. */
  code_attempt_any: [{ limit: 30, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:caa1h" }],
  /** Which sign-in an address takes (POST /api/v1/auth/lookup), keyed canonical address and visitor IP. */
  signin_lookup: [{ limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:sl10m" }],
  /** Sign-in lookups per canonical address from anywhere: a looser ceiling, like code_send_any. */
  signin_lookup_any: [{ limit: 30, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:sla1h" }],
  /** Setting or changing the password (POST /api/v1/me/password). */
  password_set: [
    { limit: 5, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:pw10m" },
    { limit: 20, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:pwday" },
  ],
  /** Account deletion attempts (DELETE /api/v1/me); a password guess counts. */
  account_delete: [
    { limit: 5, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:ad10m" },
    { limit: 10, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:adday" },
  ],
  /** Restore (POST /api/v1/me/purchases/sync): one RevenueCat call each. */
  purchase_sync: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:psy10m" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:psyday" },
  ],
  /** Checkout and portal sessions (POST /api/v1/billing/*): one Stripe call each. */
  checkout: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:co10m" },
    { limit: 40, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:coday" },
  ],
  /** Usage event batches (POST /api/v1/events). */
  events: [{ limit: 300, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:evt1h" }],
  /** The data download (GET /api/v1/me/export): it reads everything the account has. */
  data_export: [
    { limit: 3, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:dx1h" },
    { limit: 10, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:dxday" },
  ],
  /** Mails to a parent (set, change, resend) per account. */
  parent_request: [
    { limit: 4, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:pr1h" },
    { limit: 10, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:prday" },
  ],
  /** Requests to one parent address, keyed by its keyed hash: the same address cannot be mailed more than 5 times a day by anyone. */
  parent_address: [{ limit: 5, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:paday" }],
  /** Friends reads (GET /api/v1/friends). */
  friend_read: [
    { limit: 120, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:fr10m" },
    { limit: 1500, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:frday" },
  ],
  /** Exact username search. */
  friend_search: [
    { limit: 30, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:fs10m" },
    { limit: 300, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:fsday" },
  ],
  /** The username availability check. */
  friend_username: [
    { limit: 30, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:fu10m" },
    { limit: 100, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:fuday" },
  ],
  /** Choosing, changing or leaving a Friends profile. */
  friend_profile: [{ limit: 10, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:fp1h" }],
  /** Changing the display name. */
  friend_display_name: [{ limit: 5, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:fdnday" }],
  /** Making and revoking a friend code. */
  friend_code: [{ limit: 10, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:fc1h" }],
  /** Looking up or redeeming someone else's friend code. */
  friend_code_redeem: [
    { limit: 10, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:fcr1h" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:fcrday" },
  ],
  /** Sending friend requests. */
  friend_request: [
    { limit: 5, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:fq1h" },
    { limit: 20, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:fqday" },
  ],
  /** Sending a case to a friend. */
  friend_send: [
    { limit: 10, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:fsd1h" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:fsdday" },
  ],
  /** Registering and removing a push device. */
  push_device: [
    { limit: 20, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:pd10m" },
    { limit: 100, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:u:pdday" },
  ],
  /** Reading and changing the notification switches. */
  push_settings: [{ limit: 30, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:ps10m" }],
  /** The app opened or came to the front: resets the badge count. */
  push_seen: [{ limit: 60, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:u:pn10m" }],
};

/** Per-IP buckets for the no-account endpoints (keyed by visitorKey):
 * respondents, signed-out writers using their owner token or claim, and
 * polls of verdicts still judging (a poll every 2 to 5 s for a few minutes
 * is about 100; the windows leave room for several verdicts and a shared
 * address). */
export type IpBucket =
  | "respond_submit"
  | "respond_open"
  | "respond_evidence"
  | "verdict_owner"
  | "verdict_poll"
  | "revenuecat_webhook"
  | "stripe_webhook"
  | "signin_lookup"
  | "events"
  | "parent_request"
  | "parent_link"
  | "parent_decide"
  | "apple_web_start"
  | "apple_web_exchange"
  | "friend_search_ip"
  | "friend_code_ip"
  | "friend_preview_ip"
  | "friend_request_ip";

export const IP_LIMITS: Record<IpBucket, readonly UserWindow[]> = {
  respond_submit: [
    { limit: 5, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:rs10m" },
    { limit: 20, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:rsday" },
  ],
  respond_open: [
    { limit: 20, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:ro10m" },
    { limit: 100, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:roday" },
  ],
  respond_evidence: [
    { limit: 15, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:re10m" },
    { limit: 60, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:reday" },
  ],
  verdict_owner: [
    { limit: 60, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:vo10m" },
    { limit: 300, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:voday" },
  ],
  verdict_poll: [
    { limit: 600, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:vp10m" },
    { limit: 5000, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:vpday" },
  ],
  /** RevenueCat's servers posting purchase events (counted after the secret checks out). */
  revenuecat_webhook: [{ limit: 600, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:rc10m" }],
  /** Stripe's servers posting events (counted after the signature checks out). */
  stripe_webhook: [{ limit: 600, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:st10m" }],
  /** Sign-in lookups from one address, whichever emails it tries. */
  signin_lookup: [
    { limit: 30, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:sl10m" },
    { limit: 200, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:slday" },
  ],
  /** Signed-out usage event batches. */
  events: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:evt10m" },
    { limit: 60, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:ip:evt1h" },
  ],
  /** Parent mails from one address, whichever accounts ask. */
  parent_request: [
    { limit: 10, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:ip:pr1h" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:prday" },
  ],
  /** Opening a parent link (the approve and withdraw pages). */
  parent_link: [
    { limit: 30, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:pl10m" },
    { limit: 150, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:plday" },
  ],
  /** Approving, declining or withdrawing through a parent link. */
  parent_decide: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:pd10m" },
    { limit: 30, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:pdday" },
  ],
  /** The Android app opening Apple's web sign-in. */
  apple_web_start: [
    { limit: 10, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:aws10m" },
    { limit: 60, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:awsday" },
  ],
  /** The Android app trading its hand-off code for a session. */
  apple_web_exchange: [
    { limit: 20, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:awx10m" },
    { limit: 100, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:awxday" },
  ],
  /** Username searches from one address, whichever accounts ask (a looser ceiling for shared networks). */
  friend_search_ip: [
    { limit: 90, windowMs: 10 * MINUTE_MS, redisWindow: "10 m", prefix: "verdict:ip:fs10m" },
    { limit: 900, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:fsday" },
  ],
  /** Friend code lookups and redeems from one address. */
  friend_code_ip: [
    { limit: 30, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:ip:fc1h" },
    { limit: 90, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:fcday" },
  ],
  /** Who a friend link belongs to, asked by people who are not signed in. */
  friend_preview_ip: [
    { limit: 30, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:ip:fp1h" },
    { limit: 90, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:fpday" },
  ],
  /** Friend requests from one address, whichever accounts send them. */
  friend_request_ip: [
    { limit: 15, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:ip:fq1h" },
    { limit: 60, windowMs: DAY_MS, redisWindow: "1 d", prefix: "verdict:ip:fqday" },
  ],
};

/** Several sliding windows per key, in memory. Checks every window before
 * recording, so a refused request costs no quota. */
export class MultiWindowLimiter {
  private hits = new Map<string, number[]>();
  private readonly longest: number;

  constructor(private readonly windows: readonly { limit: number; windowMs: number }[]) {
    this.longest = Math.max(...windows.map((w) => w.windowMs));
  }

  check(key: string, now = Date.now()): LimitDecision {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.longest);
    for (const { limit, windowMs } of this.windows) {
      const inWindow = recent.filter((t) => t > now - windowMs);
      if (inWindow.length >= limit) {
        return {
          ok: false,
          code: "rate_limited",
          retryAfterSec: retryAfterSec(inWindow[inWindow.length - limit] + windowMs, now),
        };
      }
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) {
      for (const [k, times] of this.hits) {
        if (!times.some((t) => t > now - this.longest)) this.hits.delete(k);
      }
    }
    return { ok: true };
  }
}

const globalForUserLimits = globalThis as unknown as {
  __verdictUserLimiters?: Partial<Record<string, MultiWindowLimiter>>;
  __verdictUserRedis?: Partial<Record<string, Ratelimit[]>>;
};

function windowRedisLimiters(cacheKey: string, windows: readonly UserWindow[]): Ratelimit[] {
  const cache = (globalForUserLimits.__verdictUserRedis ??= {});
  const cached = cache[cacheKey];
  if (cached) return cached;
  const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
    retry: { retries: 1, backoff: () => 100 },
    signal: () => AbortSignal.timeout(REDIS_ATTEMPT_TIMEOUT_MS),
  });
  const limiters = windows.map(
    (w) =>
      new Ratelimit({
        redis,
        timeout: 0,
        analytics: false,
        prefix: w.prefix,
        limiter: Ratelimit.slidingWindow(w.limit, w.redisWindow),
      }),
  );
  cache[cacheKey] = limiters;
  return limiters;
}

/** Counts one use for `subject` against `windows`. Redis when configured
 * (shared across instances), else one in-memory limiter per cacheKey. Fails
 * closed like the IP limits. */
async function checkWindows(
  cacheKey: string,
  subject: string,
  windows: readonly UserWindow[],
): Promise<LimitDecision> {
  const durable = workerEnv()?.RATE_LIMITER;
  if (durable) return checkDurable(durable, `${cacheKey}|${subject}`, windows);
  if (!redisConfigured()) {
    const limiters = (globalForUserLimits.__verdictUserLimiters ??= {});
    const limiter = (limiters[cacheKey] ??= new MultiWindowLimiter(windows));
    return limiter.check(subject);
  }
  try {
    const work = async (): Promise<LimitDecision> => {
      for (const limiter of windowRedisLimiters(cacheKey, windows)) {
        const res = await limiter.limit(subject);
        if (res.reason === "timeout") throw new Error("rate limit check timed out");
        if (!res.success) {
          return { ok: false, code: "rate_limited", retryAfterSec: retryAfterSec(res.reset, Date.now()) };
        }
      }
      return { ok: true };
    };
    return await withTimeout(work(), REDIS_TOTAL_TIMEOUT_MS);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[ratelimit] Redis user check failed, refusing request:", error);
    return { ok: false, code: "unavailable", error };
  }
}

/** Counts one use of `bucket` for this account, or says why it is refused. */
export async function checkUserLimits(userId: string, bucket: UserBucket): Promise<LimitDecision> {
  return noteLimited(`u:${bucket}`, await checkWindows(`u:${bucket}`, userId, USER_LIMITS[bucket]));
}

/** Counts one use of `bucket` for this visitor IP (keyed hash), or says why
 * it is refused. Same stores and fail-closed behavior as checkUserLimits. */
export async function checkIpLimits(ip: string, bucket: IpBucket): Promise<LimitDecision> {
  return noteLimited(`ip:${bucket}`, await checkWindows(`ip:${bucket}`, visitorKey(ip), IP_LIMITS[bucket]));
}

const DEFAULT_CODE_EMAILS_PER_HOUR = 100;

/** Sign-in code emails the site may send an hour, from CODE_EMAILS_PER_HOUR
 * (0 stops them). Counted across all addresses; Redis when configured, so it
 * holds across instances. */
export async function checkCodeEmailCap(env: Record<string, string | undefined> = process.env): Promise<LimitDecision> {
  const limit = dailyCap(env.CODE_EMAILS_PER_HOUR, DEFAULT_CODE_EMAILS_PER_HOUR);
  const full: LimitDecision = { ok: false, code: "rate_limited", retryAfterSec: 60 * 60 };
  if (limit === 0) return full;
  return checkWindows(`u:code_email_cap:${limit}`, "site", [
    { limit, windowMs: 60 * MINUTE_MS, redisWindow: "1 h", prefix: "verdict:u:cecap1h" },
  ]);
}

const DEFAULT_PREMIUM_DAILY_CAP = 500;
const DEFAULT_WELCOME_DAILY_CAP = 100;

function dailyCap(value: string | undefined, fallback: number): number {
  const raw = value?.trim();
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** PREMIUM_DAILY_CAP as a non-negative integer (0 pauses free verdicts). */
export function premiumDailyCap(env: Record<string, string | undefined> = process.env): number {
  return dailyCap(env.PREMIUM_DAILY_CAP, DEFAULT_PREMIUM_DAILY_CAP);
}

/** WELCOME_DAILY_CAP: how many runs accounts on their welcome credit alone
 * may start per UTC day (with PREMIUM_DAILY_CAP, the lower one counts). */
export function welcomeDailyCap(env: Record<string, string | undefined> = process.env): number {
  return dailyCap(env.WELCOME_DAILY_CAP, DEFAULT_WELCOME_DAILY_CAP);
}

const BROWSER_COOKIE = "verdict.browser";
const BROWSER_ID = /^[A-Za-z0-9_-]{22,64}$/;

function cookieValue(headers: Headers, name: string): string | null {
  for (const part of (headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/**
 * What a free verdict is claimed against for the day. The website: a random
 * id in a first-party cookie, set the first time it is needed (a request
 * without it counts as a new browser). The apps (bearer requests): the device
 * this request comes from, as recorded at sign-in: the Device-Id header when
 * it is one of the account's, else the account's most recent device. An
 * account with none (an old build) claims nothing and has its one welcome
 * credit only.
 */
async function freeDeviceKeys(userId: string, headers: Headers): Promise<{ keys: string[]; newBrowser?: string }> {
  if (!/^bearer\s/i.test(headers.get("authorization") ?? "")) {
    const sent = cookieValue(headers, BROWSER_COOKIE);
    if (sent && BROWSER_ID.test(sent)) return { keys: [`b:${sent}`] };
    const fresh = randomBytes(18).toString("base64url");
    return { keys: [`b:${fresh}`], newBrowser: fresh };
  }
  const rs = await (await analyticsDb()).execute({
    sql: "SELECT device_id FROM account_devices WHERE user_id = ? ORDER BY last_seen DESC",
    args: [userId],
  });
  const known = rs.rows.map((r) => String(r.device_id));
  const sent = headers.get("device-id")?.trim() ?? "";
  const device = isDeviceId(sent) && known.includes(sent) ? sent : known[0];
  return { keys: device ? [`d:${device}`] : [] };
}

async function setBrowserCookie(id: string): Promise<void> {
  try {
    const { cookies } = await import("next/headers");
    (await cookies()).set(BROWSER_COOKIE, id, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 2 * 365 * 24 * 60 * 60,
    });
  } catch {
    // Not inside a Next request (a script or a test): nothing to set it on.
  }
}

export const FREE_DEVICE_MESSAGE = "One free verdict per device a day. Try again tomorrow, or buy a verdict.";

/**
 * The cost breaker for free verdicts: refuses once PREMIUM_DAILY_CAP (or
 * WELCOME_DAILY_CAP, whichever is lower) runs by accounts that never had
 * anything but their welcome credit have started this UTC day. Counted from
 * the reservations in the main database, refunded ones included (a failed
 * run still cost its model calls), so it holds across restarts and
 * instances. Accounts with a bought credit or a plan are never held to it.
 * A free account is also held to one free verdict a day per device or browser
 * (see freeDeviceKeys), when the request's headers are passed. Clarifying
 * questions are not counted here; the per-account clarify window bounds
 * them. Fails closed.
 */
export async function checkPremiumSiteCap(
  userId: string,
  now: Date = new Date(),
  headers?: Headers,
): Promise<LimitDecision> {
  const cap = premiumDailyCap();
  const nextDayMs = (Math.floor(now.getTime() / DAY_MS) + 1) * DAY_MS;
  try {
    const ent = await import("./entitlements");
    if (!(await ent.hasWelcomeCreditOnly(userId))) return { ok: true };
    if (cap === 0 || (await ent.countWelcomeToday(now)) >= Math.min(cap, welcomeDailyCap())) {
      return { ok: false, code: "daily_cap", retryAfterSec: retryAfterSec(nextDayMs, now.getTime()) };
    }
    if (headers && (await ent.getEntitlement(userId, now)).credits > 0) {
      const { keys, newBrowser } = await freeDeviceKeys(userId, headers);
      if (!(await ent.claimFreeVerdictDay(userId, keys, now))) {
        return { ok: false, code: "free_device", retryAfterSec: retryAfterSec(nextDayMs, now.getTime()) };
      }
      if (newBrowser) await setBrowserCookie(newBrowser);
    }
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[ratelimit] premium daily count failed, refusing request:", error);
    return { ok: false, code: "unavailable", error };
  }
}
