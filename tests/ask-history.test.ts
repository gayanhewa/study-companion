import { describe, it, expect } from "vitest";
import { buildAskPrompt } from "../src/server/ask.js";
import type { Hit } from "../src/retrieval/search.js";

const hit = (o: Partial<Hit>): Hit => ({
  chunkId: 1,
  book: "DDIA",
  sectionTitle: "Ch 8",
  startPage: 300,
  endPage: 305,
  text: "fencing tokens",
  minDistance: 0.3,
  ...o,
});

describe("buildAskPrompt with history", () => {
  it("inserts prior turns between system and the excerpts message", () => {
    const msgs = buildAskPrompt("why?", [hit({})], [
      { role: "user", content: "What is a fencing token?" },
      { role: "assistant", content: "A monotonically increasing number." },
    ]);
    expect(msgs[0]!.role).toBe("system");
    expect(msgs[1]).toEqual({ role: "user", content: "What is a fencing token?" });
    expect(msgs[2]).toEqual({ role: "assistant", content: "A monotonically increasing number." });
    const last = msgs[msgs.length - 1]!;
    expect(last.role).toBe("user");
    expect(last.content).toContain("[1]");
    expect(last.content).toContain("why?");
  });

  it("is backward compatible with no history", () => {
    const msgs = buildAskPrompt("q", [hit({})]);
    expect(msgs[0]!.role).toBe("system");
    expect(msgs.length).toBe(2);
  });
});
