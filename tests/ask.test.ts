import { describe, it, expect } from "vitest";
import { buildAskPrompt, isWeakRetrieval, citationsFrom } from "../src/server/ask.js";
import type { Hit } from "../src/retrieval/search.js";

const hit = (over: Partial<Hit>): Hit => ({
  chunkId: 1, book: "DDIA", sectionTitle: "Ch 8", startPage: 300, endPage: 305,
  text: "fencing tokens", minDistance: 0.3, ...over,
});

describe("buildAskPrompt", () => {
  it("numbers excerpts and includes citation instruction", () => {
    const msgs = buildAskPrompt("What is a fencing token?", [hit({}), hit({ chunkId: 2 })]);
    const user = msgs.find((m) => m.role === "user")!.content;
    expect(user).toContain("[1]");
    expect(user).toContain("[2]");
    expect(user).toContain("DDIA");
    const sys = msgs.find((m) => m.role === "system")!.content;
    expect(sys.toLowerCase()).toContain("only");
  });
});

describe("isWeakRetrieval", () => {
  it("is weak when all distances exceed threshold", () => {
    expect(isWeakRetrieval([hit({ minDistance: 0.9 })], 0.65)).toBe(true);
    expect(isWeakRetrieval([hit({ minDistance: 0.4 })], 0.65)).toBe(false);
  });
});

describe("citationsFrom", () => {
  it("formats page ranges", () => {
    const c = citationsFrom([hit({ startPage: 300, endPage: 300 })]);
    expect(c[0]).toMatchObject({ n: 1, book: "DDIA", pages: "p. 300" });
  });

  it("formats a multi-page range with an en dash", () => {
    const c = citationsFrom([hit({ startPage: 300, endPage: 305 })]);
    expect(c[0]!.pages).toBe("pp. 300–305"); // U+2013 EN DASH, not hyphen
    expect(c[0]!.pages).toContain("–");
    expect(c[0]!.pages).not.toContain("-"); // ensure not a hyphen-minus
  });
});
