/**
 * Friend events. Called after the change committed and never throws. Each one
 * queues a push (the queue applies its own rules and the account's
 * switches) and counts an anonymous event. Server only.
 */

import { eventsOff } from "@/lib/age";
import { track } from "@/lib/analytics/track";
import { runInBackground } from "@/lib/background";
import { kickPush } from "@/lib/push/drain";
import { queuePush } from "@/lib/push/queue";

export type FriendEvent = {
  event: "friend_request_received" | "friend_request_accepted" | "case_from_friend";
  toUserId: string;
  fromUserId: string;
  ref: string;
};

export async function emitFriendEvent(e: FriendEvent): Promise<void> {
  // Push first and on its own: a teen has events off but still gets the push.
  if (e.event !== "friend_request_accepted") {
    try {
      const queued = await queuePush({
        kind: e.event === "friend_request_received" ? "friend_request" : "friend_case",
        userId: e.toUserId,
        ref: e.ref,
        actorId: e.fromUserId,
      });
      if (queued > 0) runInBackground("push", () => kickPush());
    } catch (err) {
      console.error(`[friends] ${e.event} push not queued:`, err instanceof Error ? err.message : String(err));
    }
  }
  try {
    // Counts stay anonymous, and nothing is kept for an account that has events off.
    if (await eventsOff(e.toUserId)) return;
    await track(e.event, { userId: null });
  } catch (err) {
    console.error(`[friends] ${e.event} not emitted:`, err instanceof Error ? err.message : String(err));
  }
}
