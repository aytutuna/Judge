import type { Lang } from "@/lib/i18n";
import { Txt } from "./Txt";
import styles from "./verdict.module.css";

/** What decided the ruling, right under the headline. */
export function WhyBlock({ title, text, textLang }: { title: string; text: string; textLang?: Lang }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionLabel}>{title}</h3>
      <p className={styles.sectionText}>
        <Txt lang={textLang}>{text}</Txt>
      </p>
    </section>
  );
}
