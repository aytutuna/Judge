import { friendText } from "./friends/label";
import { formatWait, t, type Key, type Lang } from "./i18n";

/** What a call to the site's own API came back with: the parsed body, or the
 * error code the server named (null when the body had none). */
export type Reply<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string | null; retryAfterSec: number | null };

export async function call<T>(method: string, path: string, body?: unknown): Promise<Reply<T>> {
  try {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok) return { ok: true, data: json as T };
    return {
      ok: false,
      status: res.status,
      code: typeof json?.code === "string" ? json.code : null,
      retryAfterSec: typeof json?.retryAfterSec === "number" ? json.retryAfterSec : null,
    };
  } catch {
    return { ok: false, status: 0, code: null, retryAfterSec: null };
  }
}

export type FriendProfile = { username: string; displayName: string | null; canChangeAt: string | null };
export type Friend = { id: string; username: string; displayName: string | null; since: string };
export type FriendsHome = {
  profile: FriendProfile | null;
  friends: Friend[];
  counts: { incoming: number; casesWaiting: number };
};
export type Relation = "none" | "friend" | "sent" | "received";
export type IncomingRequest = { id: string; username: string; displayName: string | null; via?: string; createdAt: string };
export type OutgoingRequest = { id: string; username: string; displayName: string | null; createdAt: string };
export type FriendCase = {
  id: string;
  from: string;
  fromDisplayName: string | null;
  sides: number;
  expiresAt: string;
};
export type BlockRow = { id: string; label: string | null; createdAt: string };

/** "Name (@username)", or "@username" with no display name. */
export function whoText(lang: Lang, who: { username: string; displayName: string | null }): string {
  return friendText(lang, "friends.code.preview", who);
}

/** Error texts shared by the Friends screens, picked by the server's code.
 * `fallback` is what a code with no text of its own reads as. */
export function friendError(lang: Lang, r: Extract<Reply<unknown>, { ok: false }>, fallback: Key, limit: Key): string {
  switch (r.code) {
    case "friend_limit":
      return t(lang, "friends.limit.friends");
    case "username_required":
      return t(lang, "friends.needProfile");
    case "age_unconfirmed":
      return t(lang, "friends.needDob");
    case "age_blocked":
    case "age_region":
    case "age_parent_pending":
      return t(lang, "friends.gateHeld");
    case "rate_limited":
      return t(lang, limit);
    default:
      return t(lang, fallback);
  }
}

/** The text for a failed send of a case to a friend, by the server's code. */
export function sendErrorKey(code: string | null): Key {
  switch (code) {
    case "case_closed":
    case "not_found":
      return "friends.send.closed";
    case "friend_limit":
      return "friends.send.noRoom";
    case "rate_limited":
      return "friends.send.limit";
    default:
      return "friends.send.failed";
  }
}

/** friend_limit on a request: the person's own 300 friends, else the 20 pending requests. */
export function requestLimitKey(friends: number): Key {
  return friends >= 300 ? "friends.limit.friends" : "friends.limit.pending";
}

/** A server wait as one phrase for `friends.wait`. */
export function waitText(lang: Lang, until: string | null, seconds: number | null): string {
  return formatWait(lang, seconds ?? (until ? (new Date(until).getTime() - Date.now()) / 1000 : null));
}
