import { createContext, useContext } from "react";
import type { ConvMessage, ConvSummary } from "../api.js";

export interface ThreadState {
  currentId: string | null;
  messages: ConvMessage[];
  isRunning: boolean;
  threads: ConvSummary[];
  switchTo: (id: string) => Promise<void>;
  createNew: () => Promise<void>;
  sendMessage: (question: string) => Promise<void>;
  rename: (id: string, title: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  archive: (id: string, archived: boolean) => Promise<void>;
}

export const ThreadCtx = createContext<ThreadState | null>(null);

export function useThreadState(): ThreadState {
  const v = useContext(ThreadCtx);
  if (!v) throw new Error("useThreadState outside provider");
  return v;
}
