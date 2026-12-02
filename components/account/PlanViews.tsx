"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { BillingView } from "@/lib/billing-view";
import { formatDate, t, type Lang } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import { langTag } from "@/lib/langs";
import { PRICING, formatPrice } from "@/lib/pricing";
import { call } from "@/lib/social-client";
import { refreshViewer, useViewer } from "@/lib/use-viewer";
import { Gate } from "../social/Gate";
import social from "../social/social.module.css";
import styles from "./AccountPages.module.css";
import { PageShell } from "./PageShell";

const RETURN_CHECKS_MS = [0, 2000, 5000, 10000];

/** Back from Stripe's checkout (?checkout=done) the webhook may not have landed yet:
 * read the viewer again a few times and count each read in the result. */
function useCheckoutReturn(): number {
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("checkout")) return;
    let live = true;
    const timers = RETURN_CHECKS_MS.map((ms, i) =>
      setTimeout(() => {
        void refreshViewer().then(() => {
          if (!live) return;
          setReads((n) => n + 1);
          if (i === RETURN_CHECKS_MS.length - 1) window.history.replaceState(null, "", window.location.pathname);
        });
      }, ms),
    );
    return () => {
      live = false;
      timers.forEach(clearTimeout);
    };
  }, []);
  return reads;
}

/** The query string to carry across a redirect so the next page sees the checkout return too. */
function returnQuery(): string {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("checkout") === "done" ? "?checkout=done" : "";
}

/** GET /api/v1/me/billing once signed in. `view` is null until it answers. */
function useBilling(): { view: BillingView | null; failed: boolean } {
  const signedIn = Boolean(useViewer().me?.user);
  const [view, setView] = useState<BillingView | null>(null);
  const [failed, setFailed] = useState(false);
  const reads = useCheckoutReturn();
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const load = () =>
      void call<BillingView>("GET", "/api/v1/me/billing").then((r) => {
        if (!live) return;
        setFailed(!r.ok);
        if (r.ok) setView(r.data);
      });
    load();
    // Back from Stripe restores the page as it was left: read the credits again.
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) load();
    };
    window.addEventListener("pageshow", back);
    return () => {
      live = false;
      window.removeEventListener("pageshow", back);
    };
  }, [signedIn, reads]);
  return { view, failed };
}

/** Without a plan, go to /upgrade, deciding from a fresh viewer so the two pages cannot send each other back and forth. */
function useLeaveWithoutPlan(view: BillingView | null) {
  const router = useRouter();
  const none = view !== null && !view.plan;
  useEffect(() => {
    if (!none) return;
    let live = true;
    void refreshViewer().then(() => {
      if (live) router.replace(`/upgrade${returnQuery()}`);
    });
    return () => {
      live = false;
    };
  }, [none, router]);
}

function useRedirect(to: string | null) {
  const router = useRouter();
  useEffect(() => {
    if (to) router.replace(`${to}${returnQuery()}`);
  }, [to, router]);
}

function Failed({ lang, text }: { lang: Lang; text: "billing.loadFailed" | "usage.loadFailed" }) {
  return (
    <section className={styles.card}>
      <p className={styles.error} role="alert">
        {t(lang, text)}
      </p>
    </section>
  );
}

function useCheckout() {
  const viewer = useViewer();
  const pricing = viewer.config?.pricing ?? PRICING;
  const web = pricing.webCheckout === true;
  const [buying, setBuying] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function buy(product: string) {
    setBuying(product);
    setFailed(false);
    const r = await call<{ url?: unknown }>("POST", "/api/v1/billing/checkout", { product });
    if (r.ok && typeof r.data.url === "string") return window.location.assign(r.data.url);
    setBuying(null);
    setFailed(true);
  }
  // Coming back from Stripe through the back button restores the page as it was left.
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => {
      if (e.persisted) setBuying(null);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const button = (label: string, product: string, primary: boolean) => (
    <button
      type="button"
      className={`${styles.btn} ${primary ? styles.primary : styles.secondary}`}
      disabled={!web || buying !== null}
      onClick={() => void buy(product)}
    >
      {label}
    </button>
  );
  return { pricing, web, failed, button };
}

type Checkout = ReturnType<typeof useCheckout>;

function LegalLinks({ lang }: { lang: Lang }) {
  return (
    <div className={styles.legalLinks}>
      <Link href="/terms">{t(lang, "footer.terms")}</Link>
      <Link href="/privacy">{t(lang, "footer.privacy")}</Link>
    </div>
  );
}

function Packs({ lang, checkout }: { lang: Lang; checkout: Checkout }) {
  const { pricing, web, failed, button } = checkout;
  return (
    <>
      <div className={styles.group}>
        <h2 className={styles.heading}>{t(lang, "upgrade.packs.title")}</h2>
        <p className={styles.small}>{t(lang, "upgrade.packs.lead")}</p>
        <ul className={styles.offers}>
          {pricing.packs.map((p) => (
            <li key={p.id} className={styles.offer}>
              <p className={styles.offerName}>
                {p.credits === 1 ? t(lang, "pricing.pack.one") : t(lang, "pricing.pack", { n: p.credits })}
              </p>
              {p.credits === 1 ? null : (
                <p className={styles.offerMeta}>
                  {t(lang, "pricing.perVerdict", { price: formatPrice(p.priceUsd / p.credits, lang) })}
                </p>
              )}
              <span className={styles.offerPrice}>{formatPrice(p.priceUsd, lang)}</span>
              {button(t(lang, "upgrade.pack.buy"), p.id, false)}
            </li>
          ))}
        </ul>
      </div>
      {failed || !web ? (
        <p className={styles.error} role="alert">
          {t(lang, failed ? "upgrade.failed" : "upgrade.unavailable")}
        </p>
      ) : null}
    </>
  );
}

/** /upgrade: the monthly plan, then the packs. Signed out goes to /pricing, a subscriber to /usage. */
export function UpgradeScreen() {
  const lang = useLang();
  const viewer = useViewer();
  const known = viewer.status === "ready";
  const signedIn = Boolean(viewer.me?.user);
  const subscribed = Boolean(viewer.me?.entitlement?.subscription);
  const reads = useCheckoutReturn();
  useRedirect(known && !signedIn ? "/pricing" : known && subscribed ? "/usage" : null);

  const checkout = useCheckout();
  const { pricing } = checkout;
  const credits = viewer.me?.entitlement?.credits;
  const returned = reads > 0 || (typeof window !== "undefined" && window.location.search.includes("checkout="));

  return (
    <PageShell lang={lang} title={t(lang, "upgrade.title")} wide back="/settings">
      <Gate lang={lang} next="/upgrade">
        <section className={styles.planCard} aria-label={t(lang, "upgrade.plan.title")}>
          <h2 className={styles.offerName}>{t(lang, "upgrade.plan.title")}</h2>
          <p className={styles.offerMeta}>{t(lang, "upgrade.plan.price", { price: formatPrice(pricing.monthly.priceUsd, lang) })}</p>
          <p className={styles.offerMeta}>{t(lang, "upgrade.plan.cap", { n: pricing.monthly.fairUseCap })}</p>
          {checkout.button(t(lang, "upgrade.plan.cta"), pricing.monthly.id, false)}
        </section>
        <Packs lang={lang} checkout={checkout} />
        <LegalLinks lang={lang} />
        {signedIn && credits !== undefined && (credits > 0 || returned) ? (
          <p className={styles.status} data-testid="upgrade-credits">
            <strong>
              {t(lang, "account.credits")}: {credits.toLocaleString(langTag(lang))}
            </strong>
          </p>
        ) : null}
      </Gate>
    </PageShell>
  );
}

/** /billing: the plan's status, and a way to manage it where it was bought. */
export function BillingScreen() {
  const lang = useLang();
  const { view, failed } = useBilling();
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  useLeaveWithoutPlan(view);
  const plan = view?.plan ?? null;

  async function manage() {
    setOpening(true);
    setOpenFailed(false);
    const r = await call<{ url?: unknown }>("POST", "/api/v1/billing/portal");
    if (r.ok && typeof r.data.url === "string") return window.location.assign(r.data.url);
    setOpening(false);
    setOpenFailed(true);
  }

  const date = plan ? (formatDate(lang, plan.periodEnd) ?? "") : "";
  return (
    <PageShell lang={lang} title={t(lang, "billing.title")} back="/settings">
      <Gate lang={lang} next="/billing">
        {failed ? <Failed lang={lang} text="billing.loadFailed" /> : null}
        {plan ? (
          <>
            <section className={styles.planBox}>
              <div className={styles.planRow}>
                <span>{t(lang, "billing.plan")}</span>
                <span className={plan.status === "payment_failed" ? styles.error : undefined}>
                  {t(
                    lang,
                    plan.status === "cancelling"
                      ? "billing.status.cancelling"
                      : plan.status === "payment_failed"
                        ? "billing.status.past"
                        : "billing.status.active",
                    { date },
                  )}
                </span>
              </div>
              {plan.status === "active" ? (
                <div className={styles.planRow}>
                  <span>{t(lang, "billing.renews", { date })}</span>
                </div>
              ) : null}
              {plan.source !== "other" ? (
                <div className={styles.planRow}>
                  <span>{t(lang, `billing.source.${plan.source}`)}</span>
                </div>
              ) : null}
            </section>
            {plan.source === "stripe" ? (
              <button type="button" className={`${styles.btn} ${styles.primary}`} disabled={opening} onClick={() => void manage()}>
                {t(lang, "billing.manage.web")}
              </button>
            ) : plan.source !== "other" ? (
              <p className={styles.small}>{t(lang, "billing.otherPlatform")}</p>
            ) : null}
            {openFailed ? (
              <p className={styles.error} role="alert">
                {t(lang, "billing.openFailed")}
              </p>
            ) : null}
          </>
        ) : null}
      </Gate>
    </PageShell>
  );
}

/** /usage: verdicts used this period out of the plan's cap, and the extra credits. */
export function UsageScreen() {
  const lang = useLang();
  const { view, failed } = useBilling();
  useLeaveWithoutPlan(view);
  const plan = view?.plan ?? null;
  const date = plan ? (formatDate(lang, plan.periodEnd) ?? "") : "";
  const used = plan ? Math.min(plan.used, plan.cap) : 0;
  const cancelling = plan?.status === "cancelling";
  const full = plan !== null && plan.used >= plan.cap && !cancelling;
  const checkout = useCheckout();
  return (
    <PageShell lang={lang} title={t(lang, "usage.title")} back="/settings">
      <Gate lang={lang} next="/usage">
        {failed ? <Failed lang={lang} text="usage.loadFailed" /> : null}
        {plan && view ? (
          <section className={styles.planBox} aria-labelledby="usage-period">
            <h2 id="usage-period" className={styles.groupTitle}>
              {t(lang, "usage.period")}
            </h2>
            <p className={styles.usageTitle}>{t(lang, "usage.used", { used: plan.used, cap: plan.cap })}</p>
            <div
              className={social.bar}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={plan.cap}
              aria-valuenow={used}
              aria-label={t(lang, "usage.period")}
            >
              <span className={social.barFill} style={{ width: `${plan.cap > 0 ? (used / plan.cap) * 100 : 0}%` }} />
            </div>
            <p className={styles.usageLine}>{t(lang, "usage.left", { n: Math.max(0, plan.cap - plan.used) })}</p>
            {full ? (
              <>
                <p className={styles.usageNote}>{t(lang, "usage.full", { date })}</p>
                {view.credits > 0 ? <p className={styles.usageLine}>{t(lang, "usage.fullExtra")}</p> : null}
              </>
            ) : plan.status === "active" ? (
              <p className={styles.small}>{t(lang, "usage.resets", { date })}</p>
            ) : null}
            {view.credits > 0 ? (
              <div className={styles.planRow}>
                <span>{t(lang, "usage.extra")}</span>
                <span>{t(lang, "usage.extra.value", { n: view.credits.toLocaleString(langTag(lang)) })}</span>
              </div>
            ) : null}
            {plan.status === "active" ? <p className={styles.usageLine}>{t(lang, "usage.renews", { date })}</p> : null}
          </section>
        ) : null}
        {plan ? <Packs lang={lang} checkout={checkout} /> : null}
      </Gate>
    </PageShell>
  );
}
