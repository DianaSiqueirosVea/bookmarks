import { describe, expect, it } from "vitest";
import { matchesSearch } from "./search";

describe("matchesSearch regressions", () => {
  it("R1: matches a term that appears only in the URL fragment (specs/search.md D21, AC23; contract v0.5.0 'full url')", () => {
    const bookmark = { title: "Docs", url: "https://example.com/page#unique-anchor", tags: [] as string[] };
    expect(matchesSearch(bookmark, "unique-anchor")).toBe(true);
  });
});
