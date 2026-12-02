# DM クラシック05 対戦 — 接続テスト（試作）

部屋を作る・参加する・操作を送り合う、を確かめるための試作です。カードは仮の40枚です。

## 構成
- `src/net.js` … 通信アダプタ。Firebase 版と local 版（同じブラウザのタブ同士・確認用）が同じ形で動く
- `src/proto-state.js` … 操作の記録から盤面を作る純粋関数（シャッフルは部屋の乱数の種で決まる）
- `src/proto.js` / `index.html` … 試作の画面
- `src/firebase-config.js` … Firebase の Web アプリ設定
- `database.rules.json` … Realtime Database のセキュリティルール

## データの形（Realtime Database）
```
rooms/<部屋コード>/meta      { host, seed, createdAt }      … 作成時に1回だけ書ける
rooms/<部屋コード>/players/<uid> { name, online, joinedAt }  … 本人だけ書ける。切断時 online=false
rooms/<部屋コード>/actions/<pushキー> { t, by, at, ... }      … 参加者が追記のみ（書き換え不可）
```
`/rooms` そのものは読めないので、部屋コードを知らない人は部屋を探せません。

## 確認のしかた
1. Firebase コンソール → Realtime Database → ルール に `database.rules.json` の中身を貼って「公開」
2. このフォルダで `python -m http.server 8000` を実行し、`http://localhost:8000` を開く（localhost は最初から承認済みドメイン）
3. **2人目は別のブラウザかシークレットウィンドウで開く**（同じブラウザのタブ同士だと同じ匿名ユーザーになるため）
4. 片方で「部屋を作る」→ 招待URLかコードをもう片方へ → 「参加する」→ 2人とも「着席する」
5. ドロー・マナチャージ・ターン終了・チャットを試し、両方の「同期チェック」の値が一致していればOK

`?net=local` を付けると Firebase を使わず、同じブラウザのタブ同士で動きます（開発用）。
