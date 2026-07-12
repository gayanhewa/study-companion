import type { OutlineEntry } from "./pdf.js";

export interface Section {
  title: string;
  depth: number;
  startPage: number;
  endPage: number;
  parentIndex: number | null;
}

const WINDOW = 20;

export function buildSections(outline: OutlineEntry[], numPages: number): Section[] {
  if (outline.length === 0) {
    const out: Section[] = [];
    for (let start = 1; start <= numPages; start += WINDOW) {
      const end = Math.min(start + WINDOW - 1, numPages);
      out.push({
        title: `pp. ${start}–${end}`,
        depth: 0,
        startPage: start,
        endPage: end,
        parentIndex: null,
      });
    }
    return out;
  }

  const sorted = [...outline].sort((a, b) => a.page - b.page);
  const sections: Section[] = sorted.map((e) => ({
    title: e.title,
    depth: e.depth,
    startPage: e.page,
    endPage: numPages,
    parentIndex: null,
  }));

  // endPage = (page of next section that starts on a later page) - 1
  for (let i = 0; i < sections.length; i++) {
    for (let j = i + 1; j < sections.length; j++) {
      if (sections[j]!.startPage > sections[i]!.startPage) {
        sections[i]!.endPage = sections[j]!.startPage - 1;
        break;
      }
    }
    if (sections[i]!.endPage < sections[i]!.startPage) {
      sections[i]!.endPage = sections[i]!.startPage;
    }
  }

  // parentIndex = nearest preceding section with smaller depth
  for (let i = 0; i < sections.length; i++) {
    let parent: number | null = null;
    for (let j = i - 1; j >= 0; j--) {
      if (sections[j]!.depth < sections[i]!.depth) {
        parent = j;
        break;
      }
    }
    sections[i]!.parentIndex = parent;
  }
  return sections;
}
