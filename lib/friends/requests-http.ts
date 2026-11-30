/**
 * Request and friendship handlers, built through friendRoute like the rest.
 *
 *   POST   /api/v1/friends/requests { username } | { code } -> { state: "sent" | "friends", id }
 *   GET    /api/v1/friends/requests                          -> { incoming, outgoing }
 *   POST   /api/v1/friends/requests/{id}/accept              -> { friend: { id, username, since } }
 *   POST   /api/v1/friends/requests/{id}/decline             -> { declined: true }
 *   DELETE /api/v1/friends/requests/{id}                     -> { cancelled: true }
 *   DELETE /api/v1/friends/{friendId}                        -> { removed: true }
 *
 * Whether the person asked can be reached never shows: a request to someone
 * blocked, held by their age or with a full inbox answers like any other.
 * Server only.
 */

import type { NextResponse } from "next/server";
import { z } from "zod";
import { liveCodeOf } from "./codes";
import { getProfile, profileByUsername, type Profile } from "./db";
import { extraLimits, fail, friendRoute, json, readJson } from "./gate";
import { acceptRequest, cancelRequest, declineRequest, listIncoming, listOutgoing, sendRequest, unfriend } from "./requests";
import { foldUsername, hasValidShape } from "./username";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

const SendRequest = z.union([z.strictObject({ username: z.string().max(64) }), z.strictObject({ code: z.string().max(32) })]);

/** POST /api/v1/friends/requests */
export function requestPostHandler(req: Request): Promise<NextResponse> {
  return friendRoute("request send", { write: true, user: "friend_request", ip: "friend_request_ip" }, async ({ userId }) => {
    const parsed = SendRequest.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", 'Send { "username": <a username> } or { "code": <a friend code> }.');
    if (!(await getProfile(userId))) return fail("username_required");
    let target: Profile | null;
    let codeId: string | null = null;
    if ("code" in parsed.data) {
      const more = await extraLimits(req, userId, "friend_code_redeem", "friend_code_ip");
      if (more) return more;
      const live = await liveCodeOf(parsed.data.code, userId);
      if (!live) return fail("not_found");
      if (live.owner.userId === userId) return fail("own_code");
      target = live.owner;
      codeId = live.id;
    } else {
      const name = foldUsername(parsed.data.username);
      target = name !== null && hasValidShape(name) ? await profileByUsername(name) : null;
      if (!target || target.userId === userId) return fail("not_found");
    }
    const sent = await sendRequest(userId, target, codeId ? "code" : "search", codeId);
    if (!sent.ok) return fail(sent.code);
    return json({ state: sent.state, id: sent.id });
  }, req);
}

/** GET /api/v1/friends/requests */
export function requestsGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("requests list", { write: false, user: "friend_read" }, async ({ userId }) => {
    if (!(await getProfile(userId))) return fail("username_required");
    const [incoming, outgoing] = await Promise.all([listIncoming(userId), listOutgoing(userId)]);
    return json({ incoming, outgoing });
  }, req);
}

/** POST /api/v1/friends/requests/{id}/accept */
export function requestAcceptHandler(req: Request, id: string): Promise<NextResponse> {
  return friendRoute("request accept", { write: true, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(id)) return fail("not_found");
    const done = await acceptRequest(userId, id);
    return done.ok ? json({ friend: done.friend }) : fail(done.code);
  }, req);
}

/** POST /api/v1/friends/requests/{id}/decline */
export function requestDeclineHandler(req: Request, id: string): Promise<NextResponse> {
  return friendRoute("request decline", { write: true, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(id) || !(await declineRequest(userId, id))) return fail("not_found");
    return json({ declined: true });
  }, req);
}

/** DELETE /api/v1/friends/requests/{id} */
export function requestDeleteHandler(req: Request, id: string): Promise<NextResponse> {
  return friendRoute("request cancel", { write: true, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(id) || !(await cancelRequest(userId, id))) return fail("not_found");
    return json({ cancelled: true });
  }, req);
}

/** DELETE /api/v1/friends/{friendId} */
export function friendDeleteHandler(req: Request, id: string): Promise<NextResponse> {
  return friendRoute("unfriend", { write: true, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(id) || !(await unfriend(userId, id))) return fail("not_found");
    return json({ removed: true });
  }, req);
}
