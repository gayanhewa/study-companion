export const config = {
  ollamaUrl: process.env.OLLAMA_URL ?? "http://localhost:11434",
  embedModel: "nomic-embed-text:v1.5",
  embedDim: 768,
  genModel: process.env.GEN_MODEL ?? "gemma3:4b",
  chunkTargetTokens: 1000,
  chunkOverlapTokens: 150,
  topKVector: 8,
  topKFts: 8,
  rrfK: 60,
  // Calibrated for nomic-embed-text:v1.5 with sqlite-vec's default L2 distance:
  // on-topic best matches land ~0.72–0.82, off-topic ~1.1+. 0.9 sits in that gap.
  weakDistanceThreshold: 0.9,
  dbPath: process.env.DB_PATH ?? "data/library.db",
  booksDir: process.env.BOOKS_DIR ?? "books",
} as const;
