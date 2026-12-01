import { t, type Lang } from "@/lib/i18n";
import type { CantJudgeReason } from "@/lib/types";
import styles from "./verdict.module.css";

export const HELPLINE_URL = "https://findahelpline.com";

export function CantJudgeCard({ reason, lang }: { reason: CantJudgeReason; lang: Lang }) {
  const key = reason === "not_argument" ? "notArgument" : reason;
  return (
    <article className={styles.cantJudge} role="status">
      <h2 className={styles.cantJudgeHead}>{t(lang, `cantJudge.${key}.headline`)}</h2>
      <p className={styles.refusal}>{t(lang, `cantJudge.${key}.body`)}</p>
      {reason === "support" ? (
        <a className={styles.cantJudgeAction} href={HELPLINE_URL} target="_blank" rel="noopener noreferrer">
          {t(lang, "cantJudge.support.action")}
        </a>
      ) : null}
    </article>
  );
}
