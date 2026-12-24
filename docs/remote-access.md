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

## 稼働中のホストを止めずに並べて動かす

2026-12-24から、このMacでは次の2つのジョブを並行して動かしている。tmux、タブ構成、パスワードは共通。

| ジョブ | 場所 | 待ち受け |
|---|---|---|
| `local.poke.pwa` | `~/Projects/poke-remote`（旧版のまま） | LANの8843 |
| `local.poke.tailnet` | `~/Projects/poke-remote-tailnet`（`tailnet` ブランチの一時worktree） | `127.0.0.1:8845`（Tailscale用） |

並行稼働の間は `remote.json` の `lan` を `false` にしておく。起動と停止は次のとおり。Macを再起動するとジョブは消える。

```sh
launchctl submit -l local.poke.tailnet -- /bin/bash ~/Projects/poke-remote-tailnet/server/run.sh
launchctl remove local.poke.tailnet
```

1つにまとめるときは、利用者の了承を得てから次の順に行う。8845番を使うホストが2つあると、後から起動した方は起動に失敗する。

1. `tailnet` を `main` に合流し、`~/Projects/poke-remote` に反映する。
2. LANも残すなら `remote.json` の `lan` を `true` に戻す。
3. `local.poke.tailnet` を停止してから、`local.poke.pwa` を再起動する。
4. ts.netのURLを確認し、`poke-remote-tailnet` のworktreeを削除する。`server/private` はリンクなので、リンク先を消さない。

## LANの待ち受けを廃止する

移行中は、従来の `https://<LANのIP>:8843` も並行して動く。全端末がts.netのURLでつながることを確認したら、`private/remote.json` の `lan` を `false` にしてホストを再起動する。その後は各端末のPoke Local CAの信頼設定とプロファイルを削除してよい。

`remote.json` の書式に誤りがあると、ホストのMac以外からの接続をすべて拒否し、`server.log` に記録する。

## つながらないとき

- **ページが開かない**　端末とホストの両方でTailscaleが接続中か確認する。Macがスリープ中だと届かない。バッテリー駆動時は短時間でスリープする。
- **403**　`tailscale status` のアカウントと `private/remote.json` を照合する。変更後はホストを再起動する。
- **Macを再起動した**　FileVaultが有効なMacは、本体でログインするまで接続できない。ログイン後にTailscaleとホストを起動する。
- **外部接続を止める**　`tailscale serve reset` を実行する。端末をなくした場合は、Tailscaleの管理画面でその端末を削除する。LANの待ち受けが残っている間は、Pokeのパスワードも変更する。
