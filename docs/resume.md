# Poke Client 開発再開ガイド

2026-12-16時点。利用者向けの接続手順は [README](../README.md)、テーマと文字サイズは [Configuration](configuration.md) を参照。

## リポジトリと作業場所

| 配置 | Git | 対象 |
|---|---|---|
| `~/Projects/poke` | [main](https://github.com/hayashikentaro/poke/tree/main) | 既存Mac版。RustのローカルPTYを使用。既存UIの基準 |
| `~/Projects/poke-client` | [feature/host-client](https://github.com/hayashikentaro/poke/tree/feature/host-client) | 同じリポジトリの追加worktree。Tauri内蔵のMac画面と共有ホスト接続 |
| `~/Projects/poke-pwa` | 別のローカルGit | Pythonホスト、tmux接続、iPad・iPhoneのPWA。独自のREADMEとdocsを持つ |

Mac版の2つの作業ツリーはコミット履歴とリモートを共有する。PWAは別途配置する。Clientブランチだけを取得しても共有ホストは含まれない。上位のProjectsは索引を管理する。

```sh
cd ~/Projects/poke-client
git rev-parse --show-toplevel
git status -sb
git worktree list
git remote -v
```

別のMacで追加worktreeがまだ存在しない場合は、元のcloneで `git fetch origin` を実行してから `git worktree add ../poke-client feature/host-client` を使う。既存の作業ツリーを上書きしない。

## 実装の境界

- `src/main.tsx`、`src/connection.css` は接続設定と自動接続。⌘, で設定を開く。Mac版のターミナル画面にはモバイル用の補助キーや画面回転補正を入れない。
- `src/TerminalPane.tsx` は既存のタブ、キャラクター、xterm.jsの画面を使用。非表示のタブでもPTYを極端に小さくしない。リモート時はMacのファイルプレビューとドロップを無効にする。
- `src/workspace.ts` は2秒間隔の同期、変更保存、競合処理を担当する。タブのIDはtmux名。表示キャラクター変更時もIDを保持する。×は全端末の一覧からタブを閉じる。シェルは残る。
- `src-tauri/src/host.rs` はTLS、認証、リモートのキーチェーン、再接続と端末入出力を担当する。`src-tauri/src/local.rs` はlocalhost専用のlaunchd登録と識別を行い、`lib.rs` でウィンドウ破棄・アプリ終了を受ける。
- 接続情報は端末別。ユーザーが選択した接続先の認証情報を別ホストに転用しない。アプリIDは `com.poke.hostclient`、Viteの開発ポートは1421。元のPokeの設定やアプリを上書きしない。

## ホストとの契約

新規ホストでは先にPWAを開き、初回のタブ構成を作る。GET /workspace がrevision 0だけを返す状態ではClientが接続を完了できない。ホスト側の `docs/operations.md` と `docs/protocol.md` に初期構築、復旧、通信形式を記載している。

| 操作 | 結果 |
|---|---|
| 停止中のlocalhostに接続 | en0のLANアドレスとポート8843を使用。接続拒否時に既存ジョブを確認し、必要ならホストを登録 |
| 自分で登録したClientのメイン画面を閉じる、または⌘Q | 登録時の識別引数が一致するホストだけ停止。他端末も切断。tmuxは残る |
| 手動起動済み、別Clientが登録済み、またはリモート | Clientの終了時も維持。IPを直接指定した場合もリモート扱い |
| 強制終了 | 停止処理が実行されずジョブが残る可能性あり |
| ホスト再起動 | 認証トークン更新。Clientは再認証を試行し、PWAは再ログインが必要 |

## 検証と残件

- 通常のビルドは `npm ci`、`npm run build`。実端末は `npm run tauri dev` で確認。動作確認用アプリは `npm run tauri build -- --debug --bundles app` で `src-tauri/target/debug/bundle/macos/Poke Client.app` に生成する。ビルド済みアプリやtmpの画像はGitの管理外。
- `cargo test --manifest-path src-tauri/Cargo.toml` はオフラインテスト。`-- --include-ignored` を付けると一時的なlaunchdジョブの検証と既存ホストへの読み取り認証も実施する。実際の接続試験は本番とポート、ジョブ名、tmuxソケット、ワークスペースを分ける。
- 確認済みの範囲は、Tauriからの入出力、タブの双方向同期、再起動後の再接続、非表示タブの寸法、自動接続、設定からのフォーカス復帰、所有ジョブだけの停止とtmuxの継続。
- 画面比較は同一ブラウザー、同じ入力・描画時点で実施。通常、切り替え、終了確認は差分なし。選択画面の差は旧作業ツリーで欠けていたHaruの通常素材。実機の全描画条件での一致は未確認。
- 実際に別のMacから行うリモート接続、キーチェーン更新、CA再発行後の再設定は継続確認対象。デバッグ用アプリの配布署名・公証は未実施。

## 主要な変更

| コミット | 内容 |
|---|---|
| `824827a` | 分岐元のPoke v0.1.12 |
| `e142399` | Mac UIを維持したホスト接続とタブ同期 |
| `6110e5d` | 接続設定、localhost自動起動、リモート認証 |
| `90d1fc8` | Clientが登録したホストだけを通常終了時に停止 |
