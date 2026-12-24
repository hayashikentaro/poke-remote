# セットアップと運用

[概要](../README.md) · [外からの接続](remote-access.md) · [通信仕様](protocol.md) · [開発とテスト](resume.md)

## 既存環境の確認

作業場所はMacの `~/Projects/poke-remote/server`。認証情報と実行環境はGitの管理外。既存環境では証明書の生成をやり直さない。[旧配置からの移行](migration.md) を確認する。

```sh
cd ~/Projects/poke-remote/server
launchctl list local.poke.pwa
bash lan-ip.sh
tmux -L poke-pwa list-sessions
openssl x509 -in private/server.pem -noout -dates -ext subjectAltName
```

ランチャーが未登録、またはtmuxの初回起動前なら一覧コマンドは失敗する。表示中のキャラクターとtmux名は別。確認した名前を使って、例えば `tmux -L poke-pwa attach -t mugi` で接続できる。離脱は標準設定でCtrl+Bの後にD。

## 初めてホストを構築する場合

1. macOSにPython 3.14、OpenSSL 3、tmuxを用意する。Codexを使う場合はMac側にCLIを導入してサインインしておく。Poke Clientのlocalhost指定は上記の配置と既定のLANインターフェースを使う。
2. 次のコマンドで仮想環境を作る。起動スクリプトが参照するのは `env`。
3. 新規環境だけで `bash certificates.sh` を実行する。この処理はCA、サーバーの鍵と証明書、接続パスワードを生成し、CA秘密鍵を破棄する。既存の同名ファイルは上書きされる。

```sh
cd ~/Projects/poke-remote/server
python3.14 -m venv env
env/bin/python -m pip install -r requirements.txt
openssl version
test ! -e private && bash certificates.sh
```

4. 手動でホストを起動し、まずSafariのPWAでログインする。新規環境ではPWAが最初のタブを生成して保存する。`private/workspace.json` が作られた後にMac版Clientを接続する。現行Clientは初期化前のデータを読み込めない。

## 手動起動と停止

起動する場合はserverディレクトリで次を実行する。ログイン時の自動起動は設定していない。

```sh
launchctl submit -l local.poke.pwa -- /bin/bash "$PWD/run.sh"
```

停止する場合は先に自動再接続するlocalhostのClientを閉じる。手動起動したジョブは次のコマンドで停止する。実行中のPWAとリモートClientも切断される。

```sh
launchctl remove local.poke.pwa
```

Client起動前に同名ジョブが登録済みなら、Clientは所有権を引き継がない。Clientが自動登録した場合だけ識別引数を照合して終了時に削除する。強制終了ではジョブが残る場合がある。サーバーの停止でtmuxは終了しない。

## iPad・iPhoneから接続

外出先と自宅の両方で使う場合は [Tailscaleの手順](remote-access.md) に従う。以下は移行中だけ残している、LAN専用の従来手順。

1. Macから対象端末に `private/Poke.cer` だけをAirDropする。自分で発行した証明書であることを確認し、プロファイルをインストール。「設定 → 一般 → 情報 → 証明書信頼設定」で該当するPoke Local CAを信頼する。
2. Macで `printf 'https://%s:8843/\n' "$(bash lan-ip.sh)"` を実行し、表示されたURLを同じLANのSafariで開く。
3. 共有メニューの「ホーム画面に追加」で「ウェブアプリとして開く」を有効にする。ホーム画面から開き、Macで管理する `private/password.txt` のパスワードを入力する。鍵・パスワードファイルを配布しない。

ホーム画面でPokeの画像が表示されない場合は、iPadとiPhoneで動作確認済みの[アイコン埋め込みWebクリップ手順](resume.md#ipadiphoneのホーム画面アイコン)を使う。

Mac版は⌘, から接続設定を開く。別のMacからはホストのts.netの名前、ポート443、パスワードを指定する。同じMacでは `localhost` を使う。

## メンテナンス

- **閉じたタブが復帰する**　`launchctl list local.poke.pwa` で統合版の `server/run.sh` が稼働しているか確認する。Mac版は `/Applications/Poke Client.app` から起動し、iPad・iPhoneはPokeを開き直す。旧版からの切り替え手順は[移行ガイド](migration.md)を参照。
- **パスワード変更**　ジョブ稼働中に `env/bin/python tools/change_password.py` を実行し、Macの非表示ダイアログで2回入力する。サーバーを再起動し、ログインを確認する。失敗時には旧ファイルへの復旧を試みる。PWAは再ログインし、リモートClientの保存パスワードも更新する。
- **Web版の更新**　HTMLは毎回サーバー側の最新版を取得する設定。Pokeは前面復帰時と表示中30秒ごとにJS・CSSの参照先を確認して、版が変わったら入力や保存処理が終わった時点で画面を読み直す。
- **接続が切れた**　Cookieの期限は30日。ホストの認証トークンは private/auth-token.json（権限0600）に保存し、ホスト再起動後も同じCookieを受け付ける。パスワード変更時はトークンを更新する。画面復帰後の再接続、Macのスリープ状態、`private/server.log`、LANのアドレスを確認する。
- **IP変更・有効期限切れ**　証明書は365日有効。停止後に `private/` を保護して退避し、serverディレクトリで `bash certificates.sh` を実行するとCAとパスワードも更新される。新しい公開CAを各端末へ配布し、古い信頼設定を削除する。既存のworkspace.jsonは残す。
- **403**　サーバーは経路ごとに[接続条件](protocol.md)を検証する。Tailscale経由は[対処方法](remote-access.md#つながらないとき)を参照。LANでは送信元、Host、Originを確認する。ネットワークや接続先を見直す。認証やTLS検証を無効化しない。
- **バックアップ**　通常のGit履歴からはタブを復元できない。必要に応じ `private/workspace.json` を個別に保護して退避する。タブ情報に端末履歴や実行中のプロセスは含まれない。

### 画面更新の調査

`touch server/private/frontend-trace` で1時間、配信中のホストの `server/private/server.log` に時刻、接続元IPv4の末尾、端末種別の推定、HTML・JSの取得、更新確認、ログイン、同期のHTTPステータスを記録する。同期は接続元ごとに15秒に1回まで。入力内容、Cookie、任意のクエリ文字列は記録しない。早期停止は `rm server/private/frontend-trace`。

### PWAの自動更新

ホストは web/ のファイル内容から版識別子を自動生成する。HTMLは no-store で返し、HTMLから読み込むローカル資産には版識別子を付ける。通常の /workspace 同期応答に X-Poke-Frontend が含まれ、実行中の版と異なる場合は入力欄のフォーカス、ダイアログ、未保存のタブ変更が解消した時点で新しいURLへ移動する。選択タブと認証Cookieを維持する。旧版には更新検知機能がないため、初回のみ最新版のHTMLを読み込む必要がある。
