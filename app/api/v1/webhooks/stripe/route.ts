import { NextResponse } from "next/server";
import { apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { authConfigured } from "@/lib/auth";
import { clientIp } from "@/lib/client-ip";
import { checkIpLimits } from "@/lib/ratelimit";
import { signal } from "@/lib/signals";
import { stripeWebhookSecret, stripeEnabled, verifyStripeSignature } from "@/lib/stripe";
import { eventHandled, markEventHandled } from "@/lib/stripe-billing";
import { handleStripeEvent } from "@/lib/stripe-webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const MAX_BODY_BYTES = 512 * 1024;

const fail = (code: ApiErrorCode, error: string, status: number) =>
  NextResponse.json(apiErrorBody(code, error), { status, headers: NO_STORE });

class TooLarge extends Error {}

/** The body as text, abandoned past `limit` bytes whatever Content-Length says. */
async function readCappedText(req: Request, limit: number): Promise<string> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const logSafe = (v: string) => v.replace(/[^A-Za-z0-9_.:-]/g, "?").slice(0, 80);

/**
 * POST /api/v1/webhooks/stripe: Stripe events (checkout.session.completed,
 * invoice.paid, customer.subscription.updated and .deleted, charge.refunded).
 * The Stripe-Signature header is checked against STRIPE_WEBHOOK_SECRET before
 * anything else. 200 for every event decided about, applied or ignored, and
 * for one already handled; 400 bad signature or body; 429 over the limit; 503
 * not configured, no account for a paid event yet, or Stripe or the database
 * failing (Stripe retries for three days).
 */
export async function POST(req: Request): Promise<NextResponse> {
  const secret = stripeWebhookSecret();
  if (!stripeEnabled() || !secret || !authConfigured()) {
    return fail("not_configured", "Web payments are not set up on this server.", 503);
  }

  let raw: string;
  try {
    raw = await readCappedText(req, MAX_BODY_BYTES);
  } catch (e) {
    if (e instanceof TooLarge) return fail("too_large", "Body too large.", 413);
    throw e;
  }

  if (!(await verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret))) {
    signal("webhook_bad_secret");
    return fail("invalid", "Bad signature.", 400);
  }

  const limit = await checkIpLimits(clientIp(req.headers), "stripe_webhook");
  if (!limit.ok) {
    if (limit.code === "unavailable") return fail("unavailable", "Try again in a minute.", 503);
    return NextResponse.json(
      apiErrorBody("rate_limited", "Too many requests — try again later.", { retryAfterSec: limit.retryAfterSec }),
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return fail("invalid", "Send a Stripe event as JSON.", 400);
  }
  const e = event as { id?: unknown; type?: unknown };
  if (typeof e.id !== "string" || e.id === "") return fail("invalid", "Not a Stripe event.", 400);
  const id = logSafe(e.id);
  const type = typeof e.type === "string" ? logSafe(e.type) : "none";

  try {
    if (await eventHandled(e.id)) {
      return NextResponse.json({ ok: true, duplicate: true }, { headers: NO_STORE });
    }
    const outcome = await handleStripeEvent(event);
    if (outcome.kind === "unmatched") return fail("unavailable", "No account matches this payment yet.", 503);
    if (outcome.kind === "retry") return fail("unavailable", "Another payment for this account is being applied.", 503);
    await markEventHandled(e.id);
    if (outcome.kind === "ignored") {
      console.info(`[stripe] ignored type=${type} id=${id} reason=${outcome.reason}`);
      return NextResponse.json({ ok: true, ignored: true, reason: outcome.reason }, { headers: NO_STORE });
    }
    console.info(`[stripe] type=${type} id=${id} action=${outcome.action} applied=${outcome.applied}`);
    return NextResponse.json({ ok: true, applied: outcome.applied, action: outcome.action }, { headers: NO_STORE });
  } catch (err) {
    console.error(`[stripe] applying type=${type} id=${id} failed:`, err instanceof Error ? err.message.slice(0, 200) : String(err));
    signal("webhook_apply_failed");
    return fail("unavailable", "Could not apply the event right now.", 503);
  }
}
