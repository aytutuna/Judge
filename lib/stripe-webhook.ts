/**
 * Stripe webhook events applied to the entitlement ledger. The payload only
 * names the object: each handler fetches it from Stripe again and works from
 * that, then goes through applyStoreEvent() like store purchases do.
 */

import { findExistingUserId } from "./auth";
import {
  applyStoreEvent,
  expireSubscription,
  refundPurchase,
  setSubscriptionWillRenew,
  type GrantResult,
} from "./entitlements";
import { STORE_PRODUCTS } from "./pricing";
import { signal } from "./signals";
import { claimPlan, otherActivePlans, releasePlan, saveCustomer, userOfCustomer } from "./stripe-billing";
import { StripeError, stripeRequest, stripeTestGrants, type Param } from "./stripe";

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" && v.length <= 200 ? v : null);
/** An id that Stripe may send as a string or as an expanded object. */
const idOf = (v: unknown): string | null => (isObject(v) ? str(v.id) : str(v));

export type StripeOutcome =
  | { kind: "ignored"; reason: string }
  | { kind: "applied"; applied: boolean; action: string }
  /** A paid event for no account we know: the route answers 503 so Stripe retries. */
  | { kind: "unmatched" }
  /** Another call holds the account's plan claim: answer 503, Stripe retries. */
  | { kind: "retry" };

const ignored = (reason: string): StripeOutcome => ({ kind: "ignored", reason });
const done = (action: string, r: GrantResult): StripeOutcome => ({ kind: "applied", applied: r.applied, action });

const get = (path: string, params: { [k: string]: Param } = {}) => stripeRequest<Raw>("GET", path, params);

const isoOf = (s: unknown): string | null =>
  typeof s === "number" && Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : null;

/** The account behind a plan or a payment: the id we put in the metadata
 * while the account exists, else the customer's record. `named` says an id
 * was found at all: named but not existing means the account is gone, while
 * nothing named means the payment may have beaten our own records. */
async function accountOf(metadata: unknown, customer: unknown): Promise<{ id: string | null; named: boolean }> {
  const fromMeta = isObject(metadata) ? str(metadata.user_id) : null;
  const customerId = idOf(customer);
  const candidates = [fromMeta, customerId ? await userOfCustomer(customerId) : null].filter((x): x is string => x !== null);
  return { id: candidates.length ? await findExistingUserId(candidates) : null, named: candidates.length > 0 };
}

/** Refunds what an invoice collected; an invoice already refunded is fine. */
async function refundInvoice(invoiceId: string): Promise<void> {
  const payments = await get("/v1/invoice_payments", { invoice: invoiceId, limit: 1 });
  const first = Array.isArray(payments.data) ? payments.data[0] : null;
  const payment = isObject(first) && isObject(first.payment) ? first.payment : null;
  const intent = payment ? idOf(payment.payment_intent) : null;
  if (!intent) return;
  await stripeRequest("POST", "/v1/refunds", { payment_intent: intent }, { idempotencyKey: `refund-${invoiceId}` }).catch((e: unknown) => {
    if (!(e instanceof StripeError && e.code === "charge_already_refunded")) throw e;
  });
}

/** Whether another plan of the account really is running: a store plan as
 * the ledger has it, a web plan only if Stripe agrees. */
async function runsElsewhere(userId: string, subId: string): Promise<boolean> {
  for (const plan of await otherActivePlans(userId, subId)) {
    if (plan.source !== "web") return true;
    const other = await get(`/v1/subscriptions/${encodeURIComponent(plan.id)}`).catch((e: unknown) => {
      if (e instanceof StripeError && e.code === "resource_missing") return null;
      throw e;
    });
    if (other && other.status !== "canceled" && other.status !== "incomplete_expired") return true;
  }
  return false;
}

const cancelSubscription = (subId: string) =>
  stripeRequest("DELETE", `/v1/subscriptions/${encodeURIComponent(subId)}`).catch((e: unknown) => {
    if (!(e instanceof StripeError && e.code === "resource_missing")) throw e;
  });

const productOf = (metadata: unknown): string | null => {
  const id = isObject(metadata) ? str(metadata.product_id) : null;
  return id && Object.hasOwn(STORE_PRODUCTS, id) ? id : null;
};

/** Test-mode objects count only with STRIPE_TEST_GRANTS=1. */
const refusedSandbox = (o: Raw): boolean => o.livemode === false && !stripeTestGrants();
const sandboxFlag = (o: Raw): { sandbox?: true } => (o.livemode === false ? { sandbox: true } : {});

function subscriptionIdOfInvoice(inv: Raw): string | null {
  const direct = idOf(inv.subscription);
  if (direct) return direct;
  const parent = isObject(inv.parent) ? inv.parent : null;
  const details = parent && isObject(parent.subscription_details) ? parent.subscription_details : null;
  return details ? idOf(details.subscription) : null;
}

/** Whether the plan renews on its own after the period it is in. */
function renews(sub: Raw): boolean {
  if (sub.cancel_at_period_end === true || sub.cancel_at) return false;
  return sub.status === "active" || sub.status === "trialing";
}

async function grantFromInvoice(invoiceId: string, source: string): Promise<StripeOutcome> {
  const inv = await get(`/v1/invoices/${encodeURIComponent(invoiceId)}`);
  if (inv.status !== "paid") return ignored("invoice_not_paid");
  if (refusedSandbox(inv)) return ignored("sandbox");
  const subId = subscriptionIdOfInvoice(inv);
  if (!subId) return ignored("not_a_subscription");
  const sub = await get(`/v1/subscriptions/${encodeURIComponent(subId)}`);
  const productId = productOf(sub.metadata);
  if (!productId || STORE_PRODUCTS[productId].kind !== "subscription") return ignored("unknown_product");

  let start: string | null = null;
  let end: string | null = null;
  const lines = isObject(inv.lines) && Array.isArray(inv.lines.data) ? inv.lines.data : [];
  for (const line of lines) {
    const period = isObject(line) && isObject(line.period) ? line.period : null;
    const s = isoOf(period?.start);
    const e = isoOf(period?.end);
    if (s && e && (end === null || e > end)) [start, end] = [s, e];
  }
  if (!start || !end || end <= start) return ignored("missing_fields");

  const status = String(sub.status);
  // An invoice.paid that arrives after the plan was deleted must not reopen it.
  if (status === "canceled" || status === "incomplete_expired") return ignored("subscription_canceled");

  const account = await accountOf(sub.metadata, sub.customer);
  const userId = account.id;
  if (!userId) {
    if (account.named) {
      // Our own checkout named an account that no longer exists: stop billing it and give the money back.
      await refundInvoice(invoiceId);
      await cancelSubscription(subId);
      signal("purchase_unmatched", `source=${source} product=${productId} store=stripe account=gone sub=${subId}`);
      return ignored("account_gone");
    }
    signal("purchase_unmatched", `source=${source} product=${productId} store=stripe`);
    return { kind: "unmatched" };
  }
  // One invoice at a time per account, so two paid at once cannot both pass the check below.
  if (!(await claimPlan(userId, subId))) return { kind: "retry" };
  try {
    if (await runsElsewhere(userId, subId)) {
      // A second plan for an account that has one: refund it and cancel it.
      await refundInvoice(invoiceId);
      await cancelSubscription(subId);
      signal("purchase_unmatched", `source=${source} product=${productId} store=stripe duplicate_plan sub=${subId}`);
      return ignored("duplicate_plan");
    }
    const customerId = idOf(sub.customer);
    if (customerId) await saveCustomer(userId, customerId, inv.livemode !== false);
    const r = await applyStoreEvent({
      type: "subscription_active",
      eventId: invoiceId,
      source: "web",
      userId,
      productId,
      originalTransactionId: subId,
      periodStart: start,
      periodEnd: end,
      willRenew: renews(sub),
      ...sandboxFlag(inv),
    });
    return done("subscription_active", r);
  } finally {
    await releasePlan(userId, subId);
  }
}

async function onCheckoutCompleted(sessionId: string): Promise<StripeOutcome> {
  const s = await get(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
  if (s.status !== "complete") return ignored("session_not_complete");
  if (refusedSandbox(s)) return ignored("sandbox");
  const userId = str(s.client_reference_id);
  const productId = productOf(s.metadata);
  if (!userId || !productId) return ignored("missing_fields");
  const known = await findExistingUserId([userId]);
  if (!known) {
    // The id is the one our checkout stamped, so the account was deleted since.
    signal("purchase_unmatched", `source=checkout product=${productId} store=stripe account=gone session=${sessionId}`);
    return ignored("account_gone");
  }
  const customerId = idOf(s.customer);
  if (customerId) await saveCustomer(known, customerId, s.livemode !== false);

  const product = STORE_PRODUCTS[productId];
  if (s.mode === "payment" && product.kind === "credits") {
    if (s.payment_status !== "paid") return ignored("not_paid");
    const intent = idOf(s.payment_intent);
    if (!intent) return ignored("missing_fields");
    const r = await applyStoreEvent({
      type: "credits_purchased",
      eventId: str(s.id) ?? intent,
      source: "web",
      userId: known,
      productId,
      credits: product.credits,
      transactionId: intent,
      ...sandboxFlag(s),
    });
    return done("credits_purchased", r);
  }
  if (s.mode === "subscription" && product.kind === "subscription") {
    const invoice = idOf(s.invoice);
    return invoice ? grantFromInvoice(invoice, "checkout") : ignored("missing_fields");
  }
  return ignored("wrong_product_kind");
}

async function onSubscriptionUpdated(eventId: string, subId: string): Promise<StripeOutcome> {
  const sub = await get(`/v1/subscriptions/${encodeURIComponent(subId)}`);
  if (refusedSandbox(sub)) return ignored("sandbox");
  if (productOf(sub.metadata) === null) return ignored("unknown_product");
  // Unpaid and past due stop renewing at once: no grace, access ends with the paid period.
  const status = String(sub.status);
  if (status === "canceled" || status.startsWith("incomplete")) return ignored("status");
  const r = await setSubscriptionWillRenew({
    source: "web",
    externalId: eventId,
    originalTransactionId: subId,
    willRenew: renews(sub),
    ...sandboxFlag(sub),
  });
  return done(renews(sub) ? "subscription_active" : "subscription_will_not_renew", r);
}

async function onSubscriptionDeleted(eventId: string, subId: string): Promise<StripeOutcome> {
  const sub = await get(`/v1/subscriptions/${encodeURIComponent(subId)}`);
  if (refusedSandbox(sub)) return ignored("sandbox");
  if (productOf(sub.metadata) === null) return ignored("unknown_product");
  const at = isoOf(sub.ended_at) ?? isoOf(sub.canceled_at) ?? new Date().toISOString();
  const r = await expireSubscription({
    source: "web",
    externalId: eventId,
    originalTransactionId: subId,
    at,
    ...sandboxFlag(sub),
  });
  return done("subscription_expired", r);
}

async function onChargeRefunded(eventId: string, chargeId: string, why: "refunded" | "dispute_lost" = "refunded"): Promise<StripeOutcome> {
  const charge = await get(`/v1/charges/${encodeURIComponent(chargeId)}`, { expand: ["payment_intent"] });
  if (refusedSandbox(charge)) return ignored("sandbox");
  // A part refund keeps the purchase.
  if (why === "refunded" && charge.refunded !== true) return ignored("partial_refund");
  const intent = isObject(charge.payment_intent) ? charge.payment_intent : null;
  const intentId = idOf(charge.payment_intent);
  if (!intentId) return ignored("missing_fields");

  const productId = intent ? productOf(intent.metadata) : null;
  if (productId && STORE_PRODUCTS[productId].kind === "credits") {
    const r = await refundPurchase({ source: "web", externalId: eventId, transactionId: intentId, ...sandboxFlag(charge) });
    return done("refund", r);
  }

  // A plan's payment: the invoice it paid, and only the plan's latest one ends it.
  const payments = await get("/v1/invoice_payments", { payment: { type: "payment_intent", payment_intent: intentId }, limit: 1 });
  const first = Array.isArray(payments.data) ? payments.data[0] : null;
  const invoiceId = isObject(first) ? idOf(first.invoice) : null;
  if (!invoiceId) return ignored("not_ours");
  const inv = await get(`/v1/invoices/${encodeURIComponent(invoiceId)}`);
  const subId = subscriptionIdOfInvoice(inv);
  if (!subId) return ignored("not_ours");
  const sub = await get(`/v1/subscriptions/${encodeURIComponent(subId)}`);
  if (productOf(sub.metadata) === null) return ignored("unknown_product");
  if (why === "dispute_lost") {
    // Whichever invoice was disputed, the plan stops now so it cannot renew or be granted again.
    await cancelSubscription(subId);
  } else if (idOf(sub.latest_invoice) !== invoiceId) {
    return ignored("earlier_invoice");
  }
  const r = await refundPurchase({ source: "web", externalId: eventId, transactionId: subId, ...sandboxFlag(charge) });
  return done("refund", r);
}

async function onDisputeClosed(eventId: string, disputeId: string): Promise<StripeOutcome> {
  const dispute = await get(`/v1/disputes/${encodeURIComponent(disputeId)}`);
  if (dispute.status !== "lost") return ignored("dispute_not_lost");
  const chargeId = idOf(dispute.charge);
  return chargeId ? onChargeRefunded(eventId, chargeId, "dispute_lost") : ignored("missing_fields");
}

/** Applies one verified webhook event. Throws when Stripe or the database
 * cannot be reached (the route answers 503 and Stripe retries). */
export async function handleStripeEvent(event: unknown): Promise<StripeOutcome> {
  if (!isObject(event)) return ignored("invalid");
  const type = str(event.type);
  const eventId = str(event.id);
  const data = isObject(event.data) && isObject(event.data.object) ? event.data.object : null;
  const objectId = data ? str(data.id) : null;
  if (!type || !eventId || !objectId) return ignored("invalid");
  switch (type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return onCheckoutCompleted(objectId);
    case "checkout.session.async_payment_failed":
      return ignored("async_payment_failed");
    case "invoice.paid":
      return grantFromInvoice(objectId, "invoice");
    case "customer.subscription.updated":
      return onSubscriptionUpdated(eventId, objectId);
    case "customer.subscription.deleted":
      return onSubscriptionDeleted(eventId, objectId);
    case "charge.refunded":
      return onChargeRefunded(eventId, objectId);
    case "charge.dispute.closed":
      return onDisputeClosed(eventId, objectId);
    default:
      return ignored("unhandled_type");
  }
}
