/**
 * POST /api/v1/reports: a signed-in account reports a verdict it can see,
 * another side's text on a case it owns or holds a side of, or a Friends
 * profile (a friend, a request it received or an exact username).
 *
 *   { target: { type: "verdict", id } | { type: "side", case, party }
 *       | { type: "person", friend } | { type: "person", request } | { type: "person", username },
 *     reason: "harassment" | "hate" | "sexual" | "intimate_image" | "self_harm" | "violence" | "spam" | "other"
 *       | "username" (people only),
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
import { getVerdictJob } from "@/lib/verdict-jobs";
import { getPublicVerdict } from "@/lib/originals/display";
import { getProfile, type Profile } from "@/lib/friends/db";
import { extraLimits, friendsGate } from "@/lib/friends/gate";
import { personByFriend, personByRequest, personByUsername } from "@/lib/friends/people";
import { checkUserLimits } from "@/lib/ratelimit";
import { alertUrgentReport } from "./alert";
import { deliverReport } from "./mail";
import {
  addReport,
  findReport,
  REPORT_REASONS,
  type ReportTarget,
} from "./db";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const CASE_ID = /^[A-Za-z0-9_-]{12}$/;
export const NOTE_MAX = 1000;

const ReportRequest = z.strictObject({
  target: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("verdict"), id: z.string() }),
    z.strictObject({ type: z.literal("side"), case: z.string(), party: z.enum(["a", "b", "c", "d"]) }),
    // Exactly one of friend, request or username names the person; resolve() checks.
    z.strictObject({
      type: z.literal("person"),
      friend: z.string().max(64).optional(),
      request: z.string().max(64).optional(),
      username: z.string().max(64).optional(),
    }),
  ]),
  reason: z.enum(REPORT_REASONS),
  note: z.string().max(NOTE_MAX).optional(),
});

const MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  invalid: "Invalid request",
  not_found: "Nothing to report there.",
  username_required: "Choose a username first.",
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

type Resolved = { target: ReportTarget; reportedUserId?: string } | { response: NextResponse };

/** A Friends profile, by friendship, received request or exact username. */
async function resolvePerson(req: Request, body: Extract<z.infer<typeof ReportRequest>["target"], { type: "person" }>, userId: string): Promise<Resolved> {
  const given = [body.friend, body.request, body.username].filter((v) => v !== undefined);
  if (given.length !== 1) return { response: fail("invalid", 'Name the person with one of "friend", "request" or "username".') };
  let profile: Profile | null;
  if (body.friend !== undefined) profile = await personByFriend(userId, body.friend);
  else if (body.request !== undefined) profile = await personByRequest(userId, body.request);
  else {
    // Finding someone by name goes through the Friends gate and the search limits.
    const gate = await friendsGate(req, true);
    if ("response" in gate) return { response: gate.response };
    const limited = await extraLimits(req, userId, "friend_search", "friend_search_ip");
    if (limited) return { response: limited };
    if (!(await getProfile(userId))) return { response: fail("username_required") };
    profile = await personByUsername(body.username!);
  }
  if (!profile || profile.userId === userId) return { response: fail("not_found") };
  return { target: { kind: "person", key: profile.reportKey }, reportedUserId: profile.userId };
}

/** The target, if this account may report it. */
async function resolve(req: Request, body: z.infer<typeof ReportRequest>["target"], userId: string): Promise<Resolved> {
  if (body.type === "person") return resolvePerson(req, body, userId);
  if (body.type === "verdict") {
    if (!ID_PATTERN.test(body.id)) return { response: fail("not_found") };
    const job = await getVerdictJob(body.id);
    if (job && job.status !== "ready") return { response: fail("not_found") };
    const found = await getPublicVerdict(body.id);
    if (!found) return { response: fail("not_found") };
    if (found.removed) return { response: fail("removed") };
    return { target: { kind: "verdict", verdictId: body.id } };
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
  return { target: { kind: "side", caseId: row.id, party: body.party } };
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
    // The username reason is for people only.
    if (parsed.data.reason === "username" && parsed.data.target.type !== "person") return fail("invalid", "That reason is for a person.");
    const found = await resolve(req, parsed.data.target, userId);
    if ("response" in found) return found.response;

    const existing = await findReport(userId, found.target);
    if (existing) {
      if (!existing.emailed) await deliverReport(existing);
      return NextResponse.json({ reported: true }, { headers: NO_STORE });
    }
    const note = parsed.data.note?.trim() || null;
    const report = await addReport(userId, found.target, parsed.data.reason, note, new Date(), found.reportedUserId ?? null);
    if (report) {
      if (report.reason === "intimate_image") alertUrgentReport();
      await deliverReport(report);
    }
    // Nothing stored and no earlier report: the day's cap was reached.
    else if (!(await findReport(userId, found.target))) return fail("rate_limited", "Too many reports today.", 3600);
    return NextResponse.json({ reported: true }, { headers: NO_STORE });
  } catch (e) {
    console.error("[reports] post failed:", e instanceof Error ? e.message : String(e));
    return fail("unavailable");
  }
}
