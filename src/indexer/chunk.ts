export interface Chunk {
  text: string;
  startPage: number;
  endPage: number;
}

interface PageText {
  page: number;
  text: string;
}

export function chunkSection(
  pages: PageText[],
  targetTokens: number,
  overlapTokens: number
): Chunk[] {
  // Build a flat list of words, each tagged with its source page.
  const words: { w: string; page: number }[] = [];
  for (const p of pages) {
    for (const w of p.text.split(/\s+/)) {
      if (w) words.push({ w, page: p.page });
    }
  }
  if (words.length === 0) return [];

  const wordsPerWindow = Math.max(1, Math.round(targetTokens * 0.75));
  const overlapWords = Math.max(0, Math.round(overlapTokens * 0.75));
  const step = Math.max(1, wordsPerWindow - overlapWords);

  const chunks: Chunk[] = [];
  for (let start = 0; start < words.length; start += step) {
    const slice = words.slice(start, start + wordsPerWindow);
    if (slice.length === 0) break;
    chunks.push({
      text: slice.map((x) => x.w).join(" "),
      startPage: slice[0]!.page,
      endPage: slice[slice.length - 1]!.page,
    });
    if (start + wordsPerWindow >= words.length) break;
  }
  return chunks;
}
