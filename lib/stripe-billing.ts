/**
 * Web purchases through Stripe Checkout: the buyer's customer record, the
 * checkout and portal sessions, and cancelling when the account goes away.
 * What a payment grants is applied by lib/stripe-webhook.ts through the same
 * ledger the store purchases use.
 */

import { ensureEntitlementTables, entitlementWriteBatch } from "./entitlements";
import { getDb } from "./db";
import { STORE_PRODUCTS } from "./pricing";
import {
  priceLookupKey,
  stripeEnabled,
  stripeRequest,
  stripeTaxEnabled,
  StripeError,
  taxModeFor,
} from "./stripe";

export type WebProduct = "pack_1" | "pack_10" | "monthly";

export function isWebProduct(v: unknown): v is WebProduct {
  return typeof v === "string" && Object.hasOwn(STORE_PRODUCTS, v);
}

export async function customerIdOf(userId: string): Promise<string | null> {
  await ensureEntitlementTables();
  const rs = await (await getDb()).execute({ sql: "SELECT customer_id FROM stripe_customers WHERE user_id = ?", args: [userId] });
  return rs.rows[0] ? String(rs.rows[0].customer_id) : null;
}

export async function userOfCustomer(customerId: string): Promise<string | null> {
  await ensureEntitlementTables();
  const rs = await (await getDb()).execute({ sql: "SELECT user_id FROM stripe_customers WHERE customer_id = ?", args: [customerId] });
  return rs.rows[0] ? String(rs.rows[0].user_id) : null;
}

/** Remembers which customer is this account's. The first one stays. */
export async function saveCustomer(userId: string, customerId: string): Promise<void> {
  await ensureEntitlementTables();
  await entitlementWriteBatch([
    {
      sql: "INSERT INTO stripe_customers (user_id, customer_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
      args: [userId, customerId, new Date().toISOString()],
    },
  ]);
}

export async function eventHandled(eventId: string): Promise<boolean> {
  await ensureEntitlementTables();
  const rs = await (await getDb()).execute({ sql: "SELECT 1 FROM stripe_events WHERE event_id = ?", args: [eventId] });
  return rs.rows.length > 0;
}

export async function markEventHandled(eventId: string): Promise<void> {
  await entitlementWriteBatch([
    { sql: "INSERT INTO stripe_events (event_id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING", args: [eventId, new Date().toISOString()] },
  ]);
}

type PriceList = { data?: { id?: string }[] };

async function priceId(product: WebProduct, country: string | null): Promise<string | null> {
  const key = priceLookupKey(product, taxModeFor(country));
  const list = await stripeRequest<PriceList>("GET", "/v1/prices", { lookup_keys: [key], active: true, limit: 1 });
  return list.data?.[0]?.id ?? null;
}

function returnOrigin(): string {
  try {
    return new URL(process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_SITE_URL || "").origin;
  } catch {
    return "http://localhost:3000";
  }
}

/** A hosted Checkout page for one product; null when its price is not set up in Stripe. */
export async function createCheckoutUrl(g: {
  userId: string;
  email: string;
  product: WebProduct;
  country: string | null;
}): Promise<string | null> {
  if (!stripeEnabled()) throw new Error("Stripe is not configured");
  const price = await priceId(g.product, g.country);
  if (!price) return null;
  const subscription = STORE_PRODUCTS[g.product].kind === "subscription";
  const customer = await customerIdOf(g.userId);
  const tax = stripeTaxEnabled();
  const meta = { user_id: g.userId, product_id: g.product };
  const origin = returnOrigin();
  const session = await stripeRequest<{ url?: string }>("POST", "/v1/checkout/sessions", {
    mode: subscription ? "subscription" : "payment",
    line_items: [{ price, quantity: 1 }],
    client_reference_id: g.userId,
    metadata: meta,
    ...(subscription ? { subscription_data: { metadata: meta } } : { payment_intent_data: { metadata: meta } }),
    ...(customer
      ? { customer, ...(tax ? { customer_update: { address: "auto", name: "auto" } } : {}) }
      : { customer_email: g.email, ...(subscription ? {} : { customer_creation: "always" }) }),
    ...(tax ? { automatic_tax: { enabled: true }, billing_address_collection: "required" } : {}),
    success_url: `${origin}/pricing?checkout=done`,
    cancel_url: `${origin}/pricing`,
  });
  return session.url ?? null;
}

/** The Stripe page where a buyer changes or cancels the plan; null without a customer record. */
export async function createPortalUrl(userId: string): Promise<string | null> {
  const customer = await customerIdOf(userId);
  if (!customer) return null;
  const session = await stripeRequest<{ url?: string }>("POST", "/v1/billing_portal/sessions", {
    customer,
    return_url: `${returnOrigin()}/pricing`,
  });
  return session.url ?? null;
}

/** Deleting a Stripe customer cancels its plan at once. Run before the
 * account's rows go; throws when Stripe cannot be reached, so the deletion
 * can be tried again. Without Stripe set up there is nothing to cancel. */
export async function cancelStripePlan(userId: string): Promise<void> {
  if (!stripeEnabled()) return;
  const customer = await customerIdOf(userId);
  if (!customer) return;
  try {
    await stripeRequest("DELETE", `/v1/customers/${encodeURIComponent(customer)}`);
  } catch (e) {
    if (e instanceof StripeError && e.code === "resource_missing") return;
    throw e;
  }
}
