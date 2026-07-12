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
- **Ask:** your question is embedded, top chunks retrieved (vector + keyword, fused), and a local model answers using only those excerpts, with `[n]` citations to book/section/pages.
- **Reading Path:** a topic returns an ordered list of chapter/page ranges to read.

## Config
All tuning lives in `src/config.ts` (models, chunk size, top-k, thresholds).

## Limitations
- Scanned PDFs without a text layer are skipped (reported during indexing).
- v1 covers Q&A and reading paths. Tutor dialogue and quizzes are future work.
