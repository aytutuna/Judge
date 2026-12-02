"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { t, type Lang } from "@/lib/i18n";
import { langDir } from "@/lib/langs";
import { AgeGate } from "../AgeGate";
import { AgreementGate } from "../AgreementGate";
import { SiteFooter, SiteHeader, SkipLink } from "../SiteChrome";
import { GamifyButton } from "./GamifyButton";
import { SideMenu } from "./SideMenu";
import styles from "./shell.module.css";

const FIELD = "input, textarea, select, button, a, label, summary, [contenteditable], [role=button]";

/** On a touch screen a tap on plain page space puts the keyboard away. */
export function blurOnTapOutside(
  pointerType: string,
  active: Pick<HTMLElement, "matches" | "blur"> | null,
  target: Pick<Element, "closest"> | null,
) {
  if (pointerType !== "touch" || !active?.matches("input, textarea, [contenteditable]")) return;
  if (target?.closest(FIELD)) return;
  active.blur();
}

/** Drops the side names an earlier build kept in this browser. */
function dropOldSideNames() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith("settle.sidenames.")) localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}

export function useBlurOnTapOutside(on = true) {
  useEffect(() => {
    if (!on) return;
    // pointerup, not pointerdown: a drag to scroll ends in pointercancel, so the keyboard stays until the tap.
    const onTap = (e: PointerEvent) => blurOnTapOutside(e.pointerType, document.activeElement as HTMLElement | null, e.target as Element | null);
    document.addEventListener("pointerup", onTap);
    return () => document.removeEventListener("pointerup", onTap);
  }, [on]);
}

/**
 * Page frame for the app's own pages, with the top bar of the iPhone app: a
 * back plate (`back`) on a sub-page, the menu plate (`menu`) on the home and
 * settings pages, a centred `title`, and the Gamify (`gamify`) and compose
 * (`compose`) plates at the end. `bar={false}` leaves the bar out (while
 * judging). The footer line is only for the pages that ask for it (`footer`),
 * with the language picker when `toggle` is set (pages whose chrome reads the
 * client language store). `onHome` lets the home page reset itself from the
 * menu's first row and the compose plate.
 */
export function AppShell({
  lang,
  title,
  back,
  menu = false,
  compose = false,
  gamify = false,
  bar = true,
  wide = false,
  footer = false,
  toggle = false,
  onHome,
  children,
}: {
  lang: Lang;
  title?: string;
  back?: string;
  menu?: boolean;
  compose?: boolean;
  gamify?: boolean;
  bar?: boolean;
  wide?: boolean;
  footer?: boolean;
  toggle?: boolean;
  onHome?: () => void;
  children: ReactNode;
}) {
  const pathname = usePathname();
  useBlurOnTapOutside();
  useEffect(dropOldSideNames, []);
  return (
    <div lang={lang} dir={langDir(lang)} className={styles.shell}>
      <SkipLink lang={lang} />
      {bar ? (
        <SiteHeader
          lang={lang}
          title={title}
          back={back}
          wide={wide}
          lead={menu ? <SideMenu lang={lang} pathname={pathname} onHome={onHome} /> : undefined}
        >
          {gamify ? <GamifyButton lang={lang} /> : null}
          {compose ? <ComposePlate lang={lang} onHome={onHome} /> : null}
        </SiteHeader>
      ) : null}
      {children}
      {footer ? <SiteFooter lang={lang} toggle={toggle} /> : null}
      <AgeGate lang={lang} />
      <AgreementGate lang={lang} />
    </div>
  );
}

function ComposePlate({ lang, onHome }: { lang: Lang; onHome?: () => void }) {
  const label = t(lang, "nav.new");
  return (
    <Link
      href="/"
      className="plate"
      aria-label={label}
      title={label}
      onClick={(e) => {
        if (!onHome) return;
        e.preventDefault();
        onHome();
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden>
        <path
          d="M11 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4M17.5 4.5a1.6 1.6 0 0 1 2.3 2.3L12 14.6 9 15.2l.6-3z"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </Link>
  );
}
