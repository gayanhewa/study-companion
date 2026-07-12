import "./index.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Ask } from "./screens/Ask.js";
import { ReadingPath } from "./screens/ReadingPath.js";
import { Library } from "./screens/Library.js";

type Tab = "ask" | "path" | "library";

function App() {
  const [tab, setTab] = useState<Tab>("ask");
  return (
    <div style={{ maxWidth: 760, margin: "2rem auto", fontFamily: "system-ui" }}>
      <h1>Study Companion</h1>
      <nav style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button onClick={() => setTab("ask")} disabled={tab === "ask"}>Ask</button>
        <button onClick={() => setTab("path")} disabled={tab === "path"}>Reading Path</button>
        <button onClick={() => setTab("library")} disabled={tab === "library"}>Library</button>
      </nav>
      {tab === "ask" && <Ask />}
      {tab === "path" && <ReadingPath />}
      {tab === "library" && <Library />}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
