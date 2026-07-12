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

function convert(m: ConvMessage): ThreadMessageLike {
  return {
    role: m.role,
    content: [{ type: "text", text: m.content }],
    id: m.id,
    metadata: { custom: { citations: m.citations ?? [] } },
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

      // Tokens arrive far faster than the browser can paint. Buffer them and
      // flush the accumulated text at most once per animation frame, so we
      // create a new messages array ~60x/sec instead of once per token —
      // that per-token churn is what caused the streaming flicker.
      let buffer = "";
      let frame: number | null = null;
      const flush = () => {
        frame = null;
        if (!buffer) return;
        const chunk = buffer;
        buffer = "";
        setMessages((prev) =>
          prev.map((m) => (m.id === aId ? { ...m, content: m.content + chunk } : m))
        );
      };
      const scheduleFlush = () => {
        if (frame === null) frame = requestAnimationFrame(flush);
      };

      try {
        await streamMessage(convId, question, {
          onSources: (c: Citation[]) =>
            setMessages((prev) => prev.map((m) => (m.id === aId ? { ...m, citations: c } : m))),
          onToken: (t) => {
            buffer += t;
            scheduleFlush();
          },
          onTitle: () => {
            void refreshThreads();
          },
        });
        if (frame !== null) cancelAnimationFrame(frame);
        flush(); // apply any tail tokens buffered after the last frame
      } catch (e) {
        if (frame !== null) cancelAnimationFrame(frame);
        flush();
        setMessages((prev) =>
          prev.map((m) => (m.id === aId ? { ...m, content: `${m.content}\n\nError: ${(e as Error).message}` } : m))
        );
      } finally {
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

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    convertMessage: convert,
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
