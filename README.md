# Study Companion

Local, private study sessions grounded in your own PDF textbooks. No API keys.

## Prerequisites
- Node ≥ 22, npm
- [Ollama](https://ollama.com) running locally with the models pulled:
  ```bash
  ollama pull nomic-embed-text:v1.5
  ollama pull gemma3:4b
  ```

## Setup
```bash
npm install
mkdir -p books
# copy your PDF books into books/
npm run index          # parse + embed every PDF in books/
```

## Run
```bash
npm run build:web      # build the UI once
npm run server         # serve at http://localhost:8787
```
For UI development: `npm run server` in one terminal, `npm run dev:web` in another (Vite at :5173 proxies /api).

## How it works
- **Index:** each PDF → TOC-based sections → ~1000-token overlapping chunks → nomic embeddings in SQLite (`sqlite-vec` + FTS5).
- **Chat:** ask a question and get a grounded answer, then keep asking follow-ups in the same thread — each follow-up is rewritten into a standalone query using the conversation, re-searches your books, and cites the relevant pages. Start a new chat for a new topic; threads are saved (in `library.db`) and listed in the sidebar. Built with [assistant-ui](https://www.assistant-ui.com) + Tailwind.
- **Reading Path:** a topic returns an ordered list of chapter/page ranges to read.

## Config
All tuning lives in `src/config.ts` (models, chunk size, top-k, thresholds).

## Limitations
- Scanned PDFs without a text layer are skipped (reported during indexing).
- v1 covers Q&A and reading paths. Tutor dialogue and quizzes are future work.
- **Answer quality depends on your local model.** The retrieved excerpts and the
  **Sources** list (book · chapter · pages) are always accurate — that's what to
  trust and verify against. The prose answer is written by whatever model
  `GEN_MODEL` points at; small models like `gemma3:4b` sometimes paraphrase
  loosely or mis-attribute a chapter in the prose. For more faithful, better-cited
  answers, point `GEN_MODEL` at a stronger local model (e.g. `mistral`).
- `weakDistanceThreshold` in `src/config.ts` is calibrated for
  `nomic-embed-text:v1.5`. If you switch embedding models, re-tune it (on-topic
  matches should fall below it, off-topic above) or the "not covered" guard will
  misfire.
