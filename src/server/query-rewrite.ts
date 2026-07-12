import { chatStream, type ChatMessage } from "../ollama/chat.js";

async function collect(messages: ChatMessage[]): Promise<string> {
  let out = "";
  for await (const d of chatStream(messages)) out += d;
  return out.trim();
}

export async function rewriteQuery(
  history: { role: string; content: string }[],
  question: string
): Promise<string> {
  if (history.length === 0) return question;
  const convo = history
    .map((m) => `${m.role === "user" ? "Student" : "Tutor"}: ${m.content}`)
    .join("\n");
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "Rewrite the student's latest question into a single standalone search query for a textbook index. " +
        "Resolve pronouns and references using the conversation. Output ONLY the query text, no quotes, no preamble.",
    },
    {
      role: "user",
      content: `Conversation:\n${convo}\n\nLatest question: ${question}\n\nStandalone query:`,
    },
  ];
  try {
    const out = await collect(messages);
    return out.length > 0 ? out : question;
  } catch {
    return question;
  }
}

export async function generateTitle(question: string, answer: string): Promise<string> {
  const fallback = question.slice(0, 60);
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "Generate a 3-5 word title for this study conversation. Output ONLY the title, no quotes, no punctuation at the end.",
    },
    { role: "user", content: `Question: ${question}\nAnswer: ${answer.slice(0, 400)}\n\nTitle:` },
  ];
  try {
    const out = await collect(messages);
    const clean = out.replace(/^["']|["']$/g, "").slice(0, 60).trim();
    return clean.length > 0 ? clean : fallback;
  } catch {
    return fallback;
  }
}
