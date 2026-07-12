import { describe, it, expect, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { makeFixturePdf } from "./fixtures/make-fixture-pdf.js";
import { extractPages, extractOutline } from "../src/indexer/pdf.js";

let data: Uint8Array;

beforeAll(async () => {
  const p = path.join(os.tmpdir(), `fixture-${process.pid}.pdf`);
  await makeFixturePdf(p);
  data = new Uint8Array(fs.readFileSync(p));
});

describe("extractPages", () => {
  it("returns one entry per page with printed page numbers and text", async () => {
    const pages = await extractPages(data);
    expect(pages.length).toBe(2);
    expect(pages[0]!.page).toBe(1);
    expect(pages[0]!.text).toContain("fencing token");
    expect(pages[1]!.text).toContain("Paxos");
  });
});

describe("extractOutline", () => {
  it("returns outline entries with resolved page numbers", async () => {
    const outline = await extractOutline(data);
    expect(outline.length).toBe(2);
    expect(outline[0]!.title).toContain("Distributed Locks");
    expect(outline[0]!.page).toBeGreaterThanOrEqual(1);
  });
});
