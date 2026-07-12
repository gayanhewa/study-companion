export interface Citation { n: number; book: string; section: string; pages: string }
export interface PathItem { book: string; section: string; pages: string; why: string }
export interface BookInfo { id: number; title: string; chunks: number; sections: number; indexedAt: string }
export interface Health {
  ollama: boolean;
  embedModel: boolean;
  genModel: boolean;
  genModelName: string;
  embedModelName: string;
  books: number;
}

export async function askStream(
  question: string,
  onSources: (c: Citation[]) => void,
  onToken: (t: string) => void
): Promise<void> {
  const res = await fetch("/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
  if (!res.body) throw new Error("no stream");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = /event: (.*)/.exec(frame)?.[1];
      const dataLine = /data: (.*)/.exec(frame)?.[1];
      if (!ev || dataLine === undefined) continue;
      const data = JSON.parse(dataLine);
      if (ev === "sources") onSources(data as Citation[]);
      else if (ev === "token") onToken(data as string);
      else if (ev === "error") throw new Error((data as { message: string }).message);
    }
  }
}

export async function getPath(topic: string): Promise<{ sections: PathItem[] }> {
  const res = await fetch("/api/path", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ topic }),
  });
  return res.json();
}

export async function getLibrary(): Promise<{ books: BookInfo[] }> {
  return (await fetch("/api/library")).json();
}
export async function getHealth(): Promise<Health> {
  return (await fetch("/api/health")).json();
}
