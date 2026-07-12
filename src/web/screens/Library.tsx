import { useEffect, useState } from "react";
import { getLibrary, getHealth, type BookInfo, type Health } from "../api.js";

export function Library() {
  const [books, setBooks] = useState<BookInfo[]>([]);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    getLibrary().then((r) => setBooks(r.books));
    getHealth().then(setHealth);
  }, []);

  return (
    <div>
      {health && (!health.ollama || !health.genModel) && (
        <div style={{ background: "#fee", padding: 8 }}>
          Ollama issue: {!health.ollama ? "not running — run `ollama serve`." : `pull the model: \`ollama pull ${"gemma3:4b"}\`.`}
        </div>
      )}
      <h3>Indexed books</h3>
      {books.length === 0 && <p>No books indexed. Add PDFs to <code>books/</code> and run <code>npm run index</code>.</p>}
      <ul>
        {books.map((b) => (
          <li key={b.id}>
            {b.title} — {b.chunks} chunks, {b.sections} sections
          </li>
        ))}
      </ul>
    </div>
  );
}
