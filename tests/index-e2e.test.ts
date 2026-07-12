import { describe, it, expect, vi, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { makeFixturePdf } from "./fixtures/make-fixture-pdf.js";

vi.mock("../src/ollama/embed.js", () => ({
  embedBatch: vi.fn(async (texts: string[]) =>
    texts.map(() => Array.from({ length: 4 }, () => 0.1))
  ),
  embedOne: vi.fn(async () => Array.from({ length: 4 }, () => 0.1)),
}));

import { openDb } from "../src/db/schema.js";
import { indexBook } from "../src/indexer/index-cli.js";

let pdfPath: string;
beforeAll(async () => {
  pdfPath = path.join(os.tmpdir(), `e2e-${process.pid}.pdf`);
  await makeFixturePdf(pdfPath);
});

describe("indexBook", () => {
  it("populates books, sections, chunks, and embeddings", async () => {
    const db = openDb(":memory:", 4);
    const res = await indexBook(db, pdfPath);
    expect(res.chunks).toBeGreaterThan(0);
    const books = db.prepare("SELECT COUNT(*) c FROM books").get() as { c: number };
    const chunks = db.prepare("SELECT COUNT(*) c FROM chunks").get() as { c: number };
    const embs = db.prepare("SELECT COUNT(*) c FROM chunk_embeddings").get() as { c: number };
    expect(books.c).toBe(1);
    expect(chunks.c).toBe(res.chunks);
    expect(embs.c).toBe(res.chunks);
    db.close();
  });

  it("skips unchanged files and cleanly re-indexes changed ones", async () => {
    const db = openDb(":memory:", 4);
    const first = await indexBook(db, pdfPath);
    expect(first.skipped).toBeUndefined();

    const unchanged = await indexBook(db, pdfPath);
    expect(unchanged).toEqual({ chunks: 0, skipped: "unchanged" });
    expect((db.prepare("SELECT COUNT(*) c FROM books").get() as { c: number }).c).toBe(1);

    // Mutate the file so its hash changes, forcing a delete + re-index. This is
    // a regression guard: chunk_embeddings is a vec0 virtual table with no real
    // FK to chunks/books, so ON DELETE CASCADE never reaches it — a re-index can
    // reuse a deleted chunk's rowid and collide with an orphaned embedding row
    // unless indexBook explicitly clears out chunk_embeddings first.
    fs.appendFileSync(pdfPath, "\n% touch\n");
    const second = await indexBook(db, pdfPath);
    expect(second.skipped).toBeUndefined();
    expect(second.chunks).toBeGreaterThan(0);

    const books = db.prepare("SELECT COUNT(*) c FROM books").get() as { c: number };
    const chunks = db.prepare("SELECT COUNT(*) c FROM chunks").get() as { c: number };
    const embs = db.prepare("SELECT COUNT(*) c FROM chunk_embeddings").get() as { c: number };
    expect(books.c).toBe(1);
    expect(chunks.c).toBe(second.chunks);
    expect(embs.c).toBe(second.chunks);
    db.close();
  });
});
