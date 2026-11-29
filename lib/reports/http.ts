/**
 * POST /api/v1/reports: a signed-in account reports a verdict it can see or
 * another side's text on a case it owns or holds a side of.
 *
 *   { target: { type: "verdict", id } | { type: "side", case, party },
 *     reason: "harassment" | "hate" | "sexual" | "intimate_image" | "self_harm" | "violence" | "spam" | "other",
 *     note?: string (up to 1000) }
 *   -> { reported: true }
 *
 * The answer is the same for a first report and a repeat, and says nothing
 * about the other person. The report is stored as a reference and one email
 * with the text goes to support. At most 20 reports per account per day
 * (429 rate_limited). Cookie writes need the same origin. Server only.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { API_ERROR_STATUS, apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { isSameOrigin, type ViewerSession } from "@/lib/auth";
import { deadBearerResponse, lookupViewer } from "@/lib/bearer-guard";
import { getCase, getInvites, loadCaseBundle } from "@/lib/cases/db";
import { partyOfViewer } from "@/lib/cases/party";
import { sendReportEmail } from "@/lib/email";
import { getVerdictJob } from "@/lib/verdict-jobs";
import { getPublicVerdict } from "@/lib/originals/display";
import { checkUserLimits } from "@/lib/ratelimit";
import {
  addReport,
  countRecentReports,
  findReport,
  markEmailed,
  REPORT_REASONS,
  type ReportRow,
  type ReportTarget,
} from "./db";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const CASE_ID = /^[A-Za-z0-9_-]{12}$/;
export const REPORTS_PER_DAY = 20;
export const NOTE_MAX = 1000;

const ReportRequest = z.strictObject({
  target: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("verdict"), id: z.string() }),
    z.strictObject({ type: z.literal("side"), case: z.string(), party: z.enum(["a", "b", "c", "d"]) }),
  ]),
  reason: z.enum(REPORT_REASONS),
  note: z.string().max(NOTE_MAX).optional(),
});

const MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  invalid: "Invalid request",
  not_found: "Nothing to report there.",
  signin_required: "Sign in first.",
  bad_origin: "Cross-site request refused.",
  unavailable: "Try again in a minute.",
  removed: "This was removed.",
};

function fail(code: ApiErrorCode, error?: string, retryAfterSec?: number): NextResponse {
  return NextResponse.json(apiErrorBody(code, error ?? MESSAGES[code] ?? code, retryAfterSec ? { retryAfterSec } : {}), {
    status: API_ERROR_STATUS[code],
    headers: retryAfterSec ? { ...NO_STORE, "Retry-After": String(retryAfterSec) } : NO_STORE,
  });
}

async function readJson(req: Request): Promise<unknown> {
  try {
    return JSON.parse(await req.text());
  } catch {
    return undefined;
  }
}

async function signedIn(req: Request): Promise<{ viewer: ViewerSession } | { response: NextResponse }> {
  const { viewer, deadBearer, refused } = await lookupViewer(req);
  if (deadBearer) return { response: deadBearerResponse() };
  if (refused) return { response: refused };
  if (!viewer) return { response: fail("signin_required") };
  if (viewer.via === "cookie" && !isSameOrigin(req)) return { response: fail("bad_origin") };
  return { viewer };
}

type Resolved = { target: ReportTarget; label: string; text: string } | { response: NextResponse };

/** The target, if this account may report it, with its stored text for the email. */
async function resolve(body: z.infer<typeof ReportRequest>["target"], userId: string): Promise<Resolved> {
  if (body.type === "verdict") {
    if (!ID_PATTERN.test(body.id)) return { response: fail("not_found") };
    const job = await getVerdictJob(body.id);
    if (job && job.status !== "ready") return { response: fail("not_found") };
    const found = await getPublicVerdict(body.id);
    if (!found) return { response: fail("not_found") };
    if (found.removed) return { response: fail("removed") };
    const { result, input } = found.stored;
    return {
      target: { kind: "verdict", verdictId: body.id },
      label: body.id,
      text: `${input}\n\n${result.headline}\n${result.crux}`,
    };
  }
  if (!CASE_ID.test(body.case)) return { response: fail("not_found") };
  const row = await getCase(body.case);
  if (!row) return { response: fail("not_found") };
  if (row.removedAt) return { response: fail("removed") };
  const mine = partyOfViewer(row, await getInvites(row.id), userId);
  if (!mine) return { response: fail("not_found") };
  if (mine === body.party) return { response: fail("invalid", "That is your own side.") };
  const side = (await loadCaseBundle(row)).sides.find((s) => s.party === body.party);
  if (!side) return { response: fail("not_found") };
  return { target: { kind: "side", caseId: row.id, party: body.party }, label: `${row.id}/${body.party}`, text: side.text };
}

async function mail(report: ReportRow, label: string, text: string): Promise<void> {
  try {
    await sendReportEmail({
      id: report.id,
      reason: report.reason,
      note: report.note,
      reporterId: report.reporterId,
      target: label,
      text,
    });
    await markEmailed(report.id);
  } catch (e) {
    // The row is kept; a repeat of the report tries the email again.
    console.error("[reports] email failed:", e instanceof Error ? e.message : String(e));
  }
}

export async function reportPostHandler(req: Request): Promise<NextResponse> {
  try {
    const who = await signedIn(req);
    if ("response" in who) return who.response;
    const parsed = ReportRequest.safeParse(await readJson(req));
    if (!parsed.success) return fail("invalid", 'Send { "target": {...}, "reason": <a reason>, "note"?: <up to 1000 characters> }.');
    const userId = who.viewer.user.id;
    const burst = await checkUserLimits(userId, "verdict_owner").catch(() => null);
    if (!burst) return fail("unavailable");
    if (!burst.ok) {
      return burst.code === "unavailable"
        ? fail("unavailable")
        : fail("rate_limited", "Too many requests — take a breather and try again later.", burst.retryAfterSec);
    }
    const found = await resolve(parsed.data.target, userId);
    if ("response" in found) return found.response;

    const existing = await findReport(userId, found.target);
    if (existing) {
      if (!existing.emailed) await mail(existing, found.label, found.text);
      return NextResponse.json({ reported: true }, { headers: NO_STORE });
    }
    if ((await countRecentReports(userId)) >= REPORTS_PER_DAY) {
      return fail("rate_limited", "Too many reports today.", 3600);
    }
    const note = parsed.data.note?.trim() || null;
    const report = await addReport(userId, found.target, parsed.data.reason, note);
    if (report) await mail(report, found.label, found.text);
    return NextResponse.json({ reported: true }, { headers: NO_STORE });
  } catch (e) {
    console.error("[reports] post failed:", e instanceof Error ? e.message : String(e));
    return fail("unavailable");
  }
}
