/**
 * Friend emails: a request, a case from a friend, an accepted request. They
 * follow the push rules (the queue's dropReason, with the email switch) and
 * go in the recipient's newest known language (profile, device, case or consent). Never
 * throws and never logs addresses. Server only.
 */

import { configuredOrigin, getAuth } from "@/lib/auth";
import { isBlocked } from "@/lib/blocks/db";
import { getDb } from "@/lib/db";
import { emailConfigured, sendFriendEmail, type FriendEmailKind } from "@/lib/email";
import { type Lang } from "@/lib/i18n";
import { isLang } from "@/lib/langs";
import { ensurePushTables } from "@/lib/push/db";
import { dropReason } from "@/lib/push/queue";
import { getProfile } from "./db";
import type { FriendEvent } from "./events";
import { unsubscribeUrl } from "./unsubscribe";

const KIND = { friend_request_received: "friendRequest", friend_request_accepted: "friendAccepted", case_from_friend: "friendCase" } as const satisfies Record<FriendEvent["event"], FriendEmailKind>;
const PUSH_KIND = { friend_request_received: "friend_request", friend_request_accepted: "accepted", case_from_friend: "friend_case" } as const;
const PATH = { friendRequest: "/friends/requests", friendAccepted: "/friends", friendCase: "/friends/cases" } as const;

const LANGUAGE_SOURCES = [
  "SELECT lang AS v FROM friend_profiles WHERE user_id = ?",
  "SELECT locale AS v FROM push_devices WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1",
  "SELECT lang AS v FROM cases WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1",
  "SELECT lang AS v FROM consent_ledger WHERE user_id = ? AND unlinked_at IS NULL ORDER BY id DESC LIMIT 1",
];

/** The newest language we know for the account: its Friends profile, then its newest device, then its latest case, then its latest consent. */
async function languageOf(userId: string): Promise<Lang> {
  const db = await getDb();
  for (const sql of LANGUAGE_SOURCES) {
    // A source whose table does not exist yet just has nothing to say.
    const rs = await db.execute({ sql, args: [userId] }).catch(() => null);
    const v = String(rs?.rows[0]?.v ?? "");
    if (isLang(v)) return v;
  }
  return "en";
}

export async function emailFriendEvent(e: FriendEvent, now: Date = new Date()): Promise<void> {
  try {
    if (!emailConfigured()) return;
    const origin = configuredOrigin(process.env);
    if (!origin) return;
    await ensurePushTables();
    const trigger = { kind: PUSH_KIND[e.event], userId: e.toUserId, ref: e.ref, actorId: e.fromUserId };
    if ((await dropReason(trigger, now, "email")) || (await isBlocked(e.toUserId, e.fromUserId))) return;
    const ctx = await (await getAuth()).$context;
    const [from, user, lang] = await Promise.all([getProfile(e.fromUserId), ctx.internalAdapter.findUserById(e.toUserId), languageOf(e.toUserId)]);
    const unsubscribe = unsubscribeUrl(origin, e.toUserId, lang);
    if (!from || !user?.email || !unsubscribe) return;
    await sendFriendEmail({
      to: user.email,
      kind: KIND[e.event],
      lang,
      displayName: from.displayName,
      username: from.username,
      url: `${origin}${PATH[KIND[e.event]]}`,
      unsubscribeUrl: unsubscribe,
    });
  } catch (err) {
    console.error(`[friends] ${e.event} email failed:`, err instanceof Error ? err.message : String(err));
  }
}
