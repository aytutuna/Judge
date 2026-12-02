"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { apiFetchAgreed } from "@/lib/api-fetch";
import { track } from "@/lib/analytics/client";
import type { EvidenceStatus, EvidenceUploadResponse } from "@/lib/case-types";
import { ACCEPTED_IMAGE_TYPES } from "@/lib/case-types";
import { apiErrorMessage, t, type Key, type Lang } from "@/lib/i18n";
import { prepareImage } from "@/lib/image-downscale";
import styles from "./case.module.css";

/**
 * Screenshot evidence: pick up to `max` images, each is downscaled in the
 * browser and uploaded right away (POST /api/v1/evidence, or the
 * respondent's /api/v1/respond/{token}/evidence), so reading overlaps with
 * writing. The server answers per image with a signed token and a preview of
 * what it read; only the tokens are sent with the submission. The preview is
 * the raw transcript (it may contain names) and is shown to the uploader
 * only. Images are never kept: not here, not on the server.
 */

export type EvidenceItemStatus = "reading" | EvidenceStatus;

export type EvidenceItem = {
  id: string;
  /** Position label shown to the user, 1-based, stable while the item lives. */
  n: number;
  name: string;
  /** Object URL of the (downscaled) image, for the thumbnail. */
  thumb: string | null;
  status: EvidenceItemStatus;
  token: string | null;
  preview: string | null;
};

export type UploadFailure = { body: unknown; status: number | null };

export type EvidenceController = {
  items: EvidenceItem[];
  /** Tokens of the images read successfully, in order. */
  tokens: string[];
  /** Images still being read: a submission waits for them. */
  busy: boolean;
  /** Whether more images can be added. */
  full: boolean;
  /** The last whole-request failure, if any. */
  failure: UploadFailure | null;
  /** True right after the user picked more images than fit. */
  overLimit: boolean;
  add: (files: readonly File[]) => void;
  remove: (id: string) => void;
  clear: () => void;
};

const STATUS_KEY = {
  ok: "evidence.ok",
  reading: "evidence.reading",
  unreadable: "evidence.status.unreadable",
  refused: "evidence.status.refused",
  unsupported: "evidence.status.unsupported",
  too_large: "evidence.status.too_large",
  failed: "evidence.status.failed",
} as const satisfies Record<EvidenceItemStatus, Key>;

export function evidenceStatusText(lang: Lang, status: EvidenceItemStatus): string {
  return t(lang, STATUS_KEY[status]);
}

/** Maps one upload response onto the items that were sent, by index. */
export function applyUploadResult(
  items: readonly EvidenceItem[],
  sentIds: readonly string[],
  response: EvidenceUploadResponse | null,
): EvidenceItem[] {
  return items.map((item) => {
    const index = sentIds.indexOf(item.id);
    if (index < 0) return item;
    const result = response?.items.find((r) => r.index === index);
    if (!result) return { ...item, status: "failed" };
    if (result.status === "ok" && result.token) {
      return { ...item, status: "ok", token: result.token, preview: result.preview };
    }
    return { ...item, status: result.status === "ok" ? "failed" : result.status, token: null, preview: null };
  });
}

let seq = 0;
const nextId = () => `ev${(seq += 1)}`;

export function useEvidence(endpoint: string, max: number, headers?: Record<string, string>): EvidenceController {
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const [overLimit, setOverLimit] = useState(false);
  const urls = useRef(new Set<string>());
  const counter = useRef(0);

  useEffect(() => {
    const held = urls.current;
    return () => {
      for (const u of held) URL.revokeObjectURL(u);
      held.clear();
    };
  }, []);

  const release = useCallback((url: string | null) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  }, []);

  const add = useCallback(
    (files: readonly File[]) => {
      setFailure(null);
      const room = Math.max(0, max - items.length);
      setOverLimit(files.length > room);
      const picked = files.slice(0, room);
      if (picked.length === 0) return;
      const fresh: EvidenceItem[] = picked.map((f) => ({
        id: nextId(),
        n: (counter.current += 1),
        name: f.name || "image",
        thumb: null,
        status: "reading",
        token: null,
        preview: null,
      }));
      setItems((prev) => [...prev, ...fresh]);

      void (async () => {
        const prepared = await Promise.all(picked.map((f) => prepareImage(f).catch(() => null)));
        const send: { id: string; blob: Blob }[] = [];
        const thumbs = new Map<string, string>();
        prepared.forEach((blob, i) => {
          const id = fresh[i].id;
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          urls.current.add(url);
          thumbs.set(id, url);
          send.push({ id, blob });
        });
        setItems((prev) =>
          prev.map((it) => {
            if (!fresh.some((f) => f.id === it.id)) return it;
            const thumb = thumbs.get(it.id) ?? null;
            return thumb ? { ...it, thumb } : { ...it, status: "unsupported" };
          }),
        );
        if (send.length === 0) return;

        const form = new FormData();
        send.forEach((s, i) => {
          const ext = s.blob.type === "image/png" ? "png" : s.blob.type === "image/gif" ? "gif" : "jpg";
          form.append("image", s.blob, `image-${i + 1}.${ext}`);
        });
        const sentIds = send.map((s) => s.id);
        let response: EvidenceUploadResponse | null = null;
        try {
          const res = await apiFetchAgreed(endpoint, { method: "POST", headers, body: form });
          const json: unknown = await res.json().catch(() => null);
          if (res.ok && json && Array.isArray((json as EvidenceUploadResponse).items)) {
            response = json as EvidenceUploadResponse;
            track("evidence_added");
          } else {
            setFailure({ body: json, status: res.status });
          }
        } catch {
          setFailure({ body: null, status: null });
        }
        setItems((prev) => applyUploadResult(prev, sentIds, response));
      })();
    },
    [endpoint, headers, items.length, max],
  );

  const remove = useCallback(
    (id: string) => {
      setOverLimit(false);
      setItems((prev) => {
        const gone = prev.find((it) => it.id === id);
        if (gone) release(gone.thumb);
        return prev.filter((it) => it.id !== id);
      });
    },
    [release],
  );

  const clear = useCallback(() => {
    setItems((prev) => {
      for (const it of prev) release(it.thumb);
      return [];
    });
    setFailure(null);
    setOverLimit(false);
  }, [release]);

  return {
    items,
    tokens: items.filter((it) => it.status === "ok" && it.token).map((it) => it.token as string),
    busy: items.some((it) => it.status === "reading"),
    full: items.length >= max,
    failure,
    overLimit,
    add,
    remove,
    clear,
  };
}

function ImageGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden>
      <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="7.2" cy="8" r="1.6" fill="currentColor" />
      <path d="m3.5 14.5 4.2-4 3 2.6 2.4-2 3.4 3.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function StatusGlyph({ ok }: { ok: boolean }) {
  return (
    <svg className={styles.evStatusIcon} viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      {ok ? (
        <path d="m4.8 8.2 2.2 2.2 4.2-4.4" fill="none" stroke="var(--paper)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <>
          <path d="M8 4.4v4" stroke="var(--paper)" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="8" cy="11.2" r="1" fill="var(--paper)" />
        </>
      )}
    </svg>
  );
}

/** The thumbnails with their status, and the polite live region that reads
 * them out. */
export function EvidenceRows({
  lang,
  items,
  disabled = false,
  onRemove,
}: {
  lang: Lang;
  items: readonly EvidenceItem[];
  disabled?: boolean;
  onRemove: (id: string) => void;
}) {
  const announce = items.map((it) => `${t(lang, "evidence.thumb", { n: it.n })}: ${evidenceStatusText(lang, it.status)}`).join(". ");
  return (
    <>
      {items.length > 0 ? (
        <ul className={styles.chipsList}>
          {items.map((it) => {
            const tone = it.status === "ok" ? "ok" : it.status === "reading" ? undefined : "bad";
            return (
              <li key={it.id} className={styles.evItem} data-status={it.status}>
                <span className={styles.evThumb} aria-hidden>
                  {it.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a local object URL, never optimizable
                    <img src={it.thumb} alt="" />
                  ) : (
                    <ImageGlyph />
                  )}
                </span>
                <span className={styles.evMeta}>
                  <span className={styles.evName}>{t(lang, "evidence.thumb", { n: it.n })}</span>
                  <span className={styles.evStatus} data-tone={tone}>
                    {it.status === "reading" ? <span className={styles.spinner} aria-hidden /> : <StatusGlyph ok={it.status === "ok"} />}
                    {evidenceStatusText(lang, it.status)}
                  </span>
                </span>
                <button
                  type="button"
                  className={styles.evRemove}
                  aria-label={t(lang, "evidence.remove", { n: it.n })}
                  onClick={() => onRemove(it.id)}
                  disabled={disabled}
                >
                  <svg viewBox="0 0 14 14" aria-hidden>
                    <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </>
  );
}

/** The button that opens the file dialog, with its hidden input. */
export function EvidenceAdd({
  single = false,
  disabled,
  className,
  onAdd,
  onSignIn,
  children,
}: {
  single?: boolean;
  disabled: boolean;
  className: string;
  onAdd: (files: File[]) => void;
  /** Signed out: the button asks for sign-in instead of opening the picker. */
  onSignIn?: () => void;
  children: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} onClick={() => (onSignIn ? onSignIn() : inputRef.current?.click())} disabled={disabled}>
        {children}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES.join(",")}
        multiple={!single}
        hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length) onAdd(files);
        }}
      />
    </>
  );
}

/** The "too many" note and the whole-request failure. */
export function EvidenceNotes({ lang, overLimit, failure }: { lang: Lang; overLimit: boolean; failure: UploadFailure | null }) {
  return (
    <>
      {overLimit ? <p className={styles.note}>{t(lang, "evidence.limit")}</p> : null}
      {failure ? (
        <p className={styles.error} role="alert">
          {apiErrorMessage(lang, failure.body, failure.status ?? undefined)}
        </p>
      ) : null}
    </>
  );
}

/** Presentational picker. Stateless, so tests render every state from plain
 * items. */
export function EvidencePicker({
  lang,
  max,
  items,
  full,
  failure,
  overLimit,
  disabled = false,
  onAdd,
  onRemove,
}: {
  lang: Lang;
  max: number;
  items: readonly EvidenceItem[];
  full: boolean;
  failure: UploadFailure | null;
  overLimit: boolean;
  disabled?: boolean;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
}) {
  const labelId = useId();
  const hintId = useId();
  const single = max === 1;

  return (
    <div className={styles.evidence} role="group" aria-labelledby={labelId} aria-describedby={hintId}>
      <p className={styles.evidenceHead}>
        <span id={labelId}>{t(lang, "evidence.label")}</span>
        <span className={styles.count} aria-hidden>
          {items.length} / {max}
        </span>
      </p>

      <EvidenceRows lang={lang} items={items} disabled={disabled} onRemove={onRemove} />

      <EvidenceAdd single={single} disabled={disabled || full} className={styles.evAdd} onAdd={onAdd}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path
            d="M21 11.5 12.5 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6L15 7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {t(lang, "home.addContext")}
      </EvidenceAdd>
      <p className={styles.evHint} id={hintId}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <rect x="3" y="7" width="10" height="7" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        <span>{single ? t(lang, "evidence.hintOne") : t(lang, "evidence.hint", { n: max })}</span>
      </p>
      <EvidenceNotes lang={lang} overLimit={overLimit} failure={failure} />
    </div>
  );
}
