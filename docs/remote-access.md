# Tailscaleで外からつなぐ

[概要](../README.md) · [運用](operations.md) · [通信仕様](protocol.md)

外出先でも自宅でも、同じURL `https://<Mac名>.<tailnet名>.ts.net/` で接続する。インターネットには公開しない。到達できるのは、自分のアカウントでTailscaleにログインした端末だけ。

```text
iPad・iPhone・別のMac ── Tailscale ── Serve(HTTPS) ── 127.0.0.1:8845 ── ホスト
ホストのMac自身のPoke Client ───────────── 127.0.0.1:8845 ── ホスト
```

## 接続の条件

Tailscale Serveが付ける `Tailscale-User-Login` が、`server/private/remote.json` の `login` と一致すること。Tailscaleがアカウントを確認済みなので、Pokeのパスワードは求めない。自分のアカウントでTailscaleにログインした端末は、そのままMacのシェルを操作できる。各端末の画面ロックを有効にしておく。ホストのMacの中で動くプログラムはこの確認を偽装できるため、他人と共有するMacや、信用できないプログラムを隔離して動かすMacでは使わない。

パスワードを使うのは、ホストのMac自身だけ。Poke Clientが自動で読み取る。

別アカウント、タグ付き端末、Funnel（公開）経由は403になる。ホストのMac自身もts.netのURLで接続できるが、Poke Clientの `localhost` ならTailscaleが止まっていても使える。

## 初期設定

1. ホストのMacと各端末にTailscaleを入れ、同じアカウントでログインする。AppleやGitHubで始めたtailnetは、後から認証元を移行できない。無料のPersonalプランは非商用限定。
2. 管理画面でMagicDNSとHTTPS証明書を有効にする。証明書の発行記録は公開され、Mac名とtailnet名が載る。知られて困る名前は先に変更する。
3. ホストのMacの端末キーは既定で180日で失効する。管理画面の対象端末で「Disable Key Expiry」を選ぶ。
4. ホストのMacの、リポジトリのフォルダで次を実行する。接続先とアカウントを `private/remote.json` に保存し、Serveを設定する。Funnelは使わない。

   ```sh
   server/env/bin/python server/tools/setup_tailscale.py
   ```

5. ホストを[起動、または再起動](operations.md#手動起動と停止)する。
6. iPad・iPhoneのSafariで表示されたURLを開き、画面が出ることを確認する。ホーム画面のアイコンは、次の「アイコンを入れる」で追加する。別のMacのPoke Clientでは、⌘, からts.netの名前とポート443を指定する。

外出先ではTailscaleの接続が必要。iOSの「VPN On Demand」を有効にすると自動で接続する。他のVPNに接続するとこの設定は無効になる。

## アイコンを入れる

Safariの「ホーム画面に追加」は使わない。iPadで画像が表示されないため、画像を埋め込んだプロファイルで追加する。プロファイルに含むのは名前、URL、画像だけで、鍵やパスワードは含まない。

1. ホストのMacで `server/env/bin/python server/tools/webclip.py` を実行する。tailnet内だけに1時間配布し、自動で終了する。
2. 端末のSafariで、表示された `:8443/Poke.mobileconfig` を開いてダウンロードを許可する。
3. 8分以内に「設定」→「プロファイルがダウンロード済み」→「インストール」。署名していないため「未署名」と表示される。

URLはアイコンを追加した時点のものに固定される。Mac名やtailnet名を変えたら、同じ手順で入れ直す。アイコンを消すには「一般」→「VPNとデバイス管理」でプロファイルを削除する。

## つながらないとき

- **ページが開かない**　端末とホストの両方でTailscaleが接続中か確認する。Macがスリープ中だと届かない。バッテリー駆動時は短時間でスリープする。
- **403**　`tailscale status` のアカウントと `private/remote.json` を照合する。変更後はホストを再起動する。
- **Macを再起動した**　FileVaultが有効なMacは、本体でログインするまで接続できない。ログイン後にTailscaleとホストを起動する。
- **外部接続を止める**　`tailscale serve reset` を実行する。端末をなくした場合は、Tailscaleの管理画面でその端末を削除する。
