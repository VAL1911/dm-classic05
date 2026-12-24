# CLAUDE.md — dm-classic05 の作業の約束ごと

デュエル・マスターズ クラシック05 のパック開封・所持リスト・デッキ構築・オンライン友人対戦（Firebase）の Web アプリ。
GitHub Pages で公開（リポジトリ val1911/dm-classic05）。対戦相手は身内なので、強い不正防止は要らない。

## 返答・やり取り

- **返答は日本語で書く**（英語は読めない）。コミットメッセージも日本語。
- 見た目の**動き（アニメーション）を変えるときは、push する前に動きを確かめられるモックで合意してから実装する**。
  ユーザーが「モックなしで進めてよい」と言った場合と、レイアウトがほぼ今のままの小さな UI 調整はこの限りではない。
- 指示が具体的なら確認せずに進める。高くつく・取り返しがつかない作業であいまいな点があるときだけ先に聞く。
- 判断に迷うカード（キーワードの区分など）は一覧にしてユーザーに判断を聞く。
- 「1手戻す」の相手承認制は作らない（VC で話しながら遊ぶ前提）。

## セッションの分け方と引き継ぎ（2026-12〜）

- 作業は2つのセッションに分けている：**Web版のメンテナンス**（不具合報告・UI/UX）と **VRChat版の仕様・制作**。会話は共有されないので、決めたことは必ず docs に書く。
- **依頼を受けて作業を始める前と、push する前に、毎回 `git pull` する**（もう一方のセッションの変更を取り込むため。pull せずに push するとぶつかる）。
- **ルールの判断・カードの処理の解釈を決めたら `docs/rules-decisions.md` に追記する**（Web版のセッションが書く。VRChat版も同じ判断に従う）。
- VRChat版の合意・未決は `docs/vrchat-spec.md`。VR体験のために Web版と変えるところは、ここに差分として書く。
- VRChat版の作業を始める前に `git pull` し、`docs/vrchat-spec.md` と `docs/rules-decisions.md` を読む。
  カードの処理は `data/effects.json` と `src/battle-state.js` の `rules` を土台にし、文章の解釈ではなくコードとデータで引き継ぐ。
- Web版で効果の不具合を直したら、VRChat版にも同じ修正が要るか（VRChat側の作業が進んでいれば）を確かめる。

## ファイルの構成

- `src/battle-state.js`：対戦の盤面。**操作（action）の記録を最初から再生して盤面を作る**（決定的。乱数は seed から）。
  ルールの判定は `rules` にまとめて書き出している（power・breakers・battleKills・gZero・prefixActive など）。
- `src/app.js`：画面のすべて。効果の自動処理（`hintsFromAction` → `effQueue` → `runStep`、`SPECIALS` 表、相手に選ばせる `ask`）、
  演出（`fxOnAction` の帯、`mvRun` のカードの動き）、描画。
- `src/effect-parse.js`：能力の文から値（対象・条件・予約・一時効果・相手に選ばせる効果など）を読む処理。ブラウザに依存しない（`tools/build-effects.js` でも使う）。
- `src/guide.js`：ホームと「遊び方」（操作説明・デュエマのルール・クラシック05の仕様）の画面と文章。説明図は `assets/guide/*.jpg`（対戦画面などの画像に番号を重ねる）。
  **操作や画面を変えたら、`src/guide.js` の説明も直す**（見た目が大きく変わったら画像も撮り直す）。
- `src/net.js`：通信（Firebase とテスト用のローカル）。`src/storage.js`：ブラウザ内の保存。
- `src/app.css`、`src/index.template.html` → `tools/build-html.js` で **`dist/index.html` と `index.html` に1ファイルへまとめる**。
- `data/cards.json`：カードのデータ（能力の文の行 `text`、ルビ）。キーワード能力のフラグはなく、能力の文の行から読み取る。
  **作られたファイルなので直接直さない**。元は `raw/*.tsv`（DM Wiki から取得したカード表）・`raw/extra/extra.tsv`（パック以外）・`raw/ruby/ruby.tsv`（ルビ。「カード名<TAB>読み」）で、`node tools/build-cards.js` で作り直す。
  単体テストで「作り直した結果と同じか」「漢字を含むカード名にルビがあるか」を確かめている。
- `data/effects.json`：効果のデータ（カードの文を読み取った結果。`tools/build-effects.js` で作る）。形は `docs/effect-data.md`。VRChat 版でも使う。
- 不具合報告用のログ：対戦の ☰ メニュー「不具合報告用のログを書き出す」で JSON を書き出せる。`node tools/replay-log.js ログ.json [何手目まで]` で盤面を最初から再生して様子を出す（`build` は index.html の `dm-build` の値）。
- `docs/automation-status.md`：効果の自動処理の状況（`node tools/automation-audit.js` で作り直す）。
- キーワード能力の区分は dmwiki も参照する：https://dmwiki.net/%E3%82%AD%E3%83%BC%E3%83%AF%E3%83%BC%E3%83%89%E8%83%BD%E5%8A%9B

## 手順（変更したら毎回）

0. カードのデータやルビを直したら、`raw/` のファイルを直して `node tools/build-cards.js` で `data/cards.json` を作り直す
0. カードの文の読み取り（src/effects.js など）を変えたら `node tools/build-effects.js` で `data/effects.json` を作り直す（古いと単体テストが落ちる）
1. `node tools/build-html.js`（src を変えたら必ず。index.html と dist/index.html も一緒にコミットする）
2. `node --test tests/*.test.js`（単体テスト。すべて通ること）
3. 自動テスト（約1分半）。最後に「すべての確認が通りました」と出ること。**念のため2回通す**。
   ```
   CHROME_PATH=/usr/bin/google-chrome NODE_PATH=$(npm root -g) timeout 300 node tests/e2e.js
   ```
   - 山札の並びは seed 42 で固定（省略する確認がない並び）。`E2E_SEED=random` で毎回ばらばら、`E2E_SEED=数` で指定。
     盤面に関わる処理を変えたら、`E2E_SEED=random` でも何回か通すと、並びに頼った見落としに気づける。
   - 失敗時の画面は `FAILSHOT=/tmp/fail` をつけると撮れる。止まった時は最後に `STUCK` の行（操作の数・止めている理由）が出る。
   - `E2E_TIME=1` で確認ごとの経過秒と、2.5秒以上かかった操作（`SLOW`）が出る（遅い所を探す時に）。
   - テスト用の通信（`?net=local`）は、操作を1件ずつ別の項目に書く（同時に書いても消えない）。`?seed=数` で部屋の seed を固定できる。
   - 画面は操作する前に前に出す（裏のタブは描画が間引かれ、クリックが毎回数秒遅れる）。出ていれば押す操作は `clickIf` / `drain` を使う。
4. 効果の自動処理を変えたら `node tools/automation-audit.js` で docs を作り直す。docs の「読み落としの疑い」が0行であること（単体テストでも確かめる）。
   疑いの行を確かめて正しく処理していたら、`REVIEWED_OK` に理由と一緒に足す。
5. コミットして `git -c push.negotiate=true push`。

## はまりどころ

- **Firebase は `undefined` を書き込めない**。操作に `undefined` の項目を入れない（`pay` は `withPay(a, pay)` を使う、
  条件で付ける項目は値があるときだけ足す）。テスト用のローカル通信も `undefined` を拒否するので、自動テストで気づける。
- カードを持たない操作（attackGo など）は、`applyAction` の最初の switch（カードなし）に書く。カードの switch は `a.k` が要る。
- 相手に選ばせる確認・置き換えの確認は、答えた直後に盤面が更新されるまで二重に聞かないよう `bt.askDone` / `bt.offerDone` で防いでいる。
- 盤面は操作のたびに全部描き直す。動く演出は `#mv-layer` に複製を置いて動かし、本物は `mvHide` で着くまで隠す。
  CSS のアニメーションは描き直しで最初からやり直さないよう、経過時間を負の `animation-delay` で渡している。
- 能力の文の読み取りは正規表現。新しく処理を足したら、同じ書き方の別のカードにも効いてしまわないか確かめる。
- 監査の「自動」は「処理の手順を作れる」という意味で、**文のとおりかまでは保証しない**（主語・対象の条件・種族の誘発を読み落としたことがある）。新しく処理を足したら、手順の説明（desc）が文と合っているかも見る。
- 「自動になっている」と答える前に、**実際に処理しているコードがあるかを確かめる**（以前、文の中の説明文用の処理をキーワードの処理と取り違えたことがある）。

## モデルの使い分けの目安

- Opus：ルールの処理（攻撃・効果・ターン進行・置き換え・ask）に手が入る作業、原因の分からない不具合。
- Sonnet：見た目・配置・文言の調整、フィルターなど範囲のはっきりした画面の機能、原因が画面側の不具合。
