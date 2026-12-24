# Tailscaleで外からつなぐ

[概要](../README.md) · [運用](operations.md) · [通信仕様](protocol.md)

外出先でも自宅でも、同じURL `https://<Mac名>.<tailnet名>.ts.net/` で接続する。インターネットには公開しない。到達できるのは、自分のアカウントでTailscaleにログインした端末だけ。

```text
iPad・iPhone・別のMac ── Tailscale ── Serve(HTTPS) ── 127.0.0.1:8845 ── ホスト
ホストのMac自身のPoke Client ───────────── 127.0.0.1:8845 ── ホスト
```

## 接続の条件

Tailscale Serveが付ける `Tailscale-User-Login` が、`server/private/remote.json` の `login` と一致すること。Tailscaleがアカウントを確認済みなので、Pokeのパスワードは求めない。自分のアカウントでTailscaleにログインした端末は、そのままMacのシェルを操作できる。各端末の画面ロックを有効にしておく。

パスワードが必要なのは、ホストのMac自身（Poke Clientが自動で読み取る）と、移行中のLAN接続だけ。

別アカウント、タグ付き端末、Funnel（公開）経由は403になる。ホストのMac自身もts.netのURLで接続できるが、Poke Clientの `localhost` ならTailscaleが止まっていても使える。

## 初期設定

1. ホストのMacと各端末にTailscaleを入れ、同じアカウントでログインする。AppleやGitHubで始めたtailnetは、後から認証元を移行できない。無料のPersonalプランは非商用限定。
2. 管理画面でMagicDNSとHTTPS証明書を有効にする。証明書の発行記録は公開され、Mac名とtailnet名が載る。知られて困る名前は先に変更する。
3. ホストのMacの端末キーは既定で180日で失効する。管理画面の対象端末で「Disable Key Expiry」を選ぶ。
4. ホストのMacで次を実行する。接続先とアカウントを `private/remote.json` に保存し、Serveを設定する。Funnelは使わない。

   ```sh
   cd ~/Projects/poke-remote/server
   env/bin/python tools/setup_tailscale.py
   ```

5. ホストを再起動する。全端末が一度切断されるが、tmux内の処理は続く。

   ```sh
   launchctl kickstart -k "gui/$(id -u)/local.poke.pwa"
   ```

6. iPad・iPhoneのSafariで表示されたURLを開き、画面が出ることを確認する。ホーム画面のアイコンは、次の「アイコンを入れる」で追加する。別のMacのPoke Clientでは、⌘, からts.netの名前とポート443を指定する。

外出先ではTailscaleの接続が必要。iOSの「VPN On Demand」を有効にすると自動で接続する。他のVPNに接続するとこの設定は無効になる。

## アイコンを入れる

ホーム画面のアイコンは追加した時点のURLに固定される。旧LANのプロファイルで入れたアイコンは、Tailscaleに切り替えても自動では変わらず、外出先では真っ白になる。

Safariの「ホーム画面に追加」は使わない。iPadで画像が表示されず、[画像を埋め込んだプロファイル](resume.md#ipadiphoneのホーム画面アイコン)でのみ解決したため、新しいURLでも同じ方法を使う。

1. ホストのMacで `server/env/bin/python server/tools/webclip.py` を実行する。tailnet内だけに1時間配布し、自動で終了する。
2. 端末のSafariで、表示された `:8443/Poke.mobileconfig` を開いてダウンロードを許可する。
3. 8分以内に「設定」→「プロファイルがダウンロード済み」→「インストール」。旧プロファイルと識別子が同じなので、置き換えになる想定（実機では未確認）。古いアイコンが残ったら「一般」→「VPNとデバイス管理」で旧プロファイルを削除する。

## 現在の稼働状態

2026-12-24に、LAN用の旧ホストを廃止した。iPhone・iPadはts.netのURL、このMacのPoke Clientは `127.0.0.1:8845` で、同じホストに接続している。`remote.json` の `lan` は `false`。

- **ジョブ**　稼働中のホストは `local.poke.pwa`。2026-12-25に、一時worktreeの `local.poke.tailnet` から `~/Projects/poke-remote` の[手動起動](operations.md#手動起動と停止)へ切り替えた。Poke Clientを終了しても止まらない。Clientを開いたまま切り替えるときは、新しいジョブを登録してから古いジョブを外す。逆順ではClientが先にホストを登録し、終了時に止めてしまう。
- **Macを再起動した後**　このジョブは消える。Poke Clientを開くと、同じ場所のホストが同じジョブ名で起動する。この場合はPoke Clientを終了するとホストも止まる。Clientなしで使うときは[手動起動](operations.md#手動起動と停止)する。
- **worktreeの削除**　`local.poke.tailnet` が動いていないことを確かめてから `git worktree remove` を実行する。`server/private` と `server/env` はリンクなので先に外し、リンク先を消さない。
- **同時起動の禁止**　8845番を使うホストは1つだけにする。

各端末に残るPoke Local CAの信頼設定は削除してよい。旧Mac版は `~/Library/Application Support/com.poke.hostclient/backup/` に保存した。旧版の `localhost` は8843番を使うため、戻すときは `lan` を `true` にしてホストを再起動する。

## つながらないとき

- **ページが開かない**　端末とホストの両方でTailscaleが接続中か確認する。Macがスリープ中だと届かない。バッテリー駆動時は短時間でスリープする。
- **403**　`tailscale status` のアカウントと `private/remote.json` を照合する。変更後はホストを再起動する。
- **Macを再起動した**　FileVaultが有効なMacは、本体でログインするまで接続できない。ログイン後にTailscaleとホストを起動する。
- **外部接続を止める**　`tailscale serve reset` を実行する。端末をなくした場合は、Tailscaleの管理画面でその端末を削除する。LANの待ち受けが残っている間は、Pokeのパスワードも変更する。
