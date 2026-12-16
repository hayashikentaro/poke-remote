use futures_util::{SinkExt, StreamExt};
use reqwest::{header, Client, StatusCode};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    net::Ipv4Addr,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tokio::{
    sync::{mpsc, Mutex as AsyncMutex},
    time::{sleep, timeout},
};
use tokio_tungstenite::{
    connect_async_tls_with_config,
    tungstenite::{client::IntoClientRequest, Message},
    Connector,
};

type Result<T> = std::result::Result<T, String>;
const LIMIT: Duration = Duration::from_secs(8);
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

enum Input {
    Data(String),
    Size(u16, u16),
}
impl Input {
    fn message(&self) -> Message {
        let body = match self {
            Self::Data(data) => json!({"data":data}),
            Self::Size(cols, rows) => json!({"cols":cols,"rows":rows}),
        };
        Message::text(body.to_string())
    }
}

struct Host {
    origin: String,
    directory: PathBuf,
    http: Client,
    tls: Connector,
    cookie: AsyncMutex<Option<String>>,
}
impl Host {
    fn new() -> Result<Self> {
        let directory = PathBuf::from(std::env::var_os("HOME").ok_or("HOME unavailable")?)
            .join("Projects/poke-pwa/private");
        let cert = fs::read(directory.join("Poke.cer")).map_err(|_| "Poke.cer が見つかりません")?;
        let ip = std::process::Command::new("/usr/sbin/ipconfig")
            .args(["getifaddr", "en0"])
            .output()
            .map_err(err)?;
        let ip = String::from_utf8_lossy(&ip.stdout)
            .trim()
            .parse::<Ipv4Addr>()
            .map_err(err)?;
        Self::with_address(directory, cert, format!("https://{ip}:8843"))
    }
    fn with_address(directory: PathBuf, cert: Vec<u8>, origin: String) -> Result<Self> {
        let http = Client::builder()
            .no_proxy()
            .https_only(true)
            .tls_built_in_root_certs(false)
            .add_root_certificate(reqwest::Certificate::from_der(&cert).map_err(err)?)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(LIMIT)
            .build()
            .map_err(err)?;
        let mut roots = rustls::RootCertStore::empty();
        roots.add(cert.into()).map_err(err)?;
        // Use the same ring provider as reqwest's rustls backend.
        #[allow(deprecated)]
        let tls = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(err)?
        .with_root_certificates(roots)
        .with_no_client_auth();
        Ok(Self {
            directory,
            origin,
            http,
            tls: Connector::Rustls(Arc::new(tls)),
            cookie: AsyncMutex::new(None),
        })
    }
    async fn login(&self) -> Result<String> {
        let mut guard = self.cookie.lock().await;
        if let Some(value) = guard.as_ref() {
            return Ok(value.clone());
        }
        let secret = fs::read_to_string(self.directory.join("password.txt"))
            .map_err(|_| "ホストの認証設定を読み込めません")?;
        let response = self
            .http
            .post(format!("{}/login", self.origin))
            .header(header::ORIGIN, &self.origin)
            .body(secret.trim().to_owned())
            .send()
            .await
            .map_err(err)?
            .error_for_status()
            .map_err(err)?;
        let value = response
            .headers()
            .get(header::SET_COOKIE)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(';').next())
            .filter(|v| v.starts_with("__Host-poke="))
            .ok_or("認証に失敗しました")?
            .to_owned();
        *guard = Some(value.clone());
        Ok(value)
    }
    async fn invalidate(&self, old: &str) {
        let mut current = self.cookie.lock().await;
        if current.as_deref() == Some(old) {
            *current = None
        }
    }
    async fn workspace(&self, update: Option<Value>) -> Result<Value> {
        let url = format!("{}/workspace", self.origin);
        for _ in 0..2 {
            let cookie = self.login().await?;
            let request = match &update {
                Some(data) => self
                    .http
                    .put(&url)
                    .header(header::ORIGIN, &self.origin)
                    .json(data),
                None => self.http.get(&url),
            };
            let r = request
                .header(header::COOKIE, &cookie)
                .send()
                .await
                .map_err(err)?;
            if r.status() == StatusCode::UNAUTHORIZED {
                self.invalidate(&cookie).await;
                continue;
            }
            let conflict = r.status() == StatusCode::CONFLICT;
            if !conflict {
                r.error_for_status_ref().map_err(err)?;
            }
            let state = r.json::<Value>().await.map_err(err)?;
            return Ok(json!({"state":state,"conflict":conflict}));
        }
        Err("ログインできません".into())
    }
    async fn stream(
        &self,
        app: &AppHandle,
        id: &str,
        input: &mut mpsc::Receiver<Input>,
        size: &mut Message,
        reconnecting: bool,
    ) -> Result<()> {
        let cookie = self.login().await?;
        let mut request = format!("wss://{}/term?tab={id}", &self.origin[8..])
            .into_client_request()
            .map_err(err)?;
        request
            .headers_mut()
            .insert(header::ORIGIN, self.origin.parse().map_err(err)?);
        request
            .headers_mut()
            .insert(header::COOKIE, cookie.parse().map_err(err)?);
        let socket = timeout(
            LIMIT,
            connect_async_tls_with_config(request, None, true, Some(self.tls.clone())),
        )
        .await
        .map_err(err)?;
        let (mut ws, _) = match socket {
            Ok(v) => v,
            Err(e) => {
                self.invalidate(&cookie).await;
                return Err(err(e));
            }
        };
        // Reapply the latest size, never replay keystrokes from a disconnected shell.
        while reconnecting {
            let Ok(input) = input.try_recv() else { break };
            if matches!(input, Input::Size(..)) {
                *size = input.message();
            }
        }
        ws.send(size.clone()).await.map_err(err)?;
        app.emit("session_output", json!({"id":id,"data":[27,99]}))
            .map_err(err)?;
        loop {
            tokio::select! {
                next = timeout(Duration::from_secs(50), ws.next()) => {
                    match next.map_err(err)? {
                        Some(Ok(Message::Binary(bytes))) => {
                            app.emit("session_output", json!({"id":id,"data":bytes.as_ref()})).map_err(err)?;
                        }
                        Some(Ok(Message::Ping(_))) => timeout(LIMIT, ws.flush()).await.map_err(err)?.map_err(err)?,
                        Some(Ok(Message::Close(_))) | None => return Err("closed".into()),
                        Some(Err(e)) => return Err(err(e)),
                        _ => {}
                    }
                }
                next = input.recv() => {
                    let Some(event) = next else { return Ok(()) };
                    let msg = event.message();
                    if matches!(event, Input::Size(..)) {
                        *size = msg.clone();
                    }
                    timeout(LIMIT, ws.send(msg)).await.map_err(err)?.map_err(err)?;
                }
            }
        }
    }
}

struct Connection {
    input: mpsc::Sender<Input>,
    task: tauri::async_runtime::JoinHandle<()>,
}
impl Drop for Connection {
    fn drop(&mut self) {
        self.task.abort()
    }
}
#[derive(Default)]
pub struct TerminalState {
    host: Mutex<Option<Arc<Host>>>,
    sessions: Mutex<HashMap<String, Connection>>,
}
impl TerminalState {
    fn host(&self) -> Result<Arc<Host>> {
        let mut guard = self.host.lock().map_err(err)?;
        if let Some(h) = guard.as_ref() {
            return Ok(h.clone());
        }
        let h = Arc::new(Host::new()?);
        *guard = Some(h.clone());
        Ok(h)
    }
    fn send(&self, id: &str, msg: Input) -> Result<()> {
        self.sessions
            .lock()
            .map_err(err)?
            .get(id)
            .ok_or("not attached")?
            .input
            .try_send(msg)
            .map_err(err)
    }
}
#[tauri::command]
pub async fn workspace(state: State<'_, TerminalState>, update: Option<Value>) -> Result<Value> {
    state.host()?.workspace(update).await
}
#[tauri::command]
pub fn create_session(
    app: AppHandle,
    state: State<'_, TerminalState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<()> {
    if !matches!(
        id.as_str(),
        "mugi" | "sora" | "yuzu" | "nagi" | "haru" | "kiri" | "rune" | "void" | "kiku"
    ) {
        return Err("invalid slot".into());
    }
    let host = state.host()?;
    let (input, mut receiver) = mpsc::channel(1024);
    let key = id.clone();
    let task = tauri::async_runtime::spawn(async move {
        let mut size = Input::Size(cols, rows).message();
        let mut reconnecting = false;
        while host
            .stream(&app, &id, &mut receiver, &mut size, reconnecting)
            .await
            .is_err()
        {
            reconnecting = true;
            let _ = app.emit("session_exit", json!({"id":id,"code":null}));
            sleep(Duration::from_secs(2)).await;
        }
    });
    state
        .sessions
        .lock()
        .map_err(err)?
        .insert(key, Connection { input, task });
    Ok(())
}
#[tauri::command]
pub fn write_to_session(state: State<'_, TerminalState>, id: String, data: Vec<u8>) -> Result<()> {
    let data = String::from_utf8(data).map_err(err)?;
    let mut part = String::new();
    for c in data.chars() {
        part.push(c);
        if part.len() >= 8192 {
            state.send(&id, Input::Data(std::mem::take(&mut part)))?;
            part.clear()
        }
    }
    if !part.is_empty() {
        state.send(&id, Input::Data(std::mem::take(&mut part)))?
    }
    Ok(())
}
#[tauri::command]
pub fn resize_session(
    state: State<'_, TerminalState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<()> {
    state.send(&id, Input::Size(cols, rows))
}
#[tauri::command]
pub fn close_session(state: State<'_, TerminalState>, id: String) -> Result<()> {
    state.sessions.lock().map_err(err)?.remove(&id);
    Ok(())
}
