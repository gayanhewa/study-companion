import { describe, it, expect, vi } from "vitest";

vi.mock("../src/ollama/embed.js", () => ({
  embedOne: vi.fn(async () => Array.from({ length: 4 }, () => 0.1)),
  embedBatch: vi.fn(async (t: string[]) => t.map(() => Array.from({ length: 4 }, () => 0.1))),
}));
async function* gen(s: string) {
  yield s;
}
vi.mock("../src/ollama/chat.js", () => ({
  chatStream: vi.fn(() => gen("answer text")),
}));

import { openDb } from "../src/db/schema.js";
import { createApp } from "../src/server/routes.js";

describe("conversation routes", () => {
  it("creates, lists, and fetches a conversation", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const created = (await (await app.request("/api/conversations", { method: "POST" })).json()) as {
      id: string;
    };
    expect(created.id).toBeTruthy();
    const list = (await (await app.request("/api/conversations")).json()) as { conversations: unknown[] };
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
    const { id } = (await (await app.request("/api/conversations", { method: "POST" })).json()) as {
      id: string;
    };
    const res = await app.request(`/api/conversations/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "  " }),
    });
    expect(res.status).toBe(400);
  });

  it("renames and deletes", async () => {
    const db = openDb(":memory:", 4);
    const app = createApp(db);
    const { id } = (await (await app.request("/api/conversations", { method: "POST" })).json()) as {
      id: string;
    };
    const patch = await app.request(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "T" }),
    });
    expect(patch.status).toBe(200);
    const del = await app.request(`/api/conversations/${id}`, { method: "DELETE" });
    expect(del.status).toBe(200);
    expect((await app.request(`/api/conversations/${id}`)).status).toBe(404);
  });
});
