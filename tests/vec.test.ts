import { describe, it, expect } from "vitest";
import { toVecBlob } from "../src/db/vec.js";
import { openDb } from "../src/db/schema.js";

describe("vec blob", () => {
  it("encodes floats as little-endian float32 bytes", () => {
    const buf = toVecBlob([1, 0, 0, 0]);
    expect(buf.length).toBe(16); // 4 floats * 4 bytes
    expect(buf.readFloatLE(0)).toBeCloseTo(1);
  });
});

describe("openDb + vec0 KNN", () => {
  it("inserts with BigInt rowid and finds nearest neighbor", () => {
    const db = openDb(":memory:", 4); // small dim for test
    const ins = db.prepare(
      "INSERT INTO chunk_embeddings(chunk_id, embedding) VALUES (?, ?)"
    );
    ins.run(1n, toVecBlob([1, 0, 0, 0]));
    ins.run(2n, toVecBlob([0, 1, 0, 0]));
    ins.run(3n, toVecBlob([0.9, 0.1, 0, 0]));
    const rows = db
      .prepare(
        "SELECT chunk_id, distance FROM chunk_embeddings WHERE embedding MATCH ? ORDER BY distance LIMIT ?"
      )
      .all(toVecBlob([1, 0, 0, 0]), 2) as { chunk_id: bigint; distance: number }[];
    expect(rows.map((r) => Number(r.chunk_id))).toEqual([1, 3]);
    db.close();
  });
});
