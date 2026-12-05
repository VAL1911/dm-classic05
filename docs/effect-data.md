# 効果のデータ化（段階0）：データの形の案

VRChat ワールド版（UdonSharp）と Web 版で同じカードの効果を扱うため、カードの文を実行中に正規表現で読むのをやめ、
事前に変換した「効果のデータ」（`data/effects.json`）を読む形にする。Web 版の動きは変えない。

## 1. 棚卸し（2026-12 時点）

能力の行（同じ文は1つとして数える）：1210行。内訳はキーワード能力 103・説明の行 18・能力 1089。

実行中に文を読んでいる場所：

| 場所 | 中身 | 規模 |
|---|---|---|
| ① `src/effects.js` classifyLine | いつ（timing 19種）・何をする（効果の種類 46種）の分類、キーワード能力 | 全行 |
| ② `src/app.js` effectPlan・parseTarget・splitCond・splitDelayed・delayPlan | 対象・数・条件・予約を文から読み、実行する手順にする | 一般的な効果 約700行 |
| ③ `src/app.js` SPECIALS | 一般化できない個別の処理 | 113種 |
| ④ `src/battle-state.js` has(info, /…/) など | 常在・置き換え・攻撃やブロックの制限・バトルの扱い | 約80か所（常在・盤面の能力 約580行） |

timing の内訳：static 291・enter 195・spell 212・attack 85・destroyed 71・tapAbility 53・silentSkill 21・turnEnd 17・unblocked 17・battle 12・block 12・blocked 9・otherEnter 7・attacked 7・onShieldBreak 6・myTurnStart 5・leave 4・discarded 3・oppTurnStart 1

## 2. データの形

`data/effects.json`：カードの id ごとに、能力の行の配列。再録は初収録の id にまとめ、`alias` で引けるようにする。

```jsonc
{
  "version": 1,
  "cards": {
    "DM-01-001": {
      "keywords": ["blocker", "wbreaker"],          // DMEffects.keywordsOf と同じ（フィルター・常在の判定用）
      "lines": [
        {
          "h": "1fhea4r",             // 文の確認用の短い値（文そのものは cards.json にある。違えばデータが古いのでその場で読み取る）
          "kind": "trigger",          // keyword / mechanic / static / trigger / spell / tt / ss / special
          "prefix": null,             // TT / SS / WS / MM / SV / AC / TR
          "timing": "enter",          // 上の timing 19種（static・spell は kind で表す）
          "optional": true,           // 「〜してもよい」
          "cond": null,               // 条件（下の 2-3）
          "steps": [ { "op": "draw", "n": 1, "upTo": false } ],
          "delayed": null             // 「ターンの終わりに〜」の予約（steps と同じ形）
        }
      ]
    }
  },
  "alias": { "DM-15-001": "DM-01-001" }
}
```

### 2-1. steps（何をするか）

1つの能力を、処理の手順（op）の並びで表す。op は今の効果の種類 46種（`EFFECTS`）を元にし、
effectPlan の中で文から読んでいた細かい違い（「このクリーチャーを」か「選んだクリーチャーを」か、など）は op を分けるか値で持つ。

```jsonc
{ "op": "destroy", "target": { … } }                    // 対象を選んで破壊
{ "op": "move", "target": { … }, "to": "mana", "tapped": true }
{ "op": "selfMove", "to": "hand" }                       // このカード自身
{ "op": "draw", "n": 2, "upTo": true }
{ "op": "buff", "target": { … }, "power": 2000, "until": "turnEnd", "attacking": false }
{ "op": "grant", "target": { … }, "keyword": "slayer", "until": "turnEnd" }
{ "op": "playerFx", "fx": "noCharge", "until": "nextMyTurn" }
{ "op": "ask", "to": "opp", "kind": "pickOppShield", "n": 1 }   // 相手に選ばせる
{ "op": "special", "id": "sunfist-discard", "args": { … } }     // 個別の処理（③）
```

### 2-2. target（対象）

今の parseTarget と同じ中身を、読み取り済みの値で持つ。

```jsonc
{
  "owner": "self" | "opp" | "any",
  "zones": ["battle"],            // battle / mana / hand / shield / grave / deck
  "n": 1, "upTo": false, "all": false,
  "filter": {
    "type": "creature" | "spell" | "gear" | null,
    "civ": ["火"], "minPower": null, "maxPower": 3000, "eqPower": null,
    "tapped": null, "blocker": null, "evo": null, "other": false
  }
}
```

### 2-3. cond（条件）

splitCond で読んでいる「〜であれば」「〜場合」を、種類と値で持つ。例：

```jsonc
{ "c": "countAtLeast", "owner": "self", "zone": "battle", "filter": { "civ": ["光"] }, "n": 3 }
{ "c": "shieldsLess", "than": "opp" }
{ "c": "fiveCivs" }
```

### 2-4. 常在・盤面の能力（④）

battle-state.js が文で判定している能力は、「能力の名前（abil）」と値で持つ。盤面の計算はこの名前で判定する。

```jsonc
{ "kind": "static", "abil": "winAllBattles" }
{ "kind": "static", "abil": "cantAttackCreatures" }
{ "kind": "static", "abil": "powerMod", "scope": { "owner": "self", "filter": { "race": "ドラゴン" } }, "power": 1000, "when": "attacking" }
{ "kind": "static", "abil": "entersTapped", "scope": { "owner": "opp" } }
{ "kind": "static", "abil": "replaceDestroy", "to": "hand", "optional": true, "cost": null }
```

### 2-5. 個別の処理（③）

SPECIALS の113種は、それぞれに名前（id）を付ける。データには id と、文から読み取った値（数・文明など）だけを持つ。
処理の中身は Web 版（JavaScript）と VRChat 版（UdonSharp）でそれぞれ書く。この一覧が VRChat 版で作る処理の一覧になる。

## 3. 移し方

1. `tools/build-effects.js`：今の読み取り処理を「文→データ」と「データ→実行」に分け、「文→データ」で全カードの `data/effects.json` を書き出す。
2. Web 版を①→②→③→④の順に、データを読む形へ切り替える。1か所ごとに単体テスト・自動テスト（2回）・監査（`tools/automation-audit.js`）を通す。
3. 切り替えの間は「今の読み取り」と「データ」の結果が全行で一致するかを比べるテストを置く。全部終わったら実行中の正規表現を消す。
4. 対戦は操作の記録をやり直して盤面を作るので、作り替えの前に始まった対戦も同じ盤面になることを確かめる。
5. Unity 向けに、カードのデータと効果のデータを書き出す（画像の欄は空のまま用意）。

## 4. 決めごと

- op・abil・special の名前は英語の短い名前（コードで使うため）。説明は日本語で、この文書に一覧を置く。
- データに入れるのは「文から読み取ったもの」だけ。盤面の状態で変わるもの（いまのパワー・候補のカード）は実行時に計算する。
- `version` を上げたら、Unity 側の読み込みも合わせて直す。

## 5. 進み具合

- [x] ① 分類とキーワード能力（`data/effects.json` の kind・prefix・timing・effects・optional・conditional・keywords）。
  既定値（null・false・空）は書かない。画像の欄は画像を足すときに追加する。
- [ ] ② 一般的な効果の手順（steps・target・cond・delayed）
- [ ] ③ 個別の処理（special）
- [ ] ④ 盤面の計算（abil）
- [ ] Unity 向けの書き出し
