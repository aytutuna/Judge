/**
 * Accounts and sessions (server only), on Better Auth with the main libSQL
 * database. One session works two ways:
 * - browsers: the HttpOnly cookie `verdict.session_token` (`__Secure-` on https);
 * - the native app: the same session token as `Authorization: Bearer <token>`.
 *
 * Sign-in methods: Apple and Google (web redirect and native ID token), a
 * one-time email code (website and apps) through Resend, a password set after
 * the first emailed code, and a dev-only test login. A method without
 * credentials is simply not offered (authProviders). Without
 * BETTER_AUTH_SECRET in production, auth is off, and with it judging: every
 * verdict needs an account.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac } from "node:crypto";
import { LibsqlDialect } from "@libsql/kysely-libsql";
import type { Client } from "@libsql/client";
import { betterAuth, type Auth, type AuthContext, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { makeSignature } from "better-auth/crypto";
import { getMigrations } from "better-auth/db/migration";
import { bearer, emailOTP } from "better-auth/plugins";
import type { AgeState, AuthProviders, Viewer } from "./account-types";
import { ageRefusal, ageStateOf, keptBlock, needsConfirmed, requestPath, type AgeRefusal } from "./age";
import { APPLE_SECRET_REFRESH_MS, appleClientSecret, appleEnv } from "./apple-secret";
import { getDb, schemaManaged } from "./db";
import { workerEnv } from "./worker-env";
import { emailConfigured, langFromRequestUrl, sendSignInCodeEmail } from "./email";
import { ensureEntitlementTables, grantMissedWelcomeCredit, grantWelcomeCredit } from "./entitlements";
import { clientIp } from "./client-ip";
import { checkCodeEmailCap, checkUserLimits, visitorKey, type UserBucket } from "./ratelimit";
import { captureAppleRefreshToken, deleteSignInTokens, keepCapturedAppleRefreshToken } from "./signin-tokens";
import { signal, type Signal } from "./signals";
import { isDeviceId } from "./analytics/validate";
import { verifyTurnstile } from "./turnstile";

type Env = Record<string, string | undefined>;
type AuthInstance = Auth<BetterAuthOptions>;

export type ViewerSession = { user: Viewer; sessionId: string; via: "cookie" | "bearer"; age: AgeState };

const SESSION_DAYS = 30;
/** Emailed sign-in codes live this long. */
const EMAIL_SIGNIN_SECONDS = 600;
/** Wrong guesses allowed per emailed code before it is burned. */
const EMAIL_CODE_ATTEMPTS = 3;
/** Code requests per IP and endpoint per minute (production only). */
const EMAIL_SIGNIN_RATE = { window: 60, max: 3 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SEND_CODE_PATH = "/email-otp/send-verification-otp";
const CODE_SIGNIN_PATH = "/sign-in/email-otp";
const PASSWORD_SIGNIN_PATH = "/sign-in/email";
/** Sign-in with a password per IP and minute (production only). */
const PASSWORD_SIGNIN_RATE = { window: 60, max: 5 };
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const MIN_SECRET_LENGTH = 32;
/** Used only outside production (never in a production build) when
 * BETTER_AUTH_SECRET is unset or too short. */
const DEV_SECRET = "verdict-local-development-secret-do-not-use-in-production";
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const LOOPBACK_LISTEN = new Set(["127.0.0.1", "[::1]"]);

/**
 * `next build` and `next dev` replace this literal at build time ("production"
 * and "development"), so a production build stays production whatever
 * NODE_ENV the process is later started with (`next start` keeps an existing
 * NODE_ENV). Outside Next (tests, scripts) it is the runtime value.
 */
const BUILT_FOR_PRODUCTION = process.env.NODE_ENV === "production";

const isProduction = (env: Env) => BUILT_FOR_PRODUCTION || env.NODE_ENV === "production";

function authSecret(env: Env): string | null {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (secret && secret.length >= MIN_SECRET_LENGTH) return secret;
  if (isProduction(env)) return null;
  return DEV_SECRET;
}

export type SecretPurpose =
  | "evidence-token"
  | "case-invite"
  | "case-names"
  | "respondent-claim"
  | "welcome-claim"
  | "parent-email"
  | "apple-handoff"
  | "friend-code"
  | "friend-unsubscribe";

/** A 32-byte key for one purpose, derived from the auth secret, or null when
 * accounts are not configured. Rotating BETTER_AUTH_SECRET rotates every key. */
export function derivedSecret(purpose: SecretPurpose, env: Env = process.env): Buffer | null {
  const secret = authSecret(env);
  return secret ? createHmac("sha256", secret).update(`settle:${purpose}:v1`).digest() : null;
}

/** The address with the tricks that make one mailbox look like many removed:
 * lowercase, no +tag, and for Gmail no dots and one domain. */
export function canonicalEmail(email: string): string {
  const [rawLocal, ...rest] = email.trim().toLowerCase().split("@");
  if (!rest.length) return rawLocal;
  let domain = rest.join("@");
  let local = rawLocal.split("+")[0] || rawLocal;
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

function emailHash(email: string): string | null {
  const key = derivedSecret("welcome-claim");
  return key && createHmac("sha256", key).update(email).digest("hex");
}

/** What the welcome credit is remembered by: a keyed hash of the canonical
 * email, so deleting the account and signing up again with it, or with an
 * alias of it, gets no second one. */
export function welcomeClaim(email: string): string | null {
  return emailHash(canonicalEmail(email));
}

/** A keyed hash of a parent's canonical address (lib/parent-consent.ts). */
export function parentEmailHash(email: string): string | null {
  const key = derivedSecret("parent-email");
  return key && createHmac("sha256", key).update(canonicalEmail(email)).digest("hex");
}

/** The claim as it was stored before aliases were folded together. */
export function legacyWelcomeClaim(email: string): string | null {
  return emailHash(email.trim().toLowerCase());
}

/** True when accounts can work: a real secret, or any non-production run. */
export function authConfigured(env: Env = process.env): boolean {
  return authSecret(env) !== null;
}

/** Premium is offered when not switched off, auth works and a model key is set. */
export function premiumEnabled(env: Env = process.env): boolean {
  return env.PREMIUM_ENABLED?.trim() !== "0" && authConfigured(env) && Boolean(env.ANTHROPIC_API_KEY);
}

/**
 * The store-review account: one address whose emailed sign-in code is always
 * REVIEW_ACCOUNT_CODE, and to which no email is sent (App Review has no inbox
 * of ours). Needs REVIEW_ACCOUNT_EMAIL, a 6-digit code that is not a trivial
 * run of digits, and email sign-in configured (the code plugin is only loaded
 * then). Sends skip Turnstile and every send cap, and guesses skip the
 * per-address ceiling, so nobody can lock it out; guesses are limited per IP
 * and by one site-wide hourly bucket. Otherwise it is an ordinary account,
 * with only the welcome credit.
 */
export function reviewAccount(env: Env = process.env): { email: string; code: string } | null {
  const email = env.REVIEW_ACCOUNT_EMAIL?.trim().toLowerCase() ?? "";
  const code = env.REVIEW_ACCOUNT_CODE?.trim() ?? "";
  if (!email || !code) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  if (!/^\d{6}$/.test(code)) return null;
  if (/^(\d)\1{5}$/.test(code) || code === "123456" || code === "654321") return null;
  return { email, code };
}

function originOf(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** The public origin: BETTER_AUTH_URL, else NEXT_PUBLIC_SITE_URL. */
export function configuredOrigin(env: Env): string | null {
  return originOf(env.BETTER_AUTH_URL) ?? originOf(env.NEXT_PUBLIC_SITE_URL);
}

function googleClientIds(env: Env): string[] | null {
  const web = env.GOOGLE_CLIENT_ID?.trim();
  if (!web || !env.GOOGLE_CLIENT_SECRET?.trim()) return null;
  // The web client first: it is the one used for the redirect flow.
  return [web, env.GOOGLE_IOS_CLIENT_ID?.trim(), env.GOOGLE_ANDROID_CLIENT_ID?.trim()].filter(
    (id): id is string => Boolean(id),
  );
}

/** The Apple client secret, or null when Apple is unconfigured or its key is
 * unusable (logged without the key). */
function appleSecret(env: Env): { jwt: string; issuedAtMs: number } | null {
  const cfg = appleEnv(env);
  if (!cfg) return null;
  try {
    return appleClientSecret(cfg);
  } catch (e) {
    console.error("[auth] Apple sign-in disabled:", e instanceof Error ? e.message : "bad key");
    return null;
  }
}

const appleUsable = new Map<string, boolean>();

function appleConfigured(env: Env): boolean {
  const cfg = appleEnv(env);
  if (!cfg) return false;
  const key = createHash("sha256").update(JSON.stringify(cfg)).digest("hex");
  let ok = appleUsable.get(key);
  if (ok === undefined) {
    ok = appleSecret(env) !== null;
    appleUsable.set(key, ok);
  }
  return ok;
}

/** Strips anything but Error messages from library log arguments, so no user
 * object (email address) reaches the logs. */
function authLog(level: "debug" | "info" | "warn" | "error", message: string, ...args: unknown[]): void {
  const details = args.filter((a): a is Error => a instanceof Error).map((e) => e.message);
  const line = `[auth] ${message}${details.length ? `: ${details.join("; ")}` : ""}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
}

const withoutProviderTokens = <T extends Record<string, unknown>>(account: T) => ({
  ...account,
  accessToken: null,
  refreshToken: null,
  idToken: null,
});

/** Set on the request context when the code email was not accepted. Better
 * Auth awaits sendVerificationOTP but swallows its errors, so the after hook
 * turns this flag into the error reply. */
const CODE_NOT_SENT = "codeNotSent";
/** The code row a send is about to replace, put back if the new email fails. */
const PREVIOUS_CODE = "previousCode";
type CodeRow = { value: string; expiresAt: Date };

const codeIdentifier = (email: string) => `sign-in-otp-${email.trim().toLowerCase()}`;

/** Flags the failed send and puts the previous code back: the library
 * replaces the row before sending, which would kill a code already delivered. */
async function keepPreviousCode(context: AuthContext, email: string): Promise<void> {
  const flags = context as unknown as Record<string, unknown>;
  flags[CODE_NOT_SENT] = true;
  const previous = flags[PREVIOUS_CODE] as CodeRow | undefined;
  if (!previous) return;
  const identifier = codeIdentifier(email);
  await context.internalAdapter.deleteVerificationByIdentifier(identifier);
  await context.internalAdapter.createVerificationValue({ identifier, ...previous });
}

/** One watcher signal per name and hour, so a flood of refused requests
 * writes one line, not one each. */
const signalled = new Map<Signal, number>();
function signalHourly(name: Signal): void {
  const now = Date.now();
  if (now - (signalled.get(name) ?? 0) < 3_600_000) return;
  signalled.set(name, now);
  signal(name);
}

async function limitOrThrow(subject: string, bucket: UserBucket, onFull?: () => void): Promise<void> {
  const limit = await checkUserLimits(subject, bucket);
  if (limit.ok) return;
  if (limit.code !== "unavailable") onFull?.();
  if (limit.code === "unavailable") {
    throw new APIError("SERVICE_UNAVAILABLE", { message: "Sign-in is unavailable right now.", code: "unavailable" });
  }
  throw new APIError("TOO_MANY_REQUESTS", { message: "Too many attempts", code: "RATE_LIMITED" });
}

/** App requests, as far as the server can tell: the apps send Device-Id and
 * Device-Platform with every sign-in call and, not being browsers, no Origin.
 * A script can send the same headers, so this only spares the apps the
 * Turnstile widget they cannot show; the address and global caps still apply
 * to them. */
export function isAppRequest(headers: Headers): boolean {
  return (
    !headers.has("origin") &&
    isDeviceId(headers.get("device-id")?.trim() ?? "") &&
    ["ios", "android"].includes(headers.get("device-platform")?.trim().toLowerCase() ?? "")
  );
}

/** Code limits by canonical address, so aliases share one budget: a tight one
 * per address and IP (like password_signin, address alone would let anyone
 * lock a victim out) and a looser one per address. The review address has no
 * per-address guess limit (anyone could lock it out): its guesses are counted
 * per IP and, against a spread-out search, in one site-wide bucket. */
async function limitCodeAddress(
  email: unknown,
  kind: "send" | "attempt",
  headers: Headers,
  env: Env,
): Promise<void> {
  if (typeof email !== "string") return;
  const review = reviewAccount(env)?.email === email.trim().toLowerCase();
  const claim = welcomeClaim(email);
  if (!claim) return;
  const bucket = kind === "send" ? "code_send" : "code_attempt";
  await limitOrThrow(`${claim}:${visitorKey(clientIp(headers))}`, bucket);
  if (!review) await limitOrThrow(claim, `${bucket}_any`);
  else if (kind === "attempt") await limitOrThrow("review", "code_attempt_review", () => signalHourly("review_guess_cap"));
}

/** The site-wide ceiling on code emails an hour, so a spread-out flood cannot
 * burn the sender's reputation. Refused sends raise a watcher signal. */
async function limitCodeEmails(env: Env): Promise<void> {
  const limit = await checkCodeEmailCap(env);
  if (limit.ok) return;
  if (limit.code !== "unavailable") signalHourly("code_email_cap");
  throw new APIError("SERVICE_UNAVAILABLE", { message: "Sign-in is unavailable right now.", code: "unavailable" });
}

/** Website code requests carry a Turnstile token in x-captcha-response.
 * Without TURNSTILE_SECRET_KEY nothing is checked (local dev). */
async function requireHuman(headers: Headers): Promise<void> {
  const result = await verifyTurnstile(headers.get("x-captcha-response")?.trim() || undefined, clientIp(headers));
  if (result === "ok") return;
  if (result === "error") {
    throw new APIError("SERVICE_UNAVAILABLE", { message: "Sign-in is unavailable right now.", code: "unavailable" });
  }
  throw new APIError("FORBIDDEN", { message: "Verification failed", code: "CAPTCHA_FAILED" });
}

function buildOptions(env: Env, secret: string, client: Awaited<ReturnType<typeof getDb>>) {
  const origin = configuredOrigin(env);
  const production = isProduction(env);
  const apple = appleSecret(env);
  const appleCfg = appleEnv(env);
  const googleIds = googleClientIds(env);
  const bundleId = env.APPLE_APP_BUNDLE_ID?.trim();

  const plugins: BetterAuthPlugin[] = [bearer()];
  if (emailConfigured(env)) {
    plugins.push(
      // The email code: POST /email-otp/send-verification-otp?lang=tr
      // {email, type:"sign-in"}, then POST /sign-in/email-otp {email, otp}.
      emailOTP({
        expiresIn: EMAIL_SIGNIN_SECONDS,
        otpLength: 6,
        allowedAttempts: EMAIL_CODE_ATTEMPTS,
        storeOTP: "hashed",
        rateLimit: EMAIL_SIGNIN_RATE,
        // The review account gets its fixed code (see reviewAccount); anyone
        // else a random one.
        generateOTP: ({ email, type }) => {
          const review = reviewAccount(env);
          if (type !== "sign-in" || !review || email.toLowerCase() !== review.email) return undefined;
          return review.code;
        },
        sendVerificationOTP: async ({ email, otp, type }, ctx) => {
          if (type !== "sign-in") return; // refused earlier by hooks.before
          if (reviewAccount(env)?.email === email.trim().toLowerCase()) return; // the reviewer knows the code
          try {
            await sendSignInCodeEmail({ to: email, code: otp, lang: langFromRequestUrl(ctx?.request?.url) });
          } catch (e) {
            if (ctx) await keepPreviousCode(ctx.context, email);
            throw e;
          }
        },
      }),
    );
  }

  const options: BetterAuthOptions = {
    appName: "Judge",
    basePath: "/api/auth",
    secret,
    // Outside production without a configured origin, follow the local host
    // (any port), so `next dev -p 36xx` works without extra setup.
    baseURL:
      origin ??
      (production
        ? undefined
        : {
            allowedHosts: ["localhost", "localhost:*", "127.0.0.1", "127.0.0.1:*", "[::1]", "[::1]:*"],
            protocol: "http",
            fallback: "http://localhost:3000",
          }),
    trustedOrigins: production
      ? origin
        ? [origin]
        : []
      : [...(origin ? [origin] : []), "http://localhost:*", "http://127.0.0.1:*", "http://[::1]:*"],
    database: workerEnv()?.DB ?? { dialect: new LibsqlDialect({ client: client as Client }), type: "sqlite" },
    // Browser sign-in errors that carry no callback of their own (lost
    // state, a bad callback URL) land on the sign-in page.
    onAPIError: { errorURL: "/signin" },
    session: { expiresIn: SESSION_DAYS * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
    user: {
      deleteUser: { enabled: false },
      // The age check (lib/age.ts). Written only by POST /api/v1/me/age.
      additionalFields: {
        ageConfirmedAt: { type: "date", required: false, input: false, fieldName: "age_confirmed_at" },
        ageSource: { type: "string", required: false, input: false, fieldName: "age_source" },
        ageBlockedAt: { type: "date", required: false, input: false, fieldName: "age_blocked_at" },
        ageBlockFinal: { type: "string", required: false, input: false, fieldName: "age_block_final" },
        ageBlockFinalAt: { type: "date", required: false, input: false, fieldName: "age_block_final_at" },
        ageDob: { type: "string", required: false, input: false, fieldName: "age_dob" },
        ageDobAt: { type: "date", required: false, input: false, fieldName: "age_dob_at" },
        ageSignal: { type: "string", required: false, input: false, fieldName: "age_signal" },
        ageSignalAt: { type: "date", required: false, input: false, fieldName: "age_signal_at" },
        // Where the person lives and the parent step (lib/age-region.ts, lib/parent-consent.ts).
        ageCountry: { type: "string", required: false, input: false, fieldName: "age_country" },
        ageQuebec: { type: "string", required: false, input: false, fieldName: "age_quebec" },
        ageRegionLiftedAt: { type: "date", required: false, input: false, fieldName: "age_region_lifted_at" },
        ageParent: { type: "string", required: false, input: false, fieldName: "age_parent" },
      },
    },
    account: {
      // On: a returning website Apple sign-in passes its fresh refresh token
      // through the account update hooks below (the tokens are still stripped
      // before the row is written).
      updateAccountOnSignIn: true,
      accountLinking: { enabled: true, trustedProviders: ["apple", "google"] },
    },
    socialProviders: {
      ...(googleIds && {
        google: { clientId: googleIds, clientSecret: env.GOOGLE_CLIENT_SECRET!.trim() },
      }),
      ...(apple &&
        appleCfg && {
          apple: {
            clientId: appleCfg.clientId,
            clientSecret: apple.jwt,
            ...(bundleId && { appBundleIdentifier: bundleId }),
            audience: bundleId ? [appleCfg.clientId, bundleId] : appleCfg.clientId,
          },
        }),
    },
    plugins,
    // Passwords exist only for addresses that proved their inbox with a
    // code: no sign-up here, the password is set afterwards through
    // /api/v1/me/password.
    emailAndPassword: {
      enabled: emailConfigured(env),
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
    },
    // Built-in endpoints we never use (profile and email are set by the
    // sign-in provider; passwords by our own route). Fewer open endpoints,
    // less to defend.
    disabledPaths: [
      "/sign-up/email",
      "/request-password-reset",
      "/reset-password",
      "/change-password",
      "/send-verification-email",
      "/verify-email",
      "/update-user",
      "/change-email",
      "/get-access-token",
      "/refresh-token",
      "/account-info",
      // Linking happens through the sign-in itself (trusted providers); this
      // endpoint would also take provider tokens from the request body.
      "/link-social",
      // Email code plugin: only send-verification-otp and sign-in/email-otp
      // are used.
      "/email-otp/check-verification-otp",
      "/email-otp/verify-email",
      "/email-otp/request-password-reset",
      "/forget-password/email-otp",
      "/email-otp/reset-password",
      "/email-otp/request-email-change",
      "/email-otp/change-email",
      // Session and account management nothing here calls. The session list
      // hands out raw tokens, the account list and unlink would let a young
      // session remove the password row and start over, and /verify-password
      // is a password check with no limit of its own.
      "/list-sessions",
      "/revoke-session",
      "/revoke-sessions",
      "/revoke-other-sessions",
      "/update-session",
      "/list-accounts",
      "/unlink-account",
      "/verify-password",
      "/delete-user",
    ],
    rateLimit: {
      enabled: production,
      storage: "memory",
      customRules: {
        [SEND_CODE_PATH]: EMAIL_SIGNIN_RATE,
        [CODE_SIGNIN_PATH]: EMAIL_SIGNIN_RATE,
        [PASSWORD_SIGNIN_PATH]: PASSWORD_SIGNIN_RATE,
        "/sign-in/social": { window: 60, max: 10 },
      },
    },
    hooks: {
      // Codes are for signing in only (no email verification, password or
      // email-change codes).
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === SEND_CODE_PATH) {
          const body = ctx.body as { type?: unknown; email?: unknown } | undefined;
          if (body?.type !== "sign-in") throw new APIError("BAD_REQUEST", { message: "Only sign-in codes are supported" });
          const headers = ctx.headers ?? ctx.request?.headers ?? new Headers();
          const email = typeof body.email === "string" ? body.email : null;
          // Before any limit, so a malformed address costs no cap or check.
          if (email !== null && !EMAIL_RE.test(email)) {
            throw new APIError("BAD_REQUEST", { message: "Invalid email", code: "INVALID_EMAIL" });
          }
          if (email && reviewAccount(env)?.email !== email.trim().toLowerCase()) {
            await limitOrThrow(visitorKey(clientIp(headers)), "code_send_ip");
            if (!isAppRequest(headers)) await requireHuman(headers);
            await limitCodeAddress(email, "send", headers, env);
            if (welcomeClaim(email)) await limitCodeEmails(env);
          }
          if (typeof body.email === "string") {
            const row = await ctx.context.internalAdapter.findVerificationValue(codeIdentifier(body.email));
            if (row && row.expiresAt > new Date()) {
              (ctx.context as unknown as Record<string, unknown>)[PREVIOUS_CODE] = { value: row.value, expiresAt: row.expiresAt };
            }
          }
        }
        if (ctx.path === CODE_SIGNIN_PATH) {
          const headers = ctx.headers ?? ctx.request?.headers ?? new Headers();
          await limitCodeAddress((ctx.body as { email?: unknown } | undefined)?.email, "attempt", headers, env);
        }
        if (ctx.path === PASSWORD_SIGNIN_PATH) {
          // Every address counts the same, known or not, so the refusal
          // says nothing about whether the account exists. The bucket is per
          // address and IP: keyed by address alone, anyone could keep a
          // victim's address locked from anywhere.
          const email = (ctx.body as { email?: unknown } | undefined)?.email;
          const claim = typeof email === "string" ? welcomeClaim(email) : null;
          if (claim) {
            const ip = clientIp(ctx.headers ?? ctx.request?.headers ?? new Headers());
            await limitOrThrow(`${claim}:${visitorKey(ip)}`, "password_signin");
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === SEND_CODE_PATH && (ctx.context as Record<string, unknown>)[CODE_NOT_SENT]) {
          throw new APIError("SERVICE_UNAVAILABLE", { message: "Sign-in is unavailable right now.", code: "unavailable" });
        }
      }),
    },
    advanced: {
      cookiePrefix: "verdict",
      // Caddy (and Vercel) overwrite this header with the real peer address;
      // on Workers only CF-Connecting-IP can be trusted (see lib/client-ip.ts).
      ipAddress: { ipAddressHeaders: [workerEnv() ? "cf-connecting-ip" : "x-forwarded-for"] },
    },
    databaseHooks: {
      // Only on creation, so accounts that existed before the welcome
      // credit get nothing. A failed grant must not break the sign-in.
      user: {
        create: {
          before: async (user) => {
            const claim = welcomeClaim(user.email);
            const kept = claim && (await keptBlock(claim, legacyWelcomeClaim(user.email)));
            return kept
              ? { data: { ...user, ageBlockedAt: new Date(kept.at), ...(kept.final && { ageBlockFinal: "1", ageBlockFinalAt: new Date() }) } }
              : undefined;
          },
          after: async (user) => {
            const claim = welcomeClaim(user.email);
            if (!claim) return;
            await grantWelcomeCredit(user.id, claim, legacyWelcomeClaim(user.email)).catch((e: unknown) =>
              console.error("[auth] welcome credit failed:", e instanceof Error ? e.message : String(e)),
            );
          },
        },
      },
      // Privacy: no IP address or device string is stored with a session.
      session: {
        create: {
          // userAgent only says whether an app sign-in opened the session (the delete re-auth exemption).
          before: async (session, context) => {
            const headers = context?.headers ?? context?.request?.headers ?? sessionOrigin.getStore();
            const fromApp = headers ? isAppRequest(headers) : false;
            return { data: { ...session, ipAddress: null, userAgent: fromApp ? "app" : null } };
          },
          after: async (session, context) => {
            const headers = context?.headers ?? context?.request?.headers ?? sessionOrigin.getStore();
            // The Custom Tab session of the Android Apple hand-off is thrown away at once; the app's
            // own session (createSessionFor) is the sign-in that counts.
            const { isHandoffCallback } = await import("./apple-handoff");
            if (isHandoffCallback(headers, context?.path)) return;
            const { noteSignIn } = await import("./analytics/devices");
            await noteSignIn(session.userId, headers);
          },
        },
        delete: {
          after: async (session) => {
            if (!session) return;
            const { dropSessionDevices } = await import("./push/db");
            await dropSessionDevices(session.id);
          },
        },
      },
      // Provider access/refresh/ID tokens are never written to the account
      // row. A website Apple refresh token is kept apart, sealed, only to be
      // revoked when the account is deleted (lib/signin-tokens.ts).
      account: {
        create: {
          before: async (account, context) => {
            captureAppleRefreshToken(account, context);
            return { data: withoutProviderTokens(account) };
          },
          after: async (account, context) => {
            if (appleCfg) await keepCapturedAppleRefreshToken(account, context, appleCfg.clientId);
          },
        },
        update: {
          before: async (account, context) => {
            captureAppleRefreshToken(account, context);
            return { data: withoutProviderTokens(account) };
          },
          after: async (account, context) => {
            if (appleCfg) await keepCapturedAppleRefreshToken(account, context, appleCfg.clientId);
          },
        },
      },
    },
    logger: { level: "warn", log: authLog },
    telemetry: { enabled: false },
  };
  return { options, appleIssuedAtMs: apple?.issuedAtMs ?? null };
}

type Built = {
  key: string;
  auth: AuthInstance;
  appleIssuedAtMs: number | null;
};

const globalForAuth = globalThis as unknown as {
  __verdictAuth?: { key: string; built: Promise<Built> };
  __verdictAuthDevWarned?: boolean;
};

const CONFIG_KEYS = [
  "NODE_ENV",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "NEXT_PUBLIC_SITE_URL",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_IOS_CLIENT_ID",
  "GOOGLE_ANDROID_CLIENT_ID",
  "APPLE_CLIENT_ID",
  "APPLE_TEAM_ID",
  "APPLE_KEY_ID",
  "APPLE_PRIVATE_KEY_BASE64",
  "APPLE_APP_BUNDLE_ID",
  "RESEND_API_KEY",
  "REVIEW_ACCOUNT_EMAIL",
  "REVIEW_ACCOUNT_CODE",
  "EMAIL_FROM",
  "TURNSTILE_SECRET_KEY",
];

/** A hash of the settings the instance is built from: a changed setting
 * (tests, dev reloads) rebuilds it. */
function configKey(env: Env): string {
  const values = CONFIG_KEYS.map((k) => env[k] ?? "");
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

async function build(env: Env, key: string): Promise<Built> {
  const secret = authSecret(env);
  if (!secret) throw new Error("auth is not configured (BETTER_AUTH_SECRET missing)");
  if (secret === DEV_SECRET && !globalForAuth.__verdictAuthDevWarned) {
    globalForAuth.__verdictAuthDevWarned = true;
    console.warn("[auth] BETTER_AUTH_SECRET is not set: using the local development secret.");
  }
  const client = await getDb();
  const { options, appleIssuedAtMs } = buildOptions(env, secret, client);
  // Tables first, so the instance never starts against a missing schema.
  if (!schemaManaged()) {
    const { runMigrations } = await getMigrations(options);
    await runMigrations();
  }
  await ensureEntitlementTables();
  return { key, auth: betterAuth(options), appleIssuedAtMs };
}

/** The instance for the current settings, built (and migrated) once per
 * process; rebuilt when a setting changes or the Apple secret ages out. */
async function current(env: Env = process.env): Promise<Built> {
  const key = configKey(env);
  const cached = globalForAuth.__verdictAuth;
  if (cached?.key === key) {
    const built = await cached.built;
    const stale = built.appleIssuedAtMs !== null && Date.now() - built.appleIssuedAtMs > APPLE_SECRET_REFRESH_MS;
    if (!stale) return built;
  }
  const entry: { key: string; built: Promise<Built> } = { key, built: build(env, key) };
  globalForAuth.__verdictAuth = entry;
  entry.built.catch(() => {
    // Let the next call retry instead of caching the failure.
    if (globalForAuth.__verdictAuth === entry) globalForAuth.__verdictAuth = undefined;
  });
  return entry.built;
}

/** Better Auth migrations (user, session, account, verification) and the
 * entitlement tables, once per process. */
export async function authReady(): Promise<void> {
  await current();
}

/** The ready Better Auth instance. Throws when auth is not configured. */
export async function getAuth(): Promise<AuthInstance> {
  return (await current()).auth;
}

function bearerToken(headers: Headers): string | null {
  const header = headers.get("authorization");
  if (!header || header.slice(0, 7).toLowerCase() !== "bearer ") return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  let decoded = token;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    // keep as is
  }
  // A signed token is "<token>.<signature>"; the session token is the first part.
  return decoded.split(".")[0] || null;
}

export function toViewer(user: { id: string; email: string; name?: string | null; image?: string | null }): Viewer {
  return { id: user.id, email: user.email, name: user.name ?? "", image: user.image ?? null };
}

export type ViewerLookup = {
  viewer: ViewerSession | null;
  /** The request carried `Authorization: Bearer <token>` and the token
   * matches no live session (unknown, expired or signed out). */
  deadBearer: boolean;
  /** The lookup itself failed, so the request may well be signed in. */
  failed?: true;
  /** The age check stops this request (see lib/age.ts ageGateResponse):
   * "unavailable" when the lookup failed on a route that needs a confirmed
   * age. */
  gate?: AgeRefusal | "unavailable";
};

/**
 * The signed-in account behind this request, and whether a bearer token was
 * sent that no longer works. A request with a bearer token is judged by that
 * token alone (a cookie next to it is ignored); without one, by the session
 * cookie. Never throws: a lookup failure is logged and treated as signed out
 * with deadBearer false (the token itself may be fine) and `failed` set.
 * With auth off there are no sessions, so nothing counts as a dead token
 * either. `gate` is set when the age check refuses this request.
 */
export async function resolveViewer(req: Request): Promise<ViewerLookup> {
  if (!authConfigured()) return { viewer: null, deadBearer: false };
  const bearer = bearerToken(req.headers);
  try {
    const auth = await getAuth();
    const res = await auth.api.getSession({ headers: req.headers });
    if (bearer !== null && res?.session.token !== bearer) return { viewer: null, deadBearer: true };
    if (!res) return { viewer: null, deadBearer: false };
    const user = res.user as typeof res.user & {
      ageConfirmedAt?: unknown;
      ageBlockedAt?: unknown;
      ageBlockFinal?: unknown;
      ageDob?: unknown;
      ageDobAt?: unknown;
      ageSignal?: unknown;
      ageSignalAt?: unknown;
      ageCountry?: unknown;
      ageQuebec?: unknown;
      ageRegionLiftedAt?: unknown;
      ageParent?: unknown;
    };
    const age = ageStateOf({
      confirmedAt: user.ageConfirmedAt,
      blockedAt: user.ageBlockedAt,
      blockFinal: user.ageBlockFinal,
      dob: user.ageDob,
      dobAt: user.ageDobAt,
      signal: user.ageSignal,
      signalAt: user.ageSignalAt,
      country: user.ageCountry,
      quebec: user.ageQuebec,
      regionLiftedAt: user.ageRegionLiftedAt,
      parent: user.ageParent,
    });
    const gate = ageRefusal(req.method, requestPath(req), age);
    return {
      viewer: { user: toViewer(res.user), sessionId: res.session.id, via: bearer !== null ? "bearer" : "cookie", age },
      deadBearer: false,
      ...(gate && { gate }),
    };
  } catch (e) {
    console.error("[auth] session lookup failed:", e instanceof Error ? e.message : String(e));
    return {
      viewer: null,
      deadBearer: false,
      failed: true,
      ...(needsConfirmed(req.method, requestPath(req)) && { gate: "unavailable" as const }),
    };
  }
}

/** The signed-in account behind this request (cookie or bearer), or null.
 * A dead bearer token gives null too; see resolveViewer to tell them apart. */
export async function getViewer(req: Request): Promise<ViewerSession | null> {
  return (await resolveViewer(req)).viewer;
}

/** True when the request has an `Authorization: Bearer` token that matches
 * no live session. No session lookup without such a header. */
export async function hasDeadBearer(req: Request): Promise<boolean> {
  if (bearerToken(req.headers) === null) return false;
  return (await resolveViewer(req)).deadBearer;
}

/** CSRF check for cookie-authenticated writes: the Origin (else Referer)
 * must be the configured public origin or this request's own host. Every
 * caller refuses the request when it fails, so the refusal is logged here. */
export function isSameOrigin(req: Request): boolean {
  if (originMatches(req)) return true;
  signal("bad_origin");
  return false;
}

function originMatches(req: Request): boolean {
  let origin = req.headers.get("origin");
  if (!origin || origin === "null") {
    const referer = req.headers.get("referer");
    if (!referer) return false;
    origin = referer;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.origin === configuredOrigin(process.env)) return true;
  const host = req.headers.get("host");
  return Boolean(host) && url.host.toLowerCase() === host!.trim().toLowerCase();
}

/** True when the Next server listens on a loopback address only. Next records
 * the address it was started with (`-H`) in __NEXT_PRIVATE_ORIGIN; without
 * `-H` it listens on every interface and records "localhost", which is
 * therefore not accepted. Unknown or missing = not loopback (fails closed). */
function listensOnLoopbackOnly(env: Env): boolean {
  const raw = env.__NEXT_PRIVATE_ORIGIN?.trim();
  if (!raw) return false;
  try {
    return LOOPBACK_LISTEN.has(new URL(raw).hostname);
  } catch {
    return false;
  }
}

/**
 * The dev-only test login is allowed only when ALL hold:
 * 1. not a production build or run (see isProduction);
 * 2. DEV_LOGIN is exactly "1";
 * 3. the server listens on 127.0.0.1 or ::1 only (`next dev -H 127.0.0.1`,
 *    as `npm run dev:login` does), so nobody else on the network can reach it;
 * 4. the Host header is localhost, 127.0.0.1 or [::1] (any port).
 * X-Forwarded-Host is deliberately ignored.
 */
export function devLoginAllowed(req: Request, env: Env = process.env): boolean {
  if (isProduction(env)) return false;
  if (env.DEV_LOGIN !== "1") return false;
  if (!listensOnLoopbackOnly(env)) return false;
  const host = req.headers.get("host")?.trim() ?? "";
  return LOCAL_HOST.test(host);
}

/** Which sign-in methods this deployment offers right now. */
export function authProviders(req: Request, env: Env = process.env): AuthProviders {
  if (!authConfigured(env)) {
    return { apple: false, appleWeb: false, google: false, email: false, emailCode: false, password: false, dev: false };
  }
  return {
    apple: appleConfigured(env),
    appleWeb: appleConfigured(env),
    google: googleClientIds(env) !== null,
    email: emailConfigured(env),
    emailCode: emailConfigured(env),
    password: emailConfigured(env),
    dev: devLoginAllowed(req, env),
  };
}

function serializeCookie(
  name: string,
  value: string,
  a: { maxAge?: number; path?: string; domain?: string; secure?: boolean; httpOnly?: boolean; sameSite?: string },
): string {
  const parts = [`${name}=${value}`, `Path=${a.path ?? "/"}`];
  if (a.maxAge !== undefined) parts.push(`Max-Age=${a.maxAge}`);
  if (a.maxAge === 0) parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  if (a.domain) parts.push(`Domain=${a.domain}`);
  if (a.httpOnly !== false) parts.push("HttpOnly");
  if (a.secure) parts.push("Secure");
  const sameSite = a.sameSite ?? "lax";
  parts.push(`SameSite=${sameSite.charAt(0).toUpperCase()}${sameSite.slice(1).toLowerCase()}`);
  return parts.join("; ");
}

/** A Set-Cookie value carrying this session token, signed exactly as Better
 * Auth signs its own session cookie (same name and attributes). */
export async function sessionCookieHeader(token: string): Promise<string> {
  const ctx = await (await getAuth()).$context;
  const { name, attributes } = ctx.authCookies.sessionToken;
  const value = encodeURIComponent(`${token}.${await makeSignature(token, ctx.secret)}`);
  return serializeCookie(name, value, { ...attributes, maxAge: ctx.sessionConfig.expiresIn });
}

/** The request a session is made for when it is made outside a Better Auth
 * endpoint (createSessionFor), so the session hooks can see its headers. */
const sessionOrigin = new AsyncLocalStorage<Headers>();

/** Opens a session for an existing account, with no cookie (the Android Apple
 * hand-off); the caller has already proved who it is. [headers] are the app's
 * request, so the session is marked as an app session and the sign-in counted
 * once. Null when the account is gone. */
export async function createSessionFor(userId: string, headers: Headers): Promise<{ token: string; user: Viewer } | null> {
  const ctx = await (await getAuth()).$context;
  const user = await ctx.internalAdapter.findUserById(userId);
  if (!user) return null;
  const session = await sessionOrigin.run(headers, () => ctx.internalAdapter.createSession(user.id));
  return { token: session.token, user: toViewer(user) };
}

/** Set-Cookie values that clear every Better Auth session cookie. */
export async function clearSessionCookieHeaders(): Promise<string[]> {
  const ctx = await (await getAuth()).$context;
  const c = ctx.authCookies;
  return [c.sessionToken, c.sessionData, c.dontRememberToken].map(({ name, attributes }) =>
    serializeCookie(name, "", { ...attributes, maxAge: 0 }),
  );
}

/** Removes the user's sessions, sign-in accounts, any stored sign-in
 * provider tokens and the user row (the caller revokes the tokens and
 * deletes the entitlements first). */
export async function deleteAuthUser(userId: string): Promise<void> {
  const ctx = await (await getAuth()).$context;
  await (await import("./parent-consent")).closeParentRecord(userId);
  await deleteSignInTokens(userId);
  await ctx.internalAdapter.deleteUserSessions(userId);
  await ctx.internalAdapter.deleteAccounts(userId);
  await ctx.internalAdapter.deleteUser(userId);
}

/** grantMissedWelcomeCredit for this account; true when it was given now. */
export async function retryWelcomeCredit(userId: string): Promise<boolean> {
  const ctx = await (await getAuth()).$context;
  const user = await ctx.internalAdapter.findUserById(userId);
  const claim = user && welcomeClaim(user.email);
  return claim ? (await grantMissedWelcomeCredit(userId, claim, new Date(user.createdAt), legacyWelcomeClaim(user.email))).applied : false;
}

/** The first of these ids that is an existing account, else null (store
 * webhooks name the buyer by our user id). */
export async function findExistingUserId(ids: readonly string[]): Promise<string | null> {
  const ctx = await (await getAuth()).$context;
  for (const id of ids) {
    const user = await ctx.internalAdapter.findUserById(id);
    if (user) return user.id;
  }
  return null;
}

export const DEV_LOGIN_DEFAULT_EMAIL = "test@verdict.local";
const DEV_EMAIL = /^[a-z0-9][a-z0-9._+-]{0,63}@verdict\.local$/;

export function isDevLoginEmail(email: string): boolean {
  return DEV_EMAIL.test(email);
}

/** Finds or creates a verified test user and opens a session for it. Only
 * call after devLoginAllowed(). */
export async function createDevSession(email: string): Promise<{ token: string; user: Viewer }> {
  if (!isDevLoginEmail(email)) throw new Error("dev login emails must end in @verdict.local");
  const ctx = await (await getAuth()).$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  const user =
    found?.user ??
    (await ctx.internalAdapter.createUser({ email, name: "Test user", emailVerified: true }, { method: "dev-login" }));
  const session = await ctx.internalAdapter.createSession(user.id);
  return { token: session.token, user: toViewer(user) };
}

/** Finds a user by email, optionally creating it (verified). For the admin
 * grant script. */
export async function findOrCreateUserByEmail(
  email: string,
  create: boolean,
): Promise<{ user: Viewer; created: boolean } | null> {
  const ctx = await (await getAuth()).$context;
  const normalized = email.trim().toLowerCase();
  const found = await ctx.internalAdapter.findUserByEmail(normalized);
  if (found) return { user: toViewer(found.user), created: false };
  if (!create) return null;
  const user = await ctx.internalAdapter.createUser(
    { email: normalized, name: normalized.split("@")[0] ?? "", emailVerified: true },
    { method: "admin" },
  );
  return { user: toViewer(user), created: true };
}
