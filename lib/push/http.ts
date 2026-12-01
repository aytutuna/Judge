/**
 * Push handlers, bearer sessions only (the apps; a cookie session is refused).
 *
 *   PUT    /api/v1/me/push/device { platform, token, appVersion, locale } -> { ok: true }
 *   DELETE /api/v1/me/push/device {} or { token }                         -> { ok: true }
 *   GET    /api/v1/me/push                                                -> { switches, events, badge, devices }
 *                          (GET and PATCH also take the website's cookie session; same origin for PATCH)
 *   PATCH  /api/v1/me/push { answered?, verdict?, friend_request?, friend_case?,
 *                            events?: { <event>: { push?, email? } }, badge? } -> the same as GET
 *   POST   /api/v1/me/push/seen                                            -> { ok: true }
 *
 * `switches` is the push channel of the first four events, as before; `events`
 * has every event (answered, verdict, failed, friend_request, accepted,
 * friend_case) with its push and email channel.
 *
 * The device is named by the Device-Id header, never by the body. The token
 * is never returned. Server only.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { isDeviceId } from "@/lib/analytics/validate";
import { API_ERROR_STATUS, apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { isSameOrigin } from "@/lib/auth";
import { deadBearerResponse, lookupViewer } from "@/lib/bearer-guard";
import { langFromRequest } from "@/lib/email";
import { isLang } from "@/lib/langs";
import { checkUserLimits, type LimitDecision, type UserBucket } from "@/lib/ratelimit";
import { badgeOn, deviceCount, EVENTS, getEventSwitches, getSwitches, markSeen, registerDevice, removeDevice, setPreferences, setSwitches } from "./db";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const TAG = /^[A-Za-z0-9._-]{1,32}$/;

const DeviceBody = z.strictObject({
  platform: z.enum(["ios", "android"]),
  token: z.string().min(32).max(4096).regex(/^[\x21-\x7e]+$/),
  appVersion: z.string().regex(TAG),
  locale: z.string().regex(TAG),
});
const RemoveBody = z.strictObject({ token: z.string().min(32).max(4096).regex(/^[\x21-\x7e]+$/).optional() });
const Channels = z.strictObject({ push: z.boolean().optional(), email: z.boolean().optional() });
const SwitchBody = z.strictObject({
  answered: z.boolean().optional(),
  verdict: z.boolean().optional(),
  friend_request: z.boolean().optional(),
  friend_case: z.boolean().optional(),
  events: z.strictObject(Object.fromEntries(EVENTS.map((e) => [e, Channels.optional()]))).optional(),
  badge: z.boolean().optional(),
});

function fail(code: ApiErrorCode, error: string, retryAfterSec?: number): NextResponse {
  return NextResponse.json(apiErrorBody(code, error, retryAfterSec ? { retryAfterSec } : {}), {
    status: API_ERROR_STATUS[code],
    headers: retryAfterSec ? { ...NO_STORE, "Retry-After": String(retryAfterSec) } : NO_STORE,
  });
}

const json = <T>(body: T) => NextResponse.json(body, { headers: NO_STORE });

async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function pushRoute(
  name: string,
  bucket: UserBucket,
  fn: (ctx: { req: Request; userId: string; sessionId: string }) => Promise<NextResponse>,
  req: Request,
  { cookie = false }: { cookie?: boolean } = {},
): Promise<NextResponse> {
  return (async () => {
    const { viewer, deadBearer, refused } = await lookupViewer(req);
    if (deadBearer) return deadBearerResponse();
    if (refused) return refused;
    if (!viewer) return fail("signin_required", "Sign in first.");
    if (viewer.via !== "bearer" && !(cookie && (req.method === "GET" || isSameOrigin(req)))) return fail("bad_origin", "Apps only.");
    const userId = viewer.user.id;
    const limit: LimitDecision = await checkUserLimits(userId, bucket).catch((): LimitDecision => ({ ok: false, code: "unavailable", error: "limit" }));
    if (!limit.ok) {
      return limit.code === "unavailable"
        ? fail("unavailable", "Try again in a minute.")
        : fail("rate_limited", "Too many requests: take a breather and try again later.", limit.retryAfterSec);
    }
    return fn({ req, userId, sessionId: viewer.sessionId });
  })().catch((e: unknown) => {
    console.error(`[push] ${name} failed:`, e instanceof Error ? e.message : String(e));
    return fail("unavailable", "Try again in a minute.");
  });
}

const deviceIdOf = (req: Request): string | null => {
  const id = req.headers.get("device-id")?.trim() ?? "";
  return isDeviceId(id) ? id : null;
};

/** PUT /api/v1/me/push/device */
export function devicePutHandler(req: Request): Promise<NextResponse> {
  return pushRoute("device put", "push_device", async ({ userId, sessionId }) => {
    const deviceId = deviceIdOf(req);
    if (!deviceId) return fail("invalid", "Send the Device-Id header.");
    const parsed = DeviceBody.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", "Invalid request");
    const { locale, ...rest } = parsed.data;
    await registerDevice(userId, sessionId, deviceId, { ...rest, locale: isLang(locale) ? locale : langFromRequest(req) });
    return json({ ok: true });
  }, req);
}

/** DELETE /api/v1/me/push/device */
export function deviceDeleteHandler(req: Request): Promise<NextResponse> {
  return pushRoute("device delete", "push_device", async ({ userId }) => {
    const deviceId = deviceIdOf(req);
    if (!deviceId) return fail("invalid", "Send the Device-Id header.");
    const parsed = RemoveBody.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", "Invalid request");
    await removeDevice(userId, deviceId, parsed.data.token);
    return json({ ok: true });
  }, req);
}

async function view(userId: string) {
  const [switches, events, badge, devices] = await Promise.all([getSwitches(userId), getEventSwitches(userId), badgeOn(userId), deviceCount(userId)]);
  return { switches, events, badge, devices };
}

/** GET /api/v1/me/push */
export function settingsGetHandler(req: Request): Promise<NextResponse> {
  return pushRoute("settings get", "push_settings", async ({ userId }) => json(await view(userId)), req, { cookie: true });
}

/** PATCH /api/v1/me/push */
export function settingsPatchHandler(req: Request): Promise<NextResponse> {
  return pushRoute("settings patch", "push_settings", async ({ userId }) => {
    const parsed = SwitchBody.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", "Invalid request");
    const { events, badge, ...legacy } = parsed.data;
    await setSwitches(userId, legacy);
    await setPreferences(userId, { events, badge });
    return json(await view(userId));
  }, req, { cookie: true });
}

/** POST /api/v1/me/push/seen: the app was opened, so the badge count starts again. */
export function seenPostHandler(req: Request): Promise<NextResponse> {
  return pushRoute("seen", "push_seen", async ({ userId }) => {
    await markSeen(userId);
    return json({ ok: true });
  }, req);
}
