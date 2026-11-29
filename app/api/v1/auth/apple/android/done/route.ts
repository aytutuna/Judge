import { NextResponse } from "next/server";
import {
  createHandoff,
  isChallenge,
  markCookie,
  markStartedAt,
  readMark,
  returnUrl,
  type ReturnError,
} from "@/lib/apple-handoff";
import { clearSessionCookieHeaders, configuredOrigin, getAuth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } as const;

// A session made a moment before the start mark's own clock reading still counts.
const SKEW_MS = 2000;

/**
 * GET /api/v1/auth/apple/android/done?c=<challenge>: where Apple's web
 * sign-in lands (Better Auth's callbackURL and errorCallbackURL). Turns the
 * browser session the callback just made into a one-time code for the app and
 * ends that session, so the Custom Tab leaves nothing signed in. Needs the
 * mark the start step set, and only takes a session made after that start for
 * an account with an Apple sign-in, so no other page can turn an older website
 * session into a code.
 */
export async function GET(req: Request): Promise<Response> {
  const origin = configuredOrigin(process.env);
  if (!origin) return NextResponse.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  const secure = origin.startsWith("https:");
  const back = async (result: { code: string } | { error: ReturnError }, clearSession = false) => {
    const res = NextResponse.redirect(returnUrl(origin, result), { headers: NO_STORE });
    res.headers.append("Set-Cookie", markCookie(null, secure));
    if (clearSession) for (const cookie of await clearSessionCookieHeaders()) res.headers.append("Set-Cookie", cookie);
    return res;
  };

  const params = new URL(req.url).searchParams;
  const challenge = params.get("c");
  const startedAt = isChallenge(challenge) ? markStartedAt(challenge, readMark(req, secure)) : null;
  if (!isChallenge(challenge) || startedAt === null) return back({ error: "failed" });

  // Better Auth's word for Apple's Cancel button.
  if (params.has("error")) return back({ error: params.get("error") === "user_cancelled_authorize" ? "cancelled" : "failed" });

  let owned = false;
  try {
    const auth = await getAuth();
    const session = await auth.api.getSession({ headers: req.headers });
    if (!session) return back({ error: "failed" });
    const ctx = await auth.$context;
    const made = new Date(session.session.createdAt).getTime();
    const apple = (await ctx.internalAdapter.findAccountByUserId(session.user.id)).some((a) => a.providerId === "apple");
    if (!(made >= startedAt - SKEW_MS) || !apple) return back({ error: "failed" });
    owned = true;
    // From here the session is the one this flow made: it goes whatever happens next.
    try {
      const code = await createHandoff(session.user.id, challenge);
      return await back({ code }, true);
    } finally {
      await ctx.internalAdapter.deleteSession(session.session.token).catch(() => undefined);
    }
  } catch (e) {
    console.error("[apple-android] finish failed:", e instanceof Error ? e.message : String(e));
    return back({ error: "unavailable" }, owned);
  }
}
