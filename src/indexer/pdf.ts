import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface Page {
  page: number;
  text: string;
}

export interface OutlineEntry {
  title: string;
  page: number;
  depth: number;
}

export async function extractPages(data: Uint8Array): Promise<Page[]> {
  // pdfjs-dist transfers the underlying ArrayBuffer to its worker, detaching
  // it. Pass a copy so callers can reuse the same `data` across multiple
  // extract* calls (e.g. extractPages then extractOutline).
  const doc = await getDocument({ data: data.slice(), useSystemFonts: true }).promise;
  const pages: Page[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = (tc.items as { str?: string }[])
      .map((i) => i.str ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push({ page: p, text });
  }
  return pages;
}

interface RawOutlineItem {
  title?: string;
  dest?: unknown;
  items?: RawOutlineItem[];
}

export async function extractOutline(data: Uint8Array): Promise<OutlineEntry[]> {
  const doc = await getDocument({ data: data.slice(), useSystemFonts: true }).promise;
  const raw = (await doc.getOutline()) as RawOutlineItem[] | null;
  if (!raw) return [];
  const out: OutlineEntry[] = [];

  async function resolvePage(dest: unknown): Promise<number | null> {
    let d = dest;
    if (typeof d === "string") d = await doc.getDestination(d);
    if (!Array.isArray(d) || !d[0]) return null;
    try {
      const idx = await doc.getPageIndex(d[0]);
      return idx + 1;
    } catch {
      return null;
    }
  }

  async function walk(items: RawOutlineItem[], depth: number): Promise<void> {
    for (const item of items) {
      const page = await resolvePage(item.dest);
      if (page != null && item.title) {
        out.push({ title: String(item.title).trim(), page, depth });
      }
      if (item.items?.length) await walk(item.items, depth + 1);
    }
  }
  await walk(raw, 0);
  out.sort((a, b) => a.page - b.page);
  return out;
}
