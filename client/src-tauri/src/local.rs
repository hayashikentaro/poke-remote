// The loopback listener also serves other devices through Tailscale Serve.
// Only an explicit localhost profile can reach this launcher. Pre-existing services stay independent.
use std::{io::ErrorKind, net::SocketAddr, path::Path, process::Command, time::Duration};
use tokio::{
    net::TcpStream,
    time::{sleep, timeout},
};

pub const PORT: u16 = 8845;
const LABEL: &str = "local.poke.pwa";

async fn listening(address: SocketAddr) -> Result<bool, String> {
    match timeout(Duration::from_secs(1), TcpStream::connect(address)).await {
        Ok(Ok(_)) => Ok(true),
        Ok(Err(e)) if e.kind() == ErrorKind::ConnectionRefused => Ok(false),
        _ => Err("このMacのホストを確認できません。起動待ちです".into()),
    }
}

// A launchd label is shared between clients. Only remove the exact registration
// we submitted, including when launchd has restarted its Python process.
#[derive(Default)]
struct Lifetime {
    closed: bool,
    marker: Option<String>,
}
static CLIENT: std::sync::Mutex<Lifetime> = std::sync::Mutex::new(Lifetime {
    closed: false,
    marker: None,
});

impl Lifetime {
    fn launch(&mut self, script: &Path, label: &str) -> Result<(), String> {
        if self.closed {
            return Err("Client は終了中です".into());
        }
        if !script.is_file() {
            return Err("poke-remote/server/run.sh が見つかりません".into());
        }
        let ctl = "/bin/launchctl";
        let listed = Command::new(ctl)
            .args(["list", label])
            .output()
            .map_err(|e| e.to_string())?;
        if listed.status.success() {
            let text = String::from_utf8_lossy(&listed.stdout);
            if !text.contains(script.to_str().ok_or("Invalid host path")?) {
                return Err("同名の別の起動ジョブが登録されています".into());
            }
            if !text.contains("\"PID\"") {
                // A previously registered job keeps its original owner.
                let status = Command::new(ctl)
                    .args(["start", label])
                    .status()
                    .map_err(|e| e.to_string())?;
                if !status.success() {
                    return Err("ホストを再開できませんでした".into());
                }
            }
            return Ok(());
        }
        let marker = format!(
            "poke-client-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_nanos()
        );
        // run.sh ignores the extra argument. launchd retains it in ProgramArguments.
        let result = Command::new(ctl)
            .args(["submit", "-l", label, "--", "/bin/bash"])
            .arg(script)
            .arg(&marker)
            .output()
            .map_err(|e| e.to_string())?;
        if result.status.success() {
            self.marker = Some(marker);
        } else if !Command::new(ctl)
            .args(["list", label])
            .output()
            .is_ok_and(|r| r.status.success())
        {
            return Err("launchctl でホストを起動できませんでした".into());
        }
        Ok(())
    }

    fn shutdown(&mut self, label: &str) -> Result<(), String> {
        self.closed = true;
        let Some(marker) = &self.marker else {
            return Ok(());
        };
        let listed = Command::new("/bin/launchctl")
            .args(["list", label])
            .output()
            .map_err(|e| e.to_string())?;
        if listed.status.success()
            && String::from_utf8_lossy(&listed.stdout).contains(&format!("\"{marker}\""))
        {
            let status = Command::new("/bin/launchctl")
                .args(["remove", label])
                .status()
                .map_err(|e| e.to_string())?;
            if !status.success() {
                return Err("ホストを停止できませんでした".into());
            }
        }
        self.marker = None;
        Ok(())
    }
}
pub fn shutdown() {
    if let Err(error) = CLIENT
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .shutdown(LABEL)
    {
        eprintln!("Poke Client: {error}");
    }
}

async fn ensure(
    client: &std::sync::Mutex<Lifetime>,
    address: SocketAddr,
    script: &Path,
    label: &str,
) -> Result<(), String> {
    if listening(address).await? {
        return Ok(());
    }
    client
        .lock()
        .map_err(|e| e.to_string())?
        .launch(script, label)?;
    for _ in 0..40 {
        sleep(Duration::from_millis(150)).await;
        if listening(address).await? {
            return Ok(());
        }
    }
    Err("起動待ちです。poke-remote/server/private/server.log を確認してください".into())
}

pub async fn start(address: SocketAddr, dir: &Path) -> Result<(), String> {
    ensure(&CLIENT, address, &dir.join("run.sh"), LABEL).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn running_listener_never_launches() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        ensure(
            &std::sync::Mutex::default(),
            listener.local_addr().unwrap(),
            Path::new("/missing"),
            "unused",
        )
        .await
        .unwrap()
    }
    #[tokio::test]
    #[ignore = "uses a temporary macOS launchd job"]
    async fn start_once() {
        let label = format!("local.poke.client.test.{}", std::process::id());
        let dir = std::env::temp_dir().join(&label);
        std::fs::create_dir(&dir).unwrap();
        let script = dir.join("run.sh");
        let address = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap();
        std::fs::write(&script,format!("cd \"$(dirname \"$0\")\"\necho started >> starts\nexec /usr/bin/python3 -m http.server {} --bind 127.0.0.1\n",address.port())).unwrap();
        let owner = std::sync::Mutex::default();
        let peer = std::sync::Mutex::default();
        let result = async {
            ensure(&owner, address, &script, &label).await?;
            ensure(&owner, address, &script, &label).await?;
            ensure(&peer, address, &script, &label).await?;
            peer.lock().unwrap().shutdown(&label)?;
            if !listening(address).await? {
                return Err("peer stopped host".to_string());
            }
            let starts = std::fs::read_to_string(dir.join("starts")).unwrap_or_default();
            if starts != "started\n" {
                return Err("duplicate launch".into());
            }
            let mut stale = Lifetime {
                closed: false,
                marker: Some("obsolete".into()),
            };
            stale.shutdown(&label)?;
            if !listening(address).await? {
                return Err("stale owner stopped host".into());
            }
            owner.lock().unwrap().shutdown(&label)?;
            owner.lock().unwrap().shutdown(&label)?;
            for _ in 0..30 {
                sleep(Duration::from_millis(100)).await;
                if !listening(address).await? {
                    return ensure(&owner, address, &script, &label)
                        .await
                        .err()
                        .map(|_| ())
                        .ok_or("restarted during shutdown".into());
                }
            }
            Err("owner failed to stop host".into())
        }
        .await;
        if result.is_err() {
            let _ = Command::new("/bin/launchctl")
                .args(["remove", &label])
                .output();
        }
        std::fs::remove_dir_all(dir).unwrap();
        result.unwrap();
    }
}
