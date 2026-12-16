// The LAN listener is shared with iPad. Only an explicit localhost profile
// can reach this launcher. launchd owns the process after the client exits.
use std::{io::ErrorKind, net::SocketAddr, path::Path, process::Command, time::Duration};
use tokio::{
    net::TcpStream,
    time::{sleep, timeout},
};

pub const PORT: u16 = 8843;
const LABEL: &str = "local.poke.pwa";

async fn listening(address: SocketAddr) -> Result<bool, String> {
    match timeout(Duration::from_secs(1), TcpStream::connect(address)).await {
        Ok(Ok(_)) => Ok(true),
        Ok(Err(e)) if e.kind() == ErrorKind::ConnectionRefused => Ok(false),
        _ => Err("このMacのLAN接続を確認してください".into()),
    }
}

fn launch(script: &Path, label: &str) -> Result<(), String> {
    let ctl = "/bin/launchctl";
    if !script.is_file() {
        return Err("poke-pwa/run.sh が見つかりません".into());
    }
    let listed = Command::new(ctl)
        .args(["list", label])
        .output()
        .map_err(|e| e.to_string())?;
    let mut cmd = Command::new(ctl);
    if listed.status.success() {
        let text = String::from_utf8_lossy(&listed.stdout);
        if !text.contains(script.to_str().ok_or("Invalid host path")?) {
            return Err("同名の別の起動ジョブが登録されています".into());
        }
        if text.contains("\"PID\"") {
            return Ok(());
        }
        cmd.args(["start", label]);
    } else {
        cmd.args(["submit", "-l", label, "--", "/bin/bash"])
            .arg(script);
    }
    let result = cmd.output().map_err(|e| e.to_string())?;
    // A second client can win the race to register the same label.
    if !result.status.success()
        && !Command::new(ctl)
            .args(["list", label])
            .output()
            .is_ok_and(|r| r.status.success())
    {
        return Err("launchctl でホストを起動できませんでした".into());
    }
    Ok(())
}

async fn ensure(address: SocketAddr, script: &Path, label: &str) -> Result<(), String> {
    if listening(address).await? {
        return Ok(());
    }
    launch(script, label)?;
    for _ in 0..40 {
        sleep(Duration::from_millis(150)).await;
        if listening(address).await? {
            return Ok(());
        }
    }
    Err("起動待ちです。poke-pwa/private/server.log を確認してください".into())
}

pub async fn start(address: SocketAddr, dir: &Path) -> Result<(), String> {
    ensure(address, &dir.join("run.sh"), LABEL).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn running_listener_never_launches() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        ensure(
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
        let result = ensure(address, &script, &label).await;
        let second = ensure(address, &script, &label).await;
        Command::new("/bin/launchctl")
            .args(["remove", &label])
            .output()
            .unwrap();
        let starts = std::fs::read_to_string(dir.join("starts")).unwrap_or_default();
        std::fs::remove_dir_all(dir).unwrap();
        result.unwrap();
        second.unwrap();
        assert_eq!(starts, "started\n");
    }
}
