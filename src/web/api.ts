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

export interface ConvSummary { id: string; title: string | null; updatedAt: string; archived: boolean }
export interface ConvMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[] | null;
}

interface StreamHandlers {
  onSources?: (c: Citation[]) => void;
  onToken?: (t: string) => void;
  onTitle?: (t: string) => void;
}

async function readSse(res: Response, h: StreamHandlers): Promise<void> {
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
      if (ev === "sources") h.onSources?.(data as Citation[]);
      else if (ev === "token") h.onToken?.(data as string);
      else if (ev === "title") h.onTitle?.(data as string);
      else if (ev === "error") throw new Error((data as { message: string }).message);
    }
  }
}

export async function streamMessage(
  convId: string,
  question: string,
  h: StreamHandlers
): Promise<void> {
  const res = await fetch(`/api/conversations/${convId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
  await readSse(res, h);
}

export async function listConversations(): Promise<{ conversations: ConvSummary[] }> {
  return (await fetch("/api/conversations")).json();
}
export async function createConversation(): Promise<{ id: string }> {
  return (await fetch("/api/conversations", { method: "POST" })).json();
}
export async function getConversation(
  id: string
): Promise<{ id: string; title: string | null; messages: ConvMessage[] }> {
  const res = await fetch(`/api/conversations/${id}`);
  if (!res.ok) throw new Error("conversation not found");
  return res.json();
}
export async function patchConversation(
  id: string,
  body: { title?: string; archived?: boolean }
): Promise<void> {
  await fetch(`/api/conversations/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
export async function deleteConversation(id: string): Promise<void> {
  await fetch(`/api/conversations/${id}`, { method: "DELETE" });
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
