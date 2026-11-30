/**
 * What goes to Apple and Google for one push. The text is a fixed sentence
 * per kind; nothing about the case, the people or the outcome. The data
 * carries a kind and a path the app opens after sign-in. No verdict id, invite
 * token or public /v/ path ever appears: a one-sided verdict's job id is its
 * verdict id, so that kind opens the history list and is collapsed under a
 * hash of the id. Server only.
 */

import { createHash } from "node:crypto";
import { pushText, type PushTexts, type PushTextKey, PUSH_TEXTS } from "./texts";

export type PushKind = "answered" | "verdict" | "friend_request" | "friend_case";

export type PushMessage = {
  kind: PushKind;
  title: string;
  body: string;
  /** In-app path, from a short fixed list the apps accept. */
  path: string;
  /** apns-collapse-id, FCM collapse_key and the notification tag. */
  collapseId: string;
  threadId?: string;
  ttlSec: number;
};

const HOUR = 3600;

const TEXT: Record<PushKind, [PushTextKey, PushTextKey]> = {
  answered: ["push.answered.title", "push.answered.body"],
  verdict: ["push.verdict.title", "push.verdict.body"],
  friend_request: ["push.friendRequest.title", "push.friendRequest.body"],
  friend_case: ["push.friendCase.title", "push.friendCase.body"],
};

const TTL: Record<PushKind, number> = { answered: 24 * HOUR, verdict: 24 * HOUR, friend_request: 72 * HOUR, friend_case: 72 * HOUR };

/** The ref of a case verdict: the case and the judging round, so an appeal round sends again. */
export const caseVerdictRef = (caseId: string, round: string) => `c:${caseId}:${round}`;
/** The ref of a one-sided verdict. */
export const jobVerdictRef = (jobId: string) => `j:${jobId}`;

/** A verdict ref taken apart: a case round or a one-sided verdict job. */
export function parseVerdictRef(ref: string): { type: "c" | "j"; id: string } | null {
  const [type, id] = ref.split(":");
  return (type === "c" || type === "j") && id ? { type, id } : null;
}

const hashOf =(id: string) => createHash("sha256").update(id).digest("hex").slice(0, 16);

function route(kind: PushKind, ref: string): Pick<PushMessage, "path" | "collapseId" | "threadId"> | null {
  switch (kind) {
    case "answered":
      return { path: `/c/${ref}`, collapseId: `a:${ref}`, threadId: `c:${ref}` };
    case "verdict": {
      const v = parseVerdictRef(ref);
      if (v?.type === "c") return { path: `/c/${v.id}`, collapseId: `v:${v.id}`, threadId: `c:${v.id}` };
      if (v?.type === "j") return { path: "/history", collapseId: `v:${hashOf(v.id)}`, threadId: `j:${hashOf(v.id)}` };
      return null;
    }
    case "friend_request":
      return { path: "/friends/requests", collapseId: `fr:${ref}` };
    case "friend_case":
      return { path: `/friends/cases/${ref}`, collapseId: `fc:${ref}` };
  }
}

/** The message for a kind and ref in `lang`, or null when the ref is malformed or a text is missing. */
export function buildPush(kind: PushKind, ref: string, lang: string, texts: PushTexts = PUSH_TEXTS): PushMessage | null {
  const where = route(kind, ref);
  const [titleKey, bodyKey] = TEXT[kind];
  const title = pushText(titleKey, lang, texts);
  const body = pushText(bodyKey, lang, texts);
  if (!where || !title || !body) return null;
  return { kind, title, body, ttlSec: TTL[kind], ...where };
}

/** The APNs request body: no badge and no mutable-content. */
export function apnsBody(m: PushMessage) {
  return {
    aps: { alert: { title: m.title, body: m.body }, sound: "default", ...(m.threadId ? { "thread-id": m.threadId } : {}) },
    k: m.kind,
    p: m.path,
  };
}

/** The FCM v1 message for a token: a notification message, so the system shows it with the app closed. */
export function fcmMessage(m: PushMessage, token: string) {
  return {
    message: {
      token,
      notification: { title: m.title, body: m.body },
      data: { k: m.kind, p: m.path },
      android: {
        priority: "HIGH",
        ttl: `${m.ttlSec}s`,
        collapse_key: m.collapseId,
        notification: { channel_id: "judge_updates", tag: m.collapseId },
      },
    },
  };
}
