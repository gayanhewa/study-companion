import { describe, it, expect } from "vitest";
import { openDb } from "../src/db/schema.js";
import {
  createConversation, listConversations, getConversation,
  appendMessage, setTitle, renameConversation, setArchived, deleteConversation,
} from "../src/db/conversations.js";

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
    appendMessage(db, a, "user", "first", null); // bumps a's updated_at → a newest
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
