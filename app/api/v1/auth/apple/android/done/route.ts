import { NextResponse } from "next/server";
import {
  createHandoff,
  isChallenge,
  markCookie,
  markMatches,
  readMark,
  returnUrl,
  type ReturnError,
} from "@/lib/apple-handoff";
import { clearSessionCookieHeaders, configuredOrigin, getAuth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } as const;

/**
 * GET /api/v1/auth/apple/android/done?c=<challenge>: where Apple's web
 * sign-in lands (Better Auth's callbackURL and errorCallbackURL). Turns the
 * browser session the callback just made into a one-time code for the app and
 * ends that session, so the Custom Tab leaves nothing signed in. Needs the
 * mark the start step set, so a link from elsewhere does nothing.
 */
export async function GET(req: Request): Promise<Response> {
  const origin = configuredOrigin(process.env);
  if (!origin) return NextResponse.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  const secure = origin.startsWith("https:");
  const back = (result: { code: string } | { error: ReturnError }) => {
    const res = NextResponse.redirect(returnUrl(origin, result), { headers: NO_STORE });
    res.headers.append("Set-Cookie", markCookie(null, secure));
    return res;
  };

  const params = new URL(req.url).searchParams;
  const challenge = params.get("c");
  if (!isChallenge(challenge) || !markMatches(challenge, readMark(req, secure))) return back({ error: "failed" });

  // Better Auth's word for Apple's Cancel button.
  if (params.has("error")) return back({ error: params.get("error") === "user_cancelled_authorize" ? "cancelled" : "failed" });

  try {
    const auth = await getAuth();
    const session = await auth.api.getSession({ headers: req.headers });
    if (!session) return back({ error: "failed" });
    const code = await createHandoff(session.user.id, challenge);
    await (await auth.$context).internalAdapter.deleteSession(session.session.token);
    const res = back({ code });
    for (const cookie of await clearSessionCookieHeaders()) res.headers.append("Set-Cookie", cookie);
    return res;
  } catch (e) {
    console.error("[apple-android] finish failed:", e instanceof Error ? e.message : String(e));
    return back({ error: "unavailable" });
  }
}
