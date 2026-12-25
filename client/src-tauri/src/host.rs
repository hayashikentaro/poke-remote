use futures_util::{SinkExt, StreamExt};
use reqwest::{header, Client, StatusCode};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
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

#[derive(serde::Deserialize)]
pub struct Profile {
    host: String,
    port: u16,
    #[serde(default)]
    lan: bool,
    #[serde(default)]
    auto: bool,
}
enum Credentials {
    Local {
        directory: PathBuf,
        address: std::net::SocketAddr,
    },
    // Plain HTTP on the local network, authenticated with the host password.
    Lan {
        password: String,
    },
    // The host trusts the Tailscale account and asks for no password.
    Remote,
}
const SERVICE: &str = "com.poke.hostclient.connection";

/// `setup.sh` records where the host is installed on this Mac.
fn server_directory(home: &Path) -> PathBuf {
    fs::read_to_string(home.join("Library/Application Support/com.poke.hostclient/host-directory"))
        .map(|text| PathBuf::from(text.trim()))
        .ok()
        .filter(|path| path.is_absolute())
        .unwrap_or_else(|| home.join("Projects/poke-remote/server"))
}

fn remote_origin(host: &str, port: u16, lan: bool) -> Result<String> {
    if port == 0
        || host.is_empty()
        || host.len() > 253
        || !host.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return Err("ホスト名またはIPv4アドレスとポートを確認してください".into());
    }
    // Browsers and HTTP clients omit the default port from Host and Origin.
    Ok(if lan {
        match port {
            80 => format!("http://{host}"),
            _ => format!("http://{host}:{port}"),
        }
    } else {
        match port {
            443 => format!("https://{host}"),
            _ => format!("https://{host}:{port}"),
        }
    })
}

#[tauri::command]
pub async fn connect_host(
    state: State<'_, TerminalState>,
    profile: Profile,
    password: Option<String>,
) -> Result<Value> {
    use security_framework::passwords::{get_generic_password, set_generic_password};
    let name = profile.host.trim().to_ascii_lowercase();
    let mut remember = None;
    let host = if name == "localhost" {
        Host::new()?
    } else if profile.lan {
        let origin = remote_origin(&name, profile.port, true)?;
        let input = password.unwrap_or_default();
        let secret = if input.is_empty() {
            let bytes = get_generic_password(SERVICE, &origin)
                .map_err(|_| "パスワードを入力してください")?;
            String::from_utf8(bytes).map_err(err)?
        } else {
            if profile.auto {
                remember = Some(origin.clone());
            }
            input
        };
        Host::with_address(Credentials::Lan { password: secret }, origin)?
    } else {
        Host::with_address(Credentials::Remote, remote_origin(&name, profile.port, false)?)?
    };
    let result = host.workspace(None).await?;
    if let (Some(account), Credentials::Lan { password }) = (remember, &host.credentials) {
        set_generic_password(SERVICE, &account, password.as_bytes())
            .map_err(|_| "キーチェーンに保存できませんでした")?;
    }
    state.sessions.lock().map_err(err)?.clear();
    *state.host.lock().map_err(err)? = Some(Arc::new(host));
    Ok(result)
}

struct Host {
    origin: String,
    credentials: Credentials,
    http: Client,
    tls: Connector,
    cookie: AsyncMutex<Option<String>>,
}
impl Host {
    fn new() -> Result<Self> {
        let home = PathBuf::from(std::env::var_os("HOME").ok_or("HOME unavailable")?);
        // Loopback traffic stays on this Mac, so the host serves it without TLS.
        let address = std::net::SocketAddr::from(([127, 0, 0, 1], crate::local::PORT));
        let directory = server_directory(&home);
        Self::with_address(
            Credentials::Local { directory, address },
            format!("http://{address}"),
        )
    }
    fn with_address(credentials: Credentials, origin: String) -> Result<Self> {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        // Use the same ring provider as reqwest's rustls backend.
        #[allow(deprecated)]
        let tls = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(err)?
        .with_root_certificates(roots)
        .with_no_client_auth();
        let http = Client::builder()
            .no_proxy()
            .https_only(origin.starts_with("https://"))
            .use_preconfigured_tls(tls.clone())
            .redirect(reqwest::redirect::Policy::none())
            .timeout(LIMIT)
            .build()
            .map_err(err)?;
        Ok(Self {
            credentials,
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
        let secret = match &self.credentials {
            Credentials::Local { directory, address } => {
                let file = directory.join("private/password.txt");
                if !file.exists() {
                    // The first start creates the password.
                    crate::local::start(*address, directory).await?;
                }
                fs::read_to_string(file)
                    .map_err(|_| "ホストの認証設定を読み込めません")?
                    .trim()
                    .to_owned()
            }
            Credentials::Lan { password } => password.clone(),
            Credentials::Remote => String::new(),
        };
        let request = || {
            self.http
                .post(format!("{}/login", self.origin))
                .header(header::ORIGIN, &self.origin)
                .body(secret.clone())
                .send()
        };
        let response = match request().await {
            Err(e) if e.is_connect() => {
                if let Credentials::Local { directory, address } = &self.credentials {
                    crate::local::start(*address, directory).await?;
                    request().await.map_err(err)?
                } else {
                    return Err(err(e));
                }
            }
            r => r.map_err(err)?,
        };
        if response.status() == StatusCode::UNAUTHORIZED {
            return Err(match &self.credentials {
                Credentials::Lan { .. } => "ホストがログインを受け付けません。パスワードを確認してください",
                _ => "ホストがログインを受け付けません。パスワードを変更した場合はホストを再起動してください",
            }
            .into());
        }
        if response.status() == StatusCode::FORBIDDEN {
            return Err(match &self.credentials {
                Credentials::Lan { .. } => "ホストに許可されていない接続です。ホスト側のLAN設定を確認してください",
                _ => "ホストに許可されていない接続です。Tailscaleのアカウントを確認してください",
            }
            .into());
        }
        let response = response.error_for_status().map_err(err)?;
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
            let r = match request.header(header::COOKIE, &cookie).send().await {
                Ok(r) => r,
                Err(e) => {
                    self.invalidate(&cookie).await;
                    return Err(err(e));
                }
            };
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
        // http -> ws, https -> wss
        let mut request = format!("{}/term?tab={id}", self.origin.replacen("http", "ws", 1))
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
        let guard = self.host.lock().map_err(err)?;
        if let Some(h) = guard.as_ref() {
            return Ok(h.clone());
        }
        Err("接続先を選択してください".into())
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_host_and_port() {
        assert_eq!(
            remote_origin("poke.local", 8443, false).unwrap(),
            "https://poke.local:8443"
        );
        assert_eq!(
            remote_origin("192.168.1.2", 9443, false).unwrap(),
            "https://192.168.1.2:9443"
        );
        assert_eq!(
            remote_origin("mac.example.ts.net", 443, false).unwrap(),
            "https://mac.example.ts.net"
        );
        assert_eq!(
            remote_origin("poke.local", 8845, true).unwrap(),
            "http://poke.local:8845"
        );
        assert_eq!(
            remote_origin("192.168.50.191", 80, true).unwrap(),
            "http://192.168.50.191"
        );
        for invalid in ["", "https://poke.local", "host:8443", "a/b", "a@b", ".."] {
            assert!(remote_origin(invalid, 8443, false).is_err());
            assert!(remote_origin(invalid, 8845, true).is_err());
        }
        assert!(remote_origin("host", 0, false).is_err());
        assert!(remote_origin("host", 0, true).is_err());
    }
    #[test]
    fn finds_the_recorded_host() {
        let home = std::env::temp_dir().join(format!("poke-home-{}", std::process::id()));
        let fallback = home.join("Projects/poke-remote/server");
        assert_eq!(server_directory(&home), fallback);
        let config = home.join("Library/Application Support/com.poke.hostclient");
        fs::create_dir_all(&config).unwrap();
        fs::write(config.join("host-directory"), "/opt/My Poke/server\n").unwrap();
        assert_eq!(server_directory(&home), Path::new("/opt/My Poke/server"));
        fs::write(config.join("host-directory"), "relative/server\n").unwrap();
        assert_eq!(server_directory(&home), fallback);
        fs::remove_dir_all(home).unwrap();
    }
    #[tokio::test]
    #[ignore = "needs internet access"]
    async fn remote_hosts_need_a_public_certificate() {
        let host = Host::with_address(Credentials::Remote, "https://example.com".into()).unwrap();
        assert!(host.http.get(&host.origin).send().await.is_ok());
        assert!(host.http.get("http://example.com").send().await.is_err());
    }
    #[tokio::test]
    #[ignore = "read-only test against the already running Poke host"]
    async fn local_host_accepts_its_own_password() {
        let snapshot = Host::new().unwrap().workspace(None).await.unwrap();
        assert!(snapshot["state"]["order"].is_array());
    }
}
