# Study Companion v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A fully-local web app for focused study sessions grounded in the user's own PDF textbooks — grounded Q&A with book/page citations, plus topic reading paths.

**Architecture:** An indexer CLI parses PDFs (TOC-aware, page-accurate) into a single SQLite file using `sqlite-vec` (vector KNN) + FTS5 (keyword). A Hono server exposes `/api/ask`, `/api/path`, `/api/library`, `/api/health`; retrieval fuses vector + keyword hits and streams answers from a local Ollama model. A Vite + React front end provides Ask, Reading Path, and Library screens. The web app never touches PDFs — only the DB.

**Tech Stack:** Node 26 / TypeScript, `better-sqlite3` + `sqlite-vec`, `pdfjs-dist` (legacy build), Hono + `@hono/node-server`, Vite + React 19, Vitest, Ollama (`nomic-embed-text:v1.5` embeddings, `gemma3:4b` generation).

## Global Constraints

- **Node ≥ 22**, ESM only (`"type": "module"`). Verified on Node 26.4.0.
- **TypeScript strict**, no `any`. Package manager: **npm** (npm 11).
- **Fully local:** no network calls except to Ollama at `http://localhost:11434`. No API keys.
- **All tuning in one file** `src/config.ts`: `OLLAMA_URL='http://localhost:11434'`, `EMBED_MODEL='nomic-embed-text:v1.5'`, `EMBED_DIM=768`, `GEN_MODEL='gemma3:4b'`, `CHUNK_TARGET_TOKENS=1000`, `CHUNK_OVERLAP_TOKENS=150`, `TOP_K_VECTOR=8`, `TOP_K_FTS=8`, `RRF_K=60`, `WEAK_DISTANCE_THRESHOLD=0.65`.
- **sqlite-vec gotchas (verified by execution):** rowid/PK bound to a `vec0` table MUST be a JS `BigInt`, not `Number` (else `SqliteError: Only integers are allows for primary key values`). Vectors MUST be passed as a `Buffer` of raw little-endian float32 bytes: `Buffer.from(new Float32Array(arr).buffer)`. Load the extension with `sqliteVec.load(db)` before any `vec0` DDL.
- **pdfjs-dist v6 in Node:** import from `pdfjs-dist/legacy/build/pdf.mjs` (the default build assumes a browser/worker). Call `getDocument({ data: Uint8Array }).promise`.
- **Ollama HTTP (verified):** `POST /api/embed` `{model, input}` → `{embeddings: number[][]}` (768-dim for nomic). `POST /api/chat` `{model, messages, stream}`; with `stream:true` the body is newline-delimited JSON, each line `{message:{content}, done}`, final line `done:true`.
- DB lives at `data/library.db`. PDFs live in `books/`. Both git-ignored.
- Commit after every task with conventional-commit messages. No AI attribution in commits.

---

## File Structure

```
study-plan/
├─ books/                    ← user drops PDFs here (gitignored)
├─ data/library.db           ← sqlite-vec index (gitignored)
├─ src/
│  ├─ config.ts              ← all tuning constants
│  ├─ db/
│  │  ├─ schema.ts           ← DDL + openDb()
│  │  └─ vec.ts              ← Float32↔Buffer + BigInt helpers
│  ├─ ollama/
│  │  ├─ embed.ts            ← embedOne / embedBatch
│  │  └─ chat.ts             ← chatStream (async generator)
│  ├─ indexer/
│  │  ├─ pdf.ts              ← extractPages + extractOutline
│  │  ├─ sections.ts         ← buildSections (outline→tree, fallback)
│  │  ├─ chunk.ts            ← chunkSection (token windows w/ overlap)
│  │  └─ index-cli.ts        ← CLI entry: walk books/, index each
│  ├─ retrieval/
│  │  ├─ fuse.ts             ← reciprocal-rank fusion
│  │  └─ search.ts           ← retrieve() = vector + FTS + fuse
│  ├─ server/
│  │  ├─ ask.ts              ← buildAskPrompt + handleAsk (SSE)
│  │  ├─ path.ts             ← handlePath (section aggregation)
│  │  ├─ routes.ts           ← Hono app wiring all endpoints
│  │  └─ main.ts             ← node-server entry, serves web build
│  └─ web/
│     ├─ index.html
│     ├─ main.tsx            ← React entry + router
│     ├─ api.ts              ← typed fetch client (incl. SSE reader)
│     └─ screens/
│        ├─ Ask.tsx
│        ├─ ReadingPath.tsx
│        └─ Library.tsx
├─ tests/
│  ├─ chunk.test.ts
│  ├─ sections.test.ts
│  ├─ fuse.test.ts
│  ├─ vec.test.ts
│  └─ fixtures/make-fixture-pdf.ts
├─ vite.config.ts
├─ tsconfig.json
├─ package.json
└─ README.md
```

---

## Task 1: Project scaffold, config, and DB layer

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`, `src/config.ts`, `src/db/vec.ts`, `src/db/schema.ts`
- Test: `tests/vec.test.ts`

**Interfaces:**
- Produces: `config` object (see Global Constraints for keys). `toVecBlob(arr: number[] | Float32Array): Buffer`. `openDb(path: string): Database` (from `better-sqlite3`) with `sqlite-vec` loaded and schema applied.
- Consumes: nothing.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "study-companion",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "index": "tsx src/indexer/index-cli.ts",
    "server": "tsx src/server/main.ts",
    "dev:web": "vite",
    "build:web": "vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "better-sqlite3": "^12.11.1",
    "sqlite-vec": "^0.1.9",
    "pdfjs-dist": "^6.1.200",
    "hono": "^4.12.29",
    "@hono/node-server": "^2.0.8",
    "react": "^19.2.0",
    "react-dom": "^19.2.0"
  },
  "devDependencies": {
    "typescript": "^5.9.0",
    "tsx": "^4.23.0",
    "vite": "^7.0.0",
    "@vitejs/plugin-react": "^5.0.0",
    "vitest": "^3.0.0",
    "pdfkit": "^0.15.0",
    "@types/better-sqlite3": "^7.6.0",
    "@types/react": "^19.2.0",
    "@types/react-dom": "^19.2.0"
  }
}
```

Note: pin dev tooling to conservative majors that are known-stable rather than the absolute latest (Vite 7, Vitest 3, TS 5.9) to avoid churn; runtime deps use the verified latest.

- [ ] **Step 2: Install and verify**

Run: `npm install`
Expected: completes without error; `node_modules/sqlite-vec` and `node_modules/pdfjs-dist` present.

- [ ] **Step 3: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "jsx": "react-jsx",
    "types": ["vitest/globals"],
    "outDir": "dist",
    "noEmit": true
  },
  "include": ["src", "tests"]
}
```

- [ ] **Step 4: Create `.gitignore`**

```
node_modules/
dist/
data/
books/
*.log
```

- [ ] **Step 5: Create `src/config.ts`**

```ts
export const config = {
  ollamaUrl: process.env.OLLAMA_URL ?? "http://localhost:11434",
  embedModel: "nomic-embed-text:v1.5",
  embedDim: 768,
  genModel: process.env.GEN_MODEL ?? "gemma3:4b",
  chunkTargetTokens: 1000,
  chunkOverlapTokens: 150,
  topKVector: 8,
  topKFts: 8,
  rrfK: 60,
  weakDistanceThreshold: 0.65,
  dbPath: process.env.DB_PATH ?? "data/library.db",
  booksDir: process.env.BOOKS_DIR ?? "books",
} as const;
```

- [ ] **Step 6: Write the failing test `tests/vec.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { toVecBlob } from "../src/db/vec.js";
import { openDb } from "../src/db/schema.js";

describe("vec blob", () => {
  it("encodes floats as little-endian float32 bytes", () => {
    const buf = toVecBlob([1, 0, 0, 0]);
    expect(buf.length).toBe(16); // 4 floats * 4 bytes
    expect(buf.readFloatLE(0)).toBeCloseTo(1);
  });
});

describe("openDb + vec0 KNN", () => {
  it("inserts with BigInt rowid and finds nearest neighbor", () => {
    const db = openDb(":memory:", 4); // small dim for test
    const ins = db.prepare(
      "INSERT INTO chunk_embeddings(chunk_id, embedding) VALUES (?, ?)"
    );
    ins.run(1n, toVecBlob([1, 0, 0, 0]));
    ins.run(2n, toVecBlob([0, 1, 0, 0]));
    ins.run(3n, toVecBlob([0.9, 0.1, 0, 0]));
    const rows = db
      .prepare(
        "SELECT chunk_id, distance FROM chunk_embeddings WHERE embedding MATCH ? ORDER BY distance LIMIT ?"
      )
      .all(toVecBlob([1, 0, 0, 0]), 2) as { chunk_id: bigint; distance: number }[];
    expect(rows.map((r) => Number(r.chunk_id))).toEqual([1, 3]);
    db.close();
  });
});
```

- [ ] **Step 7: Run test to verify it fails**

Run: `npx vitest run tests/vec.test.ts`
Expected: FAIL — cannot resolve `../src/db/vec.js` / `../src/db/schema.js`.

- [ ] **Step 8: Implement `src/db/vec.ts`**

```ts
export function toVecBlob(arr: number[] | Float32Array): Buffer {
  const f32 = arr instanceof Float32Array ? arr : new Float32Array(arr);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}
```

- [ ] **Step 9: Implement `src/db/schema.ts`**

The `openDb` helper takes an optional `dim` so tests can use a small vector width. Production callers pass `config.embedDim`.

```ts
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { config } from "../config.js";

export function openDb(path: string, dim: number = config.embedDim): Database.Database {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  sqliteVec.load(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT,
      path TEXT NOT NULL UNIQUE,
      file_hash TEXT NOT NULL,
      indexed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sections (
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES sections(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      depth INTEGER NOT NULL,
      start_page INTEGER NOT NULL,
      end_page INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY,
      section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      start_page INTEGER NOT NULL,
      end_page INTEGER NOT NULL
    );
  `);
  db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS chunk_embeddings USING vec0(chunk_id INTEGER PRIMARY KEY, embedding float[${dim}]);`
  );
  db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, content='chunks', content_rowid='id');`
  );
  return db;
}
```

- [ ] **Step 10: Run test to verify it passes**

Run: `npx vitest run tests/vec.test.ts`
Expected: PASS (both tests green).

- [ ] **Step 11: Commit**

```bash
git add package.json tsconfig.json .gitignore src/config.ts src/db tests/vec.test.ts package-lock.json
git commit -m "feat: project scaffold, config, and sqlite-vec db layer"
```

---

## Task 2: Ollama client (embeddings + streaming chat)

**Files:**
- Create: `src/ollama/embed.ts`, `src/ollama/chat.ts`
- Test: none automated (network-dependent; covered by manual smoke in README). Add a type-only compile check.

**Interfaces:**
- Produces:
  - `embedOne(text: string): Promise<number[]>` — 768-dim.
  - `embedBatch(texts: string[]): Promise<number[][]>` — sequential to avoid overloading local Ollama.
  - `chatStream(messages: {role:string; content:string}[]): AsyncGenerator<string>` — yields content deltas.
- Consumes: `config.ollamaUrl`, `config.embedModel`, `config.genModel`.

- [ ] **Step 1: Implement `src/ollama/embed.ts`**

```ts
import { config } from "../config.js";

export async function embedOne(text: string): Promise<number[]> {
  const res = await fetch(`${config.ollamaUrl}/api/embed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: config.embedModel, input: text }),
  });
  if (!res.ok) throw new Error(`Ollama embed failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as { embeddings: number[][] };
  const vec = json.embeddings?.[0];
  if (!vec) throw new Error("Ollama embed returned no vector");
  return vec;
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (const t of texts) out.push(await embedOne(t));
  return out;
}
```

- [ ] **Step 2: Implement `src/ollama/chat.ts`**

The stream is NDJSON: read the body as a stream, split on newlines, parse each complete line, yield `message.content`, stop at `done:true`.

```ts
import { config } from "../config.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function* chatStream(messages: ChatMessage[]): AsyncGenerator<string> {
  const res = await fetch(`${config.ollamaUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: config.genModel, messages, stream: true }),
  });
  if (!res.ok || !res.body) {
    throw new Error(`Ollama chat failed: ${res.status} ${await res.text()}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const obj = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
      if (obj.message?.content) yield obj.message.content;
      if (obj.done) return;
    }
  }
}
```

- [ ] **Step 3: Verify it compiles**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 4: Manual smoke (optional, requires Ollama running)**

Run:
```bash
npx tsx -e "import('./src/ollama/embed.ts').then(async m => console.log('dim', (await m.embedOne('hi')).length))"
```
Expected: `dim 768`.

- [ ] **Step 5: Commit**

```bash
git add src/ollama
git commit -m "feat: ollama embed and streaming chat client"
```

---

## Task 3: PDF extraction (pages + outline)

**Files:**
- Create: `src/indexer/pdf.ts`, `tests/fixtures/make-fixture-pdf.ts`
- Test: covered indirectly by Task 4's sections test using the fixture; add a direct extraction assertion here.
- Test: `tests/pdf.test.ts`

**Interfaces:**
- Produces:
  - `type Page = { page: number; text: string }`
  - `type OutlineEntry = { title: string; page: number; depth: number }`
  - `extractPages(data: Uint8Array): Promise<Page[]>`
  - `extractOutline(data: Uint8Array): Promise<OutlineEntry[]>` — flattened, page-resolved; empty array when the PDF has no outline.
  - `makeFixturePdf(path: string): Promise<void>` (test helper).
- Consumes: `pdfjs-dist/legacy/build/pdf.mjs`.

- [ ] **Step 1: Write the fixture generator `tests/fixtures/make-fixture-pdf.ts`**

```ts
import PDFDocument from "pdfkit";
import fs from "node:fs";

export function makeFixturePdf(path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false });
    const out = fs.createWriteStream(path);
    doc.pipe(out);
    doc.addPage();
    doc.fontSize(20).text("Chapter 8: Distributed Locks", 72, 72);
    doc.fontSize(12).text(
      "A fencing token prevents a stale lock holder from corrupting data. " +
        "The lock service issues a monotonically increasing number.",
      72, 120
    );
    doc.addPage();
    doc.fontSize(20).text("Chapter 9: Consensus", 72, 72);
    doc.fontSize(12).text("Paxos and Raft achieve agreement among nodes.", 72, 120);
    const o = doc.outline;
    o.addItem("Chapter 8: Distributed Locks");
    o.addItem("Chapter 9: Consensus");
    doc.end();
    out.on("finish", () => resolve());
    out.on("error", reject);
  });
}
```

- [ ] **Step 2: Write the failing test `tests/pdf.test.ts`**

```ts
import { describe, it, expect, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { makeFixturePdf } from "./fixtures/make-fixture-pdf.js";
import { extractPages, extractOutline } from "../src/indexer/pdf.js";

let data: Uint8Array;

beforeAll(async () => {
  const p = path.join(os.tmpdir(), `fixture-${process.pid}.pdf`);
  await makeFixturePdf(p);
  data = new Uint8Array(fs.readFileSync(p));
});

describe("extractPages", () => {
  it("returns one entry per page with printed page numbers and text", async () => {
    const pages = await extractPages(data);
    expect(pages.length).toBe(2);
    expect(pages[0]!.page).toBe(1);
    expect(pages[0]!.text).toContain("fencing token");
    expect(pages[1]!.text).toContain("Paxos");
  });
});

describe("extractOutline", () => {
  it("returns outline entries with resolved page numbers", async () => {
    const outline = await extractOutline(data);
    expect(outline.length).toBe(2);
    expect(outline[0]!.title).toContain("Distributed Locks");
    expect(outline[0]!.page).toBeGreaterThanOrEqual(1);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/pdf.test.ts`
Expected: FAIL — cannot resolve `../src/indexer/pdf.js`.

- [ ] **Step 4: Implement `src/indexer/pdf.ts`**

```ts
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface Page {
  page: number;
  text: string;
}

export interface OutlineEntry {
  title: string;
  page: number;
  depth: number;
}

export async function extractPages(data: Uint8Array): Promise<Page[]> {
  const doc = await getDocument({ data, useSystemFonts: true }).promise;
  const pages: Page[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = (tc.items as { str?: string }[])
      .map((i) => i.str ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push({ page: p, text });
  }
  return pages;
}

export async function extractOutline(data: Uint8Array): Promise<OutlineEntry[]> {
  const doc = await getDocument({ data, useSystemFonts: true }).promise;
  const raw = await doc.getOutline();
  if (!raw) return [];
  const out: OutlineEntry[] = [];

  async function resolvePage(dest: unknown): Promise<number | null> {
    let d = dest;
    if (typeof d === "string") d = await doc.getDestination(d);
    if (!Array.isArray(d) || !d[0]) return null;
    try {
      const idx = await doc.getPageIndex(d[0]);
      return idx + 1;
    } catch {
      return null;
    }
  }

  async function walk(items: any[], depth: number): Promise<void> {
    for (const item of items) {
      const page = await resolvePage(item.dest);
      if (page != null && item.title) {
        out.push({ title: String(item.title).trim(), page, depth });
      }
      if (item.items?.length) await walk(item.items, depth + 1);
    }
  }
  await walk(raw, 0);
  out.sort((a, b) => a.page - b.page);
  return out;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/pdf.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/indexer/pdf.ts tests/pdf.test.ts tests/fixtures/make-fixture-pdf.ts
git commit -m "feat: pdf page-text and outline extraction"
```

---

## Task 4: Section tree builder

**Files:**
- Create: `src/indexer/sections.ts`
- Test: `tests/sections.test.ts`

**Interfaces:**
- Produces:
  - `type Section = { title: string; depth: number; startPage: number; endPage: number; parentIndex: number | null }`
  - `buildSections(outline: OutlineEntry[], numPages: number): Section[]` — converts a flat page-resolved outline into contiguous sections whose `endPage` is the page before the next same-or-shallower entry (last section runs to `numPages`). When `outline` is empty, produces fixed 20-page-window fallback sections titled `"pp. 1–20"`, etc.
- Consumes: `OutlineEntry` from `src/indexer/pdf.ts`.

- [ ] **Step 1: Write the failing test `tests/sections.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { buildSections } from "../src/indexer/sections.js";

describe("buildSections", () => {
  it("assigns end pages from the next section start", () => {
    const secs = buildSections(
      [
        { title: "Ch 1", page: 1, depth: 0 },
        { title: "Ch 2", page: 10, depth: 0 },
        { title: "Ch 3", page: 25, depth: 0 },
      ],
      40
    );
    expect(secs.map((s) => [s.startPage, s.endPage])).toEqual([
      [1, 9],
      [10, 24],
      [25, 40],
    ]);
  });

  it("falls back to fixed windows when outline is empty", () => {
    const secs = buildSections([], 45);
    expect(secs.length).toBe(3); // 1-20, 21-40, 41-45
    expect(secs[0]).toMatchObject({ title: "pp. 1–20", startPage: 1, endPage: 20 });
    expect(secs[2]).toMatchObject({ startPage: 41, endPage: 45 });
  });

  it("sets parentIndex from depth", () => {
    const secs = buildSections(
      [
        { title: "Ch 1", page: 1, depth: 0 },
        { title: "1.1", page: 3, depth: 1 },
      ],
      10
    );
    expect(secs[0]!.parentIndex).toBeNull();
    expect(secs[1]!.parentIndex).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sections.test.ts`
Expected: FAIL — cannot resolve `../src/indexer/sections.js`.

- [ ] **Step 3: Implement `src/indexer/sections.ts`**

```ts
import type { OutlineEntry } from "./pdf.js";

export interface Section {
  title: string;
  depth: number;
  startPage: number;
  endPage: number;
  parentIndex: number | null;
}

const WINDOW = 20;

export function buildSections(outline: OutlineEntry[], numPages: number): Section[] {
  if (outline.length === 0) {
    const out: Section[] = [];
    for (let start = 1; start <= numPages; start += WINDOW) {
      const end = Math.min(start + WINDOW - 1, numPages);
      out.push({
        title: `pp. ${start}–${end}`,
        depth: 0,
        startPage: start,
        endPage: end,
        parentIndex: null,
      });
    }
    return out;
  }

  const sorted = [...outline].sort((a, b) => a.page - b.page);
  const sections: Section[] = sorted.map((e) => ({
    title: e.title,
    depth: e.depth,
    startPage: e.page,
    endPage: numPages,
    parentIndex: null,
  }));

  // endPage = (page of next section that starts on a later page) - 1
  for (let i = 0; i < sections.length; i++) {
    for (let j = i + 1; j < sections.length; j++) {
      if (sections[j]!.startPage > sections[i]!.startPage) {
        sections[i]!.endPage = sections[j]!.startPage - 1;
        break;
      }
    }
    if (sections[i]!.endPage < sections[i]!.startPage) {
      sections[i]!.endPage = sections[i]!.startPage;
    }
  }

  // parentIndex = nearest preceding section with smaller depth
  for (let i = 0; i < sections.length; i++) {
    let parent: number | null = null;
    for (let j = i - 1; j >= 0; j--) {
      if (sections[j]!.depth < sections[i]!.depth) {
        parent = j;
        break;
      }
    }
    sections[i]!.parentIndex = parent;
  }
  return sections;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sections.test.ts`
Expected: PASS (all three cases).

- [ ] **Step 5: Commit**

```bash
git add src/indexer/sections.ts tests/sections.test.ts
git commit -m "feat: section tree builder with outline and fallback windows"
```

---

## Task 5: Chunker

**Files:**
- Create: `src/indexer/chunk.ts`
- Test: `tests/chunk.test.ts`

**Interfaces:**
- Produces:
  - `type Chunk = { text: string; startPage: number; endPage: number }`
  - `chunkSection(pages: {page:number; text:string}[], targetTokens: number, overlapTokens: number): Chunk[]` — concatenates the section's pages, splits into word-window chunks of ~`targetTokens` (1 token ≈ 0.75 words; use `Math.round(targetTokens * 0.75)` words per window) with `overlapTokens`-worth of trailing words repeated at the next chunk's head. Each chunk's `startPage`/`endPage` come from the pages its first/last word fall on. Never spans beyond the pages given (caller passes only the section's pages).
- Consumes: `Page` shape from `src/indexer/pdf.ts` (structurally).

- [ ] **Step 1: Write the failing test `tests/chunk.test.ts`**

```ts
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
    // overlap: last words of chunk 0 reappear at start of chunk 1
    const tail = chunks[0]!.text.split(" ").slice(-10).join(" ");
    expect(chunks[1]!.text.startsWith(tail.split(" ")[0]!)).toBe(true);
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/chunk.test.ts`
Expected: FAIL — cannot resolve `../src/indexer/chunk.js`.

- [ ] **Step 3: Implement `src/indexer/chunk.ts`**

```ts
export interface Chunk {
  text: string;
  startPage: number;
  endPage: number;
}

interface PageText {
  page: number;
  text: string;
}

export function chunkSection(
  pages: PageText[],
  targetTokens: number,
  overlapTokens: number
): Chunk[] {
  // Build a flat list of words, each tagged with its source page.
  const words: { w: string; page: number }[] = [];
  for (const p of pages) {
    for (const w of p.text.split(/\s+/)) {
      if (w) words.push({ w, page: p.page });
    }
  }
  if (words.length === 0) return [];

  const wordsPerWindow = Math.max(1, Math.round(targetTokens * 0.75));
  const overlapWords = Math.max(0, Math.round(overlapTokens * 0.75));
  const step = Math.max(1, wordsPerWindow - overlapWords);

  const chunks: Chunk[] = [];
  for (let start = 0; start < words.length; start += step) {
    const slice = words.slice(start, start + wordsPerWindow);
    if (slice.length === 0) break;
    chunks.push({
      text: slice.map((x) => x.w).join(" "),
      startPage: slice[0]!.page,
      endPage: slice[slice.length - 1]!.page,
    });
    if (start + wordsPerWindow >= words.length) break;
  }
  return chunks;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/chunk.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/indexer/chunk.ts tests/chunk.test.ts
git commit -m "feat: token-window chunker with page attribution"
```

---

## Task 6: Indexer CLI (wire it all together)

**Files:**
- Create: `src/indexer/index-cli.ts`
- Test: manual (writes to a real DB). Add a scripted end-to-end check using the fixture PDF into a temp DB.
- Test: `tests/index-e2e.test.ts`

**Interfaces:**
- Consumes: `openDb`, `toVecBlob`, `extractPages`, `extractOutline`, `buildSections`, `chunkSection`, `embedBatch`, `config`.
- Produces: a populated `library.db`. Exported `indexBook(db, filePath): Promise<{ chunks: number; skipped?: string }>` so the e2e test can call it without spawning a process.

- [ ] **Step 1: Write the failing test `tests/index-e2e.test.ts`**

This test mocks `embedBatch` (no Ollama needed in CI) via Vitest, indexes the fixture PDF, and asserts rows land correctly.

```ts
import { describe, it, expect, vi, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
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
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/index-e2e.test.ts`
Expected: FAIL — cannot resolve `../src/indexer/index-cli.js`.

- [ ] **Step 3: Implement `src/indexer/index-cli.ts`**

Note the sqlite-vec BigInt rule: `chunk_id` is bound as `BigInt(chunkRowId)`. FTS rows are inserted with the matching rowid so `chunks_fts` stays aligned with `chunks.id`.

```ts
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
    db.prepare("DELETE FROM books WHERE id = ?").run(existing.id); // cascades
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/index-e2e.test.ts`
Expected: PASS.

- [ ] **Step 5: Run full test suite + typecheck**

Run: `npm test && npm run typecheck`
Expected: all tests pass, no type errors.

- [ ] **Step 6: Commit**

```bash
git add src/indexer/index-cli.ts tests/index-e2e.test.ts
git commit -m "feat: indexer CLI wiring pdf→sections→chunks→embeddings"
```

---

## Task 7: Retrieval (vector + FTS + reciprocal-rank fusion)

**Files:**
- Create: `src/retrieval/fuse.ts`, `src/retrieval/search.ts`
- Test: `tests/fuse.test.ts`

**Interfaces:**
- Produces:
  - `type Ranked = { chunkId: number; rank: number }`
  - `reciprocalRankFusion(lists: number[][], k: number): Ranked[]` — each input is an ordered list of chunkIds (best first); returns chunkIds sorted by fused RRF score descending.
  - `type Hit = { chunkId: number; book: string; sectionTitle: string; startPage: number; endPage: number; text: string; minDistance: number }`
  - `retrieve(db, queryVec: number[], queryText: string, topK: number): Hit[]` — runs vector KNN and FTS, fuses, hydrates the top `topK` with book/section/page metadata. `minDistance` is the vector distance if the chunk appeared in the vector list (else `Infinity`), used for the weak-signal check.
- Consumes: `toVecBlob`, DB schema from Task 1.

- [ ] **Step 1: Write the failing test `tests/fuse.test.ts`**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/fuse.test.ts`
Expected: FAIL — cannot resolve `../src/retrieval/fuse.js`.

- [ ] **Step 3: Implement `src/retrieval/fuse.ts`**

```ts
export interface Ranked {
  chunkId: number;
  rank: number;
}

export function reciprocalRankFusion(lists: number[][], k: number): Ranked[] {
  const scores = new Map<number, number>();
  for (const list of lists) {
    list.forEach((chunkId, i) => {
      scores.set(chunkId, (scores.get(chunkId) ?? 0) + 1 / (k + i + 1));
    });
  }
  return [...scores.entries()]
    .map(([chunkId, rank]) => ({ chunkId, rank }))
    .sort((a, b) => b.rank - a.rank);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/fuse.test.ts`
Expected: PASS.

- [ ] **Step 5: Implement `src/retrieval/search.ts`**

FTS5 MATCH needs a sanitized query — join the query's word tokens with `OR` and quote each to avoid syntax errors on punctuation.

```ts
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
```

- [ ] **Step 6: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/retrieval tests/fuse.test.ts
git commit -m "feat: hybrid retrieval with reciprocal-rank fusion"
```

---

## Task 8: Ask + Path handlers (prompt building, weak-signal guard)

**Files:**
- Create: `src/server/ask.ts`, `src/server/path.ts`
- Test: `tests/ask.test.ts` (tests the pure `buildAskPrompt` + `isWeakRetrieval`, no network)

**Interfaces:**
- Produces:
  - `buildAskPrompt(question: string, hits: Hit[]): ChatMessage[]` — system + user messages; each hit rendered as `[n] <book> · <section> · pp. a–b\n<text>`; instruction to answer only from excerpts and cite `[n]`.
  - `isWeakRetrieval(hits: Hit[], threshold: number): boolean` — true when no hit has `minDistance <= threshold`.
  - `citationsFrom(hits: Hit[]): Citation[]` where `Citation = { n: number; book: string; section: string; pages: string }`.
  - `handleAsk(db, question): Response` — Hono SSE stream: emits `event: sources` (JSON citations) first, then `event: token` deltas, then `event: done`. On weak retrieval, streams a fixed "not covered by your books" message and empty sources.
  - `handlePath(db, topic): Promise<{ sections: PathItem[] }>` where `PathItem = { book: string; section: string; pages: string; why: string }`.
- Consumes: `retrieve`, `chatStream`, `config`.

- [ ] **Step 1: Write the failing test `tests/ask.test.ts`**

```ts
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
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ask.test.ts`
Expected: FAIL — cannot resolve `../src/server/ask.js`.

- [ ] **Step 3: Implement `src/server/ask.ts`**

```ts
import type Database from "better-sqlite3";
import { retrieve, type Hit } from "../retrieval/search.js";
import { chatStream, type ChatMessage } from "../ollama/chat.js";
import { embedOne } from "../ollama/embed.js";
import { config } from "../config.js";

export interface Citation {
  n: number;
  book: string;
  section: string;
  pages: string;
}

function pageLabel(a: number, b: number): string {
  return a === b ? `p. ${a}` : `pp. ${a}–${b}`;
}

export function citationsFrom(hits: Hit[]): Citation[] {
  return hits.map((h, i) => ({
    n: i + 1,
    book: h.book,
    section: h.sectionTitle,
    pages: pageLabel(h.startPage, h.endPage),
  }));
}

export function isWeakRetrieval(hits: Hit[], threshold: number): boolean {
  return !hits.some((h) => h.minDistance <= threshold);
}

export function buildAskPrompt(question: string, hits: Hit[]): ChatMessage[] {
  const excerpts = hits
    .map(
      (h, i) =>
        `[${i + 1}] ${h.book} · ${h.sectionTitle} · ${pageLabel(h.startPage, h.endPage)}\n${h.text}`
    )
    .join("\n\n");
  const system =
    "You are a study tutor. Answer the question using ONLY the numbered excerpts from the student's textbooks. " +
    "Cite every claim with its excerpt number like [1]. If the excerpts do not contain the answer, say so plainly. " +
    "Do not use outside knowledge.";
  const user = `Excerpts:\n\n${excerpts}\n\nQuestion: ${question}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function handleAsk(db: Database.Database, question: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      try {
        const qvec = await embedOne(question);
        const hits = retrieve(db, qvec, question, config.topKVector);
        if (hits.length === 0 || isWeakRetrieval(hits, config.weakDistanceThreshold)) {
          controller.enqueue(enc.encode(sse("sources", [])));
          controller.enqueue(
            enc.encode(
              sse("token", "Your books don't seem to cover this topic well. Try rephrasing, or add a book that covers it.")
            )
          );
          controller.enqueue(enc.encode(sse("done", {})));
          controller.close();
          return;
        }
        controller.enqueue(enc.encode(sse("sources", citationsFrom(hits))));
        for await (const delta of chatStream(buildAskPrompt(question, hits))) {
          controller.enqueue(enc.encode(sse("token", delta)));
        }
        controller.enqueue(enc.encode(sse("done", {})));
        controller.close();
      } catch (e) {
        controller.enqueue(enc.encode(sse("error", { message: (e as Error).message })));
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ask.test.ts`
Expected: PASS.

- [ ] **Step 5: Implement `src/server/path.ts`**

Reading path: retrieve broadly, aggregate hits per section, rank sections by hit count, then ask the model to order the top sections into a study sequence with a one-line rationale each. The model only reorders/annotates the section list we give it — it cannot invent sources.

```ts
import type Database from "better-sqlite3";
import { retrieve } from "../retrieval/search.js";
import { embedOne } from "../ollama/embed.js";
import { chatStream, type ChatMessage } from "../ollama/chat.js";
import { config } from "../config.js";

export interface PathItem {
  book: string;
  section: string;
  pages: string;
  why: string;
}

export async function handlePath(
  db: Database.Database,
  topic: string
): Promise<{ sections: PathItem[] }> {
  const qvec = await embedOne(topic);
  const hits = retrieve(db, qvec, topic, 30);

  // Aggregate by section, keep hit count and page span.
  const bySection = new Map<
    string,
    { book: string; section: string; startPage: number; endPage: number; count: number }
  >();
  for (const h of hits) {
    const key = `${h.book}::${h.sectionTitle}`;
    const cur = bySection.get(key);
    if (cur) {
      cur.count++;
      cur.startPage = Math.min(cur.startPage, h.startPage);
      cur.endPage = Math.max(cur.endPage, h.endPage);
    } else {
      bySection.set(key, {
        book: h.book,
        section: h.sectionTitle,
        startPage: h.startPage,
        endPage: h.endPage,
        count: 1,
      });
    }
  }
  const ranked = [...bySection.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  if (ranked.length === 0) return { sections: [] };

  const list = ranked
    .map(
      (s, i) =>
        `${i + 1}. ${s.book} · ${s.section} · pp. ${s.startPage}–${s.endPage}`
    )
    .join("\n");
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You order textbook sections into a study sequence. Respond with a JSON array of objects " +
        '{"index": <the number from the list>, "why": "<one sentence on what it covers>"} in reading order. ' +
        "Use only the sections given. Output JSON only, no prose.",
    },
    { role: "user", content: `Topic: ${topic}\n\nSections:\n${list}` },
  ];

  let raw = "";
  for await (const d of chatStream(messages)) raw += d;

  let order: { index: number; why: string }[] = [];
  try {
    const match = raw.match(/\[[\s\S]*\]/);
    order = match ? JSON.parse(match[0]) : [];
  } catch {
    order = [];
  }

  // Fall back to hit-count order if the model output is unusable.
  const seq = order.length
    ? order
    : ranked.map((_, i) => ({ index: i + 1, why: "" }));

  const sections: PathItem[] = [];
  for (const o of seq) {
    const s = ranked[o.index - 1];
    if (!s) continue;
    sections.push({
      book: s.book,
      section: s.section,
      pages: `pp. ${s.startPage}–${s.endPage}`,
      why: o.why ?? "",
    });
  }
  return { sections };
}
```

- [ ] **Step 6: Typecheck and commit**

Run: `npm run typecheck`
Expected: no errors.

```bash
git add src/server/ask.ts src/server/path.ts tests/ask.test.ts
git commit -m "feat: ask (SSE) and reading-path handlers with weak-signal guard"
```

---

## Task 9: Hono server (routes + health + static)

**Files:**
- Create: `src/server/routes.ts`, `src/server/main.ts`
- Test: `tests/routes.test.ts` (uses Hono's `app.request` with a mocked Ollama and an in-memory DB)

**Interfaces:**
- Produces:
  - `createApp(db): Hono` — routes: `POST /api/ask {question}` → SSE; `POST /api/path {topic}` → JSON; `GET /api/library` → `{books: BookInfo[]}`; `GET /api/health` → `{ollama: boolean, embedModel: boolean, genModel: boolean, books: number}`.
  - `BookInfo = { id, title, chunks, sections, indexedAt }`.
- Consumes: `handleAsk`, `handlePath`, `openDb`, `config`.

- [ ] **Step 1: Write the failing test `tests/routes.test.ts`**

```ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../src/ollama/embed.js", () => ({
  embedOne: vi.fn(async () => Array.from({ length: 4 }, () => 0.1)),
  embedBatch: vi.fn(async (t: string[]) => t.map(() => Array.from({ length: 4 }, () => 0.1))),
}));

import { openDb } from "../src/db/schema.js";
import { createApp } from "../src/server/routes.js";

describe("routes", () => {
  it("GET /api/library returns books array", async () => {
    const db = openDb(":memory:", 4);
    db.prepare(
      "INSERT INTO books(title, author, path, file_hash, indexed_at) VALUES (?,?,?,?,?)"
    ).run("DDIA", null, "/x/ddia.pdf", "h", "2026-07-12T00:00:00Z");
    const app = createApp(db);
    const res = await app.request("/api/library");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { books: { title: string }[] };
    expect(json.books[0]!.title).toBe("DDIA");
  });

  it("GET /api/health reports book count", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const res = await app.request("/api/health");
    const json = (await res.json()) as { books: number };
    expect(json.books).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/routes.test.ts`
Expected: FAIL — cannot resolve `../src/server/routes.js`.

- [ ] **Step 3: Implement `src/server/routes.ts`**

Health checks whether the two models appear in `GET /api/tags`; failures degrade to `false` rather than throwing.

```ts
import { Hono } from "hono";
import type Database from "better-sqlite3";
import { handleAsk } from "./ask.js";
import { handlePath } from "./path.js";
import { config } from "../config.js";

export interface BookInfo {
  id: number;
  title: string;
  chunks: number;
  sections: number;
  indexedAt: string;
}

async function ollamaModels(): Promise<string[]> {
  try {
    const res = await fetch(`${config.ollamaUrl}/api/tags`);
    if (!res.ok) return [];
    const json = (await res.json()) as { models?: { name: string }[] };
    return (json.models ?? []).map((m) => m.name);
  } catch {
    return [];
  }
}

export function createApp(db: Database.Database): Hono {
  const app = new Hono();

  app.post("/api/ask", async (c) => {
    const { question } = (await c.req.json()) as { question?: string };
    if (!question?.trim()) return c.json({ error: "question required" }, 400);
    return handleAsk(db, question.trim());
  });

  app.post("/api/path", async (c) => {
    const { topic } = (await c.req.json()) as { topic?: string };
    if (!topic?.trim()) return c.json({ error: "topic required" }, 400);
    return c.json(await handlePath(db, topic.trim()));
  });

  app.get("/api/library", (c) => {
    const books = db
      .prepare(
        `SELECT b.id, b.title, b.indexed_at AS indexedAt,
                (SELECT COUNT(*) FROM chunks WHERE book_id = b.id) AS chunks,
                (SELECT COUNT(*) FROM sections WHERE book_id = b.id) AS sections
         FROM books b ORDER BY b.title`
      )
      .all() as BookInfo[];
    return c.json({ books });
  });

  app.get("/api/health", async (c) => {
    const models = await ollamaModels();
    const books = (db.prepare("SELECT COUNT(*) c FROM books").get() as { c: number }).c;
    return c.json({
      ollama: models.length > 0,
      embedModel: models.includes(config.embedModel),
      genModel: models.includes(config.genModel),
      books,
    });
  });

  return app;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Implement `src/server/main.ts`**

Serves the built web app from `dist/web` and starts the API on port 8787.

```ts
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "node:fs";
import { openDb } from "../db/schema.js";
import { createApp } from "./routes.js";
import { config } from "../config.js";

if (!fs.existsSync(config.dbPath)) {
  console.error(`No index at ${config.dbPath}. Run "npm run index" first.`);
  process.exit(1);
}

const db = openDb(config.dbPath);
const app = createApp(db);

// Serve built web assets when present.
app.use("/*", serveStatic({ root: "./dist/web" }));
app.get("/*", serveStatic({ path: "./dist/web/index.html" }));

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`Study Companion running at http://localhost:${port}`);
```

- [ ] **Step 6: Typecheck and commit**

Run: `npm run typecheck`
Expected: no errors.

```bash
git add src/server/routes.ts src/server/main.ts tests/routes.test.ts
git commit -m "feat: hono server with ask/path/library/health routes"
```

---

## Task 10: Web front end (Vite + React: Ask, Reading Path, Library)

**Files:**
- Create: `vite.config.ts`, `src/web/index.html`, `src/web/main.tsx`, `src/web/api.ts`, `src/web/screens/Ask.tsx`, `src/web/screens/ReadingPath.tsx`, `src/web/screens/Library.tsx`
- Test: manual (browser). This is UI glue; correctness is verified by the smoke check in Task 11.

**Interfaces:**
- Consumes: the four API endpoints. `api.ts` exposes `askStream(question, onSources, onToken): Promise<void>`, `getPath(topic)`, `getLibrary()`, `getHealth()`.
- Produces: a running SPA with three tabs.

- [ ] **Step 1: Create `vite.config.ts`**

Dev server proxies `/api` to the Hono server on 8787; production build lands in `dist/web`.

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8787" },
  },
});
```

- [ ] **Step 2: Create `src/web/index.html`**

```html
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Study Companion</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 3: Create `src/web/api.ts`**

The SSE reader parses the `event:`/`data:` framing from `/api/ask` manually (fetch + ReadableStream, since `EventSource` can't POST).

```ts
export interface Citation { n: number; book: string; section: string; pages: string }
export interface PathItem { book: string; section: string; pages: string; why: string }
export interface BookInfo { id: number; title: string; chunks: number; sections: number; indexedAt: string }
export interface Health { ollama: boolean; embedModel: boolean; genModel: boolean; books: number }

export async function askStream(
  question: string,
  onSources: (c: Citation[]) => void,
  onToken: (t: string) => void
): Promise<void> {
  const res = await fetch("/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
  if (!res.body) throw new Error("no stream");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = /event: (.*)/.exec(frame)?.[1];
      const dataLine = /data: (.*)/.exec(frame)?.[1];
      if (!ev || dataLine === undefined) continue;
      const data = JSON.parse(dataLine);
      if (ev === "sources") onSources(data as Citation[]);
      else if (ev === "token") onToken(data as string);
      else if (ev === "error") throw new Error((data as { message: string }).message);
    }
  }
}

export async function getPath(topic: string): Promise<{ sections: PathItem[] }> {
  const res = await fetch("/api/path", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ topic }),
  });
  return res.json();
}

export async function getLibrary(): Promise<{ books: BookInfo[] }> {
  return (await fetch("/api/library")).json();
}
export async function getHealth(): Promise<Health> {
  return (await fetch("/api/health")).json();
}
```

- [ ] **Step 4: Create `src/web/screens/Ask.tsx`**

```tsx
import { useState } from "react";
import { askStream, type Citation } from "../api.js";

export function Ask() {
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState<Citation[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!q.trim() || busy) return;
    setBusy(true);
    setAnswer("");
    setSources([]);
    try {
      await askStream(q.trim(), setSources, (t) => setAnswer((a) => a + t));
    } catch (e) {
      setAnswer(`Error: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <textarea
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Ask a question grounded in your books…"
        rows={3}
        style={{ width: "100%" }}
      />
      <button onClick={submit} disabled={busy}>
        {busy ? "Thinking…" : "Ask"}
      </button>
      {answer && <p style={{ whiteSpace: "pre-wrap" }}>{answer}</p>}
      {sources.length > 0 && (
        <div>
          <h4>Sources</h4>
          <ol>
            {sources.map((s) => (
              <li key={s.n}>
                {s.book} · {s.section} · {s.pages}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Create `src/web/screens/ReadingPath.tsx`**

```tsx
import { useState } from "react";
import { getPath, type PathItem } from "../api.js";

export function ReadingPath() {
  const [topic, setTopic] = useState("");
  const [items, setItems] = useState<PathItem[]>([]);
  const [busy, setBusy] = useState(false);

  async function go() {
    if (!topic.trim() || busy) return;
    setBusy(true);
    try {
      const { sections } = await getPath(topic.trim());
      setItems(sections);
    } finally {
      setBusy(false);
    }
  }

  const asMarkdown = items
    .map((it, i) => `${i + 1}. **${it.book}** — ${it.section} (${it.pages})${it.why ? ` — ${it.why}` : ""}`)
    .join("\n");

  return (
    <div>
      <input
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder="Topic, e.g. distributed locking"
        style={{ width: "70%" }}
      />
      <button onClick={go} disabled={busy}>{busy ? "Building…" : "Build path"}</button>
      {items.length > 0 && (
        <>
          <ol>
            {items.map((it, i) => (
              <li key={i}>
                <strong>{it.book}</strong> — {it.section} ({it.pages})
                {it.why && <> — {it.why}</>}
              </li>
            ))}
          </ol>
          <button onClick={() => navigator.clipboard.writeText(asMarkdown)}>Copy as markdown</button>
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 6: Create `src/web/screens/Library.tsx`**

```tsx
import { useEffect, useState } from "react";
import { getLibrary, getHealth, type BookInfo, type Health } from "../api.js";

export function Library() {
  const [books, setBooks] = useState<BookInfo[]>([]);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    getLibrary().then((r) => setBooks(r.books));
    getHealth().then(setHealth);
  }, []);

  return (
    <div>
      {health && (!health.ollama || !health.genModel) && (
        <div style={{ background: "#fee", padding: 8 }}>
          Ollama issue: {!health.ollama ? "not running — run `ollama serve`." : `pull the model: \`ollama pull ${"gemma3:4b"}\`.`}
        </div>
      )}
      <h3>Indexed books</h3>
      {books.length === 0 && <p>No books indexed. Add PDFs to <code>books/</code> and run <code>npm run index</code>.</p>}
      <ul>
        {books.map((b) => (
          <li key={b.id}>
            {b.title} — {b.chunks} chunks, {b.sections} sections
          </li>
        ))}
      </ul>
    </div>
  );
}
```

- [ ] **Step 7: Create `src/web/main.tsx`**

```tsx
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Ask } from "./screens/Ask.js";
import { ReadingPath } from "./screens/ReadingPath.js";
import { Library } from "./screens/Library.js";

type Tab = "ask" | "path" | "library";

function App() {
  const [tab, setTab] = useState<Tab>("ask");
  return (
    <div style={{ maxWidth: 760, margin: "2rem auto", fontFamily: "system-ui" }}>
      <h1>Study Companion</h1>
      <nav style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button onClick={() => setTab("ask")} disabled={tab === "ask"}>Ask</button>
        <button onClick={() => setTab("path")} disabled={tab === "path"}>Reading Path</button>
        <button onClick={() => setTab("library")} disabled={tab === "library"}>Library</button>
      </nav>
      {tab === "ask" && <Ask />}
      {tab === "path" && <ReadingPath />}
      {tab === "library" && <Library />}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

- [ ] **Step 8: Build the web app to verify it compiles**

Run: `npm run build:web`
Expected: build succeeds; `dist/web/index.html` exists.

- [ ] **Step 9: Commit**

```bash
git add vite.config.ts src/web
git commit -m "feat: react web app with ask, reading path, and library screens"
```

---

## Task 11: README, end-to-end smoke, and final gate

**Files:**
- Create: `README.md`
- Test: full suite + manual e2e documented.

- [ ] **Step 1: Write `README.md`**

````markdown
# Study Companion

Local, private study sessions grounded in your own PDF textbooks. No API keys.

## Prerequisites
- Node ≥ 22, npm
- [Ollama](https://ollama.com) running locally with the models pulled:
  ```bash
  ollama pull nomic-embed-text:v1.5
  ollama pull gemma3:4b
  ```

## Setup
```bash
npm install
mkdir -p books
# copy your PDF books into books/
npm run index          # parse + embed every PDF in books/
```

## Run
```bash
npm run build:web      # build the UI once
npm run server         # serve at http://localhost:8787
```
For UI development: `npm run server` in one terminal, `npm run dev:web` in another (Vite at :5173 proxies /api).

## How it works
- **Index:** each PDF → TOC-based sections → ~1000-token overlapping chunks → nomic embeddings in SQLite (`sqlite-vec` + FTS5).
- **Ask:** your question is embedded, top chunks retrieved (vector + keyword, fused), and a local model answers using only those excerpts, with `[n]` citations to book/section/pages.
- **Reading Path:** a topic returns an ordered list of chapter/page ranges to read.

## Config
All tuning lives in `src/config.ts` (models, chunk size, top-k, thresholds).

## Limitations
- Scanned PDFs without a text layer are skipped (reported during indexing).
- v1 covers Q&A and reading paths. Tutor dialogue and quizzes are future work.
````

- [ ] **Step 2: Run the full test suite**

Run: `npm test`
Expected: all tests pass (vec, pdf, sections, chunk, fuse, ask, routes, index-e2e).

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 4: Manual end-to-end smoke (requires Ollama + one real book)**

```bash
ollama pull gemma3:4b
mkdir -p books           # drop one real PDF (e.g. a system design book) in books/
npm run index            # expect "<n> chunks" for the book, not "skipped"
npm run build:web
npm run server &
# In the browser at http://localhost:8787:
#  - Library tab lists the book with chunk/section counts and no Ollama warning
#  - Ask "What is a fencing token?" (or a topic you know is in the book):
#      answer streams in, Sources list cites the right chapter/pages
#  - Reading Path "distributed locking": ordered chapter list appears
```
Expected: answer is grounded (cites real pages), and asking something clearly NOT in the book returns the "your books don't cover this" message.

- [ ] **Step 5: Commit**

```bash
git add README.md
git commit -m "docs: add README with setup and usage"
```

---

## Self-Review Notes (completed during planning)

- **Spec coverage:** Indexing pipeline (Tasks 3–6) ✓; hybrid retrieval + RRF (Task 7) ✓; `/api/ask` with citations + weak-signal guard (Task 8) ✓; `/api/path` (Task 8) ✓; `/api/library` + `/api/health` (Task 9) ✓; three-screen UI (Task 10) ✓; error handling for Ollama-down/scanned-PDF/weak-retrieval ✓; Vitest unit tests for chunker/TOC/fusion/vec ✓; README smoke check ✓. Deferred tutor/quiz correctly out of scope.
- **Config deviation from spec:** spec named `qwen3:8b` as default gen model; that model is not pulled on this machine, whereas `gemma3:4b` is (verified). Plan defaults to `gemma3:4b`, overridable via `GEN_MODEL` env. Flag for user.
- **Type consistency:** `Hit`, `Citation`, `PathItem`, `Section`, `Chunk`, `OutlineEntry`, `Page`, `ChatMessage` names are used identically across producing and consuming tasks.
- **sqlite-vec BigInt + Buffer rules** and **pdfjs legacy import** are documented in Global Constraints and enforced in Tasks 1, 6, 7, and reflected in the vec.test.ts.
