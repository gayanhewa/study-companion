# Conversation Threads + assistant-ui Chat — Design

**Date:** 2026-07-12
**Status:** Approved
**Builds on:** Study Companion v1 (`docs/superpowers/specs/2026-07-12-study-companion-design.md`)

## Purpose

Turn the stateless single-shot **Ask** flow into a **threaded chat**: ask a question, get a grounded answer, ask follow-ups in the same thread, and start a new thread for a different topic. Threads persist across sessions. The chat UI is built on **assistant-ui** for a polished streaming experience.

## Decisions (from brainstorming)

- **Follow-up handling:** every turn passes the **full prior thread** to the LLM AND runs a **fresh, context-aware book search**. A short follow-up ("why?") is rewritten into a standalone query using the thread before retrieval, so it still finds the right pages and can cite new chapters.
- **Persistence:** threads + messages stored in the existing `library.db` (new `conversations`/`messages` tables). Sidebar lists past threads.
- **Thread titles:** LLM-generated 3–5 word title after the first answer; renamable.
- **UI:** **assistant-ui** (`@assistant-ui/react`) via `ExternalStoreRuntime`, styled with **Tailwind** (added to the web build via `@tailwindcss/vite`). Chat **replaces** the Ask tab; the old single-shot Ask screen and `POST /api/ask` are removed. Reading Path and Library are unchanged.

## Data model (new tables in `library.db`)

- `conversations` — `id TEXT PRIMARY KEY`, `title TEXT`, `created_at TEXT`, `updated_at TEXT`, `archived INTEGER DEFAULT 0`.
- `messages` — `id TEXT PRIMARY KEY`, `conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE`, `role TEXT` (`user`|`assistant`), `content TEXT`, `citations TEXT` (JSON array; null for user messages), `created_at TEXT`. Indexed by `(conversation_id, created_at)`.

Plain tables — no vec0/FTS involvement, so the re-index orphan gotchas do not apply. IDs are UUIDs generated in app code (Node `crypto.randomUUID()`), avoiding `Date.now()` concerns.

## Multi-turn ask flow

`POST /api/conversations/:id/messages` with `{question}`:

1. Load prior messages for the thread from SQLite.
2. **Context-aware query rewrite:** if history is non-empty, a short LLM call (`query-rewrite.ts`) rewrites the follow-up into a standalone search query using the last few turns. First turn: skip, use the question verbatim.
3. **Fresh retrieval** with the (rewritten) query via the existing `retrieve()` — unchanged.
4. **Weak-signal guard** (existing `isWeakRetrieval`) — if weak, stream the fixed "not covered by your books" message and skip the LLM answer (no history needed for the refusal).
5. Build the answer prompt = system + full prior thread (as alternating user/assistant messages) + numbered new excerpts + new question, then stream via `chatStream`.
6. Persist the user message (before streaming) and the assistant message with its citations (after streaming completes).
7. Bump `conversations.updated_at`. On the **first** turn, generate a title (`query-rewrite.ts`'s title helper) and persist it; emit a `title` SSE event so the sidebar updates live.

The existing `handleAsk` orchestration is refactored so both the (removed) single-shot path's logic and this thread flow share the embed→retrieve→guard→stream core; `buildAskPrompt` is extended to accept prior history.

## API (Hono, all local)

- `GET /api/conversations` — sidebar list: `[{id, title, updatedAt, archived}]`, newest first.
- `POST /api/conversations` — create empty thread → `{id}`.
- `GET /api/conversations/:id` — `{id, title, messages: [{id, role, content, citations}]}` for hydrating a thread.
- `POST /api/conversations/:id/messages` — the multi-turn ask above; SSE (`sources` → `token`* → `title`? → `done`|`error`).
- `PATCH /api/conversations/:id` — `{title?, archived?}` rename/archive/unarchive.
- `DELETE /api/conversations/:id` — delete (cascades messages).

Unchanged: `/api/path`, `/api/library`, `/api/health`. **Removed:** `POST /api/ask`.

Error handling matches v1: malformed body → 400 (shared `readJson` helper), Ollama down → `error` SSE event, DB failure → 500 JSON.

## Server units (focused files)

- `src/db/conversations.ts` — thread/message DB layer (create, list, getWithMessages, appendMessage, setTitle, rename, setArchived, delete). Pure, unit-testable with an in-memory DB.
- `src/server/query-rewrite.ts` — `rewriteQuery(history, question)` and `generateTitle(question, answer)` — short local-LLM helpers with graceful fallbacks (rewrite falls back to the raw question, title falls back to the truncated first question).
- `src/server/conversations.ts` — route handlers + multi-turn orchestration, reusing `embedOne`/`retrieve`/`isWeakRetrieval`/`chatStream`/`buildAskPrompt`.
- `src/server/routes.ts` — register the new routes; drop `/api/ask`.

## Frontend (assistant-ui + Tailwind)

**Build setup:** add `@assistant-ui/react` and Tailwind (`@tailwindcss/vite` plugin) to the Vite web build. Tailwind scoped to `src/web`. Note the Vitest interaction from v1 (`test: { root: __dirname }` in `vite.config.ts`) stays.

**`src/web/chat/`:**
- `useStudyRuntime.ts` — `useExternalStoreRuntime` hook. React state owns the message array (hydrated from `GET /api/conversations/:id`). `onNew`: append user msg → append empty assistant msg → open SSE from `POST /api/conversations/:id/messages` (reusing the generalized SSE parser from `api.ts`) → on `sources` stash citations into the pending assistant message `metadata` → on `token` mutate assistant text in place → on `title` update the thread list → on `done` finalize; `isRunning` toggles the composer.
- `threadListAdapter.ts` — `ExternalStoreThreadListAdapter`: `threads`/`archivedThreads` from `GET /api/conversations`; `onSwitchToNewThread`→`POST`; `onSwitchToThread`→load; `onRename`/`onArchive`/`onUnarchive`/`onDelete`→`PATCH`/`DELETE`. `currentThreadId` centralized in one context per assistant-ui's sync rule.
- `convertMessage` maps `{role, content, citations}` → `ThreadMessageLike`; citations render as a footer (book · chapter · pages) under each assistant message.

**Screens:**
- `Chat.tsx` replaces `Ask.tsx`: assistant-ui `<Thread />` + `<ThreadList />` sidebar.
- `main.tsx` tabs become **Chat** · Reading Path · Library. `Ask.tsx` and the old SSE-in-Ask code are deleted.

Weak-signal refusal and per-answer citations behave exactly as v1.

## Testing

- Unit (Vitest): `conversations.ts` DB layer (create/list/append/getWithMessages/rename/archive/delete + cascade), `query-rewrite.ts` fallbacks (empty history → verbatim; LLM garbage → fallback title), and the extended `buildAskPrompt` (history rendered as alternating turns, excerpts numbered). Ollama mocked.
- The route layer's new endpoints tested via `app.request` with a mocked embed/LLM and in-memory DB (list, create, get-with-messages, 400 on bad body, 404 on missing thread).
- Manual end-to-end smoke (documented, run by the controller): create thread → ask → follow-up (verify it re-retrieves with rewritten query and cites correctly) → new thread for a different topic → reload page and confirm threads persist → rename/delete.

## Out of scope (future)

- Tutor dialogue and quiz/spaced-recall modes (still deferred from v1).
- Cross-thread search; message editing/branching (assistant-ui supports it, but not wired in v1 of this feature).
- The v1.1 follow-ups from `.superpowers/sdd/progress.md` (Ollama fetch timeouts, etc.) remain separate.
