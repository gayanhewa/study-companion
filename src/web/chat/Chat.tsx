import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { ThreadCtx } from "./threadContext.js";
import { useStudyRuntime } from "./useStudyRuntime.js";
import { ThreadList } from "./ThreadList.js";
import { Thread } from "./Thread.js";

export function Chat() {
  const { runtime, state } = useStudyRuntime();
  return (
    <ThreadCtx.Provider value={state}>
      <AssistantRuntimeProvider runtime={runtime}>
        <div className="flex h-[70vh] rounded border border-gray-200">
          <ThreadList />
          <div className="flex-1">
            <Thread />
          </div>
        </div>
      </AssistantRuntimeProvider>
    </ThreadCtx.Provider>
  );
}
