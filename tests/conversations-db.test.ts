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
