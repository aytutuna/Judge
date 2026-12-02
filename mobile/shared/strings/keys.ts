/**
 * Which lib/i18n.ts keys the native apps ship. An entry is an exact key or a
 * prefix ending in "*" ("error.*" matches every key starting with "error.").
 * Keep this list to what the apps render; the web dictionary has many page
 * strings (FAQ, privacy, pricing) the apps link to instead of showing.
 */
export const WEB_KEYS: readonly string[] = [
  // Home
  "hero.titleLine1",
  "hero.titleLine2",
  "hero.eyebrow",
  "hero.lead",
  "input.label",
  "placeholder",
  "getVerdict",
  "examples.label",
  "example.*",
  "home.*",
  "thread.*",
  "written.*",
  "shell.today",
  "shell.loadFailed",
  "shell.loadMore",
  "shell.search",
  "shell.noMatches",
  "shell.localSignIn",
  "shell.untitled",
  "shell.case.waiting",
  // Verdicts list
  "history.*",
  // Judging state
  "thinking.*",
  "story.*",
  // Verdict card
  "verdict.*",
  "lean.*",
  "splitWin",
  "splitWinSelf",
  "ifPrefix",
  "badge.*",
  "kind.*",
  "bedrock",
  "cruxShort",
  "cruxTitle",
  "why",
  "mapTitle",
  "factsTitle",
  "bestPointTitle",
  "bestPoint.*",
  "stamp.*",
  "share",
  "copyLink",
  "copied",
  "shareText",
  "copyPrompt",
  "judgeAnother",
  "judgesVoted.*",
  "translate.*",
  "vote.*",
  "refusedNote",
  "cantJudge.*",
  "demoNote",
  "trial.*",
  "confidence",
  "verdictAria",
  "party.a",
  "party.b",
  "party.c",
  "party.d",
  "party.youLabel",
  "you",
  "notFound.title",
  // Premium results can already be rendered (fact check).
  "factcheck.*",
  // Errors and waits
  "errorFallback",
  "error.*",
  "wait.*",
  "turnstile.label",
  // Sign-in (Apple, Google, email code) and the account screen. The dev
  // login note stays web-only.
  "signin.title",
  "signin.lead",
  "signin.apple",
  "signin.google",
  "signin.emailToggle",
  "signin.emailLabel",
  "signin.emailPlaceholder",
  "signin.emailSubmit",
  "signin.emailSent",
  "signin.emailInvalid",
  "signin.unavailable",
  "signin.providerUnavailable",
  "signin.failed",
  "signin.loading",
  "signin.password*",
  "signin.create*",
  "signin.forgot",
  "signin.useCode",
  "signin.usePassword",
  "signin.continue",
  "signin.lastUsed",
  "signin.codeResendIn",
  "signin.skip",
  "signin.dev",
  "account.*",
  // Settings / links out to the website
  "footer.about",
  "footer.privacy",
  "footer.language",
  "footer.note",
  "how.title",
  "nav.signIn",
  "nav.account",
  "nav.verdicts",
  "nav.links",
  "settings.darkMode",
  "settings.usageStatsTeen",
  "age.*",
  "consent.*",
  "rating.*",
  "nav.tabs",
  "shell.new",
  "shell.gamify",
  "nav.pricing",
  "nav.signOut",
  "nav.accountMenu",
  // Premium, cases and appeals
  "tier.*",
  "clarify.*",
  "mode.*",
  "case.*",
  "respond.*",
  "evidence.*",
  "twoSided.*",
  "appeal.*",
  "names.*",
  "removed.*",
  "pricing.*",
  // Report, Block, Friends, Upgrade, Billing, Usage, Notifications
  "report.*",
  "block.*",
  "friends.*",
  "upgrade.*",
  "billing.*",
  "usage.*",
  "notify.*",
  "settings.notifications",
  "langToggle.toTr",
  "langToggle.toEn",
];

/**
 * Exact web keys left out even though a WEB_KEYS prefix matches them: browser
 * copy ("new tab", "reload the page") with an app version in app-strings.ts.
 */
export const EXCLUDE_KEYS: readonly string[] = [
  "factcheck.sourceAria",
  "error.bad_origin",
  "signin.unavailable",
  "account.deleted",
  "pricing.preview",
  "pricing.signIn",
];

/**
 * Keys whose leading emoji the web design drops at render time
 * (stripLeadingEmoji in lib/text.ts) because it draws its own icon. The
 * export strips it once here, so the apps never see it.
 */
export const STRIP_EMOJI: readonly string[] = [
  "bedrock",
  "cruxShort",
  "cruxTitle",
  "factsTitle",
  "bestPointTitle",
  "share",
  "copyLink",
  "copied",
  "demoNote",
  "trial.*",
];

/**
 * Count strings (COUNT_KEYS in lib/i18n.ts) whose callers say 1 with a key
 * of its own, as the web does. The apps get one plural per count string,
 * named after it without ".other", and its accessor returns the singular
 * key for exactly 1.
 */
export const SINGULAR_KEYS: Readonly<Record<string, string>> = {
  "judgesVoted.other": "judgesVoted.one",
  "wait.minutes": "wait.minute",
  "wait.hours": "wait.hour",
  "pricing.pack": "pricing.pack.one",
  "evidence.hint": "evidence.hintOne",
  "home.left.other": "home.left.one",
};

/** Keys that must exist in the export (fails loudly if one is renamed on
 * the web side, so a phase-1 screen never loses its copy silently). */
export const REQUIRED_KEYS: readonly string[] = [
  "getVerdict",
  "verdict.win",
  "verdict.winSelf",
  "judgesVoted.one",
  "judgesVoted.other",
  "error.too_short",
  "error.too_long",
  "error.rate_limited",
  "error.daily_cap",
  "error.quota",
  "error.unavailable",
  "error.captcha_failed",
  "thinking.read",
  "translate.loading",
  "signin.title",
  "signin.apple",
  "signin.google",
  "account.signedInAs",
  "account.signOut",
  "account.delete",
  "clarify.title",
  "evidence.label",
  "case.status.judged",
  "appeal.outcome.upheld",
];
