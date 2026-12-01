/**
 * Friend events. Called after the change committed; returns at once and never throws. Each one
 * queues a push and sends an email (both apply their own rules and the
 * account's switches) and counts an anonymous event. Server only.
 */

import { eventsOff } from "@/lib/age";
import { track } from "@/lib/analytics/track";
import { runInBackground } from "@/lib/background";
import { kickPush } from "@/lib/push/drain";
import { queuePush } from "@/lib/push/queue";
import { emailFriendEvent } from "./email";

export type FriendEvent = {
  event: "friend_request_received" | "friend_request_accepted" | "case_from_friend";
  toUserId: string;
  fromUserId: string;
  ref: string;
};

const PUSH_KIND = { friend_request_received: "friend_request", friend_request_accepted: "accepted", case_from_friend: "friend_case" } as const;

export function emitFriendEvent(e: FriendEvent): void {
  runInBackground("friend event", async () => {
    // Push first and on its own: a teen has events off but still gets the push.
    try {
      const queued = await queuePush({ kind: PUSH_KIND[e.event], userId: e.toUserId, ref: e.ref, actorId: e.fromUserId });
      if (queued > 0) runInBackground("push", () => kickPush());
    } catch (err) {
      console.error(`[friends] ${e.event} push not queued:`, err instanceof Error ? err.message : String(err));
    }
    runInBackground("friend email", () => emailFriendEvent(e));
    try {
      // Counts stay anonymous, and nothing is kept for an account that has events off.
      if (await eventsOff(e.toUserId)) return;
      await track(e.event, { userId: null });
    } catch (err) {
      console.error(`[friends] ${e.event} not emitted:`, err instanceof Error ? err.message : String(err));
    }
  });
}
