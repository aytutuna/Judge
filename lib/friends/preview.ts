/**
 * POST /api/v1/friend-link/preview { code } -> { username, displayName }
 *
 * The signed-out friend link page ("Sign in to add Name (@username)") has no
 * session, so this one needs none. It answers with the same two public
 * fields a signed-in lookup does and nothing else (no id, no relation), and
 * every code that does not work answers the same 404. Counted per address.
 * It lives outside /api/v1/friends on purpose: every route under that path
 * runs behind the sign-in and age gate. Server only.
 */

import type { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp } from "@/lib/client-ip";
import { checkIpLimits, type LimitDecision } from "@/lib/ratelimit";
import { ownerOfCode } from "./codes";
import { fail, json, readJson } from "./gate";

const PreviewRequest = z.strictObject({ code: z.string().max(32) });

export async function codePreviewHandler(req: Request): Promise<NextResponse> {
  try {
    const parsed = PreviewRequest.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", 'Send { "code": <a friend code> }.');
    const limit = await checkIpLimits(clientIp(req.headers), "friend_preview_ip").catch((): LimitDecision => ({ ok: false, code: "unavailable", error: "limit" }));
    if (!limit.ok) return limit.code === "unavailable" ? fail("unavailable") : fail("rate_limited", "Too many requests: take a breather and try again later.", limit.retryAfterSec);
    const owner = await ownerOfCode(parsed.data.code);
    if (!owner) return fail("not_found");
    return json({ username: owner.username, displayName: owner.displayName });
  } catch (e) {
    console.error("[friends] code preview failed:", e instanceof Error ? e.message : String(e));
    return fail("unavailable");
  }
}
