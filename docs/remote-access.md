# Tailscaleで外からつなぐ

[概要](../README.md) · [運用](operations.md) · [通信仕様](protocol.md)

外出先でも自宅でも、同じURL `https://<Mac名>.<tailnet名>.ts.net/` で接続する。インターネットには公開しない。到達できるのは、自分のアカウントでTailscaleにログインした端末だけ。

```text
iPad・iPhone・別のMac ── Tailscale ── Serve(HTTPS) ── 127.0.0.1:8845 ── ホスト
ホストのMac自身のPoke Client ───────────── 127.0.0.1:8845 ── ホスト
```

## 接続の条件

1. Tailscale Serveが付ける `Tailscale-User-Login` が、`server/private/remote.json` の `login` と一致する。
2. Pokeのパスワードでログインする。Cookieは30日有効。

別アカウント、タグ付き端末、Funnel（公開）経由は403になる。ホストのMac自身がts.netのURLを開いた場合も、Serveが利用者名を付けないため403になる。このMacではPoke Clientの `localhost` を使う。

## 初期設定

1. ホストのMacと各端末にTailscaleを入れ、同じアカウントでログインする。Appleで始めたtailnetは後から認証元を移行できないため、Googleを推奨。無料のPersonalプランは非商用限定。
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

6. iPad・iPhoneのSafariで表示されたURLを開き、ホーム画面に追加してログインする。以前のアイコンは旧LANのURLを開くので削除する。別のMacのPoke Clientでは、⌘, からts.netの名前とポート443を指定する。

外出先ではTailscaleの接続が必要。iOSの「VPN On Demand」を有効にすると自動で接続する。他のVPNに接続するとこの設定は無効になる。

## LANの待ち受けを廃止する

移行中は、従来の `https://<LANのIP>:8843` も並行して動く。全端末がts.netのURLでつながることを確認したら、`private/remote.json` の `lan` を `false` にしてホストを再起動する。その後は各端末のPoke Local CAの信頼設定とプロファイルを削除してよい。

`remote.json` の書式に誤りがあると、ホストのMac以外からの接続をすべて拒否し、`server.log` に記録する。

## つながらないとき

- **ページが開かない**　端末とホストの両方でTailscaleが接続中か確認する。Macがスリープ中だと届かない。バッテリー駆動時は短時間でスリープする。
- **403**　`tailscale status` のアカウントと `private/remote.json` を照合する。変更後はホストを再起動する。
- **Macを再起動した**　FileVaultが有効なMacは、本体でログインするまで接続できない。ログイン後にTailscaleとホストを起動する。
- **外部接続を止める**　`tailscale serve reset` を実行する。端末をなくした場合は、Tailscaleの管理画面でその端末を削除し、Pokeのパスワードも変更する。
