/**
 * The one-click link in friend emails. The token is the account id and a
 * keyed hash of it, so it needs no table; it works until BETTER_AUTH_SECRET
 * is rotated. Posting to it turns off the email channel of the three friend
 * events and nothing else. Server only.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { derivedSecret } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { setPreferences } from "@/lib/push/db";

const mac = (userId: string): Buffer | null => {
  const key = derivedSecret("friend-unsubscribe");
  return key && createHmac("sha256", key).update(userId).digest().subarray(0, 16);
};

export function unsubscribeToken(userId: string): string | null {
  const sum = mac(userId);
  return sum && `${Buffer.from(userId).toString("base64url")}.${sum.toString("base64url")}`;
}

function userOfToken(token: string): string | null {
  const [id, sum, ...rest] = token.split(".");
  if (!id || !sum || rest.length > 0 || token.length > 200) return null;
  const userId = Buffer.from(id, "base64url").toString();
  const want = mac(userId);
  const got = Buffer.from(sum, "base64url");
  return want && got.length === want.length && timingSafeEqual(got, want) ? userId : null;
}

export function unsubscribeUrl(origin: string, userId: string, lang: string): string | null {
  const token = unsubscribeToken(userId);
  return token && `${origin}/unsubscribe/friends?t=${token}&lang=${lang}`;
}

/** Whether the token is genuine. Changes nothing, so a link scanner opening the page does no harm. */
export const isFriendUnsubscribeToken = (token: string): boolean => userOfToken(token) !== null;

/** True when the token is genuine and the switches are off now. A deleted account gets no new row and the same answer. */
export async function unsubscribeFriendEmails(token: string): Promise<boolean> {
  const userId = userOfToken(token);
  if (!userId) return false;
  const rs = await (await getDb()).execute({ sql: 'SELECT 1 FROM "user" WHERE id = ?', args: [userId] });
  if (rs.rows.length === 0) return true;
  await setPreferences(userId, {
    events: { friend_request: { email: false }, accepted: { email: false }, friend_case: { email: false } },
  });
  return true;
}
