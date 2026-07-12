import { useThreadState } from "./threadContext.js";

export function ThreadList() {
  const s = useThreadState();
  return (
    <div className="flex w-64 shrink-0 flex-col border-r border-gray-200">
      <button
        onClick={() => void s.createNew()}
        className="m-2 rounded bg-blue-600 px-3 py-2 text-sm text-white hover:bg-blue-700"
      >
        + New chat
      </button>
      <ul className="flex-1 overflow-y-auto">
        {s.threads.map((t) => (
          <li key={t.id} className="group flex items-center">
            <button
              onClick={() => void s.switchTo(t.id)}
              className={`block flex-1 truncate px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                t.id === s.currentId ? "bg-gray-100 font-medium" : ""
              }`}
              title={t.title ?? "New chat"}
            >
              {t.title ?? "New chat"}
            </button>
            <button
              onClick={() => void s.remove(t.id)}
              className="mr-1 hidden px-2 text-xs text-gray-400 hover:text-red-600 group-hover:block"
              title="Delete chat"
            >
              ✕
            </button>
          </li>
        ))}
        {s.threads.length === 0 && (
          <li className="px-3 py-2 text-sm text-gray-400">No chats yet</li>
        )}
      </ul>
    </div>
  );
}
