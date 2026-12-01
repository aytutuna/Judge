/**
 * Stable machine codes for every API error. Web and mobile clients localize
 * from `code`; `error` stays English for logs and non-UI consumers.
 * Pure module: no Next, DOM or Node imports, so a React Native app can reuse it.
 */

/** Default HTTP status per code. Existing free-path responses keep their
 * historical statuses (e.g. "unavailable" is 502 when every judge failed). */
export const API_ERROR_STATUS = {
  invalid: 400,
  too_short: 400,
  too_long: 400,
  signin_required: 401,
  premium_required: 402,
  no_credits: 402,
  fair_use: 402,
  captcha_failed: 403,
  bad_origin: 403,
  not_found: 404,
  in_progress: 409,
  rate_limited: 429,
  quota: 502,
  unavailable: 503,
  daily_cap: 503,
  not_configured: 503,
  case_closed: 409,
  /** An answer sent from a page whose side the account no longer holds. */
  seat_moved: 409,
  case_expired: 410,
  appeal_used: 409,
  /** A one-sided verdict already took its two rounds of added context. */
  appeal_limit: 409,
  not_party: 403,
  own_case: 403,
  too_large: 413,
  unsupported_media: 415,
  too_many_files: 400,
  evidence_invalid: 400,
  /** Cases, answers and appeals: a name could not be taken out of the text.
   * Retryable; the free route keeps "unavailable". */
  anonymize_failed: 503,
  /** The verdict or case was removed: its public link no longer works. */
  removed: 410,
  /** A display-name write while this server has no originals key. */
  names_unavailable: 503,
  /** A case with three or four sides, opened by an app that does not send
   * the Judge-Sides header (older builds): it would label the sides wrongly. */
  update_required: 426,
  /** The account belongs to someone under 13 (POST /api/v1/me/age). */
  age_blocked: 403,
  /** Starting a verdict or case before the age check is done (a date of birth,
   * or an older build's 18+ tick). */
  age_unconfirmed: 403,
  /** Judge refuses the account where the person lives (Brazil under 18). Not
   * final: support can lift it, and it lifts itself at 18. */
  age_region: 403,
  /** A parent has to say yes first; see AgeState.parent. */
  age_parent_pending: 403,
  /** The parent's address is empty, the account's own, or another Judge account's. */
  parent_email: 400,
  /** The parent declined: no new request. */
  parent_declined: 409,
  /** A resend within an hour of the last mail (retryAfterSec). */
  parent_wait: 429,
  /** The 3 resends or 3 address changes are used up. */
  parent_limit: 409,
  /** The request changed under this one; reload and try again. */
  parent_conflict: 409,
  /** A parent link that is unknown, expired or used. */
  parent_link: 404,
  /** The date of birth was already given (POST /api/v1/me/age). */
  age_set: 409,
  /** Training consent or another choice an account under 18 may not make. */
  not_for_teens: 403,
  /** Starting a verdict, case, side or answer before agreeing that the text
   * may hold private details (POST /api/v1/me/agreement; a signed-out answer
   * sends `sensitiveAgreed`). */
  agreement_required: 403,
  /** Replacing a password without the current one or a recent sign-in
   * (POST /api/v1/me/password). */
  password_required: 403,
  /** The current password sent to POST /api/v1/me/password is wrong. */
  password_wrong: 403,
  /** Deleting the account with no recent sign-in and no password
   * (DELETE /api/v1/me): sign in again first. */
  reauth_required: 403,
  /** Friends usernames (PUT /api/v1/friends/profile): the shape rules are not met. */
  username_invalid: 400,
  /** Reserved, offensive or otherwise not allowed. Says nothing more. */
  username_unavailable: 400,
  username_taken: 409,
  /** A change within 14 days of the last one (retryAfterSec). */
  username_wait: 429,
  /** A Friends action before the account chose a username. */
  username_required: 403,
  friend_limit: 409,
  /** The owner opening their own friend code. */
  own_code: 409,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

export type ApiErrorBody = {
  error: string;
  code: ApiErrorCode;
  /** Seconds until a retry can succeed (rate_limited, daily_cap). */
  retryAfterSec?: number;
  /** ISO time the fair-use allowance resets (fair_use). */
  resetsAt?: string;
};

export function apiErrorBody(
  code: ApiErrorCode,
  error: string,
  extra: Omit<ApiErrorBody, "code" | "error"> = {},
): ApiErrorBody {
  return { error, code, ...extra };
}

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(API_ERROR_STATUS, value);
}
