/**
 * What goes to Apple and Google for one push. The text is a fixed sentence
 * per kind; nothing about the case, the people or the outcome. The data
 * carries a kind and a path the app opens after sign-in. No verdict id, invite
 * token or public /v/ path ever appears: a one-sided verdict's job id is its
 * verdict id, so that kind is named by the job's private id instead, which
 * the app turns into the verdict through an authenticated route.
 *
 * The paths the apps accept, and nothing else:
 *   /c/<case id>            answered, verdict and failed for a case
 *   /j/<private job id>     verdict and failed for a one-sided verdict
 *   /friends                accepted (the friends list)
 *   /friends/requests       friend_request
 *   /friends/cases/<id>     friend_case
 * Server only.
 */

import { pushText, type PushTexts, type PushTextKey, PUSH_TEXTS } from "./texts";

export type PushKind = "answered" | "verdict" | "failed" | "friend_request" | "accepted" | "friend_case";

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
  /** The person's unseen count after this push; absent when their badge switch is off. */
  badge?: number;
};

const HOUR = 3600;

const TEXT: Record<PushKind, [PushTextKey, PushTextKey]> = {
  answered: ["push.answered.title", "push.answered.body"],
  verdict: ["push.verdict.title", "push.verdict.body"],
  failed: ["push.failed.title", "push.failed.body"],
  accepted: ["push.accepted.title", "push.accepted.body"],
  friend_request: ["push.friendRequest.title", "push.friendRequest.body"],
  friend_case: ["push.friendCase.title", "push.friendCase.body"],
};

const TTL: Record<PushKind, number> = { answered: 24 * HOUR, verdict: 24 * HOUR, failed: 24 * HOUR, friend_request: 72 * HOUR, accepted: 72 * HOUR, friend_case: 72 * HOUR };

/** The ref of a case verdict: the case and the judging round, so an appeal round sends again. */
export const caseVerdictRef = (caseId: string, round: string) => `c:${caseId}:${round}`;
/** The ref of a one-sided verdict: the job's private id, never its verdict id. */
export const jobVerdictRef = (privateId: string) => `j:${privateId}`;

/** A verdict ref taken apart: a case round or a one-sided verdict job. */
export function parseVerdictRef(ref: string): { type: "c" | "j"; id: string } | null {
  const [type, id] = ref.split(":");
  return (type === "c" || type === "j") && id ? { type, id } : null;
}

function route(kind: PushKind, ref: string): Pick<PushMessage, "path" | "collapseId" | "threadId"> | null {
  switch (kind) {
    case "answered":
      return { path: `/c/${ref}`, collapseId: `a:${ref}`, threadId: `c:${ref}` };
    case "verdict": {
      const v = parseVerdictRef(ref);
      if (v?.type === "c") return { path: `/c/${v.id}`, collapseId: `v:${v.id}`, threadId: `c:${v.id}` };
      if (v?.type === "j") return { path: `/j/${v.id}`, collapseId: `v:${v.id}`, threadId: `j:${v.id}` };
      return null;
    }
    case "failed": {
      const v = parseVerdictRef(ref);
      if (v?.type === "c") return { path: `/c/${v.id}`, collapseId: `f:${v.id}`, threadId: `c:${v.id}` };
      if (v?.type === "j") return { path: `/j/${v.id}`, collapseId: `f:${v.id}`, threadId: `j:${v.id}` };
      return null;
    }
    case "accepted":
      return { path: "/friends", collapseId: `fa:${ref}` };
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

/** The APNs request body: a badge only when the message has one, and no mutable-content. */
export function apnsBody(m: PushMessage) {
  return {
    aps: {
      alert: { title: m.title, body: m.body },
      sound: "default",
      ...(m.badge !== undefined ? { badge: m.badge } : {}),
      ...(m.threadId ? { "thread-id": m.threadId } : {}),
    },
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
        notification: { channel_id: "judge_updates", tag: m.collapseId, ...(m.badge !== undefined ? { notification_count: m.badge } : {}) },
      },
    },
  };
}
