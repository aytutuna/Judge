import { reportPostHandler } from "@/lib/reports/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/reports: report a verdict or another side's text. */
export async function POST(req: Request) {
  return reportPostHandler(req);
}
