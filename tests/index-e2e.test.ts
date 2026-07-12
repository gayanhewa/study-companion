import { describe, it, expect, vi, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import PDFDocument from "pdfkit";
import { makeFixturePdf } from "./fixtures/make-fixture-pdf.js";

// Writes a fixture PDF whose extracted text is genuinely different from
// makeFixturePdf's, so a re-index at the same path produces different chunk
// text at potentially-reused rowids. NOTE: pdfkit's outline.addItem() binds
// each destination to whatever the *current* page is at call time; since both
// addItem() calls here happen after both addPage() calls (matching
// makeFixturePdf's own pattern), both outline entries resolve to page 2 —
// meaning only page 2's text ever lands in a section/chunk. The distinguishing
// term therefore has to differ on page 2 ("Raft" -> unique term below), not
// page 1, to actually exercise the fix.
function makeEditedFixturePdf(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false });
    const out = fs.createWriteStream(filePath);
    doc.pipe(out);
    doc.addPage();
    doc.fontSize(20).text("Chapter 8: Distributed Locks", 72, 72);
    doc.fontSize(12).text(
      "A fencing token prevents a stale lock holder from corrupting data. " +
        "The lock service issues a monotonically increasing number.",
      72,
      120
    );
    doc.addPage();
    doc.fontSize(20).text("Chapter 9: Consensus", 72, 72);
    doc.fontSize(12).text("Quorumcertificates achieve agreement among nodes.", 72, 120);
    const o = doc.outline;
    o.addItem("Chapter 8: Distributed Locks");
    o.addItem("Chapter 9: Consensus");
    doc.end();
    out.on("finish", () => resolve());
    out.on("error", reject);
  });
}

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

  it("clears stale FTS postings when re-indexing a book whose content changed", async () => {
    // Appending raw bytes (as in the test above) changes the file hash but NOT
    // the extracted text, since pdfjs-dist parses the PDF object graph, not
    // trailing bytes after %%EOF — so it can't distinguish stale FTS postings
    // from correct ones. Use a genuinely different fixture (unique term
    // "quorumcertificates" swapped in for "raft") at the same path instead.
    const editedPath = path.join(os.tmpdir(), `e2e-edited-${process.pid}.pdf`);
    await makeFixturePdf(editedPath);

    const db = openDb(":memory:", 4);
    const first = await indexBook(db, editedPath);
    expect(first.skipped).toBeUndefined();

    // chunks_fts is an FTS5 external-content table (content='chunks',
    // content_rowid='id'). It is not cleaned up by the books->chunks cascade,
    // so if indexBook doesn't explicitly purge old postings, they survive in
    // the FTS index after re-index and can be matched via reused rowids —
    // returning search hits for content that no longer exists in the book.
    await makeEditedFixturePdf(editedPath);
    const second = await indexBook(db, editedPath);
    expect(second.skipped).toBeUndefined();
    expect(second.chunks).toBeGreaterThan(0);

    // "raft" only ever appeared in the ORIGINAL content's indexed section
    // (only page 2's text ends up chunked — see comment on
    // makeEditedFixturePdf); the edited content replaces it with
    // "quorumcertificates". If stale FTS rows from the first index survive
    // the re-index, this MATCH still finds them.
    const staleHits = db
      .prepare("SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?")
      .all("raft") as { rowid: number }[];
    expect(staleHits).toEqual([]);

    // Sanity check: the new term is indexed and searchable, and every hit's
    // FTS-indexed text is consistent with the corresponding live chunk's text.
    const freshHits = db
      .prepare("SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?")
      .all("quorumcertificates") as { rowid: number }[];
    expect(freshHits.length).toBeGreaterThan(0);
    for (const hit of freshHits) {
      const live = db.prepare("SELECT text FROM chunks WHERE id = ?").get(hit.rowid) as
        | { text: string }
        | undefined;
      expect(live).toBeDefined();
      expect(live!.text.toLowerCase()).toContain("quorumcertificates");
    }

    db.close();
    fs.rmSync(editedPath, { force: true });
  });
});
