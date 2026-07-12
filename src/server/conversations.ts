import type { Context, Hono } from "hono";
import type Database from "better-sqlite3";
import {
  createConversation,
  listConversations,
  getConversation,
  appendMessage,
  setTitle,
  renameConversation,
  setArchived,
  deleteConversation,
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

export function handlePostMessage(
  db: Database.Database,
  convId: string,
  question: string
): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      const emit = (e: string, d: unknown) => controller.enqueue(enc.encode(sse(e, d)));
      try {
        const conv = getConversation(db, convId);
        if (!conv) {
          emit("error", { message: "conversation not found" });
          controller.close();
          return;
        }

        const priorMessages = conv.messages.map((m) => ({ role: m.role, content: m.content }));
        const isFirstTurn = conv.messages.length === 0;

        // 1. context-aware rewrite (skips the LLM when there is no history)
        const searchQuery = await rewriteQuery(priorMessages, question);
        // 2. retrieve
        const qvec = await embedOne(searchQuery);
        const hits = retrieve(db, qvec, searchQuery, config.topKVector);

        // persist the user message up front
        appendMessage(db, convId, "user", question, null);

        // 3. weak-signal guard
        if (hits.length === 0 || isWeakRetrieval(hits, config.weakDistanceThreshold)) {
          const msg =
            "Your books don't seem to cover this topic well. Try rephrasing, or add a book that covers it.";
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
        const history = priorMessages as { role: "user" | "assistant"; content: string }[];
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
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}

async function readJson(c: Context): Promise<Record<string, unknown> | null> {
  try {
    return (await c.req.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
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
