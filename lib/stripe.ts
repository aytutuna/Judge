/**
 * Stripe over plain fetch: environment switches, request encoding, webhook
 * signature check and the price set a buyer sees. No SDK, and only Web
 * Crypto, so it runs on Node and on Workers alike.
 */

type Env = Record<string, string | undefined>;

const API = "https://api.stripe.com";
const API_VERSION = "2025-09-30.clover";
const TIMEOUT_MS = 10_000;

export function stripeSecretKey(env: Env = process.env): string | null {
  return env.STRIPE_SECRET_KEY?.trim() || null;
}

export function stripeWebhookSecret(env: Env = process.env): string | null {
  return env.STRIPE_WEBHOOK_SECRET?.trim() || null;
}

/** Test-mode payments grant only with STRIPE_TEST_GRANTS=1 (staging). */
export function stripeTestGrants(env: Env = process.env): boolean {
  return env.STRIPE_TEST_GRANTS?.trim() === "1";
}

/** A test-mode key (sk_test_, rk_test_). */
export function stripeKeyIsTest(env: Env = process.env): boolean {
  return /^[sr]k_test_/.test(stripeSecretKey(env) ?? "");
}

/** Web checkout is on only when both secrets are set, and a test key also
 * needs STRIPE_TEST_GRANTS=1 so production never sells in test mode. */
export function stripeEnabled(env: Env = process.env): boolean {
  if (stripeSecretKey(env) === null || stripeWebhookSecret(env) === null) return false;
  return !stripeKeyIsTest(env) || stripeTestGrants(env);
}

/** Stripe Tax is set up in the dashboard: STRIPE_TAX_ENABLED=1. */
export function stripeTaxEnabled(env: Env = process.env): boolean {
  return env.STRIPE_TAX_ENABLED?.trim() === "1";
}

/** Stripe Managed Payments (Stripe is the seller of record and handles tax): STRIPE_MANAGED_PAYMENTS=1. */
export function stripeManagedPayments(env: Env = process.env): boolean {
  return env.STRIPE_MANAGED_PAYMENTS?.trim() === "1";
}

export type TaxMode = "inclusive" | "exclusive";

// Where prices include tax by custom: the EU, the UK and Australia.
const INCLUSIVE = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU",
  "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "GB", "AU",
]);

export function taxModeFor(country: string | null): TaxMode {
  return country !== null && INCLUSIVE.has(country) ? "inclusive" : "exclusive";
}

/** The lookup_key of a product's Price in one of the two sets. */
export function priceLookupKey(productId: string, mode: TaxMode, env: Env = process.env): string {
  const prefix = env.STRIPE_PRICE_KEY_PREFIX?.trim() || "judge";
  return `${prefix}_${productId}_${mode}`;
}

export type Param = string | number | boolean | null | undefined | Param[] | { [k: string]: Param };

/** Stripe's form encoding: nested objects as a[b]=1, lists as a[0]=x. */
export function encodeForm(params: { [k: string]: Param }): string {
  const out: string[] = [];
  const add = (key: string, v: Param): void => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) v.forEach((x, i) => add(`${key}[${i}]`, x));
    else if (typeof v === "object") for (const [k, x] of Object.entries(v)) add(`${key}[${k}]`, x);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  return out.join("&");
}

export class StripeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
    readonly param: string | null = null,
  ) {
    super(message);
  }
}

/** One Stripe API call. Throws StripeError for a non-2xx answer. */
export async function stripeRequest<T = Record<string, unknown>>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: { [k: string]: Param } = {},
  opts: { idempotencyKey?: string; env?: Env } = {},
): Promise<T> {
  const key = stripeSecretKey(opts.env);
  if (!key) throw new Error("Stripe is not configured");
  const body = encodeForm(params);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Stripe-Version": API_VERSION,
  };
  let url = `${API}${path}`;
  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
  if (method === "POST") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
    init.body = body;
  } else if (body) {
    url += `?${body}`;
  }
  const res = await fetch(url, init);
  const json = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; param?: string } } | null;
  if (!res.ok) {
    throw new StripeError(res.status, json?.error?.code ?? null, `Stripe answered ${res.status}: ${json?.error?.message ?? "no detail"}`.slice(0, 300), json?.error?.param ?? null);
  }
  return json as T;
}

const TOLERANCE_S = 300;

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/** Compares without stopping at the first difference. */
function sameString(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * Checks a Stripe-Signature header (`t=<unix>,v1=<hex>[,v1=...]`) against the
 * raw body: HMAC-SHA256 over `<t>.<body>`, within five minutes of `now`.
 */
export async function verifyStripeSignature(
  payload: string,
  header: string | null,
  secret: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!header) return false;
  let t = "";
  const candidates: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") candidates.push(v);
  }
  const stamp = Number(t);
  if (!/^\d+$/.test(t) || !Number.isFinite(stamp) || candidates.length === 0) return false;
  if (Math.abs(now.getTime() / 1000 - stamp) > TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`)));
  let ok = false;
  for (const c of candidates) if (sameString(c, expected)) ok = true;
  return ok;
}
