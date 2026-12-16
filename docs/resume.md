# 開発再開と検証

2026-12-16。まず [README](../README.md) と [運用手順](operations.md) を確認する。

## 管理境界

- [移行ガイド](migration.md) を確認する。作業先は非公開のpoke-remote。Mac版は [client](../client/docs/resume.md)、共有ホストは [server](../server/README.md)、PWAは [web](../web/)。Projects直下のGitは索引専用。
- `web/` は全ファイルがLANから取得可能。設定、パスワード、秘密鍵、ログ、画面キャプチャ、認証済みテストデータを入れない。`server/private/` は実行時データ。仮想環境、個別の比較画像、試行用コードもコミットしない。
- 共有ホストは作業中のシェルに直結する。通常の検証で実セッションに入力しない。起動停止の検証にはポート、launchdラベル、tmuxソケット、保存先を分離した環境を使う。
- `web/` のアイコン、テーマ、キャラクター、フォントとxterm.jsはPokeから複製。フォントとJSライブラリのライセンスも同梱。Web Linksアドオンは0.12.0。素材を入れ替える際は出典・利用条件と対応するライセンスも確認する。

## 回帰テスト

プロジェクト直下から実行。Node 20以降、UIテストにはChromium系の実行ファイルが必要。テスト用依存はtestsに閉じており、配信にnpmは不要。

```sh
server/env/bin/python tests/test_layout.py
node --check web/app.js
node test-tabs.cjs
npm ci --prefix tests
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm --prefix tests test
```

- `tests/test_layout.py` は一時ディレクトリのホストで配信範囲・認証・保存・競合を調べる。TLS読み込みとネットワーク設定はテスト用に置き換え、実際のtmuxと秘密情報は使わない。
- `test-tabs.cjs` は端末初期化失敗後の再試行で同じタブが増殖しないこと、未使用キャラクターからの抽選と上限を確認する。
- `tests/ui.cjs` は実サーバーを使わず、ローカルの配信ファイルと模擬通信で切り替え、待機表示、ピッカー、並べ替え、フォント、再読み込み、終了確認を検証する。
- `server/smoke.py` は稼働中のホストにログインし、実際のkikuセッションにコマンドを送る。通常の回帰テストには含めない。隔離した検証用ホストでのみ使う。

## 到達点と残件

- PWAのタブ、入力補助、HTTPS、認証、再接続、ホスト保存を実装。2ブラウザーの模擬端末による同期・競合テスト、Mac版との実tmux接続と分離環境での終了テストを実施済み。
- Mac版との比較はMacの表示を基準とする。モバイルは縦横表示、小画面のタブ幅、キーボード補正、補助キーを独自に持つ。Haruの通常時は静止画。通常用の素材はpokeのGit履歴に存在する。
- iPhone実機、日本語IME、外付けキーボード、長時間スリープ復帰、別Macからのリモート接続は継続確認対象。ファイル転送、Mac上のパスのプレビュー、外部キャラクター同期、オフライン端末は未実装。
- 初期構築の改善候補は、workspace未作成時にMac版だけでも安全に初回保存できるようにすること。現状の手順は[通信仕様](protocol.md)を参照。
