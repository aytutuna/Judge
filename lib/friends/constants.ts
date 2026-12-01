/** The numbers Friends runs on. Rate limits are in lib/ratelimit.ts. */

export const DAY_MS = 24 * 60 * 60_000;

/** A username can be changed again this long after the last change. */
export const NAME_WAIT_DAYS = 14;
/** An old or left username is kept from everyone this long. */
export const HOLD_DAYS = 30;

/** Crockford base32 without 0 1 O I L U. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 8;
/** A friend code never expires and has no use cap; the column keeps a far date so old tables need no change. */
export const CODE_NO_EXPIRY = "9999-12-31T00:00:00.000Z";

export const MAX_FRIENDS = 300;
export const MAX_OUTGOING = 20;
export const MAX_INCOMING = 100;
export const REQUEST_DAYS = 30;
/** After a decline, a new request from the same person is stored but never reaches the receiver for this long. */
export const DECLINE_COOLDOWN_HOURS = 24;

/** Cases sent to friends. A case's own cap is its sides - 1. */
export const MAX_DELIVERIES_PAIR = 3;
export const MAX_DELIVERIES_INBOX = 30;
/** A delivery outlives its ended case by this long. */
export const DELIVERY_KEEP_DAYS = 30;
