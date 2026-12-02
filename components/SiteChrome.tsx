import Link from "next/link";
import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { LangPicker } from "./LangPicker";
import styles from "./SiteChrome.module.css";

/** Shared page chrome. No hooks: usable from server pages (share page, which
 * passes its Accept-Language lang and no toggle) and client pages alike. The
 * avatar menu is its own client component; server HTML has it as the
 * signed-out avatar until the viewer store has answered. */

export function SkipLink({ lang }: { lang: Lang }) {
  return (
    <a href="#main" className="skip-link">
      {t(lang, "nav.skip")}
    </a>
  );
}

/** The top bar, as on the iPhone: no brand, round plates at the sides and a
 * small centred title. `back` is the round back plate's address (named after
 * where it goes, as the app has no text of its own for it), `lead` goes
 * before the title (the menu plate) and `children` after it (the other plates).
 * The title is the page's h1. The fixed bar has a spacer of its own height so
 * the page starts below it. */
export function SiteHeader({
  lang,
  title,
  back,
  lead,
  wide = false,
  children,
}: {
  lang: Lang;
  title?: ReactNode;
  back?: string;
  lead?: ReactNode;
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <header className={styles.nav}>
        <div className={wide ? `${styles.bar} ${styles.barWide}` : styles.bar}>
          <div className={styles.start}>
            {back ? (
              <Link href={back} className="plate" data-flip aria-label={t(lang, back === "/settings" ? "nav.settings" : "nav.home")}>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            ) : null}
            {lead}
          </div>
          {title ? <h1 className={styles.title}>{title}</h1> : <span />}
          <div className={styles.end}>{children}</div>
        </div>
      </header>
      <div aria-hidden className={styles.spacer} />
    </>
  );
}

/** One slim line: Terms, Privacy and the language picker. Only the home page
 * and the shared verdict pages carry it. */
export function SiteFooter({ lang, toggle = false }: { lang: Lang; toggle?: boolean }) {
  return (
    <footer className={styles.footer}>
      <nav aria-label={t(lang, "footer.nav")}>
        <ul className={styles.links}>
          <li>
            <Link href="/terms">{t(lang, "footer.terms")}</Link>
          </li>
          <li>
            <Link href="/privacy">{t(lang, "footer.privacy")}</Link>
          </li>
        </ul>
      </nav>
      {toggle ? <LangPicker lang={lang} /> : null}
    </footer>
  );
}
