import { describe, it, expect } from "vitest";
import { chunkSection } from "../src/indexer/chunk.js";

function words(n: number, tag: string): string {
  return Array.from({ length: n }, (_, i) => `${tag}${i}`).join(" ");
}

describe("chunkSection", () => {
  it("splits long text into overlapping windows", () => {
    const pages = [
      { page: 5, text: words(600, "a") },
      { page: 6, text: words(600, "b") },
    ];
    // target 1000 tokens ≈ 750 words per window
    const chunks = chunkSection(pages, 1000, 150);
    expect(chunks.length).toBeGreaterThan(1);
    // overlap: the word that starts chunk 1 must also appear inside chunk 0's text
    // (i.e. the overlap region genuinely repeats, not just adjoins).
    const chunk1FirstWord = chunks[1]!.text.split(" ")[0]!;
    expect(chunks[0]!.text.split(" ")).toContain(chunk1FirstWord);
  });

  it("keeps a short section as a single chunk with correct pages", () => {
    const pages = [{ page: 3, text: words(50, "x") }];
    const chunks = chunkSection(pages, 1000, 150);
    expect(chunks.length).toBe(1);
    expect(chunks[0]).toMatchObject({ startPage: 3, endPage: 3 });
  });

  it("attributes start/end pages from word positions", () => {
    const pages = [
      { page: 10, text: words(400, "p") },
      { page: 11, text: words(400, "q") },
    ];
    const chunks = chunkSection(pages, 1000, 150);
    expect(chunks[0]!.startPage).toBe(10);
    expect(chunks[0]!.endPage).toBe(11);
  });
});
