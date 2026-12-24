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
server/env/bin/python tests/test_access.py
node --check web/app.js
node test-tabs.cjs
npm ci --prefix tests
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm --prefix tests test
```

- `tests/test_layout.py` は一時ディレクトリのホストで配信範囲・認証・保存・競合を調べる。TLS読み込みとネットワーク設定はテスト用に置き換え、実際のtmuxと秘密情報は使わない。
- `tests/test_access.py` は一時ディレクトリ、空きポート、使い捨てのtmuxソケットでホストを起動し、手元・Tailscale Serve・LANの各経路の許可と拒否、シェルの入出力、停止後のセッション維持を調べる。Serveの通信は同じヘッダーを付けて模擬する。
- `test-tabs.cjs` は端末初期化失敗後の再試行で同じタブが増殖しないこと、未使用キャラクターからの抽選と上限を確認する。
- `tests/ui.cjs` は実サーバーを使わず、ローカルの配信ファイルと模擬通信で切り替え、待機表示、ピッカー、並べ替え、フォント、再読み込み、接続状態、補助キー、タッチ入力とスクロール、終了確認の配置と確定を検証する。
- `server/smoke.py` は稼働中のホストにログインし、実際のkikuセッションにコマンドを送る。通常の回帰テストには含めない。隔離した検証用ホストでのみ使う。

## Tailscale対応（2026-12-24）

`tailnet` ブランチで、[Tailscale経由の接続](remote-access.md)と `127.0.0.1` の待ち受けを追加した。LANの8843番は、実機で切り替えを確認するまで残す。

- 現在は旧ホストを止めず、新版を[別ジョブで並行稼働](remote-access.md#稼働中のホストを止めずに並べて動かす)している。
- 確認済み：実際のServe経由での証明書、偽装ヘッダーの除去、別アカウントの拒否、隔離ホストでのログインとシェルの入出力。Mac版の `localhost` 接続と公開証明書の検証。
- Tailscale経由ではパスワードを求めない。Cookieに頼らないため、変更操作とWebSocketのOrigin検査を外さない。
- 未確認：iPad・iPhoneのホーム画面からの操作、外出先の回線、スリープ復帰。
- 反映順：ホストの再起動が先、新しいMac版の導入が後。新しいMac版の `localhost` は8845番を使うため、古いホストにはつながらない。旧Mac版は8843番が有効な間は使える。
- 後始末：`lan: false` での運用を確認したら、LANの待ち受け、`certificates.sh`、`lan-ip.sh`、Mac版の独自CA対応を削除する。
- `tests/ui.cjs` は、Tailscale対応前の `f257bfb` でも最初の `#plus` のタップで時間切れになる。原因は未調査。

## 到達点と残件

- PWAのタブ、入力補助、HTTPS、認証、再接続、ホスト保存を実装。2ブラウザーの模擬端末による同期・競合テスト、Mac版との実tmux接続と分離環境での終了テストを実施済み。
- Mac版との比較はMacの表示を基準とする。モバイルは縦横表示、小画面のタブ幅、キーボード補正、補助キーを独自に持つ。Haruの通常時は静止画。通常用の素材はpokeのGit履歴に存在する。
- iPhone実機、日本語IME、外付けキーボード、長時間スリープ復帰、別Macからのリモート接続は継続確認対象。ファイル転送、Mac上のパスのプレビュー、外部キャラクター同期、オフライン端末は未実装。
- 初期構築の改善候補は、workspace未作成時にMac版だけでも安全に初回保存できるようにすること。現状の手順は[通信仕様](protocol.md)を参照。

## iPad・iPhoneのホーム画面アイコン

2026-12-16 23:33 JST、poke-pwa の main、保存前 HEAD は 5c62974。iPadとiPhoneの両方で、利用者が同じWebクリップのインストールとアイコン表示に成功した。再設定時もこの方法を使う。

1. [接続手順](operations.md#ipadiphoneから接続)に従い端末でPokeのCAを信頼する。Macの `private/Poke-iPad.mobileconfig` は両端末共通。接続先が現在のLANのHTTPS URL（8843）と一致するか確認する。IP変更時はURLと証明書を見直す。
2. プロファイルには `com.apple.webClip.managed` の Icon に [180px PNG](../web/apple-touch-icon-180-v2.png) を埋め込み、FullScreen と IsRemovable を有効にした。署名なし。パスワードや鍵は含めない。Tailscale用のURLでは [配布ツール](remote-access.md#アイコンを入れる) を使う。
3. 同じLAN内で既存のサーバー証明書を使い、このファイルだけを一時的にHTTPS配信する。今回の配信は launchd の `local.poke.webclip.temp` で8844番の `/Poke-iPad.mobileconfig` を1時間限定で公開。Content-Type は `application/x-apple-aspen-config`。配信内容と原本の一致を確認済み。期限後の再配信には一時サーバーの再起動が必要。
4. 端末のSafariでダウンロードを許可し、8分以内に「設定」→「プロファイルがダウンロード済み」→「インストール」。ホーム画面のPokeを確認する。

iPadでは通常の「ホーム画面に追加」で画像名を変更しても改善せず、AirDropも失敗した。原因は未確定。既存の未追跡ファイル web/apple-touch-icon-180-v1.png と web/apple-touch-icon.png は保存対象外。

## 端末切り替え時のちらつき（2026-12-16 23:48 JST、保留）

poke-remote の main（統合直前 46ad3ed、作業ツリーはクリーン）に旧 poke-pwa の 7e14d88 を統合。上記プロファイルの保存場所は旧ホスト基準。移行後は [移行ガイド](migration.md) を参照。

- 同じtmuxウィンドウの行列数は全端末で共有される。window-size が latest のため、iPadや縦向きiPhoneからMacへ戻った直後に、小さい画面の右や下にドットの余白が一瞬見える。フォーカス通知から再描画までの時間差が原因と推定。
- [PWA](../web/app.js) と旧Mac版 feature/host-client の 06f966f で、前面復帰・タブ選択・端末のクリック時に FocusIn を送る対応を実施。Mac版の修正はタブ終了機能の追加時に統合版にも反映済み。分離したtmuxで172・124・48列への切り替えを確認。利用者から改善と一瞬の表示残りの報告あり。
- 利用者の判断で追加対策は保留。再検討する場合は端末切り替え時の描画を計測し、再描画まで直前の画面を保持する案を評価する。

## 全画面Codexのタッチスクロール（2026-12-17、保留）

iPad・iPhoneのスワイプは、Codexの全画面表示で Page Up／Page Down を1回送る。通常の端末ではtmuxの履歴を数行ずつ移動する。全画面時の指に追従するスクロールは保留。再開時は、Codexがホイール入力を受け取れるかを確認し、小刻みなホイール入力に変換した場合の実機での応答を評価する。

## 2026-12-17の稼働状態

- 保存前の統合版 `main` は `ea61404`。稼働ホストとMacクライアントは統合版へ切り替え済み。接続先と切り戻しは[移行ガイド](migration.md#このmacでの移行)を参照。旧ホストでは閉じたタブが復帰する現象があり、統合版への切り替え後に利用者が解決を確認した。終了APIと最後のタブへの再接続は分離したtmuxで検証した。
- iPad・iPhoneの補助キー、接続ドット、タッチ操作は[操作一覧](../server/README.md#操作と同期)を参照。キーボードを閉じる処理、キャラクター選択の閉じる記号、終了確認のレイアウトはChromiumで確認済み。フローティングキーボードの表示位置はiPadOS側で操作する。最新の見た目と入力の実機確認は継続対象。
- 描画のちらつきと全画面Codexの滑らかなスクロールは上記の保留事項を参照。未コミットの終了ダイアログ名の変更と対応するUIテストは作業ツリーにあり、この記録のコミットには含めていない。
