import type { ReactNode } from "react";
import type { Lang } from "@/lib/i18n";
import { langDir } from "@/lib/langs";

export function Txt({ lang, children }: { lang?: Lang; children: ReactNode }) {
  return (
    <span lang={lang} dir={lang ? langDir(lang) : "auto"}>
      {children}
    </span>
  );
}
