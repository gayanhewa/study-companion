import type Database from "better-sqlite3";
import { toVecBlob } from "../db/vec.js";
import { config } from "../config.js";
import { reciprocalRankFusion } from "./fuse.js";

export interface Hit {
  chunkId: number;
  book: string;
  sectionTitle: string;
  startPage: number;
  endPage: number;
  text: string;
  minDistance: number;
}

function ftsQuery(text: string): string {
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (tokens.length === 0) return '""';
  return tokens.map((t) => `"${t}"`).join(" OR ");
}

export function retrieve(
  db: Database.Database,
  queryVec: number[],
  queryText: string,
  topK: number
): Hit[] {
  const vecRows = db
    .prepare(
      "SELECT chunk_id, distance FROM chunk_embeddings WHERE embedding MATCH ? ORDER BY distance LIMIT ?"
    )
    .all(toVecBlob(queryVec), config.topKVector) as { chunk_id: bigint; distance: number }[];

  const vecList = vecRows.map((r) => Number(r.chunk_id));
  const distByChunk = new Map<number, number>();
  vecRows.forEach((r) => distByChunk.set(Number(r.chunk_id), r.distance));

  let ftsList: number[] = [];
  try {
    const ftsRows = db
      .prepare(
        "SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY rank LIMIT ?"
      )
      .all(ftsQuery(queryText), config.topKFts) as { rowid: number }[];
    ftsList = ftsRows.map((r) => r.rowid);
  } catch {
    ftsList = []; // FTS syntax edge cases shouldn't break retrieval
  }

  const fused = reciprocalRankFusion([vecList, ftsList], config.rrfK).slice(0, topK);

  const hydrate = db.prepare(`
    SELECT c.id AS chunkId, b.title AS book, s.title AS sectionTitle,
           c.start_page AS startPage, c.end_page AS endPage, c.text AS text
    FROM chunks c
    JOIN sections s ON s.id = c.section_id
    JOIN books b ON b.id = c.book_id
    WHERE c.id = ?
  `);

  const hits: Hit[] = [];
  for (const f of fused) {
    const row = hydrate.get(f.chunkId) as Omit<Hit, "minDistance"> | undefined;
    if (row) hits.push({ ...row, minDistance: distByChunk.get(f.chunkId) ?? Infinity });
  }
  return hits;
}
