"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { Entitlement, PricingInfo } from "@/lib/account-types";
import { apiFetch } from "@/lib/api-fetch";
import { apiErrorMessage, t, tWithDate, type Key, type Lang } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import { langTag } from "@/lib/langs";
import { PRICING, formatPrice } from "@/lib/pricing";
import { signInOffered, useViewer } from "@/lib/use-viewer";
import { PremiumSpark } from "../PremiumBadge";
import styles from "./AccountPages.module.css";
import { PageIntro, PageShell } from "./PageShell";

const FEATURES: Key[] = ["pricing.premium.f1", "pricing.premium.f2", "pricing.premium.f3", "pricing.premium.f4"];

/** What every verdict gets, plus the extras this deployment offers. */
export function featureKeys(features?: { cases: boolean; evidence: boolean } | null): Key[] {
  const keys = [...FEATURES];
  if (features?.evidence) keys.push("pricing.premium.f5");
  if (features?.cases) keys.push("pricing.premium.f7", "pricing.premium.f6");
  return keys;
}

function Features({ lang, keys }: { lang: Lang; keys: Key[] }) {
  return (
    <ul className={styles.features}>
      {keys.map((k) => (
        <li key={k}>
          <span className={styles.tick} aria-hidden>
            <svg viewBox="0 0 10 10">
              <path
                d="M2 5.3 4.1 7.3 8 2.9"
                fill="none"
                stroke="var(--paper)"
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span>{t(lang, k)}</span>
        </li>
      ))}
    </ul>
  );
}

export type PricingTableProps = {
  lang: Lang;
  pricing: PricingInfo;
  /** null while /config is loading: neither the preview notice nor the
   * sign-in call to action shows until it is known. */
  premiumEnabled: boolean | null;
  signedIn: boolean;
  /** At least one sign-in method is set up; without one the sign-in call
   * to action would lead to a page where nothing works. */
  signInOffered: boolean;
  /** The signed-in viewer's balance and plan, shown below the plans. */
  entitlement?: Entitlement | null;
  /** Premium extras on offer (two-sided cases, screenshot evidence). */
  features?: { cases: boolean; evidence: boolean } | null;
  /** The page heading, which sits below the prices. */
  intro?: ReactNode;
  /** Starts a web checkout for a product id; the buy buttons work only with it and `pricing.webCheckout`. */
  onBuy?: (productId: string) => void;
  /** The product whose checkout is being opened. */
  buying?: string | null;
  /** Opens Stripe's page for the web plan. */
  onManage?: () => void;
  /** Why the last checkout or portal call failed. */
  checkoutError?: string | null;
};

/** The packs and the monthly plan first, then the page heading and what a
 * verdict includes. Buy buttons stay disabled ("Coming soon") until a
 * payment provider exists. Stateless for tests. */
export function PricingTable({
  lang,
  pricing,
  premiumEnabled,
  signedIn,
  signInOffered,
  entitlement,
  features = null,
  intro,
  onBuy,
  buying = null,
  onManage,
  checkoutError = null,
}: PricingTableProps) {
  const sub = entitlement?.subscription ?? null;
  const web = pricing.webCheckout === true && onBuy !== undefined;
  const buy = (label: string, id: string) =>
    web && !signedIn ? (
      <Link href="/signin?next=%2Fpricing" className={`${styles.btn} ${styles.secondary}`}>
        {label}
      </Link>
    ) : web ? (
      <button
        type="button"
        className={`${styles.btn} ${styles.secondary}`}
        disabled={buying !== null || (id === "monthly" && sub !== null)}
        onClick={() => onBuy(id)}
      >
        {label}
      </button>
    ) : (
      <button type="button" className={`${styles.btn} ${styles.secondary}`} disabled>
        {pricing.purchasesEnabled ? label : t(lang, "pricing.comingSoon")}
      </button>
    );
  // Once the button carries the price, a second copy beside the name is noise.
  const showPrice = !pricing.purchasesEnabled && !web;

  return (
    <>
      <section aria-label={t(lang, "pricing.buy.title")}>
        <ul className={styles.offers}>
          {pricing.packs.map((p) => (
            <li key={p.id} className={styles.offer}>
              <p className={styles.offerName}>{p.credits === 1 ? t(lang, "pricing.pack.one") : t(lang, "pricing.pack", { n: p.credits })}</p>
              {p.credits === 1 ? null : (
                <p className={styles.offerMeta}>
                  {t(lang, "pricing.perVerdict", { price: formatPrice(p.priceUsd / p.credits, lang) })}
                </p>
              )}
              {showPrice ? <span className={styles.offerPrice}>{formatPrice(p.priceUsd, lang)}</span> : null}
              {buy(formatPrice(p.priceUsd, lang), p.id)}
            </li>
          ))}
          <li className={styles.offer}>
            <p className={styles.offerName}>
              {t(lang, "pricing.monthly.cap", { n: pricing.monthly.fairUseCap })}
            </p>
            <p className={styles.offerMeta}>{t(lang, "pricing.monthly.renews")}</p>
            {showPrice ? <span className={styles.offerPrice}>{formatPrice(pricing.monthly.priceUsd, lang)}</span> : null}
            {buy(formatPrice(pricing.monthly.priceUsd, lang), pricing.monthly.id)}
          </li>
        </ul>
        {checkoutError ? (
          <p className={styles.error} role="alert">
            {checkoutError}
          </p>
        ) : null}
      </section>
      {intro}
      {signedIn && entitlement ? (
        <p className={styles.status} data-testid="pricing-status">
          <strong>
            {t(lang, "account.credits")}: {entitlement.credits.toLocaleString(langTag(lang))}
          </strong>
          {sub ? (
            <span>
              {tWithDate(lang, sub.willRenew ? "account.subscriptionRenews" : "account.subscriptionUntil", sub.periodEnd)}
            </span>
          ) : null}
          {web && sub?.source === "web" && onManage ? (
            <button type="button" className={`${styles.btn} ${styles.secondary}`} onClick={onManage}>
              {t(lang, "settings.manageSubscription")}
            </button>
          ) : null}
        </p>
      ) : null}
      {premiumEnabled === false ? <p className={styles.notice}>{t(lang, "pricing.preview")}</p> : null}
      <div className={styles.group}>
        <h2 className={styles.groupTitle}>{t(lang, "pricing.packsTitle")}</h2>
        <p className={styles.small}>{t(lang, "pricing.packsLead")}</p>
      </div>
      {premiumEnabled && !signedIn && signInOffered ? (
        <Link href="/signin?next=%2Fpricing" className={`${styles.btn} ${styles.primary}`}>
          {t(lang, "pricing.signIn")}
        </Link>
      ) : null}
      <section className={styles.plan} aria-labelledby="plan-included">
        <h2 id="plan-included" className={styles.planTitle}>
          <PremiumSpark />
          {t(lang, "pricing.included.title")}
        </h2>
        <Features lang={lang} keys={featureKeys(premiumEnabled ? features : null)} />
      </section>
      <p className={styles.small}>{t(lang, "pricing.note")}</p>
      <p className={styles.small}>
        <Link href="/terms" className={styles.link}>
          {t(lang, "footer.terms")}
        </Link>
        {" · "}
        <Link href="/privacy" className={styles.link}>
          {t(lang, "footer.privacy")}
        </Link>
      </p>
    </>
  );
}

/** /pricing: prices from /api/v1/config, falling back to lib/pricing.ts
 * (the same source the server uses) until it answers. */
export function PricingView() {
  const lang = useLang();
  const { config, me, status } = useViewer();
  const known = status === "ready" || status === "error";
  const signedIn = Boolean(me?.user);
  const router = useRouter();
  // Signed-in people have Upgrade, Billing and Usage instead of this page.
  useEffect(() => {
    if (status === "ready" && signedIn) router.replace("/upgrade");
  }, [status, signedIn, router]);
  // Only promise the free first verdict once we know nobody is signed in.
  const member = signedIn || !known;
  const [buying, setBuying] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // Coming back to the page from Stripe through the back button restores it as it was left.
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => {
      if (e.persisted) setBuying(null);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  // Both calls answer { url } for Stripe's own page, which takes over the tab.
  const go = async (path: string, body?: unknown) => {
    setFailed(null);
    try {
      const res = await apiFetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as { url?: unknown } | null;
      if (!res.ok || typeof json?.url !== "string") {
        setFailed(res.status === 429 ? apiErrorMessage(lang, json, res.status) : t(lang, "unavailable.body"));
        setBuying(null);
        return;
      }
      window.location.assign(json.url);
    } catch {
      setFailed(t(lang, "unavailable.body"));
      setBuying(null);
    }
  };
  const onBuy = (productId: string) => {
    setBuying(productId);
    void go("/api/v1/billing/checkout", { product: productId });
  };
  return (
    <PageShell lang={lang} wide>
      <PricingTable
        lang={lang}
        pricing={config?.pricing ?? PRICING}
        premiumEnabled={known ? config?.premiumEnabled === true : null}
        signedIn={signedIn}
        signInOffered={signInOffered(config)}
        entitlement={me?.entitlement ?? null}
        features={config?.features ?? null}
        onBuy={onBuy}
        buying={buying}
        onManage={() => void go("/api/v1/billing/portal")}
        checkoutError={failed}
        intro={
          <PageIntro
            kicker={t(lang, "nav.pricing")}
            title={t(lang, member ? "pricing.titleMember" : "pricing.title")}
          />
        }
      />
    </PageShell>
  );
}
