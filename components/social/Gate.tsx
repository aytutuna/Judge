"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { useViewer } from "@/lib/use-viewer";
import account from "../account/AccountPages.module.css";

/** What a signed-in page shows while the account loads and when nobody is signed in. */
export function Gate({ lang, next, children }: { lang: Lang; next: string; children: ReactNode }) {
  const viewer = useViewer();
  if (viewer.status === "idle" || viewer.status === "loading") {
    return (
      <div className={account.card}>
        <p className={account.muted} role="status">
          {t(lang, "account.loading")}
        </p>
      </div>
    );
  }
  if (viewer.status === "error" || !viewer.me) {
    return (
      <div className={account.card}>
        <p className={account.error} role="alert">
          {t(lang, "account.loadFailed")}
        </p>
      </div>
    );
  }
  if (!viewer.me.user) {
    return (
      <div className={account.card}>
        <Link href={`/signin?next=${encodeURIComponent(next)}`} className={`${account.btn} ${account.primary}`}>
          {t(lang, "nav.signIn")}
        </Link>
      </div>
    );
  }
  return <>{children}</>;
}
