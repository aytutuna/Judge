import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Faq, FAQ_ITEMS } from "../components/home/Faq";
import { LangPicker } from "../components/LangPicker";
import { SiteFooter, SiteHeader } from "../components/SiteChrome";
import { HOW_STEPS, stepNumeral } from "../lib/how-steps";
import { t, type Lang } from "../lib/i18n";
import { ENABLED } from "../lib/langs";
import { STRINGS } from "./strings";

const count = (html: string, needle: string) => html.split(needle).length - 1;

// React escapes apostrophes in text; compare against the escaped form.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/</g, "&lt;");

describe("HOW_STEPS", () => {
  it("lists the five steps with keys present in both languages", () => {
    expect(HOW_STEPS).toHaveLength(5);
    for (const s of HOW_STEPS) {
      for (const lang of ["en", "tr"] as const) {
        expect(STRINGS[lang][s.title]).toBeTruthy();
        expect(STRINGS[lang][s.body]).toBeTruthy();
      }
    }
  });

  it("numbers steps as two-digit numerals", () => {
    expect(HOW_STEPS.map((_, i) => stepNumeral(i))).toEqual(["01", "02", "03", "04", "05"]);
  });
});

describe("Faq", () => {
  it.each(["en", "tr"] as const)("renders every question as native details in %s", (lang: Lang) => {
    const html = renderToStaticMarkup(<Faq lang={lang} />);
    expect(count(html, "<details")).toBe(FAQ_ITEMS.length);
    expect(html).toContain('id="faq"');
    expect(html).toContain('aria-labelledby="faq-title"');
    for (const item of FAQ_ITEMS) expect(html).toContain(esc(t(lang, item.q)));
  });
});

describe("SiteChrome", () => {
  it("adds a spacer under the fixed bar and no brand", () => {
    const html = renderToStaticMarkup(<SiteHeader lang="en" />);
    expect(count(html, 'aria-hidden="true" class=')).toBe(1);
    expect(html).not.toContain("Judge");
    expect(html).not.toContain("<h1");
  });

  it("shows the title as the page heading and the back plate only when asked", () => {
    const html = renderToStaticMarkup(<SiteHeader lang="en" title="Usage" back="/settings" />);
    expect(html).toMatch(/<h1[^>]*>Usage<\/h1>/);
    expect(html).toContain('href="/settings"');
    expect(html).toContain(`aria-label="${t("en", "nav.settings")}"`);
    expect(renderToStaticMarkup(<SiteHeader lang="en" title="Usage" />)).not.toContain("href=");
  });

  it("keeps the footer to Terms, Privacy and the picker when asked", () => {
    const html = renderToStaticMarkup(<SiteFooter lang="en" />);
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    expect(html).not.toContain('href="/about"');
    expect(html).not.toContain("<select");
    expect(html).toContain(`aria-label="${t("en", "footer.nav")}"`);
    expect(renderToStaticMarkup(<SiteFooter lang="tr" toggle />)).toContain(`aria-label="${t("tr", "footer.language")}"`);
  });
});

describe("LangPicker", () => {
  it("lists the enabled languages by their own names, the current one selected", () => {
    const html = renderToStaticMarkup(<LangPicker lang="tr" label="Display language" />);
    expect(html).toContain('aria-label="Display language"');
    expect(html).toMatch(/<option value="en" lang="en">English<\/option>/);
    expect(html).toMatch(/<option value="tr" lang="tr" selected="">Türkçe<\/option>/);
    expect(html.match(/<option/g)).toHaveLength(ENABLED.length);
  });

  it("labels itself in the page language by default", () => {
    const html = renderToStaticMarkup(<LangPicker lang="tr" />);
    expect(html).toContain(`aria-label="${t("tr", "footer.language")}"`);
  });
});
