import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ShareDialog, buildOwnerShare } from "../components/ShareDialog";
import { t } from "../lib/i18n";

const mocked = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock("../lib/use-viewer", async (orig) => {
  const actual = await orig<typeof import("../lib/use-viewer")>();
  return { ...actual, useViewer: () => mocked.viewer ?? actual.useViewer() };
});

const owner = buildOwnerShare({
  verdictId: "v1",
  token: null,
  display: { namesVisible: false, a: null, b: null, others: {} },
  suggestedA: null,
  nameMap: [],
  lang: "en",
  onSaved: () => {},
});

function dialog(teen: boolean | undefined): string {
  mocked.viewer = {
    status: "ready",
    config: null,
    me: { user: { id: "u1", email: "a@b.c", name: "A", image: null }, age: { teen } },
  };
  return renderToStaticMarkup(<ShareDialog open={false} lang="en" owner={owner} saveLabel="Save" onClose={() => {}} />);
}

describe("names switch on the share dialog", () => {
  it("is shown to an adult", () => {
    expect(dialog(false)).toContain(t("en", "names.show"));
  });

  it("is hidden for a teen account", () => {
    expect(dialog(true)).not.toContain(t("en", "names.show"));
  });
});
