import { describe, it, expect, vi } from "vitest";

vi.mock("../src/ollama/embed.js", () => ({
  embedOne: vi.fn(async () => Array.from({ length: 4 }, () => 0.1)),
  embedBatch: vi.fn(async (t: string[]) => t.map(() => Array.from({ length: 4 }, () => 0.1))),
}));

import { openDb } from "../src/db/schema.js";
import { createApp } from "../src/server/routes.js";
import { config } from "../src/config.js";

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

  it("GET /api/health reports configured model names", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const res = await app.request("/api/health");
    const json = (await res.json()) as { genModelName: string; embedModelName: string };
    expect(json.genModelName).toBe(config.genModel);
    expect(json.embedModelName).toBe(config.embedModel);
  });

  it("POST /api/ask with no body returns 400", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const res = await app.request("/api/ask", { method: "POST" });
    expect(res.status).toBe(400);
  });

  it("POST /api/ask with malformed JSON body returns 400", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const res = await app.request("/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/ask with whitespace-only question returns 400", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const res = await app.request("/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "   " }),
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/path with malformed JSON body returns 400", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const res = await app.request("/api/path", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(res.status).toBe(400);
  });
});
