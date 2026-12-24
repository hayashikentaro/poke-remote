import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TerminalPane } from "./TerminalPane";
import { validate, type Workspace } from "./workspace";
import "./styles.css";
import "./connection.css";

// certificate is only kept for profiles saved for the old LAN listener.
type Profile = { host: string; port: number; auto: boolean; certificate: number[] };
const defaults: Profile = { host: "localhost", port: 443, auto: true, certificate: [] };
const storageKey = "poke.connection.v1";

function savedProfile(): Profile | null {
  try { return JSON.parse(localStorage.getItem(storageKey) || "null"); }
  catch { return null; }
}

function Connection({ connected, cancel, start, ready }: {
  connected: boolean;
  cancel: () => void;
  start: () => void;
  ready: (initial: Workspace, local: boolean) => void;
}) {
  const [profile, set] = useState(savedProfile() ?? defaults);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const password = useRef<HTMLInputElement>(null);
  const local = profile.host.trim().toLowerCase() === "localhost";
  function stop() {
    window.clearTimeout(timer.current);
    setRetry(false);
  }
  function edit(changes: Partial<Profile>) {
    stop();
    setError("");
    set(prev => ({ ...prev, ...changes }));
  }
  async function connect(p: Profile, secret: string) {
    stop();
    start();
    setBusy(true);
    setError("");
    try {
      const result = await invoke<{state: Workspace; conflict: boolean}>("connect_host", {profile:p, password:secret});
      validate(result);
      localStorage.setItem(storageKey, JSON.stringify(p));
      ready(result.state, p.host === "localhost");
    } catch (e) {
      const message = String(e);
      setError(message);
      setBusy(false);
      if (/sending request|起動待ち|timed out/i.test(message)) {
        setRetry(true);
        timer.current = window.setTimeout(() => void connect(p, secret), 2000);
      }
    }
  }

  useEffect(() => {
    const saved = savedProfile();
    if (!connected && saved?.auto) {
      timer.current = window.setTimeout(() => void connect(saved, ""), 0);
    }
    return () => window.clearTimeout(timer.current);
  }, []);

  return <div className="connection-layer" onKeyDown={e => {
    e.stopPropagation();
    if (e.key === "Escape" && connected) cancel();
  }}>
    <form className="character-picker connection" onSubmit={e => {
      e.preventDefault();
      if (busy) return;
      const host = profile.host.trim().toLowerCase();
      void connect(local ? {...defaults,auto:profile.auto} : {...profile,host}, local ? "" : password.current?.value ?? "");
    }}>
      <div className="picker-header"><div className="picker-title">CONNECTION</div>
      {connected && <button type="button" className="picker-close" onClick={cancel}>x</button>}</div>
      <fieldset disabled={busy}>
        <label>Host<input autoFocus required spellCheck={false} autoCapitalize="none" value={profile.host}
          onChange={e => { if (password.current) password.current.value = ""; edit({host:e.target.value,port:local?443:profile.port,certificate:[]}); }}/></label>
        {local ? <p>このClientが起動したホストは、Client終了時に停止します。ほかの端末も切断されます。</p> : <>
          <label>Port<input type="number" required min="1" max="65535" value={profile.port||""}
            onChange={e => edit({port:Number(e.target.value)})}/></label>
          <p>ホストと同じアカウントでTailscaleに接続し、ホストの ts.net の名前を入力してください。</p>
          {profile.certificate.length > 0 &&
            <label>Password<input type="password" ref={password} autoComplete="off" placeholder="空欄でキーチェーンを使用" onInput={stop}/></label>}
        </>}
        <label className="auto"><input type="checkbox" checked={profile.auto} onChange={e=>edit({auto:e.target.checked})}/>
          起動時に自動接続</label>
        <button className="picker-row picker-highlighted" type="submit">{busy?"CONNECTING…":"CONNECT"}</button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {retry && <button className="close-confirm-action" type="button" onClick={stop}>再試行を停止</button>}
    </form>
  </div>;
}

function App() {
  const [session, setSession] = useState<{initial:Workspace;local:boolean}>();
  const [settings, show] = useState(true);
  function dismiss() {
    show(false);
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('.terminal-surface[data-active="true"] textarea')?.focus();
    });
  }
  useEffect(() => {
    const unsub = listen("connection-settings", () => show(true));
    return () => { void unsub.then(f => f()); };
  }, []);
  return <main className="app-shell">
    {session && <TerminalPane initial={session.initial} local={session.local}/>}
    {settings && <Connection connected={!!session} cancel={dismiss} start={()=>setSession(undefined)}
      ready={(initial,local)=>{setSession({initial,local});show(false);}}/>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><App/></StrictMode>);
