/**
 * Blocking, for a signed-in account (cookie or bearer):
 *   POST   /api/v1/blocks       { case, party } | { friend } | { username } -> { blocked: true, id }
 *   GET    /api/v1/blocks       -> { blocks: [{ id, label, createdAt }] }
 *   DELETE /api/v1/blocks/{id}  -> { removed: true }
 *
 * The person is named by where the blocker met them: a side of a case the
 * blocker owns or holds a side of. There is no blocking from a verdict: any
 * effect of a block the blocker could see elsewhere would tell a stranger who
 * wrote a public one. The blocker never gets the other account's id: a block has
 * its own id, and `label` is the name the blocker already saw (null when the
 * side had none). Blocking closes the person's open seats on the blocker's
 * cases that still wait for an answer; answered sides and judged cases stay.
 * A block can also be made from Friends, by friendship id or exact username:
 * it ends the friendship and every request between the two. Cookie writes need
 * the same origin. Server only.
 */

import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { API_ERROR_STATUS, apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { isSameOrigin, type ViewerSession } from "@/lib/auth";
import { deadBearerResponse, lookupViewer } from "@/lib/bearer-guard";
import type { PartyLetter } from "@/lib/case-types";
import { getCase, loadCaseBundle, respondentOf } from "@/lib/cases/db";
import { partyOfViewer } from "@/lib/cases/party";
import { heldSide } from "@/lib/cases/seats";
import { checkUserLimits } from "@/lib/ratelimit";
import { extraLimits, friendsGate } from "@/lib/friends/gate";
import { getProfile, type Profile } from "@/lib/friends/db";
import { personByFriend, personByUsername } from "@/lib/friends/people";
import { friendshipId } from "@/lib/friends/requests";
import { addBlock, addFriendBlock, blockFromPlace, friendsBlockById, removeBlock } from "./db";
import { listBlocks, sideSource } from "./label";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const CASE_ID = /^[A-Za-z0-9_-]{12}$/;
const PARTY = z.enum(["a", "b", "c", "d"]);

const BlockRequest = z.union([
  z.strictObject({ case: z.string(), party: PARTY }),
  z.strictObject({ friend: z.string().max(64) }),
  z.strictObject({ username: z.string().max(64) }),
]);

const MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  invalid: "Invalid request",
  not_found: "Nobody to block there.",
  signin_required: "Sign in first.",
  bad_origin: "Cross-site request refused.",
  unavailable: "Try again in a minute.",
  removed: "This was removed.",
  username_required: "Choose a username first.",
};

function fail(code: ApiErrorCode, error?: string, retryAfterSec?: number): NextResponse {
  return NextResponse.json(apiErrorBody(code, error ?? MESSAGES[code] ?? code, retryAfterSec ? { retryAfterSec } : {}), {
    status: API_ERROR_STATUS[code],
    headers: retryAfterSec ? { ...NO_STORE, "Retry-After": String(retryAfterSec) } : NO_STORE,
  });
}

const json = <T>(body: T) => NextResponse.json(body, { headers: NO_STORE });

function guarded(name: string, fn: () => Promise<NextResponse>): Promise<NextResponse> {
  return fn().catch((e: unknown) => {
    console.error(`[blocks] ${name} failed:`, e instanceof Error ? e.message : String(e));
    return fail("unavailable");
  });
}

async function signedIn(req: Request, write: boolean): Promise<{ viewer: ViewerSession } | { response: NextResponse }> {
  const { viewer, deadBearer, refused } = await lookupViewer(req);
  if (deadBearer) return { response: deadBearerResponse() };
  if (refused) return { response: refused };
  if (!viewer) return { response: fail("signin_required") };
  if (write && viewer.via === "cookie" && !isSameOrigin(req)) return { response: fail("bad_origin") };
  return { viewer };
}

async function underLimit(userId: string): Promise<NextResponse | null> {
  const limit = await checkUserLimits(userId, "verdict_owner").catch(() => null);
  if (!limit) return fail("unavailable");
  if (limit.ok) return null;
  if (limit.code === "unavailable") return fail("unavailable");
  return fail("rate_limited", "Too many requests: take a breather and try again later.", limit.retryAfterSec);
}

type Who = { userId: string | null; source: string } | { response: NextResponse };

/** The account on `party` of a case the viewer is on, and the name the viewer saw for it. */
async function sideAccount(caseId: string, party: PartyLetter, viewerId: string): Promise<Who> {
  if (!CASE_ID.test(caseId)) return { response: fail("not_found") };
  const row = await getCase(caseId);
  if (!row) return { response: fail("not_found") };
  if (row.removedAt) return { response: fail("removed") };
  const bundle = await loadCaseBundle(row);
  // A seat that opened the link and has not answered yet counts as holding a side.
  const mine = partyOfViewer(row, bundle.invites, viewerId) ?? heldSide(row, bundle.invites, bundle.seats, viewerId, null);
  if (!mine) {
    // Someone who holds no side here may still be repeating a block made from this place.
    return (await blockFromPlace(viewerId, sideSource(row.id, party))) ? { userId: null, source: sideSource(row.id, party) } : { response: fail("not_found") };
  }
  if (mine === party) return { response: fail("invalid", "That is your own side.") };
  const userId =
    party === "a"
      ? row.ownerId
      : (respondentOf(row, bundle.invites, party).userId ?? bundle.seats.find((s) => s.party === party)?.userId ?? null);
  if (userId === viewerId) return { response: fail("not_found") };
  return { userId, source: sideSource(row.id, party) };
}

/**
 * A block from Friends, by friendship id or exact username. Any live account
 * can be blocked, whatever its state, and the answer is the same for all.
 * Finding someone by name goes through the Friends gate and search limits.
 */
async function blockPerson(req: Request, viewerId: string, body: { friend: string } | { username: string }): Promise<NextResponse> {
  let target: Profile | null;
  let friendship: string | undefined;
  if ("friend" in body) {
    target = await personByFriend(viewerId, body.friend);
    if (!target) {
      // The friendship ended with the first block: a repeat finds that block.
      const earlier = await friendsBlockById(viewerId, body.friend);
      return earlier ? json({ blocked: true, id: earlier }) : fail("not_found");
    }
    friendship = body.friend;
  } else {
    const gate = await friendsGate(req, true);
    if ("response" in gate) return gate.response;
    const limited = await extraLimits(req, viewerId, "friend_search", "friend_search_ip");
    if (limited) return limited;
    if (!(await getProfile(viewerId))) return fail("username_required");
    target = await personByUsername(body.username);
    if (!target) return fail("not_found");
    // Blocking yourself answers like a block and keeps nothing.
    if (target.userId === viewerId) return json({ blocked: true, id: randomBytes(9).toString("base64url") });
    friendship = (await friendshipId(viewerId, target.userId)) ?? undefined;
  }
  return json({ blocked: true, id: await addFriendBlock(viewerId, target.userId, target.username, friendship) });
}

/** POST /api/v1/blocks */
export function blockPostHandler(req: Request): Promise<NextResponse> {
  return guarded("block", async () => {
    const who = await signedIn(req, true);
    if ("response" in who) return who.response;
    let raw: unknown;
    try {
      raw = JSON.parse(await req.text());
    } catch {
      raw = undefined;
    }
    const parsed = BlockRequest.safeParse(raw);
    if (!parsed.success) return fail("invalid", 'Send { "case": <id>, "party": "a".."d" }, { "friend": <id> } or { "username": <name> }.');
    const viewerId = who.viewer.user.id;
    const refused = await underLimit(viewerId);
    if (refused) return refused;
    const body = parsed.data;
    if (!("case" in body)) return blockPerson(req, viewerId, body);
    const target = await sideAccount(body.case, body.party, viewerId);
    if ("response" in target) return target.response;
    if (!target.userId) {
      // The seat was closed by an earlier block from this place: that block is the answer.
      const earlier = await blockFromPlace(viewerId, target.source);
      return earlier ? json({ blocked: true, id: earlier }) : fail("not_found");
    }
    const id = await addBlock(viewerId, target.userId, target.source);
    return json({ blocked: true, id });
  });
}

/** GET /api/v1/blocks */
export function blockListHandler(req: Request): Promise<NextResponse> {
  return guarded("list", async () => {
    const who = await signedIn(req, false);
    if ("response" in who) return who.response;
    const refused = await underLimit(who.viewer.user.id);
    if (refused) return refused;
    return json({ blocks: await listBlocks(who.viewer.user.id) });
  });
}

/** DELETE /api/v1/blocks/{id} */
export function blockDeleteHandler(req: Request, id: string): Promise<NextResponse> {
  return guarded("unblock", async () => {
    const who = await signedIn(req, true);
    if ("response" in who) return who.response;
    if (!ID_PATTERN.test(id)) return fail("not_found");
    const refused = await underLimit(who.viewer.user.id);
    if (refused) return refused;
    if (!(await removeBlock(who.viewer.user.id, id))) return fail("not_found");
    return json({ removed: true });
  });
}
