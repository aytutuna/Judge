/**
 * Web purchases through Stripe Checkout: the buyer's customer record, the
 * checkout and portal sessions, and cancelling when the account goes away.
 * What a payment grants is applied by lib/stripe-webhook.ts through the same
 * ledger the store purchases use.
 */

import { ensureEntitlementTables, entitlementWriteBatch } from "./entitlements";
import { getDb } from "./db";
import { STORE_PRODUCTS } from "./pricing";
import { signal } from "./signals";
import {
  priceLookupKey,
  stripeEnabled,
  stripeKeyIsTest,
  stripeRequest,
  stripeSecretKey,
  stripeManagedPayments,
  stripeTaxEnabled,
  StripeError,
  taxModeFor,
} from "./stripe";

export type WebProduct = "pack_1" | "pack_10" | "monthly";

export function isWebProduct(v: unknown): v is WebProduct {
  return typeof v === "string" && Object.hasOwn(STORE_PRODUCTS, v);
}

/** Whether the configured key is a live one. */
const liveKey = (): boolean => !stripeKeyIsTest();

export async function customerIdOf(userId: string, live: boolean = liveKey()): Promise<string | null> {
  await ensureEntitlementTables();
  const rs = await (await getDb()).execute({
    sql: "SELECT customer_id FROM stripe_customers WHERE user_id = ? AND livemode = ?",
    args: [userId, live ? 1 : 0],
  });
  return rs.rows[0] ? String(rs.rows[0].customer_id) : null;
}

/** Forgets one stale customer id, and only that one: a newer row stays. */
async function dropCustomer(userId: string, live: boolean, customerId: string): Promise<void> {
  await entitlementWriteBatch([
    { sql: "DELETE FROM stripe_customers WHERE user_id = ? AND livemode = ? AND customer_id = ?", args: [userId, live ? 1 : 0, customerId] },
  ]);
}

/** The account's customer for this key's mode: the stored one, else a new
 * one made now. A lost race keeps the stored row and removes the spare. */
async function ensureCustomer(userId: string, email: string): Promise<string> {
  const stored = await customerIdOf(userId);
  if (stored) return stored;
  const created = await stripeRequest<{ id: string }>("POST", "/v1/customers", { email, metadata: { user_id: userId } });
  await saveCustomer(userId, created.id, liveKey());
  const winner = (await customerIdOf(userId)) ?? created.id;
  if (winner !== created.id) await stripeRequest("DELETE", `/v1/customers/${encodeURIComponent(created.id)}`).catch(() => {});
  return winner;
}

export async function userOfCustomer(customerId: string): Promise<string | null> {
  await ensureEntitlementTables();
  const rs = await (await getDb()).execute({ sql: "SELECT user_id FROM stripe_customers WHERE customer_id = ?", args: [customerId] });
  return rs.rows[0] ? String(rs.rows[0].user_id) : null;
}

/** Remembers which customer is this account's. The first one stays. */
export async function saveCustomer(userId: string, customerId: string, live: boolean): Promise<void> {
  await ensureEntitlementTables();
  await entitlementWriteBatch([
    {
      sql: "INSERT INTO stripe_customers (user_id, livemode, customer_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
      args: [userId, live ? 1 : 0, customerId, new Date().toISOString()],
    },
  ]);
}

/** The account's other plans the ledger shows as running, with their ids. */
export async function otherActivePlans(userId: string, subId: string): Promise<{ source: string; id: string }[]> {
  await ensureEntitlementTables();
  const rs = await (await getDb()).execute({
    sql: `SELECT source, original_transaction_id FROM subscriptions
          WHERE user_id = ? AND status = 'active' AND period_end > ? AND original_transaction_id <> ?`,
    args: [userId, new Date().toISOString(), subId],
  });
  return rs.rows.map((r) => ({ source: String(r.source), id: String(r.original_transaction_id) }));
}

const CLAIM_MS = 2 * 60_000;

/** Takes the account's plan claim for one webhook call. False when another
 * call holds it; a claim older than two minutes belongs to a crashed call
 * and is taken over. */
export async function claimPlan(userId: string, subId: string): Promise<boolean> {
  await ensureEntitlementTables();
  const now = new Date();
  const [rs] = await entitlementWriteBatch([
    {
      sql: `INSERT INTO stripe_plan_claims (user_id, sub_id, created_at) VALUES (?, ?, ?)
            ON CONFLICT (user_id) DO UPDATE SET sub_id = excluded.sub_id, created_at = excluded.created_at
            WHERE stripe_plan_claims.created_at < ?`,
      args: [userId, subId, now.toISOString(), new Date(now.getTime() - CLAIM_MS).toISOString()],
    },
  ]);
  return rs.rowsAffected === 1;
}

export async function releasePlan(userId: string, subId: string): Promise<void> {
  await entitlementWriteBatch([{ sql: "DELETE FROM stripe_plan_claims WHERE user_id = ? AND sub_id = ?", args: [userId, subId] }]);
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

/** What Stripe says of the customer's plans: "live" (active or trialing),
 * "past_due" (the card needs fixing) or null. */
async function planStatus(customer: string): Promise<"live" | "past_due" | null> {
  const list = await stripeRequest<{ data?: { status?: string }[] }>("GET", "/v1/subscriptions", { customer, status: "all", limit: 20 });
  const statuses = (list.data ?? []).map((s) => s.status);
  if (statuses.some((s) => s === "active" || s === "trialing")) return "live";
  return statuses.includes("past_due") ? "past_due" : null;
}

/** Whether Stripe has the account's web plan as past due (the card was refused). False without a customer or when Stripe cannot be asked. */
export async function webPlanPastDue(userId: string): Promise<boolean> {
  try {
    const customer = await customerIdOf(userId);
    return customer !== null && (await planStatus(customer)) === "past_due";
  } catch (e) {
    console.error("[stripe] plan status failed:", e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** A hosted Checkout page for one product: `{ url }`, `{ refused }` when the
 * account already has a monthly plan in Stripe, or null when the product's
 * price is not set up there. */
export async function createCheckoutUrl(g: {
  userId: string;
  email: string;
  product: WebProduct;
  country: string | null;
  /** The ledger holds a web plan for the account. */
  webPlanInLedger?: boolean;
}): Promise<{ url: string } | { refused: "plan_exists" } | null> {
  if (!stripeEnabled()) throw new Error("Stripe is not configured");
  const price = await priceId(g.product, g.country);
  if (!price) return null;
  const subscription = STORE_PRODUCTS[g.product].kind === "subscription";
  const managed = stripeManagedPayments();
  // Managed Payments collects the address and works out tax itself.
  const tax = !managed && stripeTaxEnabled();
  const meta = { user_id: g.userId, product_id: g.product };
  const origin = returnOrigin();
  const open = (customer: string) =>
    stripeRequest<{ url?: string }>("POST", "/v1/checkout/sessions", {
      mode: subscription ? "subscription" : "payment",
      line_items: [{ price, quantity: 1 }],
      client_reference_id: g.userId,
      metadata: meta,
      ...(subscription ? { subscription_data: { metadata: meta } } : { payment_intent_data: { metadata: meta } }),
      customer,
      ...(managed ? { managed_payments: { enabled: true } } : {}),
      ...(tax
        ? { customer_update: { address: "auto", name: "auto" }, automatic_tax: { enabled: true }, billing_address_collection: "required" }
        : {}),
      success_url: `${origin}/upgrade?checkout=done`,
      cancel_url: `${origin}/pricing`,
    });
  const done = (r: { url?: string }) => (r.url ? { url: r.url } : null);
  let customer = await ensureCustomer(g.userId, g.email);
  if (subscription) {
    // Ask Stripe, not only the ledger: a plan whose webhook has not arrived yet counts.
    const status = await planStatus(customer).catch((e: unknown) => {
      if (e instanceof StripeError && e.code === "resource_missing") return null;
      throw e;
    });
    if (status === "live" || (status === null && g.webPlanInLedger)) return { refused: "plan_exists" };
    // A card that failed is fixed in the portal; a new plan would double up.
    if (status === "past_due") return done(await stripeRequest("POST", "/v1/billing_portal/sessions", { customer, return_url: `${origin}/billing` }));
  }
  try {
    return done(await open(customer));
  } catch (e) {
    // The stored customer was deleted in Stripe: make a new one, once.
    if (!(e instanceof StripeError && e.code === "resource_missing" && e.param === "customer")) throw e;
    await dropCustomer(g.userId, liveKey(), customer);
    customer = await ensureCustomer(g.userId, g.email);
    return done(await open(customer));
  }
}

/** The Stripe page where a buyer changes or cancels the plan; null without a customer record. */
export async function createPortalUrl(userId: string): Promise<string | null> {
  const customer = await customerIdOf(userId);
  if (!customer) return null;
  const session = await stripeRequest<{ url?: string }>("POST", "/v1/billing_portal/sessions", {
    customer,
    return_url: `${returnOrigin()}/billing`,
  });
  return session.url ?? null;
}

async function deleteCustomer(customerId: string): Promise<boolean> {
  try {
    await stripeRequest("DELETE", `/v1/customers/${encodeURIComponent(customerId)}`);
    return true;
  } catch (e) {
    return e instanceof StripeError && e.code === "resource_missing";
  }
}

/** Deleting a Stripe customer cancels its plan at once. Run before the
 * account's rows go. Account deletion never waits on Stripe: a customer that
 * cannot be deleted now is kept (the id only) for retryPendingStripeCancels. */
export async function cancelStripePlan(userId: string): Promise<void> {
  await ensureEntitlementTables();
  const rs = await (await getDb()).execute({ sql: "SELECT customer_id FROM stripe_customers WHERE user_id = ?", args: [userId] });
  for (const row of rs.rows) {
    const customer = String(row.customer_id);
    if (stripeSecretKey() !== null && (await deleteCustomer(customer))) continue;
    await entitlementWriteBatch([
      { sql: "INSERT INTO stripe_pending_cancels (customer_id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING", args: [customer, new Date().toISOString()] },
    ]);
    signal("stripe_cancel_pending", `customer=${customer}`);
  }
}

/** The daily retry of the cancels above. Returns how many went through; each
 * one still pending raises the alert again. */
export async function retryPendingStripeCancels(): Promise<number> {
  await ensureEntitlementTables();
  const db = await getDb();
  const rs = await db.execute("SELECT customer_id, created_at FROM stripe_pending_cancels");
  let cleared = 0;
  for (const row of rs.rows) {
    const customer = String(row.customer_id);
    if (stripeSecretKey() !== null && (await deleteCustomer(customer))) {
      await entitlementWriteBatch([{ sql: "DELETE FROM stripe_pending_cancels WHERE customer_id = ?", args: [customer] }]);
      cleared += 1;
    } else {
      const stale = Date.now() - Date.parse(String(row.created_at)) > 3 * 24 * 3600_000;
      signal("stripe_cancel_pending", `customer=${customer}${stale ? " stale" : ""}`);
    }
  }
  return cleared;
}
