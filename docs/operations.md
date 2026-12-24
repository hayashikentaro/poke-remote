# 運用

[概要](../README.md) · [外からの接続](remote-access.md) · [通信仕様](protocol.md) · [開発とテスト](development.md)

初期設定は[README](../README.md#導入)を参照。`setup.sh` は、Python環境を `server/env` に作り、ホストの場所をMacアプリに知らせる。パスワードと最初のタブは、ホストの初回起動時に作られる。

## 手動起動と停止

Macアプリを使わないとき、またはアプリを終了してもホストを動かし続けたいときに使う。`server` フォルダで実行する。

```sh
launchctl submit -l local.poke.pwa -- /bin/bash "$(pwd -P)/run.sh"   # 起動
launchctl kickstart -k "gui/$(id -u)/local.poke.pwa"                 # 再起動
launchctl remove local.poke.pwa                                      # 停止
```

- 再起動や停止では全端末が切断される。tmuxの中の処理は続く。
- Macアプリを開いたまま停止すると、アプリがホストを起動し直し、アプリの終了と一緒に止まる形になる。先にアプリを閉じる。
- ログイン時の自動起動は設定していない。Macを再起動したら、もう一度起動する。
- 8845番を使うホストは1つだけにする。

Mac上のほかのターミナルからは、`tmux -L poke-pwa attach -t mugi` のように接続できる。セッション名は `tmux -L poke-pwa list-sessions` で確認する。表示中のキャラクター名とは一致しないことがある。

## 保存されるファイル

`server/private/` に置かれ、Gitには入らない。**他人に渡さない。**

| ファイル | 内容 |
|---|---|
| `password.txt` | ホストのMac自身で使うパスワード。Macアプリが自動で読む |
| `auth-token.json` | ログイン済みを示すトークン。パスワードを変えると作り直される |
| `workspace.json` | タブの並びとキャラクター。端末の内容は含まない |
| `remote.json` | Tailscaleで許可するURLとアカウント。[設定ツール](remote-access.md#初期設定)が作る |
| `start-directory` | 新しいシェルを開くフォルダ。`~/Projects` のように1行で書く。なければホームフォルダ |
| `server.log` | ホストのログ |

## 困ったとき

- **「このMacにホストが見つかりません」**　`bash server/setup.sh` を実行する。フォルダを移動した後も同じ。
- **起動待ちのまま進まない**　`server/private/server.log` を確認する。8845番をほかのプログラムが使っていないかも `lsof -nP -iTCP:8845` で調べる。
- **外からつながらない・403になる**　[Tailscaleの対処](remote-access.md#つながらないとき)を参照する。
- **パスワードを変えたい**　ホストの稼働中に `server/env/bin/python server/tools/change_password.py` を実行する。ホストが再起動する。
- **Web画面の更新**　`web/` を更新すると、開いている画面は30秒以内に気付き、入力が終わった時点で自動で読み直す。ホストの再起動はいらない。`server/` を更新した場合は再起動する。

### 画面が更新されない原因を調べる

`touch server/private/frontend-trace` を実行すると、1時間だけ `server.log` に画面の取得と同期の記録が残る。残すのは時刻、接続元の末尾、端末の種類、結果のコードだけで、入力内容やCookieは残さない。早く止めるにはこのファイルを消す。
