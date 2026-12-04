"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { clearFresh, isFresh } from "@/lib/fresh-verdict";
import { verdictLang } from "@/lib/content-lang";
import { t, type Lang } from "@/lib/i18n";
import { langDir } from "@/lib/langs";
import { useLocaleLang } from "@/lib/lang";
import type { DisplayState } from "@/lib/originals-types";
import { useOwnerToken } from "@/lib/owner-store";
import type { SelfParty } from "@/lib/names";
import type { NameMapping, PartyId, VerdictResult } from "@/lib/types";
import { useViewer } from "@/lib/use-viewer";
import { LangPicker } from "./LangPicker";
import { OwnerPanel, useMine } from "./OwnerTools";
import { RemovedVerdict } from "./RemovedVerdict";
import { buildOwnerShare } from "./ShareDialog";
import { Thread } from "./thread/Thread";
import { useVerdictAppeal, withRoundNames, type ShownVerdict } from "./VerdictAppeal";
import { VerdictView } from "./VerdictView";
import type { WrittenSides } from "./verdict/VerdictDetails";
import { VerdictHistory } from "./case/VerdictHistory";
import styles from "./verdict/verdict.module.css";

/** Share-page verdict whose language the viewer picks. Starts in the page's
 * Accept-Language; the choice stays on this page (it never writes the home
 * page's stored preference) and VerdictView brings the verdict text along.
 * Everyone gets the public view (display names, or labels when names are
 * off). The verdict's writer (owner token in this browser, or the signed-in
 * owner) is switched to their own view after hydration: real names from
 * their stored map, what they wrote, the names editor and removal.
 * It renders the page's h1 kicker (in the page language, `initialLang`):
 * "Someone shared this ruling" for everyone, "Your verdict" once the writer
 * is recognized. `cta` sits under the card. The writer gets their verdict as a thread instead: what they
 * wrote, the verdict, their tools, and "New argument". After a removal,
 * only the removed card is left, its heading focused.
 * `rounds`: the verdicts the writer's added context produced, oldest first.
 * The last one is the current ruling, so the page shows it (with how it
 * compares to the one before) under this verdict's link; the writer also
 * gets the earlier ones and "Add context" as the card's action. */
/** The writer of the text the verdict is in reads it as written (side A of a
 * case); anyone else starts in their browser's language and gets it translated. */
export function startLang(result: ShownVerdict["result"], initialLang: Lang, fresh: boolean, ownParty: string | null): Lang {
  return fresh || ownParty === "a" ? verdictLang(result) : initialLang;
}

export function SharedVerdict({
  id,
  result,
  createdAt,
  rounds = [],
  initialLang,
  publicNames = null,
  kickerClassName,
  cardClassName,
  cta = null,
}: {
  id: string;
  result: VerdictResult;
  createdAt: string;
  rounds?: ShownVerdict[];
  initialLang: Lang;
  /** Display name -> label, from the server; null shows the labels. */
  publicNames?: NameMapping[] | null;
  kickerClassName?: string;
  cardClassName?: string;
  cta?: ReactNode;
}) {
  const [picked, setPicked] = useState<Lang | null>(null);
  const token = useOwnerToken(id);
  const viewer = useViewer();
  const signedIn = viewer.status === "ready" || viewer.status === "error" ? Boolean(viewer.me?.user) : null;
  const mine = useMine(id, token, token ? true : signedIn);
  const [display, setDisplay] = useState<DisplayState | null>(null);
  const [removed, setRemoved] = useState(false);
  const [fresh] = useState(() => isFresh(id));
  useEffect(() => clearFresh(id), [id]);
  const removedHeadingId = useId();
  const ownView = mine && !mine.removed && mine.result ? mine : null;
  const wanted = picked ?? startLang(result, initialLang, fresh, ownView?.case?.party ?? (ownView ? "a" : null));
  const lang = useLocaleLang(wanted);
  const label = t(initialLang, "translate.toggle");
  const appeal = useVerdictAppeal({
    id,
    lang: ownView ? initialLang : lang,
    token: token ?? null,
    enabled: Boolean(ownView && !ownView.case),
    initial: [{ id, result, createdAt }, ...rounds],
    evidence: viewer.config?.features?.evidence === true,
  });
  const current = appeal.verdicts.at(-1) ?? { id, result, createdAt };
  const roundId = current.id === id ? undefined : current.id;

  // The confirm dialog and the Remove button are gone: focus the outcome.
  useEffect(() => {
    if (removed) document.getElementById(removedHeadingId)?.focus();
  }, [removed, removedHeadingId]);

  const shownDisplay = display ?? ownView?.display ?? null;
  const owner = useMemo(
    () =>
      ownView && !ownView.case && shownDisplay
        ? buildOwnerShare({
            verdictId: id,
            token: token ?? null,
            display: shownDisplay,
            suggestedA: ownView.suggested.a,
            nameMap: ownView.nameMap,
            lang: verdictLang(result),
            sides: result.parties?.length,
            namesConfirmed: ownView.namesConfirmed || display !== null,
            onSaved: setDisplay,
          })
        : null,
    [ownView, shownDisplay, display, id, token, result],
  );

  if (removed) {
    // The "settle your own argument" block stays below it.
    return (
      <>
        <div className={cardClassName}>
          <RemovedVerdict lang={initialLang} headingLevel={1} headingId={removedHeadingId} cta={false} />
        </div>
        {cta}
      </>
    );
  }

  const ownText = ownView?.originalStatus === "stored" ? (ownView.original?.text ?? null) : null;
  // The writer's own side moves into the details, next to the others.
  const unreadable = ownView?.originalStatus === "unreadable";
  const written: WrittenSides | null =
    ownView && (ownText || ownView.otherSides?.length || unreadable)
      ? { own: ownText, others: ownView.otherSides ?? [], unreadable }
      : null;
  const selfParty = (ownView?.case?.party.toUpperCase() ?? "A") as SelfParty;
  // The writer's own display name, as the share page shows it (names on).
  const selfDisplayName = shownDisplay?.namesVisible ? (shownDisplay[selfParty.toLowerCase() as PartyId] ?? null) : null;
  const langRow = (
    <div className={styles.langRow}>
      <span className={styles.langLabel} aria-hidden>
        {label}
      </span>
      <LangPicker lang={wanted} onSelect={setPicked} label={label} />
    </div>
  );

  if (ownView) {
    return (
      <>
        <h1 className={kickerClassName}>{t(initialLang, "shared.ownKicker")}</h1>
        <Thread
          lang={initialLang}
          argument={null}
          unwritten
          plain
          verdict={
            <div lang={initialLang} dir={langDir(initialLang)} className="flex flex-col gap-4 min-w-0">
              {langRow}
              <VerdictView
                result={current.result}
                lang={wanted}
                chromeLang={initialLang}
                shareId={id}
                verdictId={roundId}
                nameMap={withRoundNames(ownView.nameMap, appeal.names)}
                selfParty={selfParty}
                viewerIsSelfParty={Boolean(ownView.case)}
                selfDisplayName={selfDisplayName}
                owner={owner && ownView.originalStatus === "stored" ? owner : undefined}
                onAddContext={appeal.onAddContext}
                focusAppeal={appeal.finished}
                fresh={fresh}
                written={written}
              />
            </div>
          }
          followUp={
            <div lang={initialLang} dir={langDir(initialLang)} className="flex flex-col gap-6 min-w-0">
              {appeal.panel}
              <VerdictHistory
                lang={initialLang}
                verdicts={appeal.verdicts}
                linked={false}
                names={withRoundNames(ownView.nameMap, appeal.names) ?? []}
                selfParty="A"
                viewerIsSelfParty={false}
              />
              <OwnerPanel
                lang={initialLang}
                mine={ownView}
                token={token ?? null}
                owner={owner}
                signedIn={Boolean(viewer.me?.user)}
                onRemoved={() => setRemoved(true)}
              />
            </div>
          }
        />
      </>
    );
  }

  return (
    <>
      {publicNames && publicNames.length > 0 ? null : (
        <h1 className={kickerClassName}>{t(initialLang, "shared.subtitleHidden")}</h1>
      )}
      <div className={cardClassName}>
        <div lang={initialLang} dir={langDir(initialLang)} className="flex flex-col gap-4 min-w-0">
          {langRow}
          <VerdictView
            result={current.result}
            lang={wanted}
            chromeLang={initialLang}
            shareId={id}
            verdictId={roundId}
            nameMap={publicNames ?? undefined}
            publicNames
          />
        </div>
      </div>
      {cta}
    </>
  );
}
