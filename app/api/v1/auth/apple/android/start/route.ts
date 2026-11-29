import { NextResponse } from "next/server";
import { DONE_PATH, isChallenge, markCookie, returnUrl, startMark, type ReturnError } from "@/lib/apple-handoff";
import { authProviders, configuredOrigin, getAuth } from "@/lib/auth";
import { clientIp } from "@/lib/client-ip";
import { checkIpLimits } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/v1/auth/apple/android/start?challenge=<S256 challenge>: opened in a
 * Custom Tab by the Android app. Starts the website's Apple sign-in (same
 * Services ID and return URL) with a fixed finish step, so nothing in the
 * request can choose where the browser ends up. Every failure sends the
 * browser to the app's own return link with a fixed error word.
 */
export async function GET(req: Request): Promise<Response> {
  const origin = configuredOrigin(process.env);
  if (!origin) return NextResponse.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  const back = (error: ReturnError) => NextResponse.redirect(returnUrl(origin, { error }), { headers: NO_STORE });

  if (!authProviders(req).apple) return back("unavailable");
  const challenge = new URL(req.url).searchParams.get("challenge");
  if (!isChallenge(challenge)) return back("failed");
  const mark = startMark(challenge);
  if (!mark) return back("unavailable");

  const limit = await checkIpLimits(clientIp(req.headers), "apple_web_start");
  if (!limit.ok) return back(limit.code === "unavailable" ? "unavailable" : "rate_limited");

  const done = `${DONE_PATH}?c=${challenge}`;
  try {
    const auth = await getAuth();
    const res = await auth.api.signInSocial({
      body: { provider: "apple", callbackURL: done, errorCallbackURL: done, disableRedirect: true },
      headers: new Headers(),
      asResponse: true,
    });
    const url = ((await res.json()) as { url?: unknown }).url;
    if (typeof url !== "string" || new URL(url).origin !== "https://appleid.apple.com") return back("failed");
    const out = NextResponse.redirect(url, { headers: NO_STORE });
    for (const cookie of res.headers.getSetCookie()) out.headers.append("Set-Cookie", cookie);
    out.headers.append("Set-Cookie", markCookie(mark, origin.startsWith("https:")));
    return out;
  } catch (e) {
    console.error("[apple-android] start failed:", e instanceof Error ? e.message : String(e));
    return back("unavailable");
  }
}
