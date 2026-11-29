import { profileDeleteHandler, profilePutHandler } from "@/lib/friends/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PUT /api/v1/friends/profile: choose or change the username. */
export async function PUT(req: Request) {
  return profilePutHandler(req);
}

/** DELETE /api/v1/friends/profile: leave Friends. */
export async function DELETE(req: Request) {
  return profileDeleteHandler(req);
}
