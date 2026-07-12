import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { openDb } from "../db/schema.js";
import { toVecBlob } from "../db/vec.js";
import { extractPages, extractOutline } from "./pdf.js";
import { buildSections } from "./sections.js";
import { chunkSection } from "./chunk.js";
import { embedBatch } from "../ollama/embed.js";
import { config } from "../config.js";

function fileHash(p: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

export async function indexBook(
  db: Database.Database,
  filePath: string
): Promise<{ chunks: number; skipped?: string }> {
  const hash = fileHash(filePath);
  const title = path.basename(filePath, path.extname(filePath));
  const existing = db.prepare("SELECT id, file_hash FROM books WHERE path = ?").get(filePath) as
    | { id: number; file_hash: string }
    | undefined;
  if (existing && existing.file_hash === hash) {
    return { chunks: 0, skipped: "unchanged" };
  }
  if (existing) {
    // chunks_fts is an FTS5 external-content table (content='chunks', content_rowid='id').
    // External-content FTS5 tables do NOT automatically clean their inverted index
    // when the content table's rows are deleted (including via cascade) — only the
    // shadow tables backing plain COUNT(*)/rowid lookups stay consistent. If we don't
    // remove these postings, a later re-index can reuse a deleted chunk's rowid, and a
    // MATCH query for the OLD text will still hit that rowid and hydrate the NEW chunk's
    // text via the `WHERE c.id = ?` join — a silent, wrong search result (no error).
    // Must run before the cascade below, while the old chunks' text is still readable.
    const oldChunks = db
      .prepare("SELECT id, text FROM chunks WHERE book_id = ?")
      .all(existing.id) as { id: number; text: string }[];
    const delFts = db.prepare(
      "INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES('delete', ?, ?)"
    );
    for (const oc of oldChunks) delFts.run(oc.id, oc.text);

    // chunk_embeddings is a vec0 virtual table and has no real FK to chunks/books,
    // so ON DELETE CASCADE (which does clean up sections/chunks) never reaches it.
    // Delete its rows explicitly first, or a later re-index can reuse a deleted
    // chunk's rowid and collide with the orphaned embedding's primary key.
    db.prepare(
      "DELETE FROM chunk_embeddings WHERE chunk_id IN (SELECT id FROM chunks WHERE book_id = ?)"
    ).run(existing.id);
    db.prepare("DELETE FROM books WHERE id = ?").run(existing.id); // cascades sections + chunks
  }

  const data = new Uint8Array(fs.readFileSync(filePath));
  const pages = await extractPages(data);
  if (pages.every((p) => p.text.length === 0)) {
    return { chunks: 0, skipped: "no text layer (scanned PDF?)" };
  }
  const outline = await extractOutline(data);
  const sections = buildSections(outline, pages.length);

  const bookId = Number(
    (db
      .prepare(
        "INSERT INTO books(title, author, path, file_hash, indexed_at) VALUES (?,?,?,?,?)"
      )
      .run(title, null, filePath, hash, new Date().toISOString()) as { lastInsertRowid: number })
      .lastInsertRowid
  );

  const insSection = db.prepare(
    "INSERT INTO sections(book_id, parent_id, title, depth, start_page, end_page) VALUES (?,?,?,?,?,?)"
  );
  const insChunk = db.prepare(
    "INSERT INTO chunks(section_id, book_id, text, start_page, end_page) VALUES (?,?,?,?,?)"
  );
  const insFts = db.prepare("INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)");
  const insEmb = db.prepare(
    "INSERT INTO chunk_embeddings(chunk_id, embedding) VALUES (?, ?)"
  );

  const sectionIds: number[] = [];
  const allChunks: { chunkId: number; text: string }[] = [];

  const tx = db.transaction(() => {
    for (const s of sections) {
      const parentId = s.parentIndex != null ? sectionIds[s.parentIndex]! : null;
      const secId = Number(
        (insSection.run(bookId, parentId, s.title, s.depth, s.startPage, s.endPage) as {
          lastInsertRowid: number;
        }).lastInsertRowid
      );
      sectionIds.push(secId);
      const secPages = pages.filter((p) => p.page >= s.startPage && p.page <= s.endPage);
      const chunks = chunkSection(secPages, config.chunkTargetTokens, config.chunkOverlapTokens);
      for (const c of chunks) {
        const chunkId = Number(
          (insChunk.run(secId, bookId, c.text, c.startPage, c.endPage) as {
            lastInsertRowid: number;
          }).lastInsertRowid
        );
        insFts.run(chunkId, c.text);
        allChunks.push({ chunkId, text: c.text });
      }
    }
  });
  tx();

  // Embed outside the transaction (network calls), then insert vectors.
  const vectors = await embedBatch(allChunks.map((c) => c.text));
  const embTx = db.transaction(() => {
    for (let i = 0; i < allChunks.length; i++) {
      insEmb.run(BigInt(allChunks[i]!.chunkId), toVecBlob(vectors[i]!));
    }
  });
  embTx();

  return { chunks: allChunks.length };
}

async function main(): Promise<void> {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const db = openDb(config.dbPath);
  const dir = config.booksDir;
  if (!fs.existsSync(dir)) {
    console.error(`No books directory at ${dir}. Create it and add PDFs.`);
    process.exit(1);
  }
  const pdfs = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".pdf"));
  if (pdfs.length === 0) {
    console.error(`No PDFs found in ${dir}.`);
    process.exit(1);
  }
  for (const f of pdfs) {
    const full = path.join(dir, f);
    process.stdout.write(`Indexing ${f} … `);
    try {
      const res = await indexBook(db, full);
      console.log(res.skipped ? `skipped: ${res.skipped}` : `${res.chunks} chunks`);
    } catch (e) {
      console.log(`FAILED: ${(e as Error).message}`);
    }
  }
  db.close();
  console.log("Done.");
}

// Run main only when invoked as a script, not when imported by tests.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
