import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "verdict-stripe-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;
process.env.BETTER_AUTH_SECRET = "test-secret-".padEnd(48, "x");
process.env.BETTER_AUTH_URL = "http://localhost:3600";

const { createDevSession } = await import("../lib/auth");
const ent = await import("../lib/entitlements");
const { getDb } = await import("../lib/db");
const { verifyStripeSignature, encodeForm, taxModeFor, priceLookupKey } = await import("../lib/stripe");
const { POST: webhook } = await import("../app/api/v1/webhooks/stripe/route");
const { POST: checkout } = await import("../app/api/v1/billing/checkout/route");
const { POST: portal } = await import("../app/api/v1/billing/portal/route");
const { DELETE: deleteMe } = await import("../app/api/v1/me/route");
const { GET: getConfig } = await import("../app/api/v1/config/route");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

const SECRET = "whsec_test_0123456789";
const DAY = 24 * 60 * 60 * 1000;
const sec = (ms: number) => Math.floor(ms / 1000);

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_dummy");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("ALLOW_SANDBOX_PURCHASES", "1");
  vi.stubEnv("STRIPE_TEST_GRANTS", "1");
  vi.stubEnv("STRIPE_TAX_ENABLED", "");
  vi.stubEnv("STRIPE_MANAGED_PAYMENTS", "");
  vi.stubEnv("CLOUDFLARE_PROXY", "1");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

let seq = 0;
const uid = () => `${Date.now()}${++seq}`;

async function newUser() {
  const session = await createDevSession(`stripe${uid()}@verdict.local`);
  await ent.revokeAll(session.user.id, { externalId: `reset:${session.user.id}` });
  return session;
}

/** A stand-in for api.stripe.com: answers `METHOD /path` from `objects`. */
function fakeStripe(objects: Record<string, unknown> = {}) {
  const calls: { method: string; path: string; query: URLSearchParams; form: URLSearchParams; headers: Headers }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const form = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
    calls.push({ method, path: url.pathname, query: url.searchParams, form, headers: new Headers(init?.headers) });
    let found = objects[`${method} ${url.pathname}`];
    if (typeof found === "function") found = (found as (c: (typeof calls)[number]) => unknown)(calls.at(-1)!);
    if (found instanceof Response) return found.clone();
    if (found === undefined) {
      return new Response(JSON.stringify({ error: { code: "resource_missing", message: "No such thing" } }), { status: 404 });
    }
    return new Response(JSON.stringify(found), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { calls, objects };
}

function signed(body: string, opts: { at?: number; secret?: string } = {}) {
  const t = String(sec(opts.at ?? Date.now()));
  const v1 = createHmac("sha256", opts.secret ?? SECRET).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

const HOOK = "http://localhost:3600/api/v1/webhooks/stripe";

async function send(event: unknown, opts: { header?: string | null; at?: number } = {}) {
  const body = JSON.stringify(event);
  const header = opts.header === undefined ? signed(body, { at: opts.at }) : opts.header;
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "203.0.113.5" };
  if (header !== null) headers["stripe-signature"] = header;
  const res = await webhook(new Request(HOOK, { method: "POST", headers, body }));
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

const evt = (type: string, objectId: string, id = `evt_${uid()}`) => ({ id, type, data: { object: { id: objectId } } });

const query = async (sql: string, args: (string | number)[] = []) => (await (await getDb()).execute({ sql, args })).rows;

const credits = async (userId: string) => (await ent.getEntitlement(userId)).credits;

function packSession(userId: string, over: Record<string, unknown> = {}) {
  return {
    id: `cs_${uid()}`,
    status: "complete",
    mode: "payment",
    payment_status: "paid",
    livemode: true,
    client_reference_id: userId,
    customer: `cus_${uid()}`,
    payment_intent: `pi_${uid()}`,
    metadata: { user_id: userId, product_id: "pack_10" },
    ...over,
  };
}

/** A paid plan invoice and its subscription, keyed for fakeStripe. */
function plan(userId: string, over: { sub?: Record<string, unknown>; invoice?: Record<string, unknown>; start?: number; end?: number } = {}) {
  const subId = `sub_${uid()}`;
  const invoiceId = `in_${uid()}`;
  const customer = `cus_${uid()}`;
  const start = over.start ?? Date.now() - 2 * DAY;
  const end = over.end ?? Date.now() + 28 * DAY;
  const sub = {
    id: subId,
    status: "active",
    livemode: true,
    customer,
    cancel_at_period_end: false,
    cancel_at: null,
    latest_invoice: invoiceId,
    metadata: { user_id: userId, product_id: "monthly" },
    ...over.sub,
  };
  const invoice = {
    id: invoiceId,
    status: "paid",
    livemode: true,
    billing_reason: "subscription_create",
    parent: { subscription_details: { subscription: subId } },
    lines: { data: [{ period: { start: sec(start), end: sec(end) } }] },
    ...over.invoice,
  };
  return {
    subId,
    invoiceId,
    customer,
    end,
    objects: {
      [`GET /v1/subscriptions/${subId}`]: sub,
      [`GET /v1/invoices/${invoiceId}`]: invoice,
    } as Record<string, unknown>,
  };
}

describe("signature check", () => {
  const body = '{"id":"evt_1"}';
  const now = new Date("2026-11-28T12:00:00Z");
  const header = (t: number, secret = SECRET, payload = body) =>
    `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;

  it("accepts a good signature, also among several v1 values", async () => {
    const t = sec(now.getTime());
    expect(await verifyStripeSignature(body, header(t), SECRET, now)).toBe(true);
    expect(await verifyStripeSignature(body, `t=${t},v1=${"0".repeat(64)},${header(t).split(",")[1]}`, SECRET, now)).toBe(true);
  });

  it("refuses a wrong secret, a changed body, a short or missing value", async () => {
    const t = sec(now.getTime());
    expect(await verifyStripeSignature(body, header(t, "whsec_other"), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body + " ", header(t), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=abcd`, SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t}`, SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, `v1=${header(t).split("v1=")[1]}`, SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, null, SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, "garbage", SECRET, now)).toBe(false);
  });

  it("refuses a stale or future timestamp, accepts the edge of the five minutes", async () => {
    const t = sec(now.getTime());
    expect(await verifyStripeSignature(body, header(t - 301), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, header(t + 301), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, header(t - 299), SECRET, now)).toBe(true);
  });

  it("the route answers 400 for a bad or stale signature and does not touch the ledger", async () => {
    const stripe = fakeStripe();
    const e = evt("invoice.paid", "in_x");
    expect((await send(e, { header: "t=1,v1=00" })).status).toBe(400);
    expect((await send(e, { header: null })).status).toBe(400);
    expect((await send(e, { at: Date.now() - 10 * 60_000 })).status).toBe(400);
    expect(stripe.calls).toHaveLength(0);
  });
});

describe("body cap", () => {
  it("413 past the cap before the signature is looked at, whatever Content-Length says", async () => {
    // A body that never ends: only a hard limit on the stream stops it.
    let cancelled = false;
    const chunk = new Uint8Array(64 * 1024).fill(120);
    const chunked = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = await webhook(
      new Request(HOOK, { method: "POST", headers: { "content-length": "10", "stripe-signature": "t=1,v1=00" }, body: chunked, duplex: "half" } as RequestInit),
    );
    expect(res.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(console.warn).not.toHaveBeenCalledWith("[signal:webhook_bad_secret]");
  });
});

describe("helpers", () => {
  it("encodes nested form values the way Stripe reads them", () => {
    expect(
      encodeForm({ mode: "payment", line_items: [{ price: "price_1", quantity: 1 }], metadata: { a: "x y" }, skip: undefined, off: false }),
    ).toBe("mode=payment&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Ba%5D=x%20y&off=false");
  });

  it("tax is included in the EU, UK and Australia, added elsewhere", () => {
    for (const c of ["DE", "FR", "GB", "AU", "SE"]) expect(taxModeFor(c)).toBe("inclusive");
    for (const c of ["US", "CA", "JP", null]) expect(taxModeFor(c)).toBe("exclusive");
    expect(priceLookupKey("pack_10", "inclusive", {})).toBe("judge_pack_10_inclusive");
    expect(priceLookupKey("monthly", "exclusive", { STRIPE_PRICE_KEY_PREFIX: "jdg" })).toBe("jdg_monthly_exclusive");
  });
});

describe("switched off", () => {
  it("answers 503 not_configured everywhere and reports webCheckout false", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const stripe = fakeStripe();
    const { token } = await newUser();
    const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    expect((await send(evt("invoice.paid", "in_x"))).status).toBe(503);
    const co = await checkout(new Request("http://localhost:3600/api/v1/billing/checkout", { method: "POST", headers: auth, body: '{"product":"pack_1"}' }));
    expect(co.status).toBe(503);
    expect(await co.json()).toMatchObject({ code: "not_configured" });
    expect((await portal(new Request("http://localhost:3600/api/v1/billing/portal", { method: "POST", headers: auth }))).status).toBe(503);
    expect((await (getConfig(new Request("http://localhost:3600/api/v1/config")).json() as Promise<{ pricing: { webCheckout: boolean } }>)).pricing.webCheckout).toBe(false);
    expect(stripe.calls).toHaveLength(0);
  });

  it("a test key without STRIPE_TEST_GRANTS=1 is off: no webCheckout, checkout and webhook refused", async () => {
    vi.stubEnv("STRIPE_TEST_GRANTS", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_dummy");
    const stripe = fakeStripe();
    const { token } = await newUser();
    const co = await checkout(new Request("http://localhost:3600/api/v1/billing/checkout", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: '{"product":"pack_1"}' }));
    expect(co.status).toBe(503);
    expect((await send(evt("invoice.paid", "in_x"))).status).toBe(503);
    const body = (await getConfig(new Request("http://localhost:3600/api/v1/config")).json()) as { pricing: { webCheckout: boolean } };
    expect(body.pricing.webCheckout).toBe(false);
    expect(stripe.calls).toHaveLength(0);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_dummy");
    expect(((await getConfig(new Request("http://localhost:3600/api/v1/config")).json()) as { pricing: { webCheckout: boolean } }).pricing.webCheckout).toBe(true);
  });

  it("needs the webhook secret too", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect((await send(evt("invoice.paid", "in_x"))).status).toBe(503);
  });

  it("reports webCheckout true when both are set", async () => {
    const body = (await getConfig(new Request("http://localhost:3600/api/v1/config")).json()) as { pricing: { webCheckout: boolean } };
    expect(body.pricing.webCheckout).toBe(true);
  });
});

describe("credit packs", () => {
  it("grants the pack once, however many events name it", async () => {
    const { user } = await newUser();
    const session = packSession(user.id);
    fakeStripe({ [`GET /v1/checkout/sessions/${session.id}`]: session });
    const first = await send(evt("checkout.session.completed", session.id));
    expect(first).toEqual({ status: 200, json: { ok: true, applied: true, action: "credits_purchased" } });
    expect(await credits(user.id)).toBe(10);
    // Another event for the same session: the ledger already has the payment.
    expect((await send(evt("checkout.session.completed", session.id))).json).toMatchObject({ applied: false });
    // A retry of the same event id is answered without looking again.
    const e = evt("checkout.session.completed", session.id);
    await send(e);
    expect((await send(e)).json).toEqual({ ok: true, duplicate: true });
    expect(await credits(user.id)).toBe(10);
    expect(await query("SELECT customer_id FROM stripe_customers WHERE user_id = ?", [user.id])).toEqual([{ customer_id: session.customer }]);
  });

  it("an unpaid or unfinished session grants nothing", async () => {
    const { user } = await newUser();
    const unpaid = packSession(user.id, { payment_status: "unpaid" });
    const open = packSession(user.id, { status: "open" });
    fakeStripe({ [`GET /v1/checkout/sessions/${unpaid.id}`]: unpaid, [`GET /v1/checkout/sessions/${open.id}`]: open });
    expect((await send(evt("checkout.session.completed", unpaid.id))).json).toMatchObject({ ignored: true, reason: "not_paid" });
    expect((await send(evt("checkout.session.completed", open.id))).json).toMatchObject({ ignored: true });
    expect(await credits(user.id)).toBe(0);
  });

  it("takes the object from Stripe, not from the payload", async () => {
    const { user } = await newUser();
    const session = packSession(user.id, { metadata: { user_id: user.id, product_id: "pack_1" } });
    fakeStripe({ [`GET /v1/checkout/sessions/${session.id}`]: session });
    const forged = { ...evt("checkout.session.completed", session.id), data: { object: { id: session.id, metadata: { product_id: "pack_10" }, client_reference_id: "someone-else" } } };
    await send(forged);
    expect(await credits(user.id)).toBe(1);
  });

  it("test-mode payments count only with STRIPE_TEST_GRANTS=1, not ALLOW_SANDBOX_PURCHASES, and are marked", async () => {
    vi.stubEnv("STRIPE_TEST_GRANTS", "");
    // A live key that reaches a test-mode object (a stray webhook): refused too.
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_dummy");
    const { user } = await newUser();
    const session = packSession(user.id, { livemode: false });
    fakeStripe({ [`GET /v1/checkout/sessions/${session.id}`]: session });
    expect((await send(evt("checkout.session.completed", session.id))).json).toMatchObject({ ignored: true, reason: "sandbox" });
    expect(await credits(user.id)).toBe(0);
    vi.stubEnv("STRIPE_TEST_GRANTS", "1");
    vi.stubEnv("ALLOW_SANDBOX_PURCHASES", "");
    expect((await send(evt("checkout.session.completed", session.id))).json).toMatchObject({ applied: true });
    expect(await credits(user.id)).toBe(10);
    const rows = await query("SELECT environment FROM entitlement_grants WHERE user_id = ? AND source = 'web'", [user.id]);
    expect(rows).toEqual([{ environment: "sandbox" }]);
  });

  it("a payment stamped with an account that is gone is alerted and acknowledged", async () => {
    const session = packSession("nobody-here");
    fakeStripe({ [`GET /v1/checkout/sessions/${session.id}`]: session });
    expect((await send(evt("checkout.session.completed", session.id))).json).toMatchObject({ ignored: true, reason: "account_gone" });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("[signal:purchase_unmatched]"));
  });

  it("a full refund takes unused credits back to 0 and used verdicts stay used", async () => {
    const { user } = await newUser();
    const session = packSession(user.id);
    const charge = { id: `ch_${uid()}`, livemode: true, refunded: true, payment_intent: { id: session.payment_intent, metadata: { product_id: "pack_10" } } };
    fakeStripe({ [`GET /v1/checkout/sessions/${session.id}`]: session, [`GET /v1/charges/${charge.id}`]: charge });
    await send(evt("checkout.session.completed", session.id));
    for (let i = 0; i < 4; i++) {
      const r = await ent.reservePremiumVerdict(user.id);
      if (!r.ok) throw new Error("expected a reservation");
      await ent.consumePremiumVerdict(r.reservation.id, `v-${uid()}`);
    }
    expect(await credits(user.id)).toBe(6);
    expect((await send(evt("charge.refunded", charge.id))).json).toMatchObject({ applied: true, action: "refund" });
    expect(await credits(user.id)).toBe(0);
    // Refunded once.
    expect((await send(evt("charge.refunded", charge.id))).json).toMatchObject({ applied: false });
    expect(await credits(user.id)).toBe(0);
  });

  it("a part refund changes nothing", async () => {
    const { user } = await newUser();
    const session = packSession(user.id);
    const charge = { id: `ch_${uid()}`, livemode: true, refunded: false, payment_intent: { id: session.payment_intent, metadata: { product_id: "pack_10" } } };
    fakeStripe({ [`GET /v1/checkout/sessions/${session.id}`]: session, [`GET /v1/charges/${charge.id}`]: charge });
    await send(evt("checkout.session.completed", session.id));
    expect((await send(evt("charge.refunded", charge.id))).json).toMatchObject({ ignored: true, reason: "partial_refund" });
    expect(await credits(user.id)).toBe(10);
  });
});

describe("delayed payments and disputes", () => {
  it("a delayed payment grants when it succeeds, nothing when it fails", async () => {
    const { user } = await newUser();
    const pending = packSession(user.id, { payment_status: "unpaid" });
    fakeStripe({ [`GET /v1/checkout/sessions/${pending.id}`]: pending });
    expect((await send(evt("checkout.session.completed", pending.id))).json).toMatchObject({ reason: "not_paid" });
    expect((await send(evt("checkout.session.async_payment_failed", pending.id))).json).toMatchObject({ ignored: true, reason: "async_payment_failed" });
    expect(await credits(user.id)).toBe(0);
    const paid = { ...pending, payment_status: "paid" };
    fakeStripe({ [`GET /v1/checkout/sessions/${pending.id}`]: paid });
    expect((await send(evt("checkout.session.async_payment_succeeded", pending.id))).json).toMatchObject({ applied: true, action: "credits_purchased" });
    expect(await credits(user.id)).toBe(10);
  });

  it("a lost dispute takes a pack's credits back like a refund; a won one does not", async () => {
    const { user } = await newUser();
    const session = packSession(user.id);
    const charge = { id: `ch_${uid()}`, livemode: true, refunded: false, payment_intent: { id: session.payment_intent, metadata: { product_id: "pack_10" } } };
    const won = { id: `dp_${uid()}`, status: "won", charge: charge.id };
    const lost = { id: `dp_${uid()}`, status: "lost", charge: charge.id };
    fakeStripe({
      [`GET /v1/checkout/sessions/${session.id}`]: session,
      [`GET /v1/charges/${charge.id}`]: charge,
      [`GET /v1/disputes/${won.id}`]: won,
      [`GET /v1/disputes/${lost.id}`]: lost,
    });
    await send(evt("checkout.session.completed", session.id));
    expect((await send(evt("charge.dispute.closed", won.id))).json).toMatchObject({ ignored: true, reason: "dispute_not_lost" });
    expect(await credits(user.id)).toBe(10);
    expect((await send(evt("charge.dispute.closed", lost.id))).json).toMatchObject({ applied: true, action: "refund" });
    expect(await credits(user.id)).toBe(0);
  });

  it("a lost dispute on a plan's latest invoice ends access", async () => {
    const { user } = await newUser();
    const p = plan(user.id);
    const charge = { id: `ch_${uid()}`, livemode: true, refunded: false, payment_intent: { id: `pi_${uid()}`, metadata: {} } };
    const dispute = { id: `dp_${uid()}`, status: "lost", charge: charge.id };
    fakeStripe({
      ...p.objects,
      [`GET /v1/charges/${charge.id}`]: charge,
      [`GET /v1/disputes/${dispute.id}`]: dispute,
      "GET /v1/invoice_payments": { data: [{ invoice: p.invoiceId }] },
    });
    await send(evt("invoice.paid", p.invoiceId));
    expect((await send(evt("charge.dispute.closed", dispute.id))).json).toMatchObject({ applied: true, action: "refund" });
    expect((await ent.getEntitlement(user.id)).subscription).toBeNull();
  });
});

describe("lost dispute on a plan", () => {
  it("cancels the subscription and ends access even when an earlier invoice was disputed", async () => {
    const { user } = await newUser();
    const p = plan(user.id);
    const charge = { id: `ch_${uid()}`, livemode: true, refunded: false, payment_intent: { id: `pi_${uid()}`, metadata: {} } };
    const dispute = { id: `dp_${uid()}`, status: "lost", charge: charge.id };
    const stripe = fakeStripe({
      ...p.objects,
      [`GET /v1/charges/${charge.id}`]: charge,
      [`GET /v1/disputes/${dispute.id}`]: dispute,
      "GET /v1/invoice_payments": { data: [{ invoice: "in_earlier" }] },
      "GET /v1/invoices/in_earlier": { ...(p.objects[`GET /v1/invoices/${p.invoiceId}`] as Record<string, unknown>), id: "in_earlier" },
      [`DELETE /v1/subscriptions/${p.subId}`]: { id: p.subId },
    });
    await send(evt("invoice.paid", p.invoiceId));
    expect((await send(evt("charge.dispute.closed", dispute.id))).json).toMatchObject({ applied: true, action: "refund" });
    expect(stripe.calls.some((c) => c.method === "DELETE" && c.path === `/v1/subscriptions/${p.subId}`)).toBe(true);
    expect((await ent.getEntitlement(user.id)).subscription).toBeNull();
  });
});

describe("monthly plan", () => {
  it("invoice.paid starts the plan, and the checkout event for the same invoice adds nothing", async () => {
    const { user } = await newUser();
    const p = plan(user.id);
    const session = {
      id: `cs_${uid()}`, status: "complete", mode: "subscription", payment_status: "paid", livemode: true,
      client_reference_id: user.id, customer: p.customer, invoice: p.invoiceId,
      metadata: { user_id: user.id, product_id: "monthly" },
    };
    fakeStripe({ ...p.objects, [`GET /v1/checkout/sessions/${session.id}`]: session });
    expect((await send(evt("invoice.paid", p.invoiceId))).json).toEqual({ ok: true, applied: true, action: "subscription_active" });
    expect((await send(evt("checkout.session.completed", session.id))).json).toMatchObject({ applied: false });
    const e = await ent.getEntitlement(user.id);
    expect(e.subscription).toMatchObject({ source: "web", productId: "monthly", willRenew: true, used: 0, cap: 35 });
    expect(new Date(e.subscription!.periodEnd).getTime()).toBe(Math.floor(p.end / 1000) * 1000);
    expect(await query("SELECT count(*) AS n FROM subscriptions WHERE user_id = ?", [user.id])).toEqual([{ n: 1 }]);
  });

  it("a renewal resets the period's usage", async () => {
    const { user } = await newUser();
    const first = plan(user.id, { start: Date.now() - 29 * DAY, end: Date.now() + 3_600_000 });
    fakeStripe(first.objects);
    await send(evt("invoice.paid", first.invoiceId));
    const r = await ent.reservePremiumVerdict(user.id);
    if (!r.ok) throw new Error("expected a reservation");
    await ent.consumePremiumVerdict(r.reservation.id, `v-${uid()}`);
    expect((await ent.getEntitlement(user.id)).subscription?.used).toBe(1);

    const renewal = {
      ...first.objects[`GET /v1/invoices/${first.invoiceId}`] as Record<string, unknown>,
      id: `in_${uid()}`,
      billing_reason: "subscription_cycle",
      lines: { data: [{ period: { start: sec(Date.now() - 1000), end: sec(Date.now() + 30 * DAY) } }] },
    };
    fakeStripe({ ...first.objects, [`GET /v1/invoices/${renewal.id}`]: renewal });
    expect((await send(evt("invoice.paid", String(renewal.id)))).json).toMatchObject({ applied: true });
    expect((await ent.getEntitlement(user.id)).subscription).toMatchObject({ used: 0 });
  });

  it("an unpaid invoice grants nothing", async () => {
    const { user } = await newUser();
    const p = plan(user.id, { invoice: { status: "open" } });
    fakeStripe(p.objects);
    expect((await send(evt("invoice.paid", p.invoiceId))).json).toMatchObject({ ignored: true, reason: "invoice_not_paid" });
    expect((await ent.getEntitlement(user.id)).subscription).toBeNull();
  });

  it("the user comes from the customer record when the metadata lacks one", async () => {
    const { user } = await newUser();
    const session = packSession(user.id);
    const p = plan("", { sub: { metadata: { product_id: "monthly" }, customer: session.customer } });
    fakeStripe({ ...p.objects, [`GET /v1/checkout/sessions/${session.id}`]: session });
    await send(evt("checkout.session.completed", session.id));
    expect((await send(evt("invoice.paid", p.invoiceId))).json).toMatchObject({ applied: true });
    expect((await ent.getEntitlement(user.id)).subscription?.source).toBe("web");
  });

  it("an invoice that names no account yet alerts and answers 503 so Stripe retries", async () => {
    const p = plan("", { sub: { customer: "cus_unknown" } });
    fakeStripe(p.objects);
    const e = evt("invoice.paid", p.invoiceId);
    expect((await send(e)).status).toBe(503);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("[signal:purchase_unmatched]"));
    expect((await send(e)).status).toBe(503);
  });

  it("a first payment or a renewal for an account that is gone cancels the plan in Stripe and alerts", async () => {
    for (const reason of ["subscription_create", "subscription_cycle"]) {
      const p = plan("gone-user", { invoice: { billing_reason: reason } });
      const stripe = fakeStripe({
        ...p.objects,
        "GET /v1/invoice_payments": { data: [{ payment: { payment_intent: "pi_gone" } }] },
        "POST /v1/refunds": { id: "re_gone" },
        [`DELETE /v1/subscriptions/${p.subId}`]: { id: p.subId, status: "canceled" },
      });
      expect((await send(evt("invoice.paid", p.invoiceId))).json, reason).toMatchObject({ ignored: true, reason: "account_gone" });
      expect(stripe.calls.find((c) => c.path === "/v1/refunds")?.form.get("payment_intent"), reason).toBe("pi_gone");
      expect(stripe.calls.some((c) => c.method === "DELETE" && c.path === `/v1/subscriptions/${p.subId}`), reason).toBe(true);
    }
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("account=gone"));
  });

  it("an active store plan counts as the first plan too", async () => {
    const { user } = await newUser();
    await ent.grantSubscription({
      userId: user.id, source: "play_store", externalId: `e-${uid()}`, originalTransactionId: `o-${uid()}`, productId: "monthly",
      periodStart: new Date(Date.now() - DAY).toISOString(), periodEnd: new Date(Date.now() + 29 * DAY).toISOString(), willRenew: true,
    });
    const web = plan(user.id);
    fakeStripe({
      ...web.objects,
      "GET /v1/invoice_payments": { data: [{ payment: { payment_intent: "pi_store_dup" } }] },
      "POST /v1/refunds": { id: "re_2" },
      [`DELETE /v1/subscriptions/${web.subId}`]: { id: web.subId },
    });
    expect((await send(evt("invoice.paid", web.invoiceId))).json).toMatchObject({ ignored: true, reason: "duplicate_plan" });
  });

  it("a first plan Stripe has already cancelled does not count", async () => {
    const { user } = await newUser();
    const first = plan(user.id);
    fakeStripe(first.objects);
    await send(evt("invoice.paid", first.invoiceId));
    // The webhook that ends the first plan has not come yet, but Stripe says it is cancelled.
    Object.assign(first.objects[`GET /v1/subscriptions/${first.subId}`] as Record<string, unknown>, { status: "canceled" });
    const second = plan(user.id);
    fakeStripe({ ...first.objects, ...second.objects });
    expect((await send(evt("invoice.paid", second.invoiceId))).json).toMatchObject({ applied: true });
  });

  it("while another call holds the account's plan claim, the invoice waits for a retry", async () => {
    const { user } = await newUser();
    const { claimPlan, releasePlan } = await import("../lib/stripe-billing");
    const p = plan(user.id);
    fakeStripe(p.objects);
    expect(await claimPlan(user.id, "sub_other")).toBe(true);
    expect(await claimPlan(user.id, p.subId)).toBe(false);
    expect((await send(evt("invoice.paid", p.invoiceId))).status).toBe(503);
    expect((await ent.getEntitlement(user.id)).subscription).toBeNull();
    // A crashed call's claim, older than two minutes, is taken over.
    await query("UPDATE stripe_plan_claims SET created_at = ? WHERE user_id = ?", [new Date(Date.now() - 3 * 60_000).toISOString(), user.id]);
    expect((await send(evt("invoice.paid", p.invoiceId))).json).toMatchObject({ applied: true });
    await releasePlan(user.id, "sub_other");
    expect(await query("SELECT * FROM stripe_plan_claims WHERE user_id = ?", [user.id])).toHaveLength(0);
  });

  it("two invoices for one account paid together leave one active plan", async () => {
    const { user } = await newUser();
    const a = plan(user.id);
    const b = plan(user.id);
    fakeStripe({
      ...a.objects,
      ...b.objects,
      "GET /v1/invoice_payments": { data: [{ payment: { payment_intent: "pi_race" } }] },
      "POST /v1/refunds": { id: "re_3" },
      [`DELETE /v1/subscriptions/${a.subId}`]: { id: a.subId },
      [`DELETE /v1/subscriptions/${b.subId}`]: { id: b.subId },
    });
    await Promise.all([send(evt("invoice.paid", a.invoiceId)), send(evt("invoice.paid", b.invoiceId))]);
    expect(await query("SELECT count(*) AS n FROM subscriptions WHERE user_id = ? AND status = 'active'", [user.id])).toEqual([{ n: 1 }]);
    expect(await query("SELECT * FROM stripe_plan_claims WHERE user_id = ?", [user.id])).toHaveLength(0);
  });

  it("a late invoice.paid for a deleted plan does not reopen it", async () => {
    const { user } = await newUser();
    const p = plan(user.id, { sub: { status: "canceled", ended_at: sec(Date.now() - 1000) } });
    fakeStripe(p.objects);
    expect((await send(evt("invoice.paid", p.invoiceId))).json).toMatchObject({ ignored: true, reason: "subscription_canceled" });
    expect((await ent.getEntitlement(user.id)).subscription).toBeNull();
  });

  it("a second web plan for an account that has one is refunded and cancelled at once", async () => {
    const { user } = await newUser();
    const first = plan(user.id);
    fakeStripe(first.objects);
    await send(evt("invoice.paid", first.invoiceId));
    const second = plan(user.id);
    const stripe = fakeStripe({
      ...first.objects,
      ...second.objects,
      "GET /v1/invoice_payments": { data: [{ payment: { type: "payment_intent", payment_intent: "pi_dup" } }] },
      "POST /v1/refunds": { id: "re_1" },
      [`DELETE /v1/subscriptions/${second.subId}`]: { id: second.subId },
    });
    expect((await send(evt("invoice.paid", second.invoiceId))).json).toMatchObject({ ignored: true, reason: "duplicate_plan" });
    const refund = stripe.calls.find((c) => c.path === "/v1/refunds")!;
    expect(refund.form.get("payment_intent")).toBe("pi_dup");
    expect(stripe.calls.some((c) => c.method === "DELETE" && c.path === `/v1/subscriptions/${second.subId}`)).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("duplicate_plan"));
    const rows = await query("SELECT original_transaction_id FROM subscriptions WHERE user_id = ? AND status = 'active'", [user.id]);
    expect(rows).toEqual([{ original_transaction_id: first.subId }]);
    // The first plan's own renewal is not a duplicate.
    const renewal = { ...(first.objects[`GET /v1/invoices/${first.invoiceId}`] as Record<string, unknown>), id: `in_${uid()}` };
    fakeStripe({ ...first.objects, [`GET /v1/invoices/${renewal.id}`]: renewal });
    expect((await send(evt("invoice.paid", String(renewal.id)))).json).toMatchObject({ applied: true });
  });

  it("cancelling in the portal stops renewing but keeps access to the period end", async () => {
    const { user } = await newUser();
    const p = plan(user.id);
    fakeStripe(p.objects);
    await send(evt("invoice.paid", p.invoiceId));
    (p.objects[`GET /v1/subscriptions/${p.subId}`] as Record<string, unknown>).cancel_at_period_end = true;
    fakeStripe(p.objects);
    expect((await send(evt("customer.subscription.updated", p.subId))).json).toMatchObject({ applied: true, action: "subscription_will_not_renew" });
    const e = await ent.getEntitlement(user.id);
    expect(e.canUsePremium).toBe(true);
    expect(e.subscription?.willRenew).toBe(false);
    // Turned back on before the end.
    (p.objects[`GET /v1/subscriptions/${p.subId}`] as Record<string, unknown>).cancel_at_period_end = false;
    fakeStripe(p.objects);
    await send(evt("customer.subscription.updated", p.subId));
    expect((await ent.getEntitlement(user.id)).subscription?.willRenew).toBe(true);
  });

  it("a failed renewal gives no grace: it stops renewing and access ends at the paid period's end", async () => {
    const { user } = await newUser();
    // The paid period ended an hour ago and the renewal payment failed.
    const p = plan(user.id, { start: Date.now() - 30 * DAY - 3_600_000, end: Date.now() - 3_600_000 });
    fakeStripe(p.objects);
    await send(evt("invoice.paid", p.invoiceId));
    (p.objects[`GET /v1/subscriptions/${p.subId}`] as Record<string, unknown>).status = "past_due";
    fakeStripe(p.objects);
    expect((await send(evt("customer.subscription.updated", p.subId))).json).toMatchObject({ action: "subscription_will_not_renew" });
    const e = await ent.getEntitlement(user.id);
    expect(e.subscription).toBeNull();
    expect(e.canUsePremium).toBe(false);
    // An invoice.payment_failed event is not acted on.
    expect((await send(evt("invoice.payment_failed", p.invoiceId))).json).toMatchObject({ ignored: true, reason: "unhandled_type" });
  });

  it("a deleted subscription ends access at ended_at", async () => {
    const { user } = await newUser();
    const p = plan(user.id);
    fakeStripe(p.objects);
    await send(evt("invoice.paid", p.invoiceId));
    const endedAt = Date.now() - 1000;
    Object.assign(p.objects[`GET /v1/subscriptions/${p.subId}`] as Record<string, unknown>, { status: "canceled", ended_at: sec(endedAt) });
    fakeStripe(p.objects);
    expect((await send(evt("customer.subscription.deleted", p.subId))).json).toMatchObject({ applied: true, action: "subscription_expired" });
    expect((await ent.getEntitlement(user.id)).subscription).toBeNull();

  });

  it("refunding the latest invoice ends the plan; an earlier invoice's refund does not", async () => {
    const { user } = await newUser();
    const p = plan(user.id);
    const intentId = `pi_${uid()}`;
    const charge = { id: `ch_${uid()}`, livemode: true, refunded: true, payment_intent: { id: intentId, metadata: {} } };
    const payments = (invoice: string) => ({ data: [{ invoice }] });
    fakeStripe({ ...p.objects, [`GET /v1/charges/${charge.id}`]: charge, "GET /v1/invoice_payments": payments("in_older") });
    await send(evt("invoice.paid", p.invoiceId));
    // The older invoice is not the plan's latest one.
    const older = { ...(p.objects[`GET /v1/invoices/${p.invoiceId}`] as Record<string, unknown>), id: "in_older" };
    fakeStripe({ ...p.objects, [`GET /v1/invoices/in_older`]: older, [`GET /v1/charges/${charge.id}`]: charge, "GET /v1/invoice_payments": payments("in_older") });
    expect((await send(evt("charge.refunded", charge.id))).json).toMatchObject({ ignored: true, reason: "earlier_invoice" });
    expect((await ent.getEntitlement(user.id)).subscription).not.toBeNull();
    fakeStripe({ ...p.objects, [`GET /v1/charges/${charge.id}`]: charge, "GET /v1/invoice_payments": payments(p.invoiceId) });
    expect((await send(evt("charge.refunded", charge.id))).json).toMatchObject({ applied: true, action: "refund" });
    expect((await ent.getEntitlement(user.id)).subscription).toBeNull();
  });

  it("anything else is acknowledged and ignored", async () => {
    fakeStripe();
    expect((await send(evt("customer.created", "cus_1"))).json).toMatchObject({ ignored: true, reason: "unhandled_type" });
    expect((await send({ hello: 1 })).status).toBe(400);
  });
});

describe("checkout and portal routes", () => {
  const checkoutReq = (token: string | null, body: unknown, headers: Record<string, string> = {}) =>
    checkout(
      new Request("http://localhost:3600/api/v1/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
        body: JSON.stringify(body),
      }),
    );

  const prices = (id = "price_x") => ({
    "GET /v1/prices": { data: [{ id }] },
    "POST /v1/customers": () => ({ id: `cus_new_${uid()}` }),
  });

  it("needs a signed-in account and a known product", async () => {
    fakeStripe(prices());
    expect((await checkoutReq(null, { product: "pack_1" })).status).toBe(401);
    const { token } = await newUser();
    expect((await checkoutReq(token, { product: "pack_100" })).status).toBe(400);
    expect((await checkoutReq(token, {})).status).toBe(400);
  });

  it("picks the tax-inclusive price in Germany and the tax-exclusive one in the US", async () => {
    const { token, user } = await newUser();
    const stripe = fakeStripe({ ...prices("price_de"), "POST /v1/checkout/sessions": { url: "https://checkout.stripe.test/c/1" } });
    const de = await checkoutReq(token, { product: "pack_10" }, { "cf-ipcountry": "DE" });
    expect(await de.json()).toEqual({ url: "https://checkout.stripe.test/c/1" });
    await checkoutReq(token, { product: "monthly" }, { "cf-ipcountry": "US" });
    await checkoutReq(token, { product: "pack_1" });
    const lookups = stripe.calls.filter((c) => c.path === "/v1/prices").map((c) => c.query.get("lookup_keys[0]"));
    expect(lookups).toEqual(["judge_pack_10_inclusive", "judge_monthly_exclusive", "judge_pack_1_exclusive"]);

    const session = stripe.calls.find((c) => c.path === "/v1/checkout/sessions")!;
    expect(session.form.get("mode")).toBe("payment");
    expect(session.form.get("success_url")).toMatch(/\/upgrade\?checkout=done$/);
    expect(session.form.get("line_items[0][price]")).toBe("price_de");
    expect(session.form.get("client_reference_id")).toBe(user.id);
    expect(session.form.get("metadata[product_id]")).toBe("pack_10");
    expect(session.form.get("payment_intent_data[metadata][user_id]")).toBe(user.id);
    expect(session.form.get("customer")).toMatch(/^cus_new_/);
    expect(session.form.get("customer_email")).toBeNull();
    expect(session.form.get("customer_creation")).toBeNull();
    expect(session.form.get("automatic_tax[enabled]")).toBeNull();
    expect(session.form.get("managed_payments[enabled]")).toBeNull();
    expect(session.headers.get("authorization")).toBe("Bearer sk_live_dummy");
    const monthly = stripe.calls.filter((c) => c.path === "/v1/checkout/sessions")[1];
    expect(monthly.form.get("mode")).toBe("subscription");
    expect(monthly.form.get("subscription_data[metadata][product_id]")).toBe("monthly");
    expect(monthly.form.get("customer")).toBe(session.form.get("customer"));
    // One customer made for the three checkouts.
    expect(stripe.calls.filter((c) => c.path === "/v1/customers")).toHaveLength(1);
  });

  it("a stored customer Stripe no longer knows is dropped and made again, once", async () => {
    const { token, user } = await newUser();
    const stripe = fakeStripe({
      ...prices(),
      "POST /v1/checkout/sessions": (c: { form: URLSearchParams }) =>
        c.form.get("customer") === "cus_gone"
          ? new Response(JSON.stringify({ error: { code: "resource_missing", message: "No such customer", param: "customer" } }), { status: 400 })
          : { url: "https://checkout.stripe.test/c/3" },
    });
    const { saveCustomer } = await import("../lib/stripe-billing");
    await saveCustomer(user.id, "cus_gone", true);
    const res = await checkoutReq(token, { product: "pack_1" });
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.test/c/3" });
    expect(stripe.calls.filter((c) => c.path === "/v1/checkout/sessions")).toHaveLength(2);
    const rows = await query("SELECT customer_id FROM stripe_customers WHERE user_id = ?", [user.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].customer_id).toMatch(/^cus_new_/);
  });

  it("drops only the stale id: a customer saved meanwhile stays", async () => {
    const { token, user } = await newUser();
    const { saveCustomer } = await import("../lib/stripe-billing");
    await saveCustomer(user.id, "cus_gone", true);
    const stripe = fakeStripe({
      ...prices(),
      "POST /v1/checkout/sessions": (c: { form: URLSearchParams }) => {
        if (c.form.get("customer") !== "cus_gone") return { url: "https://checkout.stripe.test/c/6" };
        // Another request replaced the row while this one was failing.
        void query("UPDATE stripe_customers SET customer_id = 'cus_newer' WHERE user_id = ?", [user.id]);
        return new Response(JSON.stringify({ error: { code: "resource_missing", param: "customer" } }), { status: 400 });
      },
    });
    const res = await checkoutReq(token, { product: "pack_1" });
    expect(res.status).toBe(200);
    expect(await query("SELECT customer_id FROM stripe_customers WHERE user_id = ?", [user.id])).toEqual([{ customer_id: "cus_newer" }]);
    expect(stripe.calls.filter((c) => c.path === "/v1/customers")).toHaveLength(0);
  });

  it("a missing price is not a missing customer: the stored customer stays", async () => {
    const { token, user } = await newUser();
    const { saveCustomer } = await import("../lib/stripe-billing");
    await saveCustomer(user.id, "cus_keep", true);
    fakeStripe({
      ...prices(),
      "POST /v1/checkout/sessions": new Response(JSON.stringify({ error: { code: "resource_missing", message: "No such price", param: "line_items[0][price]" } }), { status: 400 }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await checkoutReq(token, { product: "pack_1" })).status).toBe(503);
    expect(await query("SELECT customer_id FROM stripe_customers WHERE user_id = ?", [user.id])).toEqual([{ customer_id: "cus_keep" }]);
  });

  it("keeps one customer per account and mode", async () => {
    const { user } = await newUser();
    const { saveCustomer, customerIdOf } = await import("../lib/stripe-billing");
    await saveCustomer(user.id, "cus_test_1", false);
    await saveCustomer(user.id, "cus_live_1", true);
    expect(await customerIdOf(user.id, false)).toBe("cus_test_1");
    expect(await customerIdOf(user.id, true)).toBe("cus_live_1");
    // The default follows the key.
    expect(await customerIdOf(user.id)).toBe("cus_live_1");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_dummy");
    expect(await customerIdOf(user.id)).toBe("cus_test_1");
    expect(await query("SELECT livemode FROM stripe_customers WHERE user_id = ? ORDER BY livemode", [user.id])).toEqual([{ livemode: 0 }, { livemode: 1 }]);
  });

  it("turns automatic tax on only with STRIPE_TAX_ENABLED=1", async () => {
    vi.stubEnv("STRIPE_TAX_ENABLED", "1");
    const { token } = await newUser();
    const stripe = fakeStripe({ ...prices(), "POST /v1/checkout/sessions": { url: "https://checkout.stripe.test/c/2" } });
    await checkoutReq(token, { product: "pack_1" });
    const session = stripe.calls.find((c) => c.path === "/v1/checkout/sessions")!;
    expect(session.form.get("automatic_tax[enabled]")).toBe("true");
    expect(session.form.get("billing_address_collection")).toBe("required");
  });

  it("sends managed_payments on a pack session too", async () => {
    vi.stubEnv("STRIPE_TAX_ENABLED", "1");
    vi.stubEnv("STRIPE_MANAGED_PAYMENTS", "1");
    const { token } = await newUser();
    const stripe = fakeStripe({ ...prices(), "POST /v1/checkout/sessions": { url: "https://checkout.stripe.test/c/6" } });
    await checkoutReq(token, { product: "pack_1" });
    const session = stripe.calls.find((c) => c.path === "/v1/checkout/sessions")!;
    expect(session.form.get("mode")).toBe("payment");
    expect(session.form.get("managed_payments[enabled]")).toBe("true");
    expect(session.form.get("automatic_tax[enabled]")).toBeNull();
  });

  it("sends managed_payments and no tax parameters with STRIPE_MANAGED_PAYMENTS=1", async () => {
    vi.stubEnv("STRIPE_TAX_ENABLED", "1");
    vi.stubEnv("STRIPE_MANAGED_PAYMENTS", "1");
    const { token } = await newUser();
    const stripe = fakeStripe({ ...prices(), "POST /v1/checkout/sessions": { url: "https://checkout.stripe.test/c/5" } });
    await checkoutReq(token, { product: "monthly" });
    const session = stripe.calls.find((c) => c.path === "/v1/checkout/sessions")!;
    expect(session.form.get("managed_payments[enabled]")).toBe("true");
    expect(session.form.get("automatic_tax[enabled]")).toBeNull();
    expect(session.form.get("billing_address_collection")).toBeNull();
    expect(session.form.get("customer_update[address]")).toBeNull();
  });

  it("answers 503 when the price is not in Stripe, and 409 for a second plan", async () => {
    const { token, user } = await newUser();
    fakeStripe({ "GET /v1/prices": { data: [] } });
    expect((await checkoutReq(token, { product: "pack_1" })).status).toBe(503);
    const p = plan(user.id);
    fakeStripe({ ...p.objects, ...prices() });
    await send(evt("invoice.paid", p.invoiceId));
    const again = await checkoutReq(token, { product: "monthly" });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "in_progress" });
  });

  it("refuses a monthly plan to an account with a store plan", async () => {
    const { token, user } = await newUser();
    const stripe = fakeStripe({ ...prices(), "POST /v1/checkout/sessions": { url: "https://checkout.stripe.test/c/4" } });
    await ent.grantSubscription({
      userId: user.id, source: "app_store", externalId: `e-${uid()}`, originalTransactionId: `o-${uid()}`, productId: "monthly",
      periodStart: new Date(Date.now() - DAY).toISOString(), periodEnd: new Date(Date.now() + 29 * DAY).toISOString(), willRenew: true,
    });
    expect((await checkoutReq(token, { product: "monthly" })).status).toBe(409);
    expect(stripe.calls.some((c) => c.path === "/v1/checkout/sessions")).toBe(false);
    // A pack is still fine.
    expect((await checkoutReq(token, { product: "pack_1" })).status).toBe(200);
  });

  it("refuses a monthly plan when Stripe lists a live one for the customer, even before its webhook", async () => {
    const { token, user } = await newUser();
    const { saveCustomer } = await import("../lib/stripe-billing");
    await saveCustomer(user.id, "cus_with_plan", true);
    const list = { data: [{ status: "canceled" }, { status: "trialing" }] };
    const stripe = fakeStripe({ ...prices(), "GET /v1/subscriptions": list, "POST /v1/checkout/sessions": { url: "https://checkout.stripe.test/c/5" } });
    const res = await checkoutReq(token, { product: "monthly" });
    expect(res.status).toBe(409);
    expect(stripe.calls.find((c) => c.path === "/v1/subscriptions")!.query.get("customer")).toBe("cus_with_plan");
    expect(stripe.calls.some((c) => c.path === "/v1/checkout/sessions")).toBe(false);
    list.data = [{ status: "canceled" }];
    expect((await checkoutReq(token, { product: "monthly" })).status).toBe(200);
  });

  it("sends a customer whose plan is past due to the portal instead of a 409", async () => {
    const { token, user } = await newUser();
    const { saveCustomer } = await import("../lib/stripe-billing");
    await saveCustomer(user.id, "cus_past_due", true);
    const stripe = fakeStripe({
      ...prices(),
      "GET /v1/subscriptions": { data: [{ status: "past_due" }] },
      "POST /v1/billing_portal/sessions": { url: "https://billing.stripe.test/p/2" },
      "POST /v1/checkout/sessions": { url: "https://checkout.stripe.test/never" },
    });
    const res = await checkoutReq(token, { product: "monthly" });
    expect(await res.json()).toEqual({ url: "https://billing.stripe.test/p/2" });
    expect(stripe.calls.find((c) => c.path === "/v1/billing_portal/sessions")!.form.get("customer")).toBe("cus_past_due");
    expect(stripe.calls.some((c) => c.path === "/v1/checkout/sessions")).toBe(false);
  });

  it("opens the portal for an account that bought on the web, 404 for one that did not", async () => {
    const { token, user } = await newUser();
    const none = await portal(new Request("http://localhost:3600/api/v1/billing/portal", { method: "POST", headers: { authorization: `Bearer ${token}` } }));
    expect(none.status).toBe(404);
    const session = packSession(user.id);
    const stripe = fakeStripe({ [`GET /v1/checkout/sessions/${session.id}`]: session, "POST /v1/billing_portal/sessions": { url: "https://billing.stripe.test/p/1" } });
    await send(evt("checkout.session.completed", session.id));
    const res = await portal(new Request("http://localhost:3600/api/v1/billing/portal", { method: "POST", headers: { authorization: `Bearer ${token}` } }));
    expect(await res.json()).toEqual({ url: "https://billing.stripe.test/p/1" });
    expect(stripe.calls.at(-1)!.form.get("customer")).toBe(session.customer);
    expect(stripe.calls.at(-1)!.form.get("return_url")).toMatch(/\/billing$/);
  });
});

describe("account deletion", () => {
  const del = (token: string) =>
    deleteMe(
      new Request("http://localhost:3600/api/v1/me", {
        method: "DELETE",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirm: "delete" }),
      }),
    );

  it("cancels the web plan by deleting the Stripe customer, then removes the rows", async () => {
    const { token, user } = await newUser();
    const session = packSession(user.id);
    const stripe = fakeStripe({
      [`GET /v1/checkout/sessions/${session.id}`]: session,
      [`DELETE /v1/customers/${session.customer}`]: { id: session.customer, deleted: true },
    });
    await send(evt("checkout.session.completed", session.id));
    expect((await del(token)).status).toBe(200);
    const deletion = stripe.calls.find((c) => c.method === "DELETE");
    expect(deletion?.path).toBe(`/v1/customers/${session.customer}`);
    expect(await query("SELECT * FROM stripe_customers WHERE user_id = ?", [user.id])).toHaveLength(0);
  });

  it("deletes the account anyway when Stripe cannot cancel, keeps the customer id and retries it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { token, user } = await newUser();
    const session = packSession(user.id);
    const gone = `DELETE /v1/customers/${session.customer}`;
    const stripe = fakeStripe({
      [`GET /v1/checkout/sessions/${session.id}`]: session,
      [gone]: new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 }),
    });
    await send(evt("checkout.session.completed", session.id));
    expect((await del(token)).status).toBe(200);
    expect(await query("SELECT * FROM stripe_customers WHERE user_id = ?", [user.id])).toHaveLength(0);
    expect(await query("SELECT customer_id FROM stripe_pending_cancels WHERE customer_id = ?", [session.customer as string])).toHaveLength(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("[signal:stripe_cancel_pending]"));

    const { retryPendingStripeCancels } = await import("../lib/stripe-billing");
    expect(await retryPendingStripeCancels()).toBe(0);
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining("stale"));
    await query("UPDATE stripe_pending_cancels SET created_at = ? WHERE customer_id = ?", [new Date(Date.now() - 4 * DAY).toISOString(), session.customer as string]);
    expect(await retryPendingStripeCancels()).toBe(0);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(`customer=${session.customer} stale`));
    stripe.objects[gone] = { id: session.customer, deleted: true };
    expect(await retryPendingStripeCancels()).toBe(1);
    expect(await query("SELECT * FROM stripe_pending_cancels WHERE customer_id = ?", [session.customer as string])).toHaveLength(0);
  });

  it("cancelling needs only the secret key", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    const { token, user } = await newUser();
    const { saveCustomer } = await import("../lib/stripe-billing");
    await saveCustomer(user.id, "cus_only_key", true);
    const stripe = fakeStripe({ "DELETE /v1/customers/cus_only_key": { deleted: true } });
    expect((await del(token)).status).toBe(200);
    expect(stripe.calls.map((c) => c.path)).toEqual(["/v1/customers/cus_only_key"]);
  });

  it("an account that never paid on the web deletes without calling Stripe, and so does an off switch", async () => {
    const { token } = await newUser();
    const stripe = fakeStripe();
    expect((await del(token)).status).toBe(200);
    expect(stripe.calls).toHaveLength(0);
    const other = await newUser();
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect((await del(other.token)).status).toBe(200);
  });
});
