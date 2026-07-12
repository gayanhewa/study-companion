import { useState } from "react";
import { askStream, type Citation } from "../api.js";

export function Ask() {
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState<Citation[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!q.trim() || busy) return;
    setBusy(true);
    setAnswer("");
    setSources([]);
    try {
      await askStream(q.trim(), setSources, (t) => setAnswer((a) => a + t));
    } catch (e) {
      setAnswer(`Error: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <textarea
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Ask a question grounded in your books…"
        rows={3}
        style={{ width: "100%" }}
      />
      <button onClick={submit} disabled={busy}>
        {busy ? "Thinking…" : "Ask"}
      </button>
      {answer && <p style={{ whiteSpace: "pre-wrap" }}>{answer}</p>}
      {sources.length > 0 && (
        <div>
          <h4>Sources</h4>
          <ol>
            {sources.map((s) => (
              <li key={s.n}>
                {s.book} · {s.section} · {s.pages}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
