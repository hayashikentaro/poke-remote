# Poke Remote

- [README](README.md)、[開発とテスト](docs/development.md)、変更箇所に関係する資料を読んでから作業する。
- 通信仕様を変えるときは、[ホスト](server/server.py)、[Macアプリ](client/src-tauri/src/host.rs)、[Web画面](web/app.js)、[仕様書](docs/protocol.md)を同じ変更で合わせる。
- 稼働中のホストは作業中のシェルに直結している。明示の指示なしに再起動・停止せず、実際のセッションにテスト入力を送らない。検証はポート、launchdラベル、tmuxソケット、保存先を分けた環境で行う。
- `web/` は作業ツリーからそのまま配信される。編集はすぐ稼働中の画面に出る。個人の設定や鍵を置かない。
- `server/private`、仮想環境、画面キャプチャ、ログ、特定のMacの運用記録をコミットしない。`server/private/NOTES.md` があれば、そのMacの状態として読む。
- 端末の入出力はTauriアプリで確認する。Viteの開発サーバーをブラウザーで直接開いても動かない。
