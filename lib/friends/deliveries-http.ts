/**
 * Case delivery handlers, built through friendRoute like the rest.
 *
 *   POST   /api/v1/friends/cases/{caseId}/send { friend }      -> { sent: true, id }
 *   GET    /api/v1/friends/cases/{caseId}/send                 -> { sent: [{ id, friend, state }] }
 *   DELETE /api/v1/friends/cases/{caseId}/send/{deliveryId}    -> { withdrawn: true }
 *   GET    /api/v1/friends/cases                               -> { cases: [{ id, from, sides, expiresAt, createdAt }] }
 *   POST   /api/v1/friends/cases/{deliveryId}/open             -> { invite }
 *   POST   /api/v1/friends/cases/{deliveryId}/decline          -> { declined: true }
 *
 * Whether the friend can be reached never shows: a send to someone blocked,
 * held by their age or with a full inbox answers like any other. Server only.
 */

import type { NextResponse } from "next/server";
import { z } from "zod";
import { declineDelivery, listReceived, listSent, openDelivery, sendDelivery, withdrawDelivery } from "./deliveries";
import { fail, friendRoute, json, readJson } from "./gate";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

const SendRequest = z.strictObject({ friend: z.string().max(64) });

/** POST /api/v1/friends/cases/{caseId}/send */
export function sendPostHandler(req: Request, caseId: string): Promise<NextResponse> {
  return friendRoute("case send", { write: true, user: "friend_send" }, async ({ userId }) => {
    const parsed = SendRequest.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", 'Send { "friend": <a friend id> }.');
    if (!ID.test(caseId) || !ID.test(parsed.data.friend)) return fail("not_found");
    const sent = await sendDelivery(userId, caseId, parsed.data.friend);
    return sent.ok ? json({ sent: true, id: sent.id }) : fail(sent.code);
  }, req);
}

/** GET /api/v1/friends/cases/{caseId}/send */
export function sentGetHandler(req: Request, caseId: string): Promise<NextResponse> {
  return friendRoute("case sent list", { write: false, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(caseId)) return fail("not_found");
    return json({ sent: await listSent(userId, caseId) });
  }, req);
}

/** DELETE /api/v1/friends/cases/{caseId}/send/{deliveryId} */
export function sendDeleteHandler(req: Request, caseId: string, deliveryId: string): Promise<NextResponse> {
  return friendRoute("case withdraw", { write: true, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(caseId) || !ID.test(deliveryId) || !(await withdrawDelivery(userId, caseId, deliveryId))) return fail("not_found");
    return json({ withdrawn: true });
  }, req);
}

/** GET /api/v1/friends/cases */
export function casesGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("cases list", { write: false, user: "friend_read" }, async ({ userId }) => json({ cases: await listReceived(userId) }), req);
}

/** POST /api/v1/friends/cases/{deliveryId}/open */
export function caseOpenHandler(req: Request, id: string): Promise<NextResponse> {
  return friendRoute("case open", { write: true, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(id)) return fail("not_found");
    const opened = await openDelivery(userId, id);
    return opened.ok ? json({ invite: opened.invite }) : fail(opened.code);
  }, req);
}

/** POST /api/v1/friends/cases/{deliveryId}/decline */
export function caseDeclineHandler(req: Request, id: string): Promise<NextResponse> {
  return friendRoute("case decline", { write: true, user: "friend_read" }, async ({ userId }) => {
    if (!ID.test(id) || !(await declineDelivery(userId, id))) return fail("not_found");
    return json({ declined: true });
  }, req);
}
