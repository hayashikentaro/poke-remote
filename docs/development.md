# 開発とテスト

[概要](../README.md) · [運用](operations.md) · [通信仕様](protocol.md)

## 回帰テスト

リポジトリの直下で実行する。先に `bash server/setup.sh` でPython環境を作る。Node 20以降と、画面テスト用にChromeが必要。

```sh
server/env/bin/python tests/test_layout.py
server/env/bin/python tests/test_access.py
node test-tabs.cjs
npm ci --prefix tests
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm --prefix tests test
cargo test --manifest-path client/src-tauri/Cargo.toml
```

| テスト | 内容 |
|---|---|
| `tests/test_layout.py` | 配信範囲、認証、保存、競合。一時ディレクトリで動き、tmuxは使わない |
| `tests/test_access.py` | 接続の許可と拒否、初回起動、シェルの入出力、停止後のセッション維持。空きポートと使い捨てのtmuxソケットを使い、Tailscale Serveの通信はヘッダーを付けて模擬する |
| `test-tabs.cjs` | 端末の初期化失敗後にタブが増えないこと、キャラクターの抽選と上限 |
| `tests/ui.cjs` | Web画面の操作全般。通信は模擬 |
| `cargo test` | 接続先の検査とホストの場所の特定。`-- --include-ignored` を付けると、一時的なlaunchdジョブ、インターネット、稼働中のホストへの読み取りも試す |

`server/smoke.py` は稼働中のホストの実際のタブにコマンドを送る。隔離した検証用ホストでだけ使う。

## 実装の境界

- **ホスト**　`server/server.py` がWeb画面の配信、認証、タブの保存、tmuxとの中継を担う。
- **Macアプリ**　`client/src/main.tsx` が接続画面、`client/src/workspace.ts` が2秒ごとの同期、`client/src/TerminalPane.tsx` が端末とタブ。Rust側は `host.rs` が通信、`local.rs` がlaunchdへの登録と停止。終了時に止めるのは、自分が登録したジョブだけ。
- **Web画面**　`web/app.js` にすべてある。ビルドは不要。端末の縦横、キーボード、補助キーはモバイル専用で、Macアプリには入れない。
- タブのIDはtmuxのセッション名。キャラクターを変えてもIDは変わらない。
- Tailscale経由の接続はCookieに頼らない。変更操作とWebSocketのOrigin検査を外さない。

## 配布版を作る

版番号は `client/package.json`、`client/src-tauri/Cargo.toml`、`client/src-tauri/tauri.conf.json` の3か所を合わせる。`client/` で実行する。

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm ci
CI=true RUSTFLAGS="--remap-path-prefix=$HOME=/build" \
  npm run tauri build -- --target universal-apple-darwin --bundles app,dmg
```

`RUSTFLAGS` は、ビルドしたMacのフォルダ名をアプリに残さないための指定。`.dmg` は `src-tauri/target/universal-apple-darwin/release/bundle/dmg/` にできる。開発者証明書を使わない簡易署名なので、ダウンロードした人には[開き方の説明](../README.md#2-macアプリを入れる)が必要になる。

## 分かっている課題

- 同じタブを画面の大きさが違う端末で切り替えると、直後に余白が一瞬見えることがある。tmuxのウィンドウの大きさを全端末で共有しているため。
- 全画面のCodexでは、iPhone・iPadのスワイプがページ単位の移動になる。
- iPhone・iPadのホーム画面のアイコンは、Safariの「ホーム画面に追加」ではiPadで画像が出ない。原因は不明で、[プロファイルでの追加](remote-access.md#アイコンを入れる)で回避している。
- 未実装：ファイル転送、リモート接続時のファイルのプレビュー、キャラクター画像の共有、オフライン表示。
