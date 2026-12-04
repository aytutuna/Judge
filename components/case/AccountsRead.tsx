import type { CaseAppealView, CaseEvidenceView, CaseSideView, PartyLetter } from "@/lib/case-types";
import { t, type Key, type Lang } from "@/lib/i18n";
import { localizeLabelsAuto, partyLabel, textLang } from "@/lib/names";
import { BlockButton } from "../social/BlockButton";
import { ReportButton } from "../social/ReportDialog";
import { Txt } from "../verdict/Txt";
import styles from "./case.module.css";

function Evidence({ items, lang }: { items: readonly CaseEvidenceView[]; lang: Lang }) {
  return (
    <>
      {items.map((ev, i) => (
        <details key={ev.id} className={styles.transcript}>
          <summary>{t(lang, "case.evidenceItem", { n: i + 1 })}</summary>
          <pre>{localizeLabelsAuto(ev.transcript)}</pre>
        </details>
      ))}
    </>
  );
}

function Chevron() {
  return (
    <svg viewBox="0 0 16 16" className={styles.accountChev} aria-hidden>
      <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ACCOUNT_CLASS: Record<PartyLetter, string> = {
  a: styles.accountA,
  b: styles.accountB,
  c: styles.accountC,
  d: styles.accountD,
};

const ACCOUNT_KEY: Record<PartyLetter, Key> = {
  a: "case.accountA",
  b: "case.accountB",
  c: "case.accountC",
  d: "case.accountD",
};

const CONTEXT_KEY: Record<PartyLetter, Key> = {
  a: "case.contextA",
  b: "case.contextB",
  c: "case.contextC",
  d: "case.contextD",
};

/**
 * The accounts exactly as the judges read them: anonymized text plus the
 * anonymized transcripts of any images. Before a verdict the server only
 * sends the viewer's own side; after a two-sided verdict it sends both, and
 * any context added by appeal. Names are deliberately not restored here:
 * this is the record as judged. The labels are written in the text's own
 * language ("Taraf A" in Turkish text); the stored text keeps the
 * canonical "Party A". The viewer's own account and context say
 * "yours" next to their label, so the labels in the text can be placed.
 * A side its writer removed says so instead of its text.
 */
export function AccountsRead({
  lang,
  title,
  sides,
  appeals = [],
  yourParty,
  caseId,
}: {
  lang: Lang;
  title: string;
  sides: readonly CaseSideView[];
  appeals?: readonly CaseAppealView[];
  /** The viewer's party (from the case view). */
  yourParty?: PartyLetter;
  /** The case, so another side can be reported or blocked. */
  caseId?: string;
}) {
  const label = (p: PartyLetter) => partyLabel(lang, p);
  if (sides.length === 0) return null;
  const ordered = [...sides].sort((x, y) => x.party.localeCompare(y.party));
  const added = appeals.filter((a) => a.status !== "failed" && a.text.trim());
  return (
    <section className={styles.stack} aria-labelledby="accounts-title">
      <h2 id="accounts-title" className={styles.eyebrow}>
        {title}
      </h2>
      <div className={`${styles.accounts} ${ordered.length > 1 ? styles.accountsTwo : ""}`}>
        {ordered.map((side) => (
          <details key={side.party} className={`${styles.account} ${ACCOUNT_CLASS[side.party]}`}>
            <summary className={styles.accountHead}>
              {side.party === yourParty
                ? t(lang, "case.accountYou", { label: label(side.party) })
                : t(lang, ACCOUNT_KEY[side.party])}
              <Chevron />
            </summary>
            <div className={styles.accountBody}>
              {side.removed ? (
                <p className={styles.note}>{t(lang, "case.sideRemoved")}</p>
              ) : (
                <>
                  <p className={styles.accountText}>
                    <Txt lang={textLang(side.text)}>{localizeLabelsAuto(side.text)}</Txt>
                  </p>
                  <Evidence items={side.evidence} lang={lang} />
                </>
              )}
              {caseId && yourParty && side.party !== yourParty && !side.removed ? (
                <div className={styles.sideActions}>
                  <ReportButton lang={lang} target={{ type: "side", case: caseId, party: side.party }} />
                  <BlockButton lang={lang} target={{ case: caseId, party: side.party }} label={label(side.party)} />
                </div>
              ) : null}
            </div>
          </details>
        ))}
      </div>
      {added.map((a) => (
        <details key={a.id} className={`${styles.account} ${ACCOUNT_CLASS[a.party]}`}>
          <summary className={styles.accountHead}>
            {a.party === yourParty
              ? t(lang, "case.contextYou", { label: label(a.party) })
              : t(lang, CONTEXT_KEY[a.party])}
            <Chevron />
          </summary>
          <div className={styles.accountBody}>
            <p className={styles.accountText}>
              <Txt lang={textLang(a.text)}>{localizeLabelsAuto(a.text)}</Txt>
            </p>
            <Evidence items={a.evidence} lang={lang} />
          </div>
        </details>
      ))}
    </section>
  );
}
