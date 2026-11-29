/**
 * Friend events. Called after the change committed and never throws. Today it
 * only counts the event; push picks the payload up later. Server only.
 */

import { eventsOff } from "@/lib/age";
import { track } from "@/lib/analytics/track";

export type FriendEvent = {
  event: "friend_request_received" | "friend_request_accepted" | "case_from_friend";
  toUserId: string;
  fromUserId: string;
  ref: string;
};

export async function emitFriendEvent(e: FriendEvent): Promise<void> {
  try {
    // Counts stay anonymous, and nothing is kept for an account that has events off.
    if (await eventsOff(e.toUserId)) return;
    await track(e.event, { userId: null });
  } catch (err) {
    console.error(`[friends] ${e.event} not emitted:`, err instanceof Error ? err.message : String(err));
  }
}
