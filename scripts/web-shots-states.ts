/** The states to capture, named like the iPhone's (mobile/ios/Judge/App/ScreenshotState.swift). */
import type { Page } from "playwright-core";
import { loadLocales, t, type Key } from "../lib/i18n";
import { fixtures, type Handler, type Reply } from "./web-shots-mocks";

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
  drive?: (page: Page, job: Job) => Promise<void>;
  settleMs?: number;
  fullPage?: boolean;
};

type Spec = {
  name: string;
  path: string;
  me?: string | Record<string, unknown>;
  config?: Record<string, unknown>;
  api?: Handler[] | ((lang: Lang) => Handler[]);
  drive?: Job["drive"];
  gameOff?: boolean;
  settleMs?: number;
  fullPage?: boolean;
  /** Default en and tr. */
  langs?: Lang[];
  /** Also drawn in the dark appearance, English only. */
  dark?: boolean;
};

const FULL = {
  ...fixtures.config.full,
  features: { ...(fixtures.config.full.features as object), push: true, analytics: false },
};
const PURCHASES = {
  ...FULL,
  pricing: { ...(FULL.pricing as object), purchasesEnabled: true, webCheckout: true },
};

type MeName = keyof typeof fixtures.me;
/** A /me answer: the fixture account, with a confirmed adult age unless it says otherwise. */
function meOf(name: MeName, extra: Record<string, unknown> = {}): Record<string, unknown> {
  if (name === "signed_out") return fixtures.me.signed_out;
  return {
    ...fixtures.me[name],
    age: { confirmed: true, blocked: false, teen: false, needsDob: false },
    hasPassword: true,
    needsPassword: false,
    ...extra,
  };
}

const ok = (body: unknown, status = 200): Reply => ({ body, status });
/** A handler for one method and path (a string or a pattern). */
const on =
  (method: string, path: string | RegExp, reply: Reply | ((body: unknown, q: URLSearchParams) => Reply)): Handler =>
  (m, p, q, body) => {
    if (m !== method) return undefined;
    if (typeof path === "string" ? p !== path : !path.test(p)) return undefined;
    return typeof reply === "function" ? reply(body, q) : reply;
  };

const later = "2026-12-20T10:00:00.000Z";
const FRIENDS = {
  profile: { username: "sam_w", displayName: "Sam", canChangeAt: null },
  friends: [
    { id: "frd000001", username: "riley_t", displayName: "Riley", since: "2026-09-12T10:00:00.000Z" },
    { id: "frd000002", username: "mika_s", displayName: "Mika", since: "2026-10-03T14:20:00.000Z" },
    { id: "frd000003", username: "ece_y", displayName: null, since: "2026-11-09T08:45:00.000Z" },
  ],
  counts: { incoming: 2, casesWaiting: 1 },
};
const friendsApi = (joined = true): Handler[] => [
  on("GET", "/api/v1/friends", ok(joined ? FRIENDS : { profile: null, friends: [], counts: { incoming: 0, casesWaiting: 0 } })),
  on(
    "GET",
    "/api/v1/friends/requests",
    ok({
      incoming: [
        { id: "req000001", username: "deniz_k", displayName: "Deniz", createdAt: "2026-11-28T09:00:00.000Z", expiresAt: later },
        { id: "req000002", username: "alex_p", displayName: "Alex", via: "code", createdAt: "2026-11-29T16:10:00.000Z", expiresAt: later },
      ],
      outgoing: [{ id: "req000003", username: "jo_m", displayName: "Jo", createdAt: "2026-11-30T11:00:00.000Z", expiresAt: later }],
    }),
  ),
  on(
    "GET",
    "/api/v1/friends/cases",
    ok({ cases: [{ id: "fcs000001", from: "riley_t", fromDisplayName: "Riley", sides: 2, expiresAt: later, createdAt: "2026-11-30T20:00:00.000Z" }] }),
  ),
  on("GET", "/api/v1/friends/code", ok({ active: true })),
  on("GET", "/api/v1/friends/search", ok({ results: [{ username: "mira_c", displayName: "Mira", relation: "none" }] })),
  on("GET", /^\/api\/v1\/friends\/cases\/[^/]+\/send$/, ok({ sent: [{ id: "dlv000001", friend: "riley_t" }] })),
];

const SAMPLE_TEXT: Record<Lang, [string, string]> = {
  en: ["Party B says a hot dog is a sandwich. I say nobody orders a sandwich hoping for a hot dog.", "Sam says a filling inside a split roll is a sandwich by any dictionary."],
  tr: ["Sam sosisli sandviçin sandviç olduğunu söylüyor. Bence kimse sandviç isteyip sosisli beklemez.", "Sam, bölünmüş ekmeğin içindeki her dolgunun sözlüğe göre sandviç olduğunu söylüyor."],
  ar: ["يقول سام إن النقانق ساندويتش. أقول إن لا أحد يطلب ساندويتشا وينتظر نقانق.", "يقول سام إن الحشوة داخل الخبز ساندويتش."],
};
const writeFirst = (page: Page, job: Job) => page.locator("textarea").first().fill(SAMPLE_TEXT[job.lang][0]);
// The court moves when the box loses focus, so a click can miss the button; submit the form itself.
const submit = (page: Page) => page.locator("form").first().evaluate((f) => (f as HTMLFormElement).requestSubmit());
const writeAndSubmit: Job["drive"] = async (page, job) => {
  await writeFirst(page, job);
  await submit(page);
};

const polls = fixtures.premiumVerdictResponse.polls as { ready: unknown; judging: unknown };
const verdictApi = (poll: "judging" | "ready"): Handler[] => [
  on("POST", "/api/v1/verdict", ok(fixtures.premiumVerdictResponse.accepted, 202)),
  on("GET", "/api/v1/verdicts/premium001", ok(poll === "ready" ? polls.ready : polls.judging)),
];

const billing = (status: "active" | "cancelling") =>
  on("GET", "/api/v1/me/billing", ok({ plan: { source: "stripe", status, periodEnd: "2026-12-18T12:00:00.000Z", used: 21, cap: 35 }, credits: 4 }));

const press = (page: Page, job: Job, key: Key) => page.getByRole("button", { name: t(job.lang, key), exact: true }).first().click();

const specs: Spec[] = [
  { name: "home", path: "/", me: "credits7", langs: ["en", "tr", "ar"], dark: true },
  { name: "home-signed-out", path: "/", me: "signed_out" },
  {
    name: "home-example",
    path: "/",
    me: "credits7",
    drive: async (page) => {
      await page.locator("[class*=quiet] button").first().click();
    },
  },
  {
    name: "home-error",
    path: "/",
    me: "credits7",
    api: [on("POST", "/api/v1/verdict", { status: 503, body: { error: "x", code: "unavailable" } })],
    drive: writeAndSubmit,
  },
  { name: "judging", path: "/", me: "credits7", api: verdictApi("judging"), settleMs: 2500, drive: writeAndSubmit },
  { name: "judging-plain", path: "/", me: "credits7", gameOff: true, api: verdictApi("judging"), settleMs: 2500, drive: writeAndSubmit },
  { name: "verdict-thread", path: "/", me: "credits7", api: verdictApi("ready"), langs: ["en", "tr", "ar"], dark: true, settleMs: 9000, drive: writeAndSubmit },
  { name: "settings", path: "/settings", me: "signed_out", langs: ["en", "tr", "ar"] },
  { name: "account", path: "/settings", me: "free" },
  { name: "signin", path: "/signin", me: "signed_out" },
  {
    name: "signin-code",
    path: "/signin",
    me: "signed_out",
    api: [on("POST", "/api/v1/auth/lookup", ok({ method: "code" })), on("POST", /^\/api\/auth\//, ok({ success: true }))],
    drive: async (page, job) => {
      await page.locator("input[type=email]:not(.sr-only)").first().fill("sam@example.com");
      await press(page, job, "signin.continue");
    },
  },
  {
    name: "balance_welcome",
    path: "/",
    me: meOf("free", { entitlement: { ...(fixtures.me.free.entitlement as object), canUsePremium: true, blockedReason: null, credits: 1 } }),
  },
  { name: "balance_none", path: "/", me: "fair_use" },
  { name: "pricing", path: "/pricing", me: "subscriber", config: PURCHASES },
  { name: "pricing-buy", path: "/pricing", me: "credits7", config: PURCHASES, fullPage: true },
  { name: "upgrade", path: "/upgrade", me: "free", config: PURCHASES },
  { name: "billing", path: "/billing", me: "subscriber", api: [billing("active")] },
  { name: "billing-cancelling", path: "/billing", me: "subscriber", api: [billing("cancelling")] },
  { name: "usage", path: "/usage", me: "subscriber", api: [billing("active")] },
  { name: "friends", path: "/friends", me: "credits7", api: friendsApi(), dark: true, fullPage: true },
  { name: "friends-join", path: "/friends", me: "credits7", api: friendsApi(false) },
  {
    name: "notifications",
    path: "/settings/notifications",
    me: "credits7",
    dark: true,
    api: [
      on(
        "GET",
        "/api/v1/me/push",
        ok({
          switches: {},
          badge: true,
          devices: 1,
          events: {
            answered: { push: true, email: false },
            verdict: { push: true, email: true },
            failed: { push: true, email: false },
            friend_request: { push: true, email: false },
            accepted: { push: true, email: false },
            friend_case: { push: false, email: true },
          },
        }),
      ),
    ],
  },
  {
    name: "blocked",
    path: "/settings/blocked",
    me: "credits7",
    api: [
      on(
        "GET",
        "/api/v1/blocks",
        ok({
          blocks: [
            { id: "blk000001", label: "mira_c", createdAt: "2026-11-20T09:30:00.000Z" },
            { id: "blk000002", label: null, createdAt: "2026-11-02T18:00:00.000Z" },
          ],
        }),
      ),
    ],
  },
];

const CASES: [string, string][] = [
  ["awaiting", "waiting_for_respondent"],
  ["judging", "judging"],
  ["judged", "judged"],
  ["one-sided", "judged_one_sided"],
  ["appeal", "appeal_overturned"],
  ["failed", "failed"],
  ["expired", "expired"],
  ["removed", "removed"],
];
for (const [name, view] of CASES) {
  specs.push({ name: `case_${name}`, path: `/c/${fixtures.cases.views[view].id}`, me: "credits7", api: (lang) => [caseApi(view, lang)] });
}

/** The Turkish shots take the `_tr` view when the fixtures have one. */
function caseApi(view: string, lang: Lang): Handler {
  const views = fixtures.cases.views;
  const shown = lang === "tr" && views[`${view}_tr`] ? views[`${view}_tr`] : views[view];
  return on("GET", /^\/api\/v1\/cases\/[^/]+$/, ok({ case: shown }));
}

export async function jobsFor(): Promise<Job[]> {
  await loadLocales();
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
        me: typeof s.me === "object" ? s.me : meOf((s.me ?? "signed_out") as MeName),
        config: s.config ?? FULL,
        api: typeof s.api === "function" ? s.api(v.lang) : s.api,
        drive: s.drive,
        settleMs: s.settleMs,
        fullPage: s.fullPage,
      });
    }
  }
  return jobs;
}
