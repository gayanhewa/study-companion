export interface Ranked {
  chunkId: number;
  rank: number;
}

export function reciprocalRankFusion(lists: number[][], k: number): Ranked[] {
  const scores = new Map<number, number>();
  for (const list of lists) {
    list.forEach((chunkId, i) => {
      scores.set(chunkId, (scores.get(chunkId) ?? 0) + 1 / (k + i + 1));
    });
  }
  return [...scores.entries()]
    .map(([chunkId, rank]) => ({ chunkId, rank }))
    .sort((a, b) => b.rank - a.rank);
}
