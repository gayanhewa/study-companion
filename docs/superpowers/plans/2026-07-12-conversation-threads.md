# Conversation Threads + assistant-ui Chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the stateless Ask flow with a persistent, multi-turn threaded chat — each follow-up gets full thread history plus a fresh context-aware book search — presented through an assistant-ui chat interface.

**Architecture:** New `conversations`/`messages` tables in `library.db`; a DB layer and a server orchestration module add multi-turn ask (query-rewrite → retrieve → weak-guard → stream → persist) behind six REST endpoints. The React app adopts assistant-ui via `ExternalStoreRuntime` (we own the message array, stream by mutating the assistant message in place) with a thread-list adapter, styled with Tailwind v4.

**Tech Stack:** Node/TS ESM, `better-sqlite3`, Hono, existing Ollama client + retrieval, React 19, `@assistant-ui/react` 0.14, `@assistant-ui/styles` 0.3, Tailwind v4 (`@tailwindcss/vite`), Vitest.

## Global Constraints

- Node ≥ 22, ESM/NodeNext, relative imports use `.js`. TypeScript strict, no `any`, `noUncheckedIndexedAccess`. npm.
- Fully local: only network is Ollama at `config.ollamaUrl`. No API keys, no other hosts.
- IDs are generated with `crypto.randomUUID()` (Node global) in app code — allowed here (the `Date.now`/`Math.random` restriction is a workflow-script rule, not an app-code rule; use `new Date().toISOString()` for timestamps).
- SSE contract (existing, keep byte-identical): frames `event: <name>\ndata: <json>\n\n`; each `data` is JSON. Events: `sources` (array), `token` (JSON string delta), `title` (string, new), `done` (`{}`), `error` (`{message}`).
- assistant-ui 0.14 ships **primitives** (`ThreadPrimitive`, `MessagePrimitive`, `ComposerPrimitive`, `ThreadListPrimitive`, `ThreadListItemPrimitive`) + runtime (`useExternalStoreRuntime`, `AssistantRuntimeProvider`, `useExternalMessageConverter`, types `ThreadMessageLike`/`AppendMessage`). Styled `Thread`/`ThreadList` are composed by us from primitives + Tailwind. CSS import: `@assistant-ui/styles/index.css`.
- `vite.config.ts` keeps `test: { root: __dirname }` (v1 fix so Vitest finds `tests/**`).
- No AI attribution in commits. Conventional-commit messages.
- `POST /api/ask` and `src/web/screens/Ask.tsx` are REMOVED as part of this work (Chat replaces Ask).

## File Structure

```
src/db/
  schema.ts            ← MODIFY: add conversations + messages tables
  conversations.ts     ← NEW: thread/message DB layer (pure, testable)
src/server/
  query-rewrite.ts     ← NEW: rewriteQuery() + generateTitle() (short LLM helpers)
  ask.ts               ← MODIFY: buildAskPrompt() takes optional history; export a reusable streamAnswer()
  conversations.ts     ← NEW: route handlers + multi-turn orchestration
  routes.ts            ← MODIFY: mount conversation routes; drop /api/ask
src/web/
  api.ts               ← MODIFY: generalize SSE reader to any URL+method; add conversation fetch fns; drop askStream
  chat/
    threadContext.ts   ← NEW: currentThreadId context + provider
    useStudyRuntime.ts ← NEW: useExternalStoreRuntime wiring + streaming onNew
    threadListAdapter.ts ← NEW: ExternalStoreThreadListAdapter
    Thread.tsx         ← NEW: styled thread view from primitives (+ citations footer)
    ThreadList.tsx     ← NEW: styled sidebar from primitives
    Chat.tsx           ← NEW: composes runtime provider + Thread + ThreadList
  screens/Ask.tsx      ← DELETE
  main.tsx             ← MODIFY: tabs Chat · Reading Path · Library
  index.css            ← NEW: Tailwind entry + assistant-ui styles
vite.config.ts         ← MODIFY: add @tailwindcss/vite plugin
tsconfig.json          ← (unchanged; already has DOM libs + jsx)
tests/
  conversations-db.test.ts   ← NEW
  query-rewrite.test.ts      ← NEW
  ask-history.test.ts        ← NEW (buildAskPrompt with history)
  conversation-routes.test.ts ← NEW
```

---

## Task 1: Schema — conversations + messages tables

**Files:**
- Modify: `src/db/schema.ts`
- Test: `tests/conversations-db.test.ts` (schema portion)

**Interfaces:**
- Produces: two new tables created by `openDb()`; no signature change to `openDb`.

- [ ] **Step 1: Write the failing test `tests/conversations-db.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { openDb } from "../src/db/schema.js";

describe("conversations schema", () => {
  it("creates conversations and messages tables with cascade", () => {
    const db = openDb(":memory:", 4);
    db.prepare(
      "INSERT INTO conversations(id, title, created_at, updated_at, archived) VALUES (?,?,?,?,0)"
    ).run("c1", "Fencing tokens", "2026-07-12T00:00:00Z", "2026-07-12T00:00:00Z");
    db.prepare(
      "INSERT INTO messages(id, conversation_id, role, content, citations, created_at) VALUES (?,?,?,?,?,?)"
    ).run("m1", "c1", "user", "What is a fencing token?", null, "2026-07-12T00:00:01Z");
    db.prepare("DELETE FROM conversations WHERE id = ?").run("c1");
    const remaining = db.prepare("SELECT COUNT(*) c FROM messages").get() as { c: number };
    expect(remaining.c).toBe(0); // cascade removed the message
    db.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/conversations-db.test.ts`
Expected: FAIL — `no such table: conversations`.

- [ ] **Step 3: Add the tables to `openDb` in `src/db/schema.ts`**

Add this block to the `db.exec(...)` that creates the base tables (after the `chunks` table, before the virtual-table `exec` calls):

```sql
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      citations TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
```

Note: `openDb` must already `PRAGMA foreign_keys = ON` for the cascade to fire. Check `schema.ts`; if the pragma is absent, add `db.pragma("foreign_keys = ON");` right after `new Database(path)` (before the `exec`). The v1 schema relied on cascade for sections/chunks, so this pragma is likely already set — verify and only add if missing.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/conversations-db.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/schema.ts tests/conversations-db.test.ts
git commit -m "feat: add conversations and messages tables"
```

---

## Task 2: Conversations DB layer

**Files:**
- Create: `src/db/conversations.ts`
- Test: `tests/conversations-db.test.ts` (extend)

**Interfaces:**
- Produces:
  - `type Role = "user" | "assistant"`
  - `type Citation = { n: number; book: string; section: string; pages: string }` (same shape as `src/server/ask.ts`)
  - `type Message = { id: string; role: Role; content: string; citations: Citation[] | null; createdAt: string }`
  - `type ConversationSummary = { id: string; title: string | null; updatedAt: string; archived: boolean }`
  - `createConversation(db): string` — inserts empty thread, returns new id.
  - `listConversations(db, includeArchived?: boolean): ConversationSummary[]` — newest `updatedAt` first.
  - `getConversation(db, id): { id: string; title: string | null; messages: Message[] } | null`
  - `appendMessage(db, convId, role, content, citations): string` — inserts message, bumps `conversations.updated_at`, returns message id.
  - `setTitle(db, id, title): void`
  - `renameConversation(db, id, title): void` / `setArchived(db, id, archived): void` / `deleteConversation(db, id): void`
- Consumes: `openDb` schema from Task 1.

- [ ] **Step 1: Write the failing tests (extend `tests/conversations-db.test.ts`)**

```ts
import { openDb } from "../src/db/schema.js";
import {
  createConversation, listConversations, getConversation,
  appendMessage, setTitle, renameConversation, setArchived, deleteConversation,
} from "../src/db/conversations.js";

describe("conversations db layer", () => {
  it("creates, appends, and reads back a thread with messages", () => {
    const db = openDb(":memory:", 4);
    const id = createConversation(db);
    appendMessage(db, id, "user", "What is a fencing token?", null);
    appendMessage(db, id, "assistant", "A monotonically increasing number.", [
      { n: 1, book: "DDIA", section: "Ch 8", pages: "pp. 300–305" },
    ]);
    const conv = getConversation(db, id)!;
    expect(conv.messages.length).toBe(2);
    expect(conv.messages[0]!.role).toBe("user");
    expect(conv.messages[1]!.citations![0]!.book).toBe("DDIA");
    db.close();
  });

  it("lists newest-updated first and respects archived filter", () => {
    const db = openDb(":memory:", 4);
    const a = createConversation(db);
    const b = createConversation(db);
    appendMessage(db, a, "user", "first", null); // bumps a's updated_at last → a newest
    setTitle(db, a, "A");
    setArchived(db, b, true);
    const active = listConversations(db);
    expect(active.map((c) => c.id)).toEqual([a]); // b archived, excluded
    const all = listConversations(db, true);
    expect(all.length).toBe(2);
    db.close();
  });

  it("renames, archives, and deletes", () => {
    const db = openDb(":memory:", 4);
    const id = createConversation(db);
    renameConversation(db, id, "Renamed");
    expect(getConversation(db, id)!.title).toBe("Renamed");
    deleteConversation(db, id);
    expect(getConversation(db, id)).toBeNull();
    db.close();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/conversations-db.test.ts`
Expected: FAIL — cannot resolve `../src/db/conversations.js`.

- [ ] **Step 3: Implement `src/db/conversations.ts`**

```ts
import crypto from "node:crypto";
import type Database from "better-sqlite3";

export type Role = "user" | "assistant";
export interface Citation { n: number; book: string; section: string; pages: string }
export interface Message {
  id: string;
  role: Role;
  content: string;
  citations: Citation[] | null;
  createdAt: string;
}
export interface ConversationSummary {
  id: string;
  title: string | null;
  updatedAt: string;
  archived: boolean;
}

function now(): string {
  return new Date().toISOString();
}

export function createConversation(db: Database.Database): string {
  const id = crypto.randomUUID();
  const ts = now();
  db.prepare(
    "INSERT INTO conversations(id, title, created_at, updated_at, archived) VALUES (?,?,?,?,0)"
  ).run(id, null, ts, ts);
  return id;
}

export function listConversations(
  db: Database.Database,
  includeArchived = false
): ConversationSummary[] {
  const rows = db
    .prepare(
      `SELECT id, title, updated_at AS updatedAt, archived
       FROM conversations
       ${includeArchived ? "" : "WHERE archived = 0"}
       ORDER BY updated_at DESC`
    )
    .all() as { id: string; title: string | null; updatedAt: string; archived: number }[];
  return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updatedAt, archived: r.archived === 1 }));
}

export function getConversation(
  db: Database.Database,
  id: string
): { id: string; title: string | null; messages: Message[] } | null {
  const conv = db.prepare("SELECT id, title FROM conversations WHERE id = ?").get(id) as
    | { id: string; title: string | null }
    | undefined;
  if (!conv) return null;
  const rows = db
    .prepare(
      "SELECT id, role, content, citations, created_at AS createdAt FROM messages WHERE conversation_id = ? ORDER BY created_at, id"
    )
    .all(id) as { id: string; role: Role; content: string; citations: string | null; createdAt: string }[];
  const messages: Message[] = rows.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    citations: r.citations ? (JSON.parse(r.citations) as Citation[]) : null,
    createdAt: r.createdAt,
  }));
  return { id: conv.id, title: conv.title, messages };
}

export function appendMessage(
  db: Database.Database,
  convId: string,
  role: Role,
  content: string,
  citations: Citation[] | null
): string {
  const id = crypto.randomUUID();
  const ts = now();
  const tx = db.transaction(() => {
    db.prepare(
      "INSERT INTO messages(id, conversation_id, role, content, citations, created_at) VALUES (?,?,?,?,?,?)"
    ).run(id, convId, role, content, citations ? JSON.stringify(citations) : null, ts);
    db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(ts, convId);
  });
  tx();
  return id;
}

export function setTitle(db: Database.Database, id: string, title: string): void {
  db.prepare("UPDATE conversations SET title = ? WHERE id = ?").run(title, id);
}
export function renameConversation(db: Database.Database, id: string, title: string): void {
  setTitle(db, id, title);
}
export function setArchived(db: Database.Database, id: string, archived: boolean): void {
  db.prepare("UPDATE conversations SET archived = ? WHERE id = ?").run(archived ? 1 : 0, id);
}
export function deleteConversation(db: Database.Database, id: string): void {
  db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/conversations-db.test.ts`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add src/db/conversations.ts tests/conversations-db.test.ts
git commit -m "feat: conversations db layer"
```

---

## Task 3: Query rewrite + title generation

**Files:**
- Create: `src/server/query-rewrite.ts`
- Test: `tests/query-rewrite.test.ts`

**Interfaces:**
- Consumes: `chatStream` from `../ollama/chat.js`, `Message` type from `../db/conversations.js`.
- Produces:
  - `rewriteQuery(history: {role: string; content: string}[], question: string): Promise<string>` — if `history` is empty, returns `question` verbatim WITHOUT an LLM call. Else asks the LLM to rewrite the follow-up into a standalone search query; on any failure/empty output, falls back to `question`.
  - `generateTitle(question: string, answer: string): Promise<string>` — 3–5 word title; on failure falls back to the question truncated to 60 chars.

- [ ] **Step 1: Write the failing test `tests/query-rewrite.test.ts`**

Mock `chatStream` so no Ollama is needed.

```ts
import { describe, it, expect, vi } from "vitest";

const chatMock = vi.fn();
vi.mock("../src/ollama/chat.js", () => ({
  chatStream: (...args: unknown[]) => chatMock(...args),
}));

import { rewriteQuery, generateTitle } from "../src/server/query-rewrite.js";

async function* gen(text: string) { yield text; }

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
      [{ role: "user", content: "What is a fencing token?" }, { role: "assistant", content: "A number." }],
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
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/query-rewrite.test.ts`
Expected: FAIL — cannot resolve `../src/server/query-rewrite.js`.

- [ ] **Step 3: Implement `src/server/query-rewrite.ts`**

```ts
import { chatStream, type ChatMessage } from "../ollama/chat.js";

async function collect(messages: ChatMessage[]): Promise<string> {
  let out = "";
  for await (const d of chatStream(messages)) out += d;
  return out.trim();
}

export async function rewriteQuery(
  history: { role: string; content: string }[],
  question: string
): Promise<string> {
  if (history.length === 0) return question;
  const convo = history
    .map((m) => `${m.role === "user" ? "Student" : "Tutor"}: ${m.content}`)
    .join("\n");
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "Rewrite the student's latest question into a single standalone search query for a textbook index. " +
        "Resolve pronouns and references using the conversation. Output ONLY the query text, no quotes, no preamble.",
    },
    { role: "user", content: `Conversation:\n${convo}\n\nLatest question: ${question}\n\nStandalone query:` },
  ];
  try {
    const out = await collect(messages);
    return out.length > 0 ? out : question;
  } catch {
    return question;
  }
}

export async function generateTitle(question: string, answer: string): Promise<string> {
  const fallback = question.slice(0, 60);
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "Generate a 3-5 word title for this study conversation. Output ONLY the title, no quotes, no punctuation at the end.",
    },
    { role: "user", content: `Question: ${question}\nAnswer: ${answer.slice(0, 400)}\n\nTitle:` },
  ];
  try {
    const out = await collect(messages);
    const clean = out.replace(/^["']|["']$/g, "").slice(0, 60).trim();
    return clean.length > 0 ? clean : fallback;
  } catch {
    return fallback;
  }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/query-rewrite.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/query-rewrite.ts tests/query-rewrite.test.ts
git commit -m "feat: context-aware query rewrite and title generation"
```

---

## Task 4: Extend buildAskPrompt with history; export streamAnswer

**Files:**
- Modify: `src/server/ask.ts`
- Test: `tests/ask-history.test.ts`

**Interfaces:**
- Consumes: existing `Hit`, `Citation`, `citationsFrom`, `isWeakRetrieval`, `buildAskPrompt`, `chatStream`, `embedOne`, `retrieve`, `config`.
- Produces:
  - `buildAskPrompt(question, hits, history?)` — NEW optional 3rd param `history: {role:"user"|"assistant"; content:string}[]`. When present, the prior turns are inserted as alternating messages BETWEEN the system message and the final excerpts+question user message. Existing 2-arg callers keep working (history defaults to `[]`).
  - Keep `handleAsk`, `citationsFrom`, `isWeakRetrieval` exports unchanged in signature.

- [ ] **Step 1: Write the failing test `tests/ask-history.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { buildAskPrompt } from "../src/server/ask.js";
import type { Hit } from "../src/retrieval/search.js";

const hit = (o: Partial<Hit>): Hit => ({
  chunkId: 1, book: "DDIA", sectionTitle: "Ch 8", startPage: 300, endPage: 305,
  text: "fencing tokens", minDistance: 0.3, ...o,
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
    // last message carries the excerpts + the new question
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
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/ask-history.test.ts`
Expected: FAIL — history is inserted incorrectly / not at all (2-arg current impl ignores the array).

- [ ] **Step 3: Modify `buildAskPrompt` in `src/server/ask.ts`**

Replace the existing `buildAskPrompt` with this history-aware version (keep the rest of the file — `citationsFrom`, `isWeakRetrieval`, `handleAsk`, `pageLabel` — unchanged):

```ts
export function buildAskPrompt(
  question: string,
  hits: Hit[],
  history: { role: "user" | "assistant"; content: string }[] = []
): ChatMessage[] {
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
    ...history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: user },
  ];
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/ask-history.test.ts && npx vitest run tests/ask.test.ts`
Expected: both PASS (new history test + existing ask tests still green).

- [ ] **Step 5: Commit**

```bash
git add src/server/ask.ts tests/ask-history.test.ts
git commit -m "feat: history-aware buildAskPrompt for multi-turn"
```

---

## Task 5: Conversation orchestration + routes

**Files:**
- Create: `src/server/conversations.ts`
- Modify: `src/server/routes.ts`
- Test: `tests/conversation-routes.test.ts`

**Interfaces:**
- Consumes: `createConversation`/`listConversations`/`getConversation`/`appendMessage`/`setTitle`/`renameConversation`/`setArchived`/`deleteConversation` (Task 2), `rewriteQuery`/`generateTitle` (Task 3), `embedOne`, `retrieve`, `isWeakRetrieval`, `citationsFrom`, `buildAskPrompt`, `chatStream`, `config`.
- Produces:
  - `handlePostMessage(db, convId, question): Response` — SSE stream implementing the multi-turn flow.
  - `registerConversationRoutes(app, db)` — mounts the 6 endpoints onto the Hono app.
- Route contract:
  - `GET /api/conversations` → `{conversations: ConversationSummary[]}`
  - `POST /api/conversations` → `{id}`
  - `GET /api/conversations/:id` → the conversation, or 404
  - `POST /api/conversations/:id/messages` `{question}` → SSE; 404 if thread missing, 400 if blank/malformed
  - `PATCH /api/conversations/:id` `{title?, archived?}` → `{ok:true}`, 404 if missing
  - `DELETE /api/conversations/:id` → `{ok:true}`

- [ ] **Step 1: Write the failing test `tests/conversation-routes.test.ts`**

Mock embed + chat so no Ollama/network is used; use an in-memory DB.

```ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../src/ollama/embed.js", () => ({
  embedOne: vi.fn(async () => Array.from({ length: 4 }, () => 0.1)),
  embedBatch: vi.fn(async (t: string[]) => t.map(() => Array.from({ length: 4 }, () => 0.1))),
}));
async function* gen(s: string) { yield s; }
vi.mock("../src/ollama/chat.js", () => ({
  chatStream: vi.fn(() => gen("answer text")),
}));

import { openDb } from "../src/db/schema.js";
import { createApp } from "../src/server/routes.js";

describe("conversation routes", () => {
  it("creates, lists, and fetches a conversation", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const created = await (await app.request("/api/conversations", { method: "POST" })).json() as { id: string };
    expect(created.id).toBeTruthy();
    const list = await (await app.request("/api/conversations")).json() as { conversations: unknown[] };
    expect(list.conversations.length).toBe(1);
    const got = await app.request(`/api/conversations/${created.id}`);
    expect(got.status).toBe(200);
  });

  it("404s an unknown conversation", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    expect((await app.request("/api/conversations/nope")).status).toBe(404);
  });

  it("400s a blank question on post message", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const { id } = await (await app.request("/api/conversations", { method: "POST" })).json() as { id: string };
    const res = await app.request(`/api/conversations/${id}/messages`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "  " }),
    });
    expect(res.status).toBe(400);
  });

  it("renames and deletes", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const { id } = await (await app.request("/api/conversations", { method: "POST" })).json() as { id: string };
    const patch = await app.request(`/api/conversations/${id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "T" }),
    });
    expect(patch.status).toBe(200);
    const del = await app.request(`/api/conversations/${id}`, { method: "DELETE" });
    expect(del.status).toBe(200);
    expect((await app.request(`/api/conversations/${id}`)).status).toBe(404);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/conversation-routes.test.ts`
Expected: FAIL — routes not mounted / module missing.

- [ ] **Step 3: Implement `src/server/conversations.ts`**

```ts
import type { Hono } from "hono";
import type Database from "better-sqlite3";
import {
  createConversation, listConversations, getConversation, appendMessage,
  setTitle, renameConversation, setArchived, deleteConversation,
} from "../db/conversations.js";
import { embedOne } from "../ollama/embed.js";
import { chatStream } from "../ollama/chat.js";
import { retrieve } from "../retrieval/search.js";
import { citationsFrom, isWeakRetrieval, buildAskPrompt } from "./ask.js";
import { rewriteQuery, generateTitle } from "./query-rewrite.js";
import { config } from "../config.js";

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function handlePostMessage(db: Database.Database, convId: string, question: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      const emit = (e: string, d: unknown) => controller.enqueue(enc.encode(sse(e, d)));
      try {
        const conv = getConversation(db, convId);
        if (!conv) { emit("error", { message: "conversation not found" }); controller.close(); return; }

        const priorMessages = conv.messages.map((m) => ({ role: m.role, content: m.content }));
        const isFirstTurn = conv.messages.length === 0;

        // 1. context-aware rewrite (skips LLM when no history)
        const searchQuery = await rewriteQuery(priorMessages, question);
        // 2. retrieve
        const qvec = await embedOne(searchQuery);
        const hits = retrieve(db, qvec, searchQuery, config.topKVector);

        // persist the user message up front
        appendMessage(db, convId, "user", question, null);

        // 3. weak guard
        if (hits.length === 0 || isWeakRetrieval(hits, config.weakDistanceThreshold)) {
          const msg = "Your books don't seem to cover this topic well. Try rephrasing, or add a book that covers it.";
          emit("sources", []);
          emit("token", msg);
          appendMessage(db, convId, "assistant", msg, null);
          if (isFirstTurn) {
            const title = await generateTitle(question, msg);
            setTitle(db, convId, title);
            emit("title", title);
          }
          emit("done", {});
          controller.close();
          return;
        }

        // 4. answer
        const citations = citationsFrom(hits);
        emit("sources", citations);
        const history = priorMessages.filter((m) => m.role === "user" || m.role === "assistant") as
          { role: "user" | "assistant"; content: string }[];
        let answer = "";
        for await (const delta of chatStream(buildAskPrompt(question, hits, history))) {
          answer += delta;
          emit("token", delta);
        }
        appendMessage(db, convId, "assistant", answer, citations);

        // 5. first-turn title
        if (isFirstTurn) {
          const title = await generateTitle(question, answer);
          setTitle(db, convId, title);
          emit("title", title);
        }
        emit("done", {});
        controller.close();
      } catch (e) {
        emit("error", { message: (e as Error).message });
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" },
  });
}

// helper: parse a JSON body, null on failure (mirrors routes.ts readJson)
async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
  try { return (await c.req.json()) as Record<string, unknown>; } catch { return null; }
}

export function registerConversationRoutes(app: Hono, db: Database.Database): void {
  app.get("/api/conversations", (c) => {
    const includeArchived = c.req.query("archived") === "1";
    return c.json({ conversations: listConversations(db, includeArchived) });
  });

  app.post("/api/conversations", (c) => c.json({ id: createConversation(db) }));

  app.get("/api/conversations/:id", (c) => {
    const conv = getConversation(db, c.req.param("id"));
    if (!conv) return c.json({ error: "not found" }, 404);
    return c.json(conv);
  });

  app.post("/api/conversations/:id/messages", async (c) => {
    const id = c.req.param("id");
    if (!getConversation(db, id)) return c.json({ error: "not found" }, 404);
    const body = await readJson(c);
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    if (!question) return c.json({ error: "question required" }, 400);
    return handlePostMessage(db, id, question);
  });

  app.patch("/api/conversations/:id", async (c) => {
    const id = c.req.param("id");
    if (!getConversation(db, id)) return c.json({ error: "not found" }, 404);
    const body = await readJson(c);
    if (!body) return c.json({ error: "invalid JSON body" }, 400);
    if (typeof body.title === "string") renameConversation(db, id, body.title);
    if (typeof body.archived === "boolean") setArchived(db, id, body.archived);
    return c.json({ ok: true });
  });

  app.delete("/api/conversations/:id", (c) => {
    deleteConversation(db, c.req.param("id"));
    return c.json({ ok: true });
  });
}
```

- [ ] **Step 4: Mount routes and drop `/api/ask` in `src/server/routes.ts`**

- Add import at top: `import { registerConversationRoutes } from "./conversations.js";`
- Inside `createApp`, after the other routes are registered (before `return app;`), add: `registerConversationRoutes(app, db);`
- DELETE the entire `app.post("/api/ask", ...)` handler block.
- If `handleAsk` is now unused in routes.ts, remove its import. (Keep `handleAsk` exported from ask.ts if any test still references it; the ask.test.ts covers pure functions, not handleAsk, so removing the `/api/ask` route is safe.)

- [ ] **Step 5: Run to verify it passes**

Run: `npx vitest run tests/conversation-routes.test.ts`
Expected: PASS (all 4 cases).

- [ ] **Step 6: Full suite + typecheck**

Run: `npm test && npm run typecheck`
Expected: all green. Note: if a stale `tests/routes.test.ts` case asserts `/api/ask`, update it to remove that assertion (the route is gone). Do not delete unrelated assertions.

- [ ] **Step 7: Commit**

```bash
git add src/server/conversations.ts src/server/routes.ts tests/conversation-routes.test.ts
git commit -m "feat: conversation routes and multi-turn orchestration"
```

---

## Task 6: Web API client — generalize SSE, add conversation fns

**Files:**
- Modify: `src/web/api.ts`
- Test: none automated (browser I/O); gate on typecheck + build.

**Interfaces:**
- Produces:
  - Keep `Citation`, `PathItem`, `BookInfo`, `Health` (extend Health already has genModelName/embedModelName from v1).
  - `type ConvSummary = { id: string; title: string | null; updatedAt: string; archived: boolean }`
  - `type ConvMessage = { id: string; role: "user"|"assistant"; content: string; citations: Citation[] | null }`
  - `streamMessage(convId, question, { onSources, onToken, onTitle }): Promise<void>` — POSTs to `/api/conversations/:id/messages`, parses the SSE (`sources`/`token`/`title`/`done`/`error`) via the generalized reader.
  - `listConversations(): Promise<{conversations: ConvSummary[]}>`, `createConversation(): Promise<{id:string}>`, `getConversation(id): Promise<{id:string; title:string|null; messages: ConvMessage[]}>`, `patchConversation(id, body): Promise<void>`, `deleteConversation(id): Promise<void>`.
  - Keep `getPath`, `getLibrary`, `getHealth`. REMOVE `askStream` (its consumer Ask.tsx is deleted).
- Consumes: nothing new.

- [ ] **Step 1: Refactor the SSE reader into a reusable function and add conversation fns**

Replace the `askStream` function with a generic reader and the conversation client. The SSE frame-parsing logic is identical to v1's — extracted so both message streaming reuses it.

```ts
export interface Citation { n: number; book: string; section: string; pages: string }
export interface ConvSummary { id: string; title: string | null; updatedAt: string; archived: boolean }
export interface ConvMessage { id: string; role: "user" | "assistant"; content: string; citations: Citation[] | null }

interface StreamHandlers {
  onSources?: (c: Citation[]) => void;
  onToken?: (t: string) => void;
  onTitle?: (t: string) => void;
}

async function readSse(res: Response, h: StreamHandlers): Promise<void> {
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
      if (ev === "sources") h.onSources?.(data as Citation[]);
      else if (ev === "token") h.onToken?.(data as string);
      else if (ev === "title") h.onTitle?.(data as string);
      else if (ev === "error") throw new Error((data as { message: string }).message);
    }
  }
}

export async function streamMessage(convId: string, question: string, h: StreamHandlers): Promise<void> {
  const res = await fetch(`/api/conversations/${convId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
  await readSse(res, h);
}

export async function listConversations(): Promise<{ conversations: ConvSummary[] }> {
  return (await fetch("/api/conversations")).json();
}
export async function createConversation(): Promise<{ id: string }> {
  return (await fetch("/api/conversations", { method: "POST" })).json();
}
export async function getConversation(id: string): Promise<{ id: string; title: string | null; messages: ConvMessage[] }> {
  const res = await fetch(`/api/conversations/${id}`);
  if (!res.ok) throw new Error("conversation not found");
  return res.json();
}
export async function patchConversation(id: string, body: { title?: string; archived?: boolean }): Promise<void> {
  await fetch(`/api/conversations/${id}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}
export async function deleteConversation(id: string): Promise<void> {
  await fetch(`/api/conversations/${id}`, { method: "DELETE" });
}
```

Keep the existing `getPath`, `getLibrary`, `getHealth`, and their types. Delete the old `askStream` export.

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: FAILS where `Ask.tsx` still imports `askStream` — that's fixed in Task 8 when Ask.tsx is deleted. To keep this task independently green, this task and Task 8 are ordered so Task 6's typecheck is re-verified at the end of Task 8. For now, confirm `api.ts` itself has no type errors by checking the file compiles in isolation is not possible with the shared tsconfig, so proceed and let Task 8 restore a clean typecheck. (Do NOT delete Ask.tsx here — that's Task 8.)

Note to implementer: because api.ts and Ask.tsx are coupled through `askStream`, commit this task together with Task 8's deletion if you prefer a green tree at every commit. The plan keeps them separate for review clarity, but you MAY merge Task 6 and Task 8 into one commit if you run them back-to-back.

- [ ] **Step 3: Commit**

```bash
git add src/web/api.ts
git commit -m "feat: conversation API client and generalized SSE reader"
```

---

## Task 7: Tailwind + assistant-ui build setup

**Files:**
- Modify: `vite.config.ts`, `package.json`
- Create: `src/web/index.css`
- Modify: `src/web/index.html` (link the css), `src/web/main.tsx` (import css)
- Test: `npm run build:web` succeeds.

**Interfaces:**
- Produces: Tailwind v4 + assistant-ui styles available to the web build.

- [ ] **Step 1: Install deps**

Run:
```bash
npm i @assistant-ui/react@^0.14 @assistant-ui/styles@^0.3
npm i -D tailwindcss@^4 @tailwindcss/vite@^4
```
Expected: installs cleanly (verified: assistant-ui 0.14 has no React 19 peer conflict).

- [ ] **Step 2: Add the Tailwind plugin to `vite.config.ts`**

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: "src/web",
  plugins: [react(), tailwindcss()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: { port: 5173, proxy: { "/api": "http://localhost:8787" } },
  test: { root: __dirname },
});
```

- [ ] **Step 3: Create `src/web/index.css`**

```css
@import "tailwindcss";
@import "@assistant-ui/styles/index.css";
```

- [ ] **Step 4: Import the css in `src/web/main.tsx`**

Add at the very top of `main.tsx`: `import "./index.css";`

- [ ] **Step 5: Build to verify**

Run: `npm run build:web`
Expected: builds successfully; `dist/web/index.html` and a css asset produced. If `@import "@assistant-ui/styles/index.css"` fails to resolve, use the explicit path `@import "@assistant-ui/styles/dist/styles/index.css";` (the package exports `./*` → `./dist/styles/*`).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json vite.config.ts src/web/index.css src/web/main.tsx
git commit -m "chore: add tailwind v4 and assistant-ui to web build"
```

---

## Task 8: assistant-ui runtime + thread list + chat screen

**Files:**
- Create: `src/web/chat/threadContext.ts`, `src/web/chat/useStudyRuntime.ts`, `src/web/chat/threadListAdapter.ts`, `src/web/chat/Thread.tsx`, `src/web/chat/ThreadList.tsx`, `src/web/chat/Chat.tsx`
- Delete: `src/web/screens/Ask.tsx`
- Modify: `src/web/main.tsx`
- Test: manual (browser) — Task 9 smoke.

**Interfaces:**
- Consumes: `streamMessage`, `listConversations`, `createConversation`, `getConversation`, `patchConversation`, `deleteConversation`, `ConvMessage`, `ConvSummary`, `Citation` (Task 6); assistant-ui `useExternalStoreRuntime`, `AssistantRuntimeProvider`, `ThreadPrimitive`, `MessagePrimitive`, `ComposerPrimitive`, `ThreadListPrimitive`, `ThreadListItemPrimitive`, `ThreadMessageLike`, `AppendMessage`.
- Produces: `<Chat />` — the full chat screen mounted by `main.tsx`.

- [ ] **Step 1: `src/web/chat/threadContext.ts` — current thread id + data**

Centralizes thread state (assistant-ui's sync requirement). Holds the message array, the thread list, current id, and a `busy` flag.

```tsx
import { createContext, useContext } from "react";
import type { ConvMessage, ConvSummary } from "../api.js";

export interface ThreadState {
  currentId: string | null;
  messages: ConvMessage[];
  isRunning: boolean;
  threads: ConvSummary[];
  switchTo: (id: string) => Promise<void>;
  createNew: () => Promise<void>;
  sendMessage: (question: string) => Promise<void>;
  rename: (id: string, title: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  archive: (id: string, archived: boolean) => Promise<void>;
}

export const ThreadCtx = createContext<ThreadState | null>(null);
export function useThreadState(): ThreadState {
  const v = useContext(ThreadCtx);
  if (!v) throw new Error("useThreadState outside provider");
  return v;
}
```

- [ ] **Step 2: `src/web/chat/useStudyRuntime.ts` — the store + streaming**

This hook owns the state and returns both the assistant-ui runtime and the `ThreadState` for the sidebar. Streaming mutates the pending assistant message in place; citations land in message `metadata`.

```tsx
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useExternalStoreRuntime, type ThreadMessageLike, type AppendMessage,
} from "@assistant-ui/react";
import {
  streamMessage, listConversations, createConversation, getConversation,
  patchConversation, deleteConversation, type ConvMessage, type ConvSummary, type Citation,
} from "../api.js";
import type { ThreadState } from "./threadContext.js";

function convert(m: ConvMessage): ThreadMessageLike {
  return {
    role: m.role,
    content: [{ type: "text", text: m.content }],
    id: m.id,
    metadata: { custom: { citations: m.citations ?? [] } },
  };
}

export function useStudyRuntime(): { runtime: ReturnType<typeof useExternalStoreRuntime>; state: ThreadState } {
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConvMessage[]>([]);
  const [threads, setThreads] = useState<ConvSummary[]>([]);
  const [isRunning, setIsRunning] = useState(false);

  const refreshThreads = useCallback(async () => {
    const { conversations } = await listConversations();
    setThreads(conversations);
  }, []);

  useEffect(() => { void refreshThreads(); }, [refreshThreads]);

  const switchTo = useCallback(async (id: string) => {
    const conv = await getConversation(id);
    setCurrentId(id);
    setMessages(conv.messages);
  }, []);

  const createNew = useCallback(async () => {
    const { id } = await createConversation();
    setCurrentId(id);
    setMessages([]);
    await refreshThreads();
  }, [refreshThreads]);

  const sendMessage = useCallback(async (question: string) => {
    let convId = currentId;
    if (!convId) { const { id } = await createConversation(); convId = id; setCurrentId(id); }
    // optimistic user message
    const userMsg: ConvMessage = { id: `local-${Date.now()}`, role: "user", content: question, citations: null };
    setMessages((prev) => [...prev, userMsg]);
    // pending assistant message
    const aId = `local-a-${Date.now()}`;
    setMessages((prev) => [...prev, { id: aId, role: "assistant", content: "", citations: null }]);
    setIsRunning(true);
    let pendingCitations: Citation[] | null = null;
    try {
      await streamMessage(convId, question, {
        onSources: (c) => { pendingCitations = c; setMessages((prev) => prev.map((m) => m.id === aId ? { ...m, citations: c } : m)); },
        onToken: (t) => setMessages((prev) => prev.map((m) => m.id === aId ? { ...m, content: m.content + t } : m)),
        onTitle: () => { void refreshThreads(); },
      });
    } catch (e) {
      setMessages((prev) => prev.map((m) => m.id === aId ? { ...m, content: `Error: ${(e as Error).message}` } : m));
    } finally {
      setIsRunning(false);
      void refreshThreads();
      void pendingCitations; // citations already applied via onSources
    }
  }, [currentId, refreshThreads]);

  const rename = useCallback(async (id: string, title: string) => { await patchConversation(id, { title }); await refreshThreads(); }, [refreshThreads]);
  const remove = useCallback(async (id: string) => {
    await deleteConversation(id);
    if (id === currentId) { setCurrentId(null); setMessages([]); }
    await refreshThreads();
  }, [currentId, refreshThreads]);
  const archive = useCallback(async (id: string, archived: boolean) => { await patchConversation(id, { archived }); await refreshThreads(); }, [refreshThreads]);

  const onNew = useCallback(async (message: AppendMessage) => {
    const part = message.content[0];
    if (!part || part.type !== "text") throw new Error("Only text messages are supported");
    await sendMessage(part.text);
  }, [sendMessage]);

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    convertMessage: convert,
    onNew,
  });

  const state: ThreadState = useMemo(() => ({
    currentId, messages, isRunning, threads, switchTo, createNew, sendMessage, rename, remove, archive,
  }), [currentId, messages, isRunning, threads, switchTo, createNew, sendMessage, rename, remove, archive]);

  return { runtime, state };
}
```

- [ ] **Step 3: `src/web/chat/ThreadList.tsx` — sidebar from state**

A plain sidebar driven by `ThreadState` (simpler and more robust than wiring `ExternalStoreThreadListAdapter` for v1; the adapter can be adopted later). Tailwind-styled.

```tsx
import { useThreadState } from "./threadContext.js";

export function ThreadList() {
  const s = useThreadState();
  return (
    <div className="w-64 shrink-0 border-r border-gray-200 flex flex-col">
      <button
        onClick={() => void s.createNew()}
        className="m-2 rounded bg-blue-600 px-3 py-2 text-sm text-white hover:bg-blue-700"
      >
        + New chat
      </button>
      <ul className="flex-1 overflow-y-auto">
        {s.threads.map((t) => (
          <li key={t.id}>
            <button
              onClick={() => void s.switchTo(t.id)}
              className={`block w-full truncate px-3 py-2 text-left text-sm hover:bg-gray-100 ${t.id === s.currentId ? "bg-gray-100 font-medium" : ""}`}
              title={t.title ?? "New chat"}
            >
              {t.title ?? "New chat"}
            </button>
          </li>
        ))}
        {s.threads.length === 0 && <li className="px-3 py-2 text-sm text-gray-400">No chats yet</li>}
      </ul>
    </div>
  );
}
```

- [ ] **Step 4: `src/web/chat/Thread.tsx` — message view from primitives**

Composes assistant-ui primitives; renders the citations footer from message metadata.

```tsx
import { ThreadPrimitive, MessagePrimitive, ComposerPrimitive, useMessage } from "@assistant-ui/react";
import type { Citation } from "../api.js";

function Citations() {
  const citations = useMessage((m) => (m.metadata?.custom as { citations?: Citation[] } | undefined)?.citations ?? []);
  if (citations.length === 0) return null;
  return (
    <ol className="mt-2 border-t border-gray-100 pt-2 text-xs text-gray-500">
      {citations.map((c) => (
        <li key={c.n}>[{c.n}] {c.book} · {c.section} · {c.pages}</li>
      ))}
    </ol>
  );
}

export function Thread() {
  return (
    <ThreadPrimitive.Root className="flex h-full flex-col">
      <ThreadPrimitive.Viewport className="flex-1 overflow-y-auto p-4 space-y-4">
        <ThreadPrimitive.Messages
          components={{
            UserMessage: () => (
              <MessagePrimitive.Root className="ml-auto max-w-[80%] rounded bg-blue-600 px-3 py-2 text-white">
                <MessagePrimitive.Content />
              </MessagePrimitive.Root>
            ),
            AssistantMessage: () => (
              <MessagePrimitive.Root className="mr-auto max-w-[80%] rounded bg-gray-100 px-3 py-2">
                <MessagePrimitive.Content />
                <Citations />
              </MessagePrimitive.Root>
            ),
          }}
        />
      </ThreadPrimitive.Viewport>
      <ComposerPrimitive.Root className="flex gap-2 border-t border-gray-200 p-3">
        <ComposerPrimitive.Input
          className="flex-1 rounded border border-gray-300 px-3 py-2 text-sm"
          placeholder="Ask a question grounded in your books…"
        />
        <ComposerPrimitive.Send className="rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700">
          Send
        </ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </ThreadPrimitive.Root>
  );
}
```

Note: `useMessage` is the assistant-ui hook to read the current message in a component slot. If the installed version names it differently (e.g. `useMessage` vs `MessagePrimitive.useMessage`), check `node_modules/@assistant-ui/react/dist/*.d.ts` for the exact export and use that; the metadata path (`m.metadata?.custom`) matches what `convertMessage` set.

- [ ] **Step 5: `src/web/chat/Chat.tsx` — compose provider + panes**

```tsx
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { ThreadCtx } from "./threadContext.js";
import { useStudyRuntime } from "./useStudyRuntime.js";
import { ThreadList } from "./ThreadList.js";
import { Thread } from "./Thread.js";

export function Chat() {
  const { runtime, state } = useStudyRuntime();
  return (
    <ThreadCtx.Provider value={state}>
      <AssistantRuntimeProvider runtime={runtime}>
        <div className="flex h-[70vh] rounded border border-gray-200">
          <ThreadList />
          <div className="flex-1"><Thread /></div>
        </div>
      </AssistantRuntimeProvider>
    </ThreadCtx.Provider>
  );
}
```

- [ ] **Step 6: Delete `src/web/screens/Ask.tsx` and update `src/web/main.tsx`**

- `git rm src/web/screens/Ask.tsx`
- In `main.tsx`: remove the `Ask` import; add `import { Chat } from "./chat/Chat.js";`; change the tab type/labels so the tabs are `chat | path | library`; the first tab renders `<Chat />` and is labeled "Chat".

- [ ] **Step 7: Typecheck + build**

Run: `npm run typecheck && npm run build:web`
Expected: clean typecheck (Task 6's `askStream` removal is now consistent since Ask.tsx is gone) and a successful build. Fix any assistant-ui import-name mismatches by checking the installed `.d.ts` (do not invent exports).

- [ ] **Step 8: Full suite**

Run: `npm test`
Expected: green (server/db tests unaffected by the UI).

- [ ] **Step 9: Commit**

```bash
git add src/web/chat src/web/main.tsx
git rm src/web/screens/Ask.tsx
git commit -m "feat: assistant-ui chat screen replacing Ask"
```

---

## Task 9: README update, end-to-end smoke, final gate

**Files:**
- Modify: `README.md`
- Test: full suite + manual e2e.

- [ ] **Step 1: Update `README.md`**

Update the "How it works" section: replace the "Ask" bullet with a "Chat" bullet describing threaded, multi-turn, persisted conversations with context-aware follow-up retrieval. Note the new deps (assistant-ui, Tailwind). Keep everything else.

```markdown
- **Chat:** ask a question and get a grounded answer, then keep asking follow-ups
  in the same thread — each follow-up is rewritten into a standalone query using
  the conversation, re-searches your books, and cites the relevant pages. Start a
  new chat for a new topic; threads are saved and listed in the sidebar.
```

- [ ] **Step 2: Full suite + typecheck + build**

Run: `npm test && npm run typecheck && npm run build:web`
Expected: all green; `dist/web/index.html` produced.

- [ ] **Step 3: Manual end-to-end smoke (requires Ollama + an indexed book)**

```bash
# with a real PDF already indexed (npm run index) and the web built:
npm run server &
# In the browser at http://localhost:8787 (Chat tab):
#  1. New chat → ask "What is a fencing token?" → answer streams, sources cite the right chapter
#  2. Follow up "why does that matter?" → answer stays on topic, re-retrieves (may cite same/nearby pages), NOT a refusal
#  3. New chat → ask a different-topic question → separate thread, its own title
#  4. Reload the page → both threads still listed in the sidebar (persisted)
#  5. Rename a thread; delete a thread → sidebar updates
#  6. Ask something off-book (e.g. "banana bread") → weak-signal refusal, thread still saved
```
Expected: multi-turn context works (follow-up is not treated as a cold question), threads persist across reload, titles are generated.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: document threaded chat in README"
```

---

## Self-Review Notes (completed during planning)

- **Spec coverage:** conversations/messages tables (Task 1) ✓; DB layer (Task 2) ✓; context-aware rewrite + LLM title (Task 3) ✓; history-aware prompt (Task 4) ✓; 6 endpoints + multi-turn orchestration + weak guard + persistence + first-turn title + `/api/ask` removal (Task 5) ✓; web API client + generalized SSE (Task 6) ✓; Tailwind + assistant-ui setup (Task 7) ✓; runtime + sidebar + chat screen + Ask deletion (Task 8) ✓; README + smoke (Task 9) ✓.
- **Deviation from spec (flag):** the spec described using `ExternalStoreThreadListAdapter` for the sidebar; the plan instead drives the sidebar from our own `ThreadState` context (Task 8, Step 3) and uses `useExternalStoreRuntime` only for the message thread. Reason: fewer moving parts and no `currentThreadId` dual-source-of-truth risk for v1; the adapter can be adopted later. Same UX (create/switch/rename/delete threads). Functionally equivalent; noted for the reviewer.
- **assistant-ui import names:** verified `useExternalStoreRuntime`, `AssistantRuntimeProvider`, `useExternalMessageConverter`, `ThreadMessageLike`, `AppendMessage`, and the `*Primitive` families exist in 0.14.26's type declarations. `useMessage` (Task 4 Thread) must be confirmed against the installed `.d.ts` during implementation — the plan instructs the implementer to check rather than assume.
- **Type consistency:** `Citation` shape (`{n, book, section, pages}`) is identical across `db/conversations.ts`, `server/ask.ts`, and `web/api.ts`. `ConvMessage`/`ConvSummary` names match between api.ts and the chat components.
- **Task 6/8 coupling:** api.ts drops `askStream` while Ask.tsx (its only consumer) is deleted in Task 8 — the plan calls this out and allows merging the two commits to keep the tree green.
