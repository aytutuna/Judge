import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConsentCard, RatingRow } from "../components/verdict/FeedbackRow";

describe("RatingRow", () => {
  it("shows nothing until the server says the viewer may rate", () => {
    expect(renderToStaticMarkup(<RatingRow id="v1" lang="en" />)).toBe("");
  });
});

describe("ConsentCard", () => {
  it("renders nothing until the server says it was never asked", () => {
    expect(renderToStaticMarkup(<ConsentCard lang="en" />)).toBe("");
  });
});
