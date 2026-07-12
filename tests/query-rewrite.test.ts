import { describe, it, expect, vi } from "vitest";

const chatMock = vi.fn();
vi.mock("../src/ollama/chat.js", () => ({
  chatStream: (...args: unknown[]) => chatMock(...args),
}));

import { rewriteQuery, generateTitle } from "../src/server/query-rewrite.js";

async function* gen(text: string) {
  yield text;
}

describe("rewriteQuery", () => {
  it("returns the question verbatim when there is no history (no LLM call)", async () => {
    chatMock.mockClear();
    const out = await rewriteQuery([], "What is a fencing token?");
    expect(out).toBe("What is a fencing token?");
    expect(chatMock).not.toHaveBeenCalled();
  });

  it("rewrites a follow-up using history", async () => {
    chatMock.mockReturnValue(gen("why do fencing tokens matter"));
    const out = await rewriteQuery(
      [
        { role: "user", content: "What is a fencing token?" },
        { role: "assistant", content: "A number." },
      ],
      "why does that matter?"
    );
    expect(out).toBe("why do fencing tokens matter");
  });

  it("falls back to the raw question if the LLM yields nothing", async () => {
    chatMock.mockReturnValue(gen("   "));
    const out = await rewriteQuery([{ role: "user", content: "x" }], "why?");
    expect(out).toBe("why?");
  });
});

describe("generateTitle", () => {
  it("uses the LLM output trimmed", async () => {
    chatMock.mockReturnValue(gen("Fencing tokens and locking"));
    expect(await generateTitle("What is a fencing token?", "…")).toBe("Fencing tokens and locking");
  });
  it("falls back to a truncated question on empty output", async () => {
    chatMock.mockReturnValue(gen(""));
    const long = "a".repeat(100);
    const t = await generateTitle(long, "…");
    expect(t.length).toBeLessThanOrEqual(60);
  });
});
