import type Database from "better-sqlite3";
import { retrieve } from "../retrieval/search.js";
import { embedOne } from "../ollama/embed.js";
import { chatStream, type ChatMessage } from "../ollama/chat.js";

export interface PathItem {
  book: string;
  section: string;
  pages: string;
  why: string;
}

export async function handlePath(
  db: Database.Database,
  topic: string
): Promise<{ sections: PathItem[] }> {
  const qvec = await embedOne(topic);
  const hits = retrieve(db, qvec, topic, 30);

  // Aggregate by section, keep hit count and page span.
  const bySection = new Map<
    string,
    { book: string; section: string; startPage: number; endPage: number; count: number }
  >();
  for (const h of hits) {
    const key = `${h.book}::${h.sectionTitle}`;
    const cur = bySection.get(key);
    if (cur) {
      cur.count++;
      cur.startPage = Math.min(cur.startPage, h.startPage);
      cur.endPage = Math.max(cur.endPage, h.endPage);
    } else {
      bySection.set(key, {
        book: h.book,
        section: h.sectionTitle,
        startPage: h.startPage,
        endPage: h.endPage,
        count: 1,
      });
    }
  }
  const ranked = [...bySection.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  if (ranked.length === 0) return { sections: [] };

  const list = ranked
    .map(
      (s, i) =>
        `${i + 1}. ${s.book} · ${s.section} · pp. ${s.startPage}–${s.endPage}`
    )
    .join("\n");
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You order textbook sections into a study sequence. Respond with a JSON array of objects " +
        '{"index": <the number from the list>, "why": "<one sentence on what it covers>"} in reading order. ' +
        "Use only the sections given. Output JSON only, no prose.",
    },
    { role: "user", content: `Topic: ${topic}\n\nSections:\n${list}` },
  ];

  let raw = "";
  for await (const d of chatStream(messages)) raw += d;

  let order: { index: number; why: string }[] = [];
  try {
    const match = raw.match(/\[[\s\S]*\]/);
    order = match ? JSON.parse(match[0]) : [];
  } catch {
    order = [];
  }

  // Fall back to hit-count order if the model output is unusable.
  const seq = order.length
    ? order
    : ranked.map((_, i) => ({ index: i + 1, why: "" }));

  const sections: PathItem[] = [];
  for (const o of seq) {
    const s = ranked[o.index - 1];
    if (!s) continue;
    sections.push({
      book: s.book,
      section: s.section,
      pages: `pp. ${s.startPage}–${s.endPage}`,
      why: o.why ?? "",
    });
  }
  return { sections };
}
