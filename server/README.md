# Poke PWA と共有ホスト

Mac上のtmuxでCodex CLIやシェルを動かし、iPad・iPhoneのSafariとPoke Clientから同じセッションを操作する。HTTPSとWebSocketを使用し、ポートは8843。ホストはmacOSのログインユーザー権限で動く。信頼できるLANでのみ起動し、外部へポートを公開しない。

## 作業先

| 場所 | 管理範囲 |
|---|---|
| このリポジトリ `poke-pwa` | `server.py`、Safari用の `web/`、ホスト運用、通信仕様 |
| [poke の feature/host-client](https://github.com/hayashikentaro/poke/tree/feature/host-client) | 同じホストに接続するmacOSアプリ。通常の配置は `~/Projects/poke-client` |
| [poke の main](https://github.com/hayashikentaro/poke/tree/main) | ローカルPTYを使う従来のMac版。UIと素材の参照元 |

[セットアップと運用](docs/operations.md) · [通信仕様](docs/protocol.md) · [開発再開・検証](docs/resume.md)

## いつもの使い方

- MacのClientと一緒にホストを終了したい場合は、停止状態からClientで `localhost` を選ぶ。Clientが登録したジョブはウィンドウを閉じるか通常終了すると停止し、iPadも切断される。
- iPadだけで使いたい場合は[手動起動](docs/operations.md#手動起動と停止)してからClientを開く。先に起動済みのホストはClient終了後も動く。
- iPadまたはiPhoneでホーム画面のPokeを開く。タブの実体はMac上のtmux。新しいシェルは通常 `~/Projects` で始まる。作業先へ移動し、`codex` を実行する。補助キーのCodexは文字を入力するだけで、実行にはEnterが必要。

**×でタブを閉じると全端末の一覧から消える。** シェルとその中の作業は残る。最後の1枚を閉じると新たなタブを割り当てる。Macの再起動やシェル終了後のプロセス復元はできない。

## 操作と同期

| 操作 | 挙動 |
|---|---|
| ＋ | 使用中を除く標準8人からランダムに選ぶ。空いているtmux名を再利用するため以前の作業が表示されることがある |
| 顔または名前をタップ | タブを選択。中央に520msの切り替え演出 |
| 選択中の顔をタップ | キャラクター変更。使用中の候補は無効。実際の接続先は変わらない |
| 名前をドラッグ | タブの並べ替え。顔の上のスワイプでタブ列をスクロール |
| 非選択タブの出力が5秒停止 | 待機アニメーションに変化。CLIが入力を要求しているかどうかは判定しない |
| 補助キーの＋／−、⌘＋／− | 端末内の全タブの文字サイズを10〜32pxで変更。初期値18px、短辺600px未満は12px |

開いているタブ、順番、キャラクター割り当てをホストが保存する。選択中のタブと表示サイズは端末別。同じタブで入力すると同じシェルに届くため、複数端末で同時入力する際は注意する。
