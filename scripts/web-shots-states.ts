/** The states to capture, named like the iPhone's (mobile/ios/Judge/App/ScreenshotState.swift). */
import type { Page } from "playwright-core";
import { fixtures, type Handler } from "./web-shots-mocks";

export type Lang = "en" | "tr" | "ar";

export type Job = {
  /** File stem, e.g. home_en or friends_en_dark. */
  file: string;
  lang: Lang;
  dark?: boolean;
  gameOff?: boolean;
  path: string;
  me: Record<string, unknown>;
  config: Record<string, unknown>;
  /** Extra API answers, tried before the shared defaults. */
  api?: Handler[];
  drive?: (page: Page) => Promise<void>;
  settleMs?: number;
  fullPage?: boolean;
};

type Spec = {
  name: string;
  path: string;
  me?: string;
  config?: Record<string, unknown>;
  api?: Handler[];
  drive?: (page: Page) => Promise<void>;
  gameOff?: boolean;
  settleMs?: number;
  fullPage?: boolean;
  /** Default en and tr. */
  langs?: Lang[];
  /** Also drawn in the dark appearance, English only. */
  dark?: boolean;
};

// The server config carries the push and friends flags the apps' config doesn't.
const FULL = {
  ...fixtures.config.full,
  features: { ...(fixtures.config.full.features as object), push: true, analytics: false },
};

const specs: Spec[] = [
  { name: "home", path: "/", me: "credits7" },
  { name: "home-signed-out", path: "/", me: "signed_out" },
];

export function jobsFor(): Job[] {
  const jobs: Job[] = [];
  for (const s of specs) {
    const variants: { lang: Lang; dark: boolean }[] = (s.langs ?? ["en", "tr"]).map((lang) => ({ lang, dark: false }));
    if (s.dark) variants.push({ lang: "en", dark: true });
    for (const v of variants) {
      jobs.push({
        file: `${s.name.replace(/\//g, "_")}_${v.lang}${v.dark ? "_dark" : ""}`,
        lang: v.lang,
        dark: v.dark,
        gameOff: s.gameOff,
        path: s.path,
        me: fixtures.me[s.me ?? "signed_out"],
        config: s.config ?? FULL,
        api: s.api,
        drive: s.drive,
        settleMs: s.settleMs,
        fullPage: s.fullPage,
      });
    }
  }
  return jobs;
}
