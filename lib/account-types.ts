/** Account, entitlement and config shapes shared by the API, the website and
 * the future mobile app. Pure types: no runtime imports. */

export type GrantSource = "admin" | "app_store" | "play_store" | "web" | "promo";

export type PremiumBlock = "premium_required" | "no_credits" | "fair_use";

export type SubscriptionView = {
  source: GrantSource;
  productId: string;
  periodStart: string; // ISO
  periodEnd: string; // ISO
  willRenew: boolean;
  /** Premium verdicts funded by this subscription in the current period. */
  used: number;
  /** Fair-use cap for the period. */
  cap: number;
};

export type Entitlement = {
  /** True when a premium verdict can start right now. */
  canUsePremium: boolean;
  /** Why not, when canUsePremium is false. */
  blockedReason: PremiumBlock | null;
  /** Credit balance (credit packs). */
  credits: number;
  /** The active subscription, if any (latest periodEnd wins). */
  subscription: SubscriptionView | null;
  /** When blockedReason is "fair_use": the subscription's periodEnd. */
  resetsAt: string | null;
};

export type Viewer = {
  id: string;
  email: string;
  name: string;
  image: string | null;
};

/** The account's age check (POST /api/v1/me/age). `blocked` (under 13) never
 * goes back to false. `teen` is 13 to 17 as of this request. `needsDob`: no
 * date of birth given yet, so the client asks for it (old builds ignore both
 * new fields). `restricted` is only there when true: Judge refuses the
 * account where the person lives (Brazil under 18; 403 age_region on every
 * route but the open ones). `parent` is only there while a parent has to say
 * yes (403 age_parent_pending): "pending" (also when the link expired or no
 * address was given yet), "declined" or "revoked". Absent means false and null. */
export type AgeState = {
  confirmed: boolean;
  blocked: boolean;
  teen: boolean;
  needsDob: boolean;
  restricted?: boolean;
  parent?: "pending" | "declined" | "revoked";
};

/** GET /api/v1/me/parent and the answer to the requests that change it:
 * where the parent step stands for a teen. Never carries the address. */
export type ParentView = {
  /** "none": no request exists yet (the account may not need one). */
  status: "none" | "pending" | "approved" | "declined" | "revoked";
  /** An address was given and a mail went out. */
  sent: boolean;
  /** The address as j***@example.com. */
  emailHint: string | null;
  /** When the current link stops working, ISO. */
  expiresAt: string | null;
  expired: boolean;
  resendsLeft: number;
  changesLeft: number;
  /** The earliest ISO time a resend is accepted; null when it is allowed now. */
  resendAt: string | null;
  /** When the account is deleted if nothing changes, ISO. */
  deleteAt: string | null;
};

/** GET /api/v1/parent/<token>: what a parent's link is for. */
export type ParentLink = { kind: "request" | "withdraw"; name: string; usable: boolean };

/** GET /api/v1/me. Signed out: { user: null, entitlement: null, age: null }.
 * A bearer token with no live session: 401 signin_required instead. */
export type MeResponse = {
  user: Viewer | null;
  entitlement: Entitlement | null;
  /** Absent on older servers. */
  age?: AgeState | null;
  /** The account has a password (POST /api/v1/me/password). Absent when
   * signed out and on older servers. */
  hasPassword?: boolean;
  /** Passwords are on and this account has none, so a sign-in by emailed code
   * must go on to POST /api/v1/me/password before it is finished. False for
   * the store review account. Absent when signed out and on older servers. */
  needsPassword?: boolean;
};

/** Which sign-in methods are usable on this deployment right now. */
export type AuthProviders = {
  apple: boolean;
  /** Apple through the website's web flow in a browser tab, for the Android
   * app (routes under /api/v1/auth/apple/android). Absent on older servers:
   * don't offer Apple there, whatever `apple` says. */
  appleWeb?: boolean;
  google: boolean;
  /** Email sign-in is configured. */
  email: boolean;
  /** Email one-time code (apps): POST /api/auth/email-otp/send-verification-otp
   * then POST /api/auth/sign-in/email-otp. On whenever `email` is. */
  emailCode: boolean;
  /** Sign in with email and password (POST /api/auth/sign-in/email), set
   * through POST /api/v1/me/password after the first code. On whenever
   * `emailCode` is; absent on older servers. */
  password: boolean;
  /** Dev-only test login (never true in production). */
  dev: boolean;
};

export type PricingPack = { id: string; credits: number; priceUsd: number };
export type PricingPlan = { id: string; priceUsd: number; fairUseCap: number; periodDays: number };

export type PricingInfo = {
  currency: "USD";
  /** PURCHASES_ENABLED=1 on the server; false = buy buttons say "Coming soon". */
  purchasesEnabled: boolean;
  /** The website sells through Stripe Checkout (POST /api/v1/billing/checkout). Absent on older servers. */
  webCheckout?: boolean;
  packs: PricingPack[];
  monthly: PricingPlan;
};

/** GET /api/v1/config. One startup call for web and app. */
export type AppConfig = {
  signIn: AuthProviders;
  premiumEnabled: boolean;
  pricing: PricingInfo;
  /** Premium features this deployment offers. Absent on older servers: treat as all false. */
  features?: {
    cases: boolean;
    evidence: boolean;
    /** GET /api/v1/me/history is served. Absent on older servers. */
    history?: boolean;
    /** Send usage events to POST /api/v1/events. Absent on older servers: don't send. */
    analytics?: boolean;
    /** Show the notification settings and ask for permission. Absent on older servers: don't. */
    push?: boolean;
  };
  /** Always false: every verdict is premium. Absent on older servers, which had a free tier. */
  freeTier?: boolean;
  /** Premium verdicts a new account starts with. */
  welcomeCredits?: number;
};
