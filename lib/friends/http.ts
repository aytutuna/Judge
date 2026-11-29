/** Friends handlers. Each one is built through friendRoute (gate.ts), which runs the age gate and the limits first. */

import type { NextResponse } from "next/server";
import { friendRoute, json } from "./gate";

/** GET /api/v1/friends */
export function friendsGetHandler(req: Request): Promise<NextResponse> {
  return friendRoute("home", { write: false, user: "friend_read" }, async () => {
    return json({ profile: null, friends: [], counts: { incoming: 0, casesWaiting: 0 } });
  }, req);
}
