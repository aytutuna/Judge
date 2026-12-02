/**
 * Every Friends route runs through friendRoute, so the gate cannot be left
 * off a new one: handlers are only reachable through it. Beyond the normal
 * age check (blocked, region and parent holds) Friends needs a date of birth
 * on the account. An old 18+ tick or a store adult signal is not enough,
 * since the teen rules need the real age. Server only.
 */

import { NextResponse } from "next/server";
import { ageGateResponse, ageRefusal, readAge, requestPath } from "@/lib/age";
import { API_ERROR_STATUS, apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { isSameOrigin, type ViewerSession } from "@/lib/auth";
import { deadBearerResponse, lookupViewer } from "@/lib/bearer-guard";
import { clientIp } from "@/lib/client-ip";
import { checkIpLimits, checkUserLimits, type IpBucket, type LimitDecision, type UserBucket } from "@/lib/ratelimit";

/** The only DELETEs that skip the age gate. */
const OPEN_DELETES = ["/api/v1/friends/profile", "/api/v1/friends/code"];

export const NO_STORE = { "Cache-Control": "no-store" } as const;

const MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  invalid: "Invalid request",
  not_found: "Not found.",
  signin_required: "Sign in first.",
  bad_origin: "Cross-site request refused.",
  unavailable: "Try again in a minute.",
  username_invalid: "Use 3 to 20 letters, numbers or underscores, starting with a letter.",
  username_unavailable: "That username is not available.",
  username_taken: "That username is taken.",
  username_wait: "You can change your username again later.",
  username_required: "Choose a username first.",
  own_code: "That is your own code.",
  friend_limit: "Too many friends or pending requests.",
};

export function fail(code: ApiErrorCode, error?: string, retryAfterSec?: number): NextResponse {
  return NextResponse.json(apiErrorBody(code, error ?? MESSAGES[code] ?? code, retryAfterSec ? { retryAfterSec } : {}), {
    status: API_ERROR_STATUS[code],
    headers: retryAfterSec ? { ...NO_STORE, "Retry-After": String(retryAfterSec) } : NO_STORE,
  });
}

export const json = <T>(body: T) => NextResponse.json(body, { headers: NO_STORE });

export async function readJson(req: Request): Promise<unknown> {
  try {
    return JSON.parse(await req.text());
  } catch {
    return undefined;
  }
}

/** The account behind the request, or the answer to send instead. */
export async function friendsGate(req: Request, write: boolean): Promise<{ viewer: ViewerSession } | { response: NextResponse }> {
  const { viewer, deadBearer, refused } = await lookupViewer(req);
  if (deadBearer) return { response: deadBearerResponse() };
  if (refused) return { response: refused };
  if (!viewer) return { response: fail("signin_required") };
  if (write && viewer.via === "cookie" && !isSameOrigin(req)) return { response: fail("bad_origin") };
  // Leaving Friends and revoking a code stay open to every account, held ones
  // included: an account held after it joined must still be able to take itself out.
  if (req.method === "DELETE" && OPEN_DELETES.includes(requestPath(req))) return { viewer };
  const age = await readAge(viewer.user.id);
  // needsDob is false for any account that gave a date, and is only true here for one that did not.
  const gate = ageRefusal(req.method, requestPath(req), age) ?? (age.needsDob ? "age_unconfirmed" : undefined);
  const stopped = ageGateResponse({ gate });
  return stopped ? { response: stopped } : { viewer };
}

function limited(decision: LimitDecision): NextResponse | null {
  if (decision.ok) return null;
  return decision.code === "unavailable"
    ? fail("unavailable")
    : fail("rate_limited", "Too many requests: take a breather and try again later.", decision.retryAfterSec);
}

/** A second pair of buckets for a route whose body decides which limits apply. */
export async function extraLimits(req: Request, userId: string, user: UserBucket, ip?: IpBucket): Promise<NextResponse | null> {
  const byUser = limited(await checkUserLimits(userId, user).catch((): LimitDecision => ({ ok: false, code: "unavailable", error: "limit" })));
  if (byUser || !ip) return byUser;
  return limited(await checkIpLimits(clientIp(req.headers), ip).catch((): LimitDecision => ({ ok: false, code: "unavailable", error: "limit" })));
}

export type FriendRouteOptions ={ write: boolean; user?: UserBucket; ip?: IpBucket };

export function friendRoute(
  name: string,
  opts: FriendRouteOptions,
  fn: (ctx: { req: Request; userId: string }) => Promise<NextResponse>,
  req: Request,
): Promise<NextResponse> {
  return (async () => {
    const who = await friendsGate(req, opts.write);
    if ("response" in who) return who.response;
    const userId = who.viewer.user.id;
    if (opts.user) {
      const refused = limited(await checkUserLimits(userId, opts.user).catch((): LimitDecision => ({ ok: false, code: "unavailable", error: "limit" })));
      if (refused) return refused;
    }
    if (opts.ip) {
      const refused = limited(await checkIpLimits(clientIp(req.headers), opts.ip).catch((): LimitDecision => ({ ok: false, code: "unavailable", error: "limit" })));
      if (refused) return refused;
    }
    return fn({ req, userId });
  })().catch((e: unknown) => {
    console.error(`[friends] ${name} failed:`, e instanceof Error ? e.message : String(e));
    return fail("unavailable");
  });
}
