# Macホストと2種類のクライアントの通信

[運用](operations.md) · [開発とテスト](development.md)

`server/server.py` が `web/` を配信する。待ち受けは `http://127.0.0.1:8845`。ホストのMac自身とTailscale Serveが使う。Mac版はTauri内蔵のReact画面からRust経由で同じAPIに接続する。通信仕様を変更するときは `web/app.js` とMac版の `client/src/workspace.ts`、`client/src-tauri/src/host.rs` を照合する。

| 経路 | 契約 |
|---|---|
| POST /login | 本文はパスワード（Tailscale経由では照合しない）。成功でSecure・HttpOnly・SameSite=StrictのCookieを発行。誤りは401 |
| GET /session | 認証済みなら204、それ以外は401 |
| GET /workspace | 認証済みのタブ構成。ホストの初回起動時に、タブ1枚の構成が作られる |
| PUT /workspace | revision、labels、orderを検証。成功時はrevisionを1増やしてファイルを置換。競合は409と最新状態、不正な構成は400 |
| WSS /term?tab=識別子 | 認証とOriginを検証。tmuxの名前を指定してPTYに接続。入力とサイズはJSON、出力はバイナリ |

接続の可否は、次の経路に分けて判定する。

| 経路 | Host | 条件 | Origin |
|---|---|---|---|
| ホストのMac | `127.0.0.1:8845` | `X-Forwarded-*` と `Tailscale-*` がない | `http://127.0.0.1:8845` |
| Tailscale Serve | `remote.json` の `host` | `Tailscale-User-Login` が `login` と一致し、Funnelではない | `https://<host>` |
| 同一LAN（任意） | `<LAN IP>:8845` または `<LocalHostName>.local:8845` | `remote.json` に `"lan": true` があり、接続元がプライベートIPv4で、`X-Forwarded-*` と `Tailscale-*` がない | `http://<host>` |

Tailscale Serveの経路は認証済みとして扱い、Cookieを求めない。ホストのMacと同一LAN（HTTP・平文）からはパスワードのログインが必要。POST、PUT、WebSocketのOriginは上の表と一致させる。通常のHTTP本文上限は1024バイト、WebSocketは1メッセージ65536バイト。heartbeatは20秒。

終了確認後の PUT /workspace は `{"revision":3,"close":"mugi"}` の2項目だけを送る。ホストはリビジョンと表示中のタブ名を照合し、該当するtmuxセッションを終了する。最後の1枚は同じ名前で新規接続する。競合時は409を返し、終了要求を自動再送しない。通常の一覧保存や通信切断では終了しない。

## タブの識別

例ではmugiというtmuxセッションにRuneを表示する。orderは開いているセッション名の重複なしの配列。labelsは閉じたものも含む全9キーの一対一の対応。voidは互換用で、通常の抽選は8人。選択タブ、文字サイズ、画面の待機判定は共有しない。

```json
{
  "revision": 3,
  "order": ["mugi", "sora"],
  "labels": {
    "mugi": "rune", "rune": "mugi", "sora": "sora",
    "yuzu": "yuzu", "nagi": "nagi", "haru": "haru",
    "kiri": "kiri", "kiku": "kiku", "void": "void"
  }
}
```

表示中のPWAとClientは約2秒間隔で確認する。競合は先に保存されたホスト側を優先する。既にあるtmuxセッションを自動で一覧に加えることはない。

入力例は `{"data":"pwd\r"}`、リサイズは `{"cols":90,"rows":32}`。サーバー側は各辺を2〜500に制限する。通信の切断時は接続用プロセスを終了する。tmuxサーバー名は `poke-pwa`。同じ名前を再度指定すれば既存セッションに接続し、存在しなければ新規作成する。
