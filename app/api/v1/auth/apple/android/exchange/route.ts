import { NextResponse } from "next/server";
import { apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { consumeHandoff, isHandoffCode, isVerifier } from "@/lib/apple-handoff";
import { createSessionFor } from "@/lib/auth";
import { clientIp } from "@/lib/client-ip";
import { checkIpLimits } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function fail(code: ApiErrorCode, error: string, status: number, extra?: { retryAfterSec?: number }): NextResponse {
  const headers: Record<string, string> = { ...NO_STORE };
  if (extra?.retryAfterSec) headers["Retry-After"] = String(extra.retryAfterSec);
  return NextResponse.json(apiErrorBody(code, error, extra), { status, headers });
}

/**
 * POST /api/v1/auth/apple/android/exchange { code, verifier }: trades the
 * one-time code from the return link for a bearer session, in the shape of
 * Better Auth's own sign-in ({ token, user }). No cookie is set. Any attempt
 * uses the code up.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const limit = await checkIpLimits(clientIp(req.headers), "apple_web_exchange");
  if (!limit.ok) {
    if (limit.code === "unavailable") return fail("unavailable", "Try again in a minute.", 503);
    return fail("rate_limited", "Too many requests — try again later.", 429, { retryAfterSec: limit.retryAfterSec });
  }

  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    // handled below
  }
  const { code, verifier } = (typeof body === "object" && body !== null ? body : {}) as { code?: unknown; verifier?: unknown };
  if (!isHandoffCode(code) || !isVerifier(verifier)) return fail("invalid", 'Send { "code", "verifier" }.', 400);

  try {
    const userId = await consumeHandoff(code, verifier);
    const session = userId ? await createSessionFor(userId) : null;
    if (!userId || !session) return fail("invalid", "This sign-in code did not work. Start again.", 400);
    const { noteSignIn } = await import("@/lib/analytics/devices");
    await noteSignIn(userId, req.headers);
    return NextResponse.json(session, { headers: NO_STORE });
  } catch (e) {
    console.error("[apple-android] exchange failed:", e instanceof Error ? e.message : String(e));
    return fail("unavailable", "Sign-in is unavailable right now.", 503);
  }
}
