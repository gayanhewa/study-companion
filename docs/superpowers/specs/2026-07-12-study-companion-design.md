# Study Companion — Design

**Date:** 2026-07-12
**Status:** Approved (v1 scope)

## Purpose

A local web app for focused study sessions grounded in the user's own PDF textbooks (System Design, Distributed Systems, etc.) instead of ad-hoc internet resources. Fully local: no API keys, no cloud calls.

**v1 scope:** grounded Q&A with book/page citations, and topic reading paths.
**Deferred to later versions:** guided tutor dialogue, quiz / spaced recall.

## Constraints & decisions

- **Corpus:** a handful (2–10) of PDF books in a local `books/` folder.
- **Stack:** Node/TypeScript throughout. SQLite + `sqlite-vec` (+ FTS5) via `better-sqlite3`.
- **LLM:** fully local via Ollama — `nomic-embed-text:v1.5` for embeddings, a configurable generation model (default `qwen3:8b`) for answers. Model names, chunk size, top-k, and Ollama URL live in a single `config.ts`.
- **Architecture:** indexer CLI + web app in one repo, sharing one SQLite file. The web app never touches PDFs — only the DB.

```
study-plan/
├─ books/            ← drop PDFs here
├─ data/library.db   ← sqlite-vec index
├─ src/
│  ├─ indexer/       ← CLI: pdf → sections → chunks → embeddings
│  ├─ server/        ← Hono API: /ask /path /library /health
│  └─ web/           ← React UI: Ask · Reading Path · Library
└─ package.json
```

## Indexing pipeline (`npm run index`)

Per book:

1. **TOC outline extraction** via `pdfjs-dist` (title + page per entry) → chapter/section tree. Books with no embedded outline fall back to fixed page-window sections (e.g. "pp. 40–60") — coarser citations, still usable.
2. **Page-by-page text extraction** so all text keeps its printed page number.
3. **Chunking within section boundaries** — ~1,000 tokens with overlap, never straddling a section. Each chunk knows book, chapter/section, page range.
4. **Embedding** each chunk with Ollama `nomic-embed-text:v1.5`.

Idempotent and incremental: file hashes stored per book; unchanged files are skipped, changed files re-indexed.

### Schema

- `books` — id, title, author, file path, file hash
- `sections` — book_id, parent_id, title, depth, start_page, end_page (TOC tree)
- `chunks` — section_id, text, start_page, end_page
- `chunk_embeddings` — `vec0` virtual table keyed by chunk id
- `chunks_fts` — FTS5 full-text index over chunk text (hybrid retrieval for technical terms embeddings fumble, e.g. "fencing token")

## Server (Hono, TypeScript)

- **`POST /api/ask`** — grounded Q&A:
  1. Embed question; retrieve top-k by vector similarity and top-k by FTS5; merge with reciprocal-rank fusion.
  2. Prompt = retrieved chunks tagged `[1] DDIA · Ch. 8 "…" · pp. 301–305` + question + instruction to answer only from excerpts with inline citation tags. If all retrieval distances exceed a threshold, respond honestly that the books don't cover the topic (weak-signal rule) rather than freelancing.
  3. Stream the Ollama chat response to the browser via SSE.
  4. Return the citation list (book, section, pages) alongside the answer.
- **`POST /api/path`** — reading path: retrieve broadly (top ~30 chunks), aggregate hits by section, rank sections by hit density, then have the LLM order them into a study sequence with a one-line "why read this" per entry. LLM sequences and annotates; it never invents sources.
- **`GET /api/library`** — books, TOC trees, index status.
- **`GET /api/health`** — Ollama reachable, models pulled.

## Web UI (Vite + React)

Served by the same Hono process in production; Vite dev server alongside for development. Minimal styling, no component library. No accounts; recent-question history in localStorage only.

- **Ask** — question box, streaming answer with inline citation markers, sources panel with expandable excerpt text for verification. Recent questions in a sidebar.
- **Reading Path** — topic in, ordered chapter/page-range list out, with why-read-this blurbs and a "copy as markdown" button.
- **Library** — indexed books, TOC trees, chunk counts, freshness, Ollama health banner.

## Error handling

- Ollama down / model missing → UI banner with the exact fix command (`ollama serve`, `ollama pull …`).
- Scanned/no-text-layer PDFs → indexer reports "skipped: no text layer" per file; never silently indexes nothing.
- Weak retrieval → honest "not well covered by your books" answer path.

## Testing

Vitest unit tests for pure logic using small fixture PDFs: chunker (section boundaries, overlap), TOC parser (nested and missing outlines), rank fusion, section aggregation. Ollama client mocked in tests. One manual end-to-end smoke check documented in the README (index a real book, ask a known question, verify citations land in the right chapter).

## Future versions (out of scope for v1)

- Guided tutor dialogue (topic → interactive teaching session over retrieved sections).
- Quiz generation and spaced-recall scheduling (needs progress persistence in the DB).
