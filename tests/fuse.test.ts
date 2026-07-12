import { describe, it, expect } from "vitest";
import { reciprocalRankFusion } from "../src/retrieval/fuse.js";

describe("reciprocalRankFusion", () => {
  it("ranks a chunk appearing high in both lists first", () => {
    const fused = reciprocalRankFusion(
      [
        [10, 20, 30], // vector order
        [20, 40, 10], // fts order
      ],
      60
    );
    expect(fused[0]!.chunkId).toBe(20); // appears in both, near top
    expect(fused.map((f) => f.chunkId)).toContain(40);
  });

  it("handles a single list", () => {
    const fused = reciprocalRankFusion([[5, 6, 7]], 60);
    expect(fused[0]!.chunkId).toBe(5);
  });
});
