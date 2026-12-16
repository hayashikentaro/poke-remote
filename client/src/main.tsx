import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TerminalPane } from "./TerminalPane";
import { validate, type Workspace } from "./workspace";
import "./styles.css";
import "./connection.css";

type Profile = { host: string; port: number; auto: boolean; certificate: number[] };
const defaults: Profile = { host: "localhost", port: 8843, auto: true, certificate: [] };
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
      if (/sending request|起動待ち|LAN接続|timed out/i.test(message)) {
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
          onChange={e => { if (password.current) password.current.value = ""; edit({host:e.target.value,certificate:[]}); }}/></label>
        <label>Port<input type="number" required min="1" max="65535" disabled={local} value={local?8843:profile.port||""}
          onChange={e => edit({port:Number(e.target.value)})}/></label>
        {local ? <p>このClientが起動したホストは、Client終了時に停止します。ほかの端末も切断されます。</p> : <>
          <label>CA<input key={profile.host} type="file" accept=".cer,.der" onChange={async e => {
            const file = e.target.files?.[0];
            const input = e.target;
            edit({certificate:[]});
            if (!file || file.size>65536) {setError("Poke.cer を選択してください");return;}
            const bytes = await file.arrayBuffer();
            if(input.isConnected && input.files?.[0]===file) edit({certificate:Array.from(new Uint8Array(bytes))});
          }}/></label>
          <p>{profile.certificate.length ? "接続先のCA証明書を設定済み" : "ホストから受け取った Poke.cer を選択してください"}</p>
          <label>Password<input type="password" ref={password} autoComplete="off" placeholder="空欄でキーチェーンを使用" onInput={stop}/></label>
        </>}
        <label className="auto"><input type="checkbox" checked={profile.auto} onChange={e=>edit({auto:e.target.checked})}/>
          起動時に自動接続{!local && "（キーチェーンに保存）"}</label>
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
