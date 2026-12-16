import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { TerminalPane } from "./TerminalPane";
import { exchange, type Workspace } from "./workspace";
import "./styles.css";

function App() {
  const [initial, setInitial] = useState<Workspace>();
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false;
    let retry: number | undefined;
    async function load() {
      try {
        const { state } = await exchange();
        if (!stopped) setInitial(state);
      } catch (e) {
        if (stopped) return;
        setError(String(e));
        retry = window.setTimeout(load, 2000);
      }
    }
    void load();
    return () => { stopped = true; window.clearTimeout(retry); };
  }, []);
  return (
    <main className="app-shell">
      {initial ? <TerminalPane initial={initial} /> : <div role="status">Poke ホストに接続中… {error}</div>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><App /></StrictMode>
);
