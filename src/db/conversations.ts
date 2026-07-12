import crypto from "node:crypto";
import type Database from "better-sqlite3";

export type Role = "user" | "assistant";
export interface Citation {
  n: number;
  book: string;
  section: string;
  pages: string;
}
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
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    updatedAt: r.updatedAt,
    archived: r.archived === 1,
  }));
}

export function getConversation(
  db: Database.Database,
  id: string
): { id: string; title: string | null; messages: Message[] } | null {
  const conv = db.prepare("SELECT id, title FROM conversations WHERE id = ?").get(id) as
    | { id: string; title: string | null }
    | undefined;
  if (!conv) return null;
  // Order by the implicit rowid (monotonic insertion order) so messages appended
  // within the same millisecond stay in insertion order — created_at has only
  // millisecond resolution and the TEXT uuid id is not monotonic.
  const rows = db
    .prepare(
      "SELECT id, role, content, citations, created_at AS createdAt FROM messages WHERE conversation_id = ? ORDER BY rowid"
    )
    .all(id) as {
    id: string;
    role: Role;
    content: string;
    citations: string | null;
    createdAt: string;
  }[];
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
