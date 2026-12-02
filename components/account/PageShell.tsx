"use client";

import type { ReactNode } from "react";
import { type Lang } from "@/lib/i18n";
import { langDir } from "@/lib/langs";
import { noOrphan } from "@/lib/text";
import { SiteHeader, SkipLink } from "../SiteChrome";
import { AppShell } from "../shell/AppShell";
import styles from "./AccountPages.module.css";

export function PageIntro({ kicker, title, lead }: { kicker?: string; title: string; lead?: string }) {
  return (
    <header className={styles.intro}>
      {kicker ? <p className="kicker">{kicker}</p> : null}
      <h1 className={styles.h1}>{noOrphan(title)}</h1>
      {lead ? <p className={styles.lead}>{lead}</p> : null}
    </header>
  );
}

/** Chrome shared by the account and social pages: the top bar with the page
 * title centred in it (an optional `lead` goes under the bar) and the same type
 * scale as the prose pages. `back` is where the back plate goes; `top` marks a
 * top-level page (Settings) that has the menu and compose plates instead. All
 * but sign-in sit in the app shell; sign-in (`bare`) keeps the plain header, as
 * a step on the way somewhere else, and keeps a large title as the iPhone's
 * sign-in sheet does. */
export function PageShell({
  lang,
  kicker,
  title,
  lead,
  wide = false,
  bare = false,
  top = false,
  back = "/",
  children,
}: {
  lang: Lang;
  kicker?: string;
  title?: string;
  lead?: string;
  wide?: boolean;
  bare?: boolean;
  top?: boolean;
  back?: string;
  children: ReactNode;
}) {
  const main = (
    <main id="main" tabIndex={-1} className={styles.main}>
      <div className={`wrap ${wide ? styles.wide : styles.narrow}`}>
        {bare && title ? (
          <PageIntro kicker={kicker} title={title} lead={lead} />
        ) : (
          <>
            {kicker ? <p className="kicker">{kicker}</p> : null}
            {lead ? <p className={styles.lead}>{lead}</p> : null}
          </>
        )}
        {children}
      </div>
    </main>
  );
  if (!bare) {
    return (
      <AppShell lang={lang} title={title} back={top ? undefined : back} wide={wide} menu={top} compose={top}>
        {main}
      </AppShell>
    );
  }
  return (
    <div lang={lang} dir={langDir(lang)} className="contents">
      <SkipLink lang={lang} />
      <SiteHeader lang={lang} back={back} />
      {main}
    </div>
  );
}
