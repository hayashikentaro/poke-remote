# Poke Remote

Macで動くCodex CLIなどのAIエージェントやシェルを、Mac・iPad・iPhoneから操作するターミナル。どの端末からも同じtmuxセッションにつながり、タブの並びとキャラクターを共有する。

*Run AI agent CLIs and shells on your Mac, and operate the same tmux sessions from a Mac app, iPad or iPhone. Remote access goes through your own Tailscale network. The interface and documentation are in Japanese.*

![Poke Clientの画面](client/docs/images/poke-screenshot.png)

- タブごとにキャラクターと色が付き、並行して動く作業を見分けやすい。
- 裏のタブの出力が止まると、キャラクターが動いて知らせる。
- 端末を持ち替えても、アプリを終了しても、tmuxの中の処理は続く。

## 使う前に

**接続できた端末は、Macのシェルをあなたの権限で操作できる。** 次の前提で作っている。

- 自分だけが使うMacで動かす。他人と共有するMacや、信用できないプログラムを隔離して動かすMacでは使わない。
- 外からの接続は、自分の[Tailscale](docs/remote-access.md)ネットワークに限る。インターネットに公開しない（Funnelを使わない）。
- 各端末の画面ロックを有効にする。

個人が作っている試作品で、動作は保証しない。

## 導入

### 1. ホストを用意する

[Homebrew](https://brew.sh/)でtmuxとPythonを入れ、このリポジトリを置いて初期設定を実行する。

```sh
brew install tmux python
git clone https://github.com/hayashikentaro/poke-remote.git
bash poke-remote/server/setup.sh
```

置き場所は自由。ただし「書類」「デスクトップ」「ダウンロード」の中は、macOSの保護で起動に失敗することがあるため避ける。移動したら `setup.sh` をもう一度実行する。

### 2. Macアプリを入れる

1. [Releases](https://github.com/hayashikentaro/poke-remote/releases/latest)の `.dmg` を開き、`Poke Client` を「アプリケーション」に入れる。Apple SiliconとIntelの両方に対応する。
2. アプリを開く。Appleの公証を受けていないため、初回は警告が出て開けない。警告を閉じる。
3. 「システム設定」→「プライバシーとセキュリティ」を開き、下の方にある `Poke Client` の「このまま開く」を押す。macOS 15以降は、右クリックの「開く」では起動できない。
4. Hostが `localhost` のまま「CONNECT」を押す。ホストが起動し、最初のタブが開く。

公証のないアプリを開きたくない場合は、[ソースからビルド](client/README.md#ビルド)する。

### 3. iPhone・iPadからつなぐ

[Tailscaleの設定](docs/remote-access.md)に従う。Macアプリを使わず、iPhoneとiPadだけで使うこともできる。

## どの端末がホストを止めるか

- **Macアプリからホストが起動した場合**は、アプリを終了するとホストも止まり、ほかの端末も切断される。
- **先に[手動で起動](docs/operations.md#手動起動と停止)した場合**は、アプリを終了しても動き続ける。iPhone・iPadだけで使うときはこちら。
- どちらでもtmuxの中の処理は続く。Macを再起動すると失われる。
- タブを×で閉じると、全端末でそのシェルと実行中の処理が終了する。

## 構成

| 場所 | 役割 | 資料 |
|---|---|---|
| [client/](client/) | Tauri・React製のMacアプリ | [使い方とビルド](client/README.md)・[設定](client/docs/configuration.md) |
| [server/](server/) | Python・aiohttp・tmuxのホスト | [操作](server/README.md)・[運用](docs/operations.md)・[通信仕様](docs/protocol.md) |
| [web/](web/) | iPhone・iPad用の画面。ホストが配信する | [操作](server/README.md) |
| [tests/](tests/) | 実際のシェルに触れない回帰テスト | [開発とテスト](docs/development.md) |

Macだけで使う場合は、ホストのいらない[Poke](https://github.com/hayashikentaro/poke)もある。

## ライセンス

[MIT](LICENSE)。同梱のフォントとライブラリは[それぞれのライセンス](THIRD_PARTY_NOTICES.md)に従う。
