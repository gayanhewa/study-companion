import { useState } from "react";
import { getPath, type PathItem } from "../api.js";

export function ReadingPath() {
  const [topic, setTopic] = useState("");
  const [items, setItems] = useState<PathItem[]>([]);
  const [busy, setBusy] = useState(false);

  async function go() {
    if (!topic.trim() || busy) return;
    setBusy(true);
    try {
      const { sections } = await getPath(topic.trim());
      setItems(sections);
    } finally {
      setBusy(false);
    }
  }

  const asMarkdown = items
    .map((it, i) => `${i + 1}. **${it.book}** — ${it.section} (${it.pages})${it.why ? ` — ${it.why}` : ""}`)
    .join("\n");

  return (
    <div>
      <input
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder="Topic, e.g. distributed locking"
        style={{ width: "70%" }}
      />
      <button onClick={go} disabled={busy}>{busy ? "Building…" : "Build path"}</button>
      {items.length > 0 && (
        <>
          <ol>
            {items.map((it, i) => (
              <li key={i}>
                <strong>{it.book}</strong> — {it.section} ({it.pages})
                {it.why && <> — {it.why}</>}
              </li>
            ))}
          </ol>
          <button onClick={() => navigator.clipboard.writeText(asMarkdown)}>Copy as markdown</button>
        </>
      )}
    </div>
  );
}
