import { codePreviewHandler } from "@/lib/friends/preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/code/preview: whose code it is, for the signed-out link page. */
export async function POST(req: Request) {
  return codePreviewHandler(req);
}
