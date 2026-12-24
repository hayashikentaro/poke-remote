use futures_util::{SinkExt, StreamExt};
use reqwest::{header, Client, StatusCode};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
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

#[derive(serde::Deserialize)]
pub struct Profile {
    host: String,
    port: u16,
    certificate: Vec<u8>,
    auto: bool,
}
enum Credentials {
    Local {
        directory: PathBuf,
        address: std::net::SocketAddr,
    },
    Remote {
        password: String,
    },
}
const SERVICE: &str = "com.poke.hostclient.connection";

fn remote_origin(host: &str, port: u16) -> Result<String> {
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
    Ok(match port {
        443 => format!("https://{host}"),
        _ => format!("https://{host}:{port}"),
    })
}

#[tauri::command]
pub async fn connect_host(
    state: State<'_, TerminalState>,
    profile: Profile,
    password: String,
) -> Result<Value> {
    use security_framework::passwords::{get_generic_password, set_generic_password};
    use sha2::{Digest, Sha256};
    let name = profile.host.trim().to_ascii_lowercase();
    let mut remember = None;
    let host = if name == "localhost" {
        Host::new()?
    } else {
        let origin = remote_origin(&name, profile.port)?;
        if profile.certificate.len() > 65536 {
            return Err("保存済みの証明書を読み込めません".into());
        }
        let account = format!("{}#{:x}", origin, Sha256::digest(&profile.certificate));
        let secret = if profile.certificate.is_empty() {
            // The host trusts the Tailscale account and asks for no password.
            String::new()
        } else if password.is_empty() {
            let bytes = get_generic_password(SERVICE, &account)
                .map_err(|_| "パスワードを入力してください")?;
            String::from_utf8(bytes).map_err(err)?
        } else {
            if profile.auto {
                remember = Some(account)
            }
            password
        };
        Host::with_address(
            Credentials::Remote { password: secret },
            profile.certificate,
            origin,
        )?
    };
    let result = host.workspace(None).await?;
    if let (Some(account), Credentials::Remote { password }) = (remember, &host.credentials) {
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
        let directory = PathBuf::from(std::env::var_os("HOME").ok_or("HOME unavailable")?)
            .join("Projects/poke-remote/server/private");
        // Loopback traffic stays on this Mac, so the host serves it without TLS.
        let address = std::net::SocketAddr::from(([127, 0, 0, 1], crate::local::PORT));
        Self::with_address(
            Credentials::Local { directory, address },
            Vec::new(),
            format!("http://{address}"),
        )
    }
    /// An empty certificate trusts public CAs. Profiles saved for the LAN
    /// listener still pin the private CA they were created with.
    fn with_address(credentials: Credentials, cert: Vec<u8>, origin: String) -> Result<Self> {
        let mut roots = rustls::RootCertStore::empty();
        if cert.is_empty() {
            roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        } else {
            roots.add(cert.into()).map_err(err)?;
        }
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
            Credentials::Local { directory, .. } => {
                fs::read_to_string(directory.join("password.txt"))
                    .map_err(|_| "ホストの認証設定を読み込めません")?
                    .trim()
                    .to_owned()
            }
            Credentials::Remote { password } => password.clone(),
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
                    crate::local::start(*address, directory.parent().unwrap()).await?;
                    request().await.map_err(err)?
                } else {
                    return Err(err(e));
                }
            }
            r => r.map_err(err)?,
        };
        if response.status() == StatusCode::UNAUTHORIZED {
            return Err("ホストがログインを受け付けません。パスワードまたはTailscaleのアカウントを確認してください".into());
        }
        if response.status() == StatusCode::FORBIDDEN {
            return Err(
                "ホストに許可されていない接続です。Tailscaleのアカウントを確認してください".into(),
            );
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
            remote_origin("poke.local", 8843).unwrap(),
            "https://poke.local:8843"
        );
        assert_eq!(
            remote_origin("192.168.1.2", 9443).unwrap(),
            "https://192.168.1.2:9443"
        );
        assert_eq!(
            remote_origin("mac.example.ts.net", 443).unwrap(),
            "https://mac.example.ts.net"
        );
        for invalid in ["", "https://poke.local", "host:8843", "a/b", "a@b", ".."] {
            assert!(remote_origin(invalid, 8843).is_err());
        }
        assert!(remote_origin("host", 0).is_err());
    }
    #[tokio::test]
    #[ignore = "needs internet access"]
    async fn public_certificates_need_no_ca_file() {
        let credentials = Credentials::Remote {
            password: String::new(),
        };
        let host =
            Host::with_address(credentials, Vec::new(), "https://example.com".into()).unwrap();
        assert!(host.http.get(&host.origin).send().await.is_ok());
        assert!(host.http.get("http://example.com").send().await.is_err());
    }
    #[tokio::test]
    #[ignore = "read-only test against the already running Poke host"]
    async fn remote_does_not_require_local_launch() {
        let local = Host::new().unwrap();
        let Credentials::Local { directory, .. } = local.credentials else {
            unreachable!()
        };
        let password = fs::read_to_string(directory.join("password.txt"))
            .unwrap()
            .trim()
            .to_owned();
        let client =
            Host::with_address(Credentials::Remote { password }, Vec::new(), local.origin).unwrap();
        let snapshot = client.workspace(None).await.unwrap();
        assert!(snapshot["state"]["order"].is_array());
    }
}
