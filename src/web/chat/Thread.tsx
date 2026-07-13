import { ThreadPrimitive, MessagePrimitive, ComposerPrimitive, useMessage } from "@assistant-ui/react";
import { MarkdownTextPrimitive } from "@assistant-ui/react-markdown";
import type { Citation } from "../api.js";

const MarkdownText = () => (
  <MarkdownTextPrimitive smooth className="aui-markdown space-y-2 text-sm leading-relaxed" />
);

function Citations() {
  const citations = useMessage(
    (m) => (m.metadata?.custom as { citations?: Citation[] } | undefined)?.citations ?? []
  );
  if (citations.length === 0) return null;
  return (
    <ol className="mt-2 border-t border-gray-100 pt-2 text-xs text-gray-500">
      {citations.map((c) => (
        <li key={c.n}>
          [{c.n}] {c.book} · {c.section} · {c.pages}
        </li>
      ))}
    </ol>
  );
}

export function Thread() {
  return (
    <ThreadPrimitive.Root className="flex h-full flex-col">
      <ThreadPrimitive.Viewport className="flex-1 space-y-4 overflow-y-auto p-4">
        <ThreadPrimitive.Messages
          components={{
            UserMessage: () => (
              <MessagePrimitive.Root className="ml-auto max-w-[80%] rounded bg-blue-600 px-3 py-2 text-white">
                <MessagePrimitive.Parts />
              </MessagePrimitive.Root>
            ),
            AssistantMessage: () => (
              <MessagePrimitive.Root className="mr-auto max-w-[80%] rounded bg-gray-100 px-3 py-2">
                <MessagePrimitive.Parts components={{ Text: MarkdownText }} />
                <Citations />
              </MessagePrimitive.Root>
            ),
          }}
        />
      </ThreadPrimitive.Viewport>
      <ComposerPrimitive.Root className="flex gap-2 border-t border-gray-200 p-3">
        <ComposerPrimitive.Input
          className="flex-1 rounded border border-gray-300 px-3 py-2 text-sm"
          placeholder="Ask a question grounded in your books…"
        />
        <ComposerPrimitive.Send className="rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700">
          Send
        </ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </ThreadPrimitive.Root>
  );
}
