/**
 * Friends handlers. Each one is built through friendRoute (gate.ts), which
 * runs the age gate and the limits first.
 *
 *   GET    /api/v1/friends           -> { profile, friends, counts }
 *   PUT    /api/v1/friends/profile   { username } -> { profile }
 *   DELETE /api/v1/friends/profile   -> { left: true }
 *   GET    /api/v1/friends/username?name= -> { available }
 *
 * A profile is { username, canChangeAt }. Nothing here returns an account id,
 * an email or a real name. Server only.
 */

import type { NextResponse } from "next/server";
import { z } from "zod";
import { canChangeAt, getProfile, keyUnavailable, leaveFriends, saveUsername, type Profile } from "./db";
import { fail, friendRoute, json, readJson } from "./gate";
import { checkUsername } from "./username";

const NAME_PARAM_MAX = 64;

const ProfileRequest = z.strictObject({ username: z.string().max(NAME_PARAM_MAX) });

function view(profile: Profile) {
  return { username: profile.username, canChangeAt: canChangeAt(profile, new Date()) };
}

/** GET /api/v1/friends */
export function friendsGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("home", { write: false, user: "friend_read" }, async ({ userId }) => {
    const profile = await getProfile(userId);
    return json({ profile: profile ? view(profile) : null, friends: [], counts: { incoming: 0, casesWaiting: 0 } });
  }, req);
}

/** PUT /api/v1/friends/profile: choose a username, which is joining Friends, or change it. */
export function profilePutHandler(req: Request): Promise<NextResponse> {
  return friendRoute("profile put", { write: true, user: "friend_profile" }, async ({ userId }) => {
    const parsed = ProfileRequest.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", 'Send { "username": <3 to 20 letters, numbers or underscores> }.');
    const checked = checkUsername(parsed.data.username);
    if (!checked.ok) return fail(checked.code);
    const saved = await saveUsername(userId, checked.name, checked.key);
    if (!saved.ok) return fail(saved.code, undefined, "retryAfterSec" in saved ? saved.retryAfterSec : undefined);
    return json({ profile: view(saved.profile) });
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
  return friendRoute("username", { write: false, user: "friend_username" }, async ({ userId }) => {
    const name = new URL(req.url).searchParams.get("name");
    if (name === null || name.length > NAME_PARAM_MAX) return fail("invalid", "Send ?name=<a username>.");
    const checked = checkUsername(name);
    if (!checked.ok) return json({ available: false });
    const own = await getProfile(userId);
    const free = checked.key === own?.key || !(await keyUnavailable(checked.key, userId, new Date()));
    return json({ available: free });
  }, req);
}
