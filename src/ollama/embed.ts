import { config } from "../config.js";

export async function embedOne(text: string): Promise<number[]> {
  const res = await fetch(`${config.ollamaUrl}/api/embed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: config.embedModel, input: text }),
  });
  if (!res.ok) throw new Error(`Ollama embed failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as { embeddings: number[][] };
  const vec = json.embeddings?.[0];
  if (!vec) throw new Error("Ollama embed returned no vector");
  return vec;
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (const t of texts) out.push(await embedOne(t));
  return out;
}
