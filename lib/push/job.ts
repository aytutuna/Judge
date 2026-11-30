/**
 * GET /api/v1/me/jobs/{privateId}: turns the private id a push carries into
 * the verdict it opens. Only the account that owns the job gets an answer;
 * a stranger, a signed-out caller, a malformed id and an unknown id all get
 * the same not_found. Server only.
 */

import { NextResponse } from "next/server";
import { API_ERROR_STATUS, apiErrorBody } from "@/lib/api-errors";
import { lookupViewer } from "@/lib/bearer-guard";
import { checkUserLimits } from "@/lib/ratelimit";
import { jobByPrivateId } from "@/lib/verdict-jobs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const KEY = /^[0-9a-f]{32}$/;

const notFound = () =>
  NextResponse.json(apiErrorBody("not_found", "Not found."), { status: API_ERROR_STATUS.not_found, headers: NO_STORE });

export async function jobOpenHandler(req: Request, key: string): Promise<NextResponse> {
  try {
    const { viewer, refused } = await lookupViewer(req);
    if (refused) return refused;
    if (!viewer || !KEY.test(key)) return notFound();
    const limited = await checkUserLimits(viewer.user.id, "history_list");
    if (!limited.ok) {
      return limited.code === "unavailable"
        ? NextResponse.json(apiErrorBody("unavailable", "Try again in a minute."), { status: API_ERROR_STATUS.unavailable, headers: NO_STORE })
        : NextResponse.json(apiErrorBody("rate_limited", "Too many requests: take a breather and try again later.", { retryAfterSec: limited.retryAfterSec }), {
            status: API_ERROR_STATUS.rate_limited,
            headers: { ...NO_STORE, "Retry-After": String(limited.retryAfterSec) },
          });
    }
    const job = await jobByPrivateId(key);
    if (!job || job.ownerUserId !== viewer.user.id) return notFound();
    return NextResponse.json({ verdictId: job.id, status: job.status }, { headers: NO_STORE });
  } catch (e) {
    console.error("[push] job open failed:", e instanceof Error ? e.message : String(e));
    return NextResponse.json(apiErrorBody("unavailable", "Try again in a minute."), { status: API_ERROR_STATUS.unavailable, headers: NO_STORE });
  }
}
