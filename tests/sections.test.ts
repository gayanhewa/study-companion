import { describe, it, expect } from "vitest";
import { buildSections } from "../src/indexer/sections.js";

describe("buildSections", () => {
  it("assigns end pages from the next section start", () => {
    const secs = buildSections(
      [
        { title: "Ch 1", page: 1, depth: 0 },
        { title: "Ch 2", page: 10, depth: 0 },
        { title: "Ch 3", page: 25, depth: 0 },
      ],
      40
    );
    expect(secs.map((s) => [s.startPage, s.endPage])).toEqual([
      [1, 9],
      [10, 24],
      [25, 40],
    ]);
  });

  it("falls back to fixed windows when outline is empty", () => {
    const secs = buildSections([], 45);
    expect(secs.length).toBe(3); // 1-20, 21-40, 41-45
    expect(secs[0]).toMatchObject({ title: "pp. 1–20", startPage: 1, endPage: 20 });
    expect(secs[2]).toMatchObject({ startPage: 41, endPage: 45 });
  });

  it("sets parentIndex from depth", () => {
    const secs = buildSections(
      [
        { title: "Ch 1", page: 1, depth: 0 },
        { title: "1.1", page: 3, depth: 1 },
      ],
      10
    );
    expect(secs[0]!.parentIndex).toBeNull();
    expect(secs[1]!.parentIndex).toBe(0);
  });
});
