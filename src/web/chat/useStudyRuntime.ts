import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useExternalStoreRuntime,
  generateId,
  type ThreadMessageLike,
  type AppendMessage,
} from "@assistant-ui/react";
import {
  streamMessage,
  listConversations,
  createConversation,
  getConversation,
  patchConversation,
  deleteConversation,
  type ConvMessage,
  type ConvSummary,
  type Citation,
} from "../api.js";
import type { ThreadState } from "./threadContext.js";

function makeConvert(runningId: string | null) {
  return function convert(m: ConvMessage): ThreadMessageLike {
    return {
      role: m.role,
      content: [{ type: "text", text: m.content }],
      id: m.id,
      // Mark the actively-streaming assistant message as "running" so
      // assistant-ui's smooth reveal animates it character-by-character;
      // everything else is "complete" and renders immediately.
      status:
        m.role === "assistant"
          ? m.id === runningId
            ? { type: "running" }
            : { type: "complete", reason: "stop" }
          : undefined,
      metadata: { custom: { citations: m.citations ?? [] } },
    };
  };
}

export function useStudyRuntime(): {
  runtime: ReturnType<typeof useExternalStoreRuntime>;
  state: ThreadState;
} {
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConvMessage[]>([]);
  const [threads, setThreads] = useState<ConvSummary[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);

  const refreshThreads = useCallback(async () => {
    const { conversations } = await listConversations();
    setThreads(conversations);
  }, []);

  useEffect(() => {
    void refreshThreads();
  }, [refreshThreads]);

  const switchTo = useCallback(async (id: string) => {
    const conv = await getConversation(id);
    setCurrentId(id);
    setMessages(conv.messages);
  }, []);

  const createNew = useCallback(async () => {
    const { id } = await createConversation();
    setCurrentId(id);
    setMessages([]);
    await refreshThreads();
  }, [refreshThreads]);

  const sendMessage = useCallback(
    async (question: string) => {
      let convId = currentId;
      if (!convId) {
        const { id } = await createConversation();
        convId = id;
        setCurrentId(id);
      }
      const aId = generateId();
      setMessages((prev) => [
        ...prev,
        { id: generateId(), role: "user", content: question, citations: null },
        { id: aId, role: "assistant", content: "", citations: null },
      ]);
      setIsRunning(true);
      setRunningId(aId);

      // Append each token as it arrives. assistant-ui's MarkdownTextPrimitive
      // (smooth) reveals the growing text character-by-character as long as the
      // message's status is "running" — which convertMessage sets for aId while
      // it streams. Batching here would feed the smoother coarse chunks and make
      // the reveal look steppy, so we update per token.
      try {
        await streamMessage(convId, question, {
          onSources: (c: Citation[]) =>
            setMessages((prev) => prev.map((m) => (m.id === aId ? { ...m, citations: c } : m))),
          onToken: (t) =>
            setMessages((prev) =>
              prev.map((m) => (m.id === aId ? { ...m, content: m.content + t } : m))
            ),
          onTitle: () => {
            void refreshThreads();
          },
        });
      } catch (e) {
        setMessages((prev) =>
          prev.map((m) => (m.id === aId ? { ...m, content: `${m.content}\n\nError: ${(e as Error).message}` } : m))
        );
      } finally {
        setRunningId(null);
        setIsRunning(false);
        void refreshThreads();
      }
    },
    [currentId, refreshThreads]
  );

  const rename = useCallback(
    async (id: string, title: string) => {
      await patchConversation(id, { title });
      await refreshThreads();
    },
    [refreshThreads]
  );
  const remove = useCallback(
    async (id: string) => {
      await deleteConversation(id);
      if (id === currentId) {
        setCurrentId(null);
        setMessages([]);
      }
      await refreshThreads();
    },
    [currentId, refreshThreads]
  );
  const archive = useCallback(
    async (id: string, archived: boolean) => {
      await patchConversation(id, { archived });
      await refreshThreads();
    },
    [refreshThreads]
  );

  const onNew = useCallback(
    async (message: AppendMessage) => {
      const part = message.content[0];
      if (!part || part.type !== "text") throw new Error("Only text messages are supported");
      await sendMessage(part.text);
    },
    [sendMessage]
  );

  const convertMessage = useMemo(() => makeConvert(runningId), [runningId]);

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    convertMessage,
    onNew,
  });

  const state: ThreadState = useMemo(
    () => ({
      currentId,
      messages,
      isRunning,
      threads,
      switchTo,
      createNew,
      sendMessage,
      rename,
      remove,
      archive,
    }),
    [currentId, messages, isRunning, threads, switchTo, createNew, sendMessage, rename, remove, archive]
  );

  return { runtime, state };
}
