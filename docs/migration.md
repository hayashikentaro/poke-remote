# リポジトリ移行と既存ホストの引き継ぎ

## 履歴と配置

2026-12-16に、Mac版の `8065524` とPWA版の `ec9cb9d` を元のコミットIDのまま統合した。新規開発先は [poke-remote](https://github.com/hayashikentaro/poke-remote) のmain。元の公開リポジトリに既にあるコミットの公開範囲は変わらない。

| 旧配置 | 統合後 |
|---|---|
| `poke/` main | そのまま。ローカルPTY版の独立した開発先 |
| `poke-client/` feature/host-client | `client/`。旧worktreeは履歴参照・切り戻し用 |
| `poke-pwa/server.py`、起動・証明書・パスワード変更ツール | `server/` 配下。運用コマンドの実行場所もここ |
| `poke-pwa/web/` | `web/`。配信URLは変更なし |
| `poke-pwa/docs/`、UIテスト | `docs/`、`tests/`、`test-tabs.cjs` |

`git log --follow -- client/src/TerminalPane.tsx` と `git log -m --follow -- server/server.py` で移動前の変更を追える。元の公開版は今回の作業環境で読み取り用のupstreamとして登録した。新しいcloneには追加remoteは引き継がれない。元のmainはディレクトリ構成が異なるため、変更を取り込む際は必要な差分をclient配下に対応付ける。

## このMacでの移行

- 2026-12-17に、共有ホストを統合版の `server/run.sh` へ切り替え、統合版のMacクライアントを `/Applications/Poke Client.app` にインストールした。同じポート、CA、ワークスペース、tmuxソケットを引き継ぎ、切り替え前に開いていた5つのペインとシェルのPIDを確認した。
- `server/private` は旧 `~/Projects/poke-pwa/private` へのローカルリンク。Gitには含まれない。移行中の両者は同じパスワード、CA、秘密鍵、workspace.jsonを使う。リンク先を削除しない。証明書の再生成やパスワード変更は両方に影響する。
- 現在は統合版のホストをlaunchdに手動登録している。稼働中のパスは `launchctl list local.poke.pwa` の ProgramArguments で確認する。ホストを入れ替えるときは [運用手順](operations.md) に従い、旧プロセスが8843番を解放してから次のジョブを起動する。再起動後はPWAで再ログインする。Dockから古いデバッグ版が起動する場合は、登録先を `/Applications/Poke Client.app` に変更する。
- 旧配置への依存を解消する際は両ホストを止め、リンク先を保護してバックアップする。新しい管理外ディレクトリに運用ファイルだけを移し、権限と動作を確認する。旧ディレクトリのテストデータやキャプチャは移行不要。
- 切り戻しは新しいジョブを停止し、旧配置で手動起動する。旧ホストのタブ終了は一覧から外す動作のため、同じ枠を追加すると以前のシェルが再表示される。共有していた状態を分離済みなら、戻す前に最新の認証設定とタブ構成を確認する。

別のMacへの新規導入では旧リポジトリや上記リンクは不要。[新規セットアップ](operations.md) を使う。
