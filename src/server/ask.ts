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
