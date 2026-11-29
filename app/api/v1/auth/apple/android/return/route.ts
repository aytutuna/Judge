import { NextResponse } from "next/server";
import { configuredOrigin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/auth/apple/android/return: the link the Android app claims. A
 * browser only gets here when the app did not take it, so it goes on to the
 * sign-in page; the query (a one-time code) is not carried along.
 */
export function GET(req: Request): NextResponse {
  const target = new URL("/signin", configuredOrigin(process.env) ?? req.url);
  return NextResponse.redirect(target, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
