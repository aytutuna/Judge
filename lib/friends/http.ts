/**
 * Friends handlers. Each one is built through friendRoute (gate.ts), which
 * runs the age gate and the limits first.
 *
 *   GET    /api/v1/friends           -> { profile, friends, counts }
 *   PUT    /api/v1/friends/profile   { username?, displayName? } -> { profile } (displayName "" or null clears it)
 *   DELETE /api/v1/friends/profile   -> { left: true }
 *   GET    /api/v1/friends/username?name= -> { available }
 *   GET    /api/v1/friends/search?q=  -> { results: [] | [{ username, displayName, relation }] }
 *   POST   /api/v1/friends/code       -> { code, url } (the code is shown once)
 *   GET    /api/v1/friends/code       -> { active } (whether there is a live code)
 *   DELETE /api/v1/friends/code       -> { revoked: true }
 *   POST   /api/v1/friends/code/lookup { code } -> { username, displayName, relation }
 *
 * A profile is { username, displayName, canChangeAt }. Another person's
 * display name shows wherever their username does, to everyone. Nothing here returns an account id,
 * an email or a real name. Server only.
 */

import type { NextResponse } from "next/server";
import { z } from "zod";
import { publicOrigin } from "@/lib/cases/invite";
import { requestedLang } from "@/lib/email";
import { createCode, liveCode, ownerOfCode, revokeCode, showCode } from "./codes";
import { canChangeAt, canJoinAt, getProfile, keyUnavailable, leaveFriends, profileByUsername, saveDisplayName, saveUsername, touchLang, type Profile } from "./db";
import { checkDisplayName } from "./displayname";
import { extraLimits, fail, friendRoute, json, readJson } from "./gate";
import { listReceived } from "./deliveries";
import { listFriends, listIncoming, relationOf } from "./requests";
import { checkUsername, foldUsername, hasValidShape } from "./username";

const NAME_PARAM_MAX = 64;

const ProfileRequest = z
  .strictObject({ username: z.string().max(NAME_PARAM_MAX).optional(), displayName: z.string().max(NAME_PARAM_MAX).nullable().optional() })
  .refine((b) => b.username !== undefined || b.displayName !== undefined);
const LookupRequest = z.strictObject({ code: z.string().max(32) });

function view(profile: Profile) {
  return { username: profile.username, displayName: profile.displayName, canChangeAt: canChangeAt(profile, new Date()) };
}

/** GET /api/v1/friends */
export function friendsGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("home", { write: false, user: "friend_read" }, async ({ userId }) => {
    const profile = await getProfile(userId);
    const lang = requestedLang(req);
    if (profile && lang) await touchLang(userId, lang);
    const canJoin = profile ? null : await canJoinAt(userId, new Date());
    const [friends, incoming, cases] = profile ? await Promise.all([listFriends(userId), listIncoming(userId), listReceived(userId)]) : [[], [], []];
    return json({ profile: profile ? view(profile) : null, ...(profile ? {} : { canJoinAt: canJoin }), friends, counts: { incoming: incoming.length, casesWaiting: cases.length } });
  }, req);
}

/** PUT /api/v1/friends/profile: choose a username, which is joining Friends, or change it; set or clear the display name. */
export function profilePutHandler(req: Request): Promise<NextResponse> {
  return friendRoute("profile put", { write: true, user: "friend_profile" }, async ({ userId }) => {
    const parsed = ProfileRequest.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", 'Send { "username": <3 to 20 letters, numbers or underscores>, "displayName": <1 to 30 characters, or "" to clear> }.');
    const { username, displayName } = parsed.data;
    const checked = username === undefined ? null : checkUsername(username);
    if (checked && !checked.ok) return fail(checked.code);
    const shown = displayName === undefined ? undefined : checkDisplayName(displayName);
    if (shown && !shown.ok) return fail("invalid", shown.code === "display_name_invalid" ? "Use 1 to 30 characters, with no control or invisible characters." : "That name is not available.");
    let profile = await getProfile(userId);
    // The limit counts only a real change, and is taken before anything is saved.
    const changes = shown?.ok === true && shown.value !== (profile?.displayName ?? null);
    if (changes) {
      const more = await extraLimits(req, userId, "friend_display_name");
      if (more) return more;
    }
    if (checked) {
      const saved = await saveUsername(userId, checked.name, checked.key);
      if (!saved.ok) return fail(saved.code, undefined, "retryAfterSec" in saved ? saved.retryAfterSec : undefined);
      profile = saved.profile;
    }
    if (!profile) return fail("username_required");
    if (changes && shown?.ok) profile = (await saveDisplayName(userId, shown.value)) ?? profile;
    const lang = requestedLang(req);
    if (lang) await touchLang(userId, lang);
    return json({ profile: view(profile) });
  }, req);
}

/** DELETE /api/v1/friends/profile: leave Friends. */
export function profileDeleteHandler(req: Request): Promise<NextResponse> {
  return friendRoute("profile delete", { write: true, user: "friend_profile" }, async ({ userId }) => {
    await leaveFriends(userId);
    return json({ left: true });
  }, req);
}

/** GET /api/v1/friends/username?name=: taken or free, and nothing about why. */
export function usernameGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("username", { write: false, user: "friend_username", ip: "friend_search_ip" }, async ({ userId }) => {
    const name = new URL(req.url).searchParams.get("name");
    if (name === null || name.length > NAME_PARAM_MAX) return fail("invalid", "Send ?name=<a username>.");
    const checked = checkUsername(name);
    if (!checked.ok) return json({ available: false });
    const own = await getProfile(userId);
    const free = checked.key === own?.key || !(await keyUnavailable(checked.key, userId, new Date()));
    return json({ available: free });
  }, req);
}

/** GET /api/v1/friends/search?q=: the one account whose username is exactly q, or nobody. */
export function searchGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("search", { write: false, user: "friend_search", ip: "friend_search_ip" }, async ({ userId }) => {
    if (!(await getProfile(userId))) return fail("username_required");
    const q = new URL(req.url).searchParams.get("q");
    if (q === null || q.length > NAME_PARAM_MAX) return fail("invalid", "Send ?q=<a username>.");
    const name = foldUsername(q);
    // A well-formed miss and a malformed name answer alike, so the shape says nothing about accounts.
    const found = name !== null && hasValidShape(name) ? await profileByUsername(name) : null;
    if (!found || found.userId === userId) return json({ results: [] });
    return json({ results: [{ username: found.username, displayName: found.displayName, relation: await relationOf(userId, found.userId) }] });
  }, req);
}

/** POST /api/v1/friends/code: a new friend code; the earlier one stops working. */
export function codePostHandler(req: Request): Promise<NextResponse> {
  return friendRoute("code create", { write: true, user: "friend_code" }, async ({ userId }) => {
    if (!(await getProfile(userId))) return fail("username_required");
    const made = await createCode(userId);
    if (!made) return fail("unavailable");
    return json({
      code: showCode(made.code),
      url: `${publicOrigin(req)}/f/${made.code}`,
    });
  }, req);
}

/** GET /api/v1/friends/code: whether the account has a live code. */
export function codeGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("code get", { write: false, user: "friend_read" }, async ({ userId }) => {
    if (!(await getProfile(userId))) return fail("username_required");
    return json({ active: await liveCode(userId) });
  }, req);
}

/** DELETE /api/v1/friends/code */
export function codeDeleteHandler(req: Request): Promise<NextResponse> {
  return friendRoute("code revoke", { write: true, user: "friend_read" }, async ({ userId }) => {
    await revokeCode(userId);
    return json({ revoked: true });
  }, req);
}

/** POST /api/v1/friends/code/lookup: who a code belongs to. Every dead code answers the same not_found. */
export function codeLookupHandler(req: Request): Promise<NextResponse> {
  return friendRoute("code lookup", { write: true, user: "friend_code_redeem", ip: "friend_code_ip" }, async ({ userId }) => {
    const parsed = LookupRequest.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", 'Send { "code": <a friend code> }.');
    const owner = await ownerOfCode(parsed.data.code);
    if (!owner) return fail("not_found");
    if (owner.userId === userId) return fail("own_code");
    return json({ username: owner.username, displayName: owner.displayName, relation: await relationOf(userId, owner.userId) });
  }, req);
}