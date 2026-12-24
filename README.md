# Poke Remote

Macで実行中のCodex CLIやシェルを、macOS・iPad・iPhoneから操作する。各クライアントが同じtmuxセッションに接続し、タブの一覧、順序、キャラクターを共有する。

| 場所 | 役割 | 入口 |
|---|---|---|
| [client/](client/) | Tauri・React製のmacOSアプリ。従来のPokeの画面を維持 | [接続・ビルド](client/README.md) · [設定](client/docs/configuration.md) |
| [server/](server/) | Python、aiohttp、tmuxを使うMacホスト | [導入・運用](docs/operations.md) · [API](docs/protocol.md) |
| [web/](web/) | Safariのホーム画面から使うPWA。ホストが直接配信 | [タブ操作](server/README.md) |
| [tests/](tests/) | 実際のシェルに入力しない回帰テスト | [開発再開・検証](docs/resume.md) |

## 使い始める

1. Macの `~/Projects/poke-remote` に配置する。新規環境では [ホスト構築](docs/operations.md) に従い、`server/` でPython環境と証明書を用意する。既存環境の移行は [移行ガイド](docs/migration.md) を先に読む。
2. ホストを起動し、[Tailscaleを設定](docs/remote-access.md)してSafariでログインする。初回はPWAで最初のタブを保存する。iPad・iPhoneでは共有メニューから「ホーム画面に追加」を選ぶ。
3. `client/` で `npm ci`、`npm run tauri dev` を実行する。接続先は同じMacなら `localhost`、別のMacならホストのts.netの名前を指定する。⌘, で接続設定を開く。

## どの端末がホストを止めるか

- **iPad単独で使い続ける**場合は、Macで先に[手動起動](docs/operations.md#手動起動と停止)する。後から接続したClientを終了してもホストは継続する。
- **Macアプリと一緒に終了する**場合は、ホストが未登録の状態でClientのlocalhostを選ぶ。そのClientが登録したジョブだけが通常終了時に停止し、他の端末も切断される。
- ×で終了を確定すると、全端末で対象タブのtmuxセッションとシェルが終了する。最後の1枚は新しいシェルに接続する。アプリ終了やホスト停止ではtmux内の処理は継続する。Macの再起動やシェル自体の終了では失われる。

## 開発方針

この非公開リポジトリの `main` で3コンポーネントを一緒に管理する。独立してローカルPTYを使う [従来のPoke](https://github.com/hayashikentaro/poke) は別リポジトリ。通信仕様の変更は [ホスト](server/server.py)、[Mac](client/src-tauri/src/host.rs)、[PWA](web/app.js) の互換性と [仕様書](docs/protocol.md) を同じ変更で確認する。

ホストからログインユーザーのシェルを操作できる。外からの接続は [Tailscale](docs/remote-access.md) に限り、インターネットに公開しない。公開CAを除く鍵やパスワード、タブ状態、ログなどを配布物やGitに含めない。
