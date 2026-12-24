# Poke Remote

## 作業開始時に必ずユーザーへ知らせる未処理

このリポジトリで作業を始めたら、依頼の内容にかかわらず、最初の返答で次の残件を知らせる。先に確認コマンドで現状を見て、解消済みなら知らせずに該当項目を削除する。全項目がなくなったら、この節も削除する。停止と削除は、ユーザーの了承を得てから行う。

- **不要になった配布ジョブ `local.poke.webclip.temp` の停止**（2026-12-24記録）　旧LANのURLのアイコンを8844番で配り続けている。1時間で終了しても自動で起動し直す。確認は `launchctl list local.poke.webclip.temp`、停止は `launchctl remove local.poke.webclip.temp`。
- **一時worktree `~/Projects/poke-remote-tailnet` の削除**（2026-12-24記録）　稼働中のホストがこのフォルダから動いている間は消さない。`launchctl list local.poke.tailnet` が未登録になってから（次のMac再起動後など）、[手順](docs/remote-access.md#現在の稼働状態)に従って削除する。

## 作業の指針

- [README](README.md)、[再開資料](docs/resume.md)、[移行ガイド](docs/migration.md) と対象ディレクトリの作業指示を確認する。新規開発の対象はこのリポジトリ。元の公開版・旧作業ツリーとは分ける。
- Mac版の既存UIを基準にする。端末入出力はTauriアプリ、モバイル画面は模擬通信または分離したホストで確認する。実際のセッションにテスト入力を送らない。
- server/private、仮想環境、画面キャプチャ、ログは管理外。webはそのまま配信されるため、個人の設定や鍵、非公開資料を入れない。
- 変更の保存先は非公開のorigin。公開版への反映は別途明示されたときだけ行う。
