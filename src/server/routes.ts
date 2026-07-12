import { Hono } from "hono";
import type { Context } from "hono";
import type Database from "better-sqlite3";
import { handleAsk } from "./ask.js";
import { handlePath } from "./path.js";
import { config } from "../config.js";

async function readJson(c: Context): Promise<Record<string, unknown> | null> {
  try {
    return (await c.req.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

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
    const body = await readJson(c);
    if (body === null) return c.json({ error: "invalid JSON body" }, 400);
    const question = body.question as string | undefined;
    if (!question?.trim()) return c.json({ error: "question required" }, 400);
    return handleAsk(db, question.trim());
  });

  app.post("/api/path", async (c) => {
    const body = await readJson(c);
    if (body === null) return c.json({ error: "invalid JSON body" }, 400);
    const topic = body.topic as string | undefined;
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
      genModelName: config.genModel,
      embedModelName: config.embedModel,
      books,
    });
  });

  return app;
}
