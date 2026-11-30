import { settingsGetHandler, settingsPatchHandler } from "@/lib/push/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/me/push: the four notification switches and how many devices are registered. */
export async function GET(req: Request) {
  return settingsGetHandler(req);
}

/** PATCH /api/v1/me/push: change any of the switches. */
export async function PATCH(req: Request) {
  return settingsPatchHandler(req);
}
