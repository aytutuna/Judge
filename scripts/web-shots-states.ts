/** The states to capture, named like the iPhone's (mobile/ios/Judge/App/ScreenshotState.swift). */
import type { Page } from "playwright-core";
import { loadLocales, t, type Key } from "../lib/i18n";
import { APP_EN } from "../mobile/shared/strings/app-strings";
import arApp from "../mobile/shared/strings/locales/ar";
import hiApp from "../mobile/shared/strings/locales/hi";
import jaApp from "../mobile/shared/strings/locales/ja";
import trApp from "../mobile/shared/strings/locales/tr";
import { fixtures, type Handler, type Reply } from "./web-shots-mocks";

export type Lang = "en" | "tr" | "ar" | "hi" | "ja";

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

const SAM_ONE_CREDIT = meOf("credits7", {
  user: { id: "user000001", email: "sam@example.com", name: "Sam", image: null },
  entitlement: { canUsePremium: true, blockedReason: null, credits: 1, subscription: null, resetsAt: null },
});

/** A string from the apps' own text table. */
const APP_LOCALES = { ar: arApp, hi: hiApp, ja: jaApp, tr: trApp } as const;
const appString = (lang: Lang, key: keyof typeof APP_EN): string =>
  lang === "en" ? APP_EN[key] : ((APP_LOCALES[lang].strings as Record<string, string>)[key] ?? APP_EN[key]);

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

// The iPhone's draft in these states is its first example argument.
const writeFirst = async (page: Page, job: Job) => {
  const box = page.locator("textarea").first();
  await box.click();
  await box.pressSequentially(t(job.lang, "example.hotdog.text"));
};
// The court moves when the box loses focus, so a click can miss the button; submit the form itself.
const submit = (page: Page) => page.locator("form").first().evaluate((f) => (f as HTMLFormElement).requestSubmit());
const writeAndSubmit: Job["drive"] = async (page, job) => {
  await writeFirst(page, job);
  await submit(page);
};

/** The fixture translation exists for one verdict in Turkish, as in the app. */
function translateApi(m: string, p: string, q: URLSearchParams): Reply | undefined {
  if (m !== "POST" || !/^\/api\/verdict\/[^/]+\/translate$/.test(p)) return undefined;
  const { id, lang } = fixtures.translateResponse;
  return p.includes(`/${id}/`) && q.get("lang") === lang ? ok(fixtures.translateResponse) : { status: 404, body: { error: "Not found.", code: "not_found" } };
}

const polls = fixtures.premiumVerdictResponse.polls as { ready: unknown; judging: unknown };
const verdictApi = (poll: "judging" | "ready"): Handler[] => [
  on("POST", "/api/v1/verdict", ok(fixtures.premiumVerdictResponse.accepted, 202)),
  on("GET", "/api/v1/verdicts/premium001", ok(poll === "ready" ? polls.ready : polls.judging)),
];

/** Every fixture verdict as its writer sees it (the iPhone opens them from its own history). */
const samples = Object.values({ ...fixtures.verdictResponses, ...fixtures.manySidedResponses });
const winASelfId = fixtures.verdictResponses.win_a_self.id;
const ownerApi: Handler[] = [
  (m, p) => {
    const hit = m === "GET" ? /^\/api\/v1\/verdicts\/([^/]+)$/.exec(p) : null;
    const sample = hit && samples.find((x) => x.id === hit[1]);
    return sample ? ok({ id: sample.id, appeals: [], owner: { appeal: { allowed: true, blockedBy: null } } }) : undefined;
  },
  (m, p) => {
    const hit = m === "GET" ? /^\/api\/v1\/verdicts\/([^/]+)\/mine$/.exec(p) : null;
    const sample = hit && samples.find((x) => x.id === hit[1]);
    if (!sample) return undefined;
    return ok({
      id: sample.id,
      kind: "premium",
      createdAt: "2026-10-20T09:00:00.000Z",
      result: sample.result,
      original: sample.id === winASelfId ? { text: t("en", "example.hotdog.text") } : null,
      originalStatus: sample.id === winASelfId ? "stored" : "not_stored",
      nameMap: sample.name_map ?? [],
      display: { namesVisible: true, a: null, b: null, others: {} },
      suggested: { a: null },
      removed: null,
      case: null,
      via: "session",
      namesConfirmed: true,
    });
  },
  translateApi,
];

/** The iPhone's verdict-thread state: win_a_self as its writer sees it, with the Turkish text on hand. */
const winASelf = fixtures.verdictResponses.win_a_self;
const threadApi: Handler[] = [
  on("POST", "/api/v1/verdict", ok({ ...(fixtures.premiumVerdictResponse.accepted as object), id: winASelf.id, poll: `/api/v1/verdicts/${winASelf.id}`, name_map: winASelf.name_map }, 202)),
  on("GET", `/api/v1/verdicts/${winASelf.id}`, ok({ ...polls.ready as object, id: winASelf.id, result: winASelf.result, appeals: [], owner: { appeal: { allowed: true, blockedBy: null } } })),
  ...ownerApi,
];

const billing = (status: "active" | "cancelling") =>
  on("GET", "/api/v1/me/billing", ok({ plan: { source: "stripe", status, periodEnd: "2026-12-18T12:00:00.000Z", used: 21, cap: 35 }, credits: 4 }));

const press = (page: Page, job: Job, key: Key) => page.getByRole("button", { name: t(job.lang, key), exact: true }).first().click();

const specs: Spec[] = [
  { name: "home", path: "/", me: "credits7", langs: ["en", "tr", "ar", "hi", "ja"] },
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
    // The iPhone's timeout text; a body with no code is shown as it is.
    api: (lang) => [on("POST", "/api/v1/verdict", { status: 503, body: { error: appString(lang, "app.error.timeout") } })],
    drive: writeAndSubmit,
  },
  { name: "judging", path: "/", me: "credits7", langs: ["en", "tr", "ar", "hi", "ja"], api: verdictApi("judging"), settleMs: 2500, drive: writeAndSubmit },
  { name: "judging-plain", path: "/", me: "credits7", gameOff: true, api: verdictApi("judging"), settleMs: 2500, drive: writeAndSubmit },
  { name: "verdict-thread", path: "/", me: "credits7", api: threadApi, langs: ["en", "tr", "ar", "hi", "ja"], settleMs: 9000, drive: writeAndSubmit },
  { name: "settings", path: "/settings", me: "signed_out", langs: ["en", "tr", "ar", "hi", "ja"] },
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
    me: SAM_ONE_CREDIT,
    drive: writeFirst,
  },
  { name: "balance_none", path: "/", me: "fair_use", drive: writeFirst },
  { name: "pricing", path: "/pricing", me: "subscriber", config: PURCHASES, langs: ["en", "tr", "ar", "hi", "ja"], settleMs: 3000 },
  { name: "pricing-buy", path: "/pricing", me: "credits7", config: PURCHASES, fullPage: true },
  { name: "upgrade", path: "/upgrade", me: "free", config: PURCHASES },
  { name: "billing", path: "/billing", me: "subscriber", api: [billing("active")] },
  { name: "billing-cancelling", path: "/billing", me: "subscriber", api: [billing("cancelling")] },
  { name: "usage", path: "/usage", me: "subscriber", config: PURCHASES, api: [billing("active")] },
  { name: "friends", langs: ["en", "tr", "ar"], path: "/friends", me: "credits7", api: friendsApi(), dark: true, fullPage: true },
  {
    name: "friend-link",
    path: "/f/SAM7KQ4M2XD",
    me: "signed_out",
    langs: ["en", "tr", "ar"],
    api: [on("POST", "/api/v1/friend-link/preview", ok({ username: "sam_w", displayName: "Sam" }))],
  },
  { name: "friends-join", langs: ["en", "tr", "ar"], path: "/friends", me: "credits7", api: friendsApi(false) },
  {
    name: "notifications",
    langs: ["en", "tr", "ar"],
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
    langs: ["en", "tr", "ar"],
    path: "/settings/blocked",
    me: "credits7",
    api: [
      on(
        "GET",
        "/api/v1/blocks",
        ok({
          blocks: [
            { id: "blk000001", label: "mira_c", createdAt: "2026-11-20T09:30:00.000Z" },
            { id: "blk000002", label: null, createdAt: "2026-11-27T18:05:00.000Z" },
          ],
        }),
      ),
    ],
  },
];

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");
const ageMe = (age: Record<string, unknown>, extra: Record<string, unknown> = {}) => meOf("credits7", { age: { confirmed: false, blocked: false, teen: false, needsDob: false, ...age }, ...extra });
const menuButton = (page: Page, job: Job) => page.getByRole("button", { name: t(job.lang, "nav.tabs") }).first();
const turkishQuestions = {
  questions: [
    { id: "q1", text: "Sam'le neyin sandviç sayılacağı konusunda hiç anlaştınız mı?", options: ["Evet, anlaştık", "Hayır, hiç netleşmedi"] },
    { id: "q2", text: "Mesele menüdeki ifade mi, yoksa önüne gelen yemek mi?" },
  ],
};

for (const [key, sample] of Object.entries({ ...fixtures.verdictResponses, ...fixtures.manySidedResponses })) {
  const rtl = ["win_a_self", "split", "four_win_a"].includes(key);
  specs.push({ name: `verdict_${key}`, path: `/v/${sample.id}`, me: "credits7", api: ownerApi, ...(rtl ? { langs: ["en", "tr", "ar"] as Lang[], dark: key === "win_a_self" } : {}) });
}

specs.push(
  {
    name: "clarify",
    path: "/",
    me: "credits7",
    api: (lang) => [on("POST", "/api/v1/clarify", ok(lang === "tr" ? turkishQuestions : fixtures.clarifyResponse.two_questions))],
    drive: writeAndSubmit,
  },
  {
    name: "evidence",
    path: "/",
    me: "credits7",
    api: [on("POST", "/api/v1/evidence", ok(fixtures.evidenceResponse))],
    drive: async (page) => {
      const files = fixtures.evidenceResponse.items.map((_, i) => ({ name: `shot${i + 1}.png`, mimeType: "image/png", buffer: PNG }));
      await page.locator("input[type=file]").first().setInputFiles(files);
    },
  },
  { name: "mode-both", path: "/", me: "credits7", drive: writeFirst },
  { name: "case-write", path: "/c/case0000001", me: "credits7", api: (lang) => [caseApi("waiting_to_write", lang)] },
  { name: "case-write-answered", path: "/c/case0000001", me: "credits7", api: (lang) => [caseApi("waiting_to_write_answered", lang)] },
  { name: "menu", path: "/", me: "credits7", settleMs: 1200, drive: (page, job) => menuButton(page, job).click() },
  { name: "age-date", langs: ["en", "tr", "ar"], path: "/", me: ageMe({ needsDob: true }), dark: true, api: [on("GET", "/api/v1/auth/age-hint", ok({}))] },
  {
    name: "age-confirm",
    langs: ["en", "tr", "ar"],
    path: "/",
    me: ageMe({ needsDob: true }),
    dark: true,
    drive: async (page, job) => {
      // Ten years ago today, as the iPhone picks it.
      const born = new Date();
      born.setFullYear(born.getFullYear() - 10);
      await page.locator("dialog input[type=date]").fill(born.toISOString().slice(0, 10));
      await page.locator("dialog form button[type=submit]").click();
      void job;
    },
  },
  { name: "age-blocked", langs: ["en", "tr", "ar"], path: "/", me: ageMe({ blocked: true }), dark: true },
  {
    name: "delete-alert",
    path: "/settings/account",
    me: ageMe({ confirmed: true }, { hasPassword: false }),
    dark: true,
    drive: (page, job) => press(page, job, "account.delete"),
  },
  {
    name: "delete-alert-reauth",
    path: "/settings/account",
    me: ageMe({ confirmed: true }, { hasPassword: true }),
    dark: true,
    drive: (page, job) => press(page, job, "account.delete"),
  },
  { name: "account-password", path: "/settings/account", me: ageMe({ confirmed: true }, { hasPassword: true }), dark: true },
  { name: "settings-teen", path: "/settings", me: { ...SAM_ONE_CREDIT, age: { confirmed: true, blocked: false, teen: true, needsDob: false } }, dark: true },
  {
    name: "friends-add",
    langs: ["en", "tr", "ar"],
    path: "/friends",
    me: "credits7",
    api: friendsApi(),
    drive: async (page, job) => {
      await press(page, job, "friends.add");
      await page.getByPlaceholder(t(job.lang, "friends.searchPlaceholder")).fill("mira_c");
      await press(page, job, "friends.search");
      await page.getByText("Mira").first().scrollIntoViewIfNeeded();
    },
  },
  {
    name: "friends-send",
    langs: ["en", "tr", "ar"],
    path: "/c/case0000001",
    me: "credits7",
    api: (lang) => [...friendsApi(), caseApi("waiting_for_respondent", lang)],
    drive: (page, job) => press(page, job, "friends.send.action"),
  },
  {
    name: "report",
    langs: ["en", "tr", "ar"],
    path: `/v/${fixtures.verdictResponses.win_a_self.id}`,
    me: "credits7",
    drive: async (page, job) => {
      await press(page, job, "report.action");
      await page.locator("dialog[open] input[type=radio]").last().check();
      await page.locator("dialog[open] textarea").fill(job.lang === "tr" ? "Durmasını söyledikten sonra da aynı mesajı göndermeye devam ediyor." : "Keeps sending the same message after being asked to stop.");
    },
  },
);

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
  const rtl = ["judged", "awaiting", "one-sided", "appeal"].includes(name);
  specs.push({ name: `case_${name}`, path: `/c/${fixtures.cases.views[view].id}`, me: "credits7", api: (lang) => [caseApi(view, lang)], ...(rtl ? { langs: ["en", "tr", "ar"] as Lang[], dark: name === "judged" } : {}) });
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
