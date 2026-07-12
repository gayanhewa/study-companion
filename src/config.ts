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
  weakDistanceThreshold: 0.65,
  dbPath: process.env.DB_PATH ?? "data/library.db",
  booksDir: process.env.BOOKS_DIR ?? "books",
} as const;
