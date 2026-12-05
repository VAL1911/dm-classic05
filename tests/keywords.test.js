// キーワード能力の判定（DMEffects.keywordsOf）の確認：npm test
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require(path.join(__dirname, '../src/effects.js'));
const E = globalThis.DMEffects;
const cards = require('../data/cards.json').cards;
const byName = (n) => { const c = cards.find((x) => x.name === n); if (!c) throw new Error('カードがありません: ' + n); return c; };
const has = (name, key) => E.keywordsOf(byName(name)).includes(key);
/** そのキーワードを持つカードの種類数（同名は1つ） */
const kinds = (key) => new Set(cards.filter((c) => E.keywordsOf(c).includes(key)).map((c) => c.name)).size;

test('チャージャーは15種、名前だけのアクア・チャージャーは含まない', () => {
  assert.strictEqual(kinds('charger'), 15);
  assert.ok(!has('アクア・チャージャー', 'charger'));
  assert.ok(has('アクア・チャージャー', 'strigger'));
});
test('光ブロッカー・ドラゴン・ブロッカー・火・自然ブロッカーはブロッカーに含める', () => {
  assert.ok(has('邪獄ギリアム', 'blocker'));
  assert.ok(has('光器サーシャ', 'blocker'));
  assert.ok(has('バウンサー・イール', 'blocker'));
});
test('クリーチャー自身が条件つきで得るキーワードは数え、他に与えるだけ・クロスギア・呪文は数えない', () => {
  assert.ok(!has('フル・ディフェンサー', 'blocker'));
  assert.ok(has('線光花', 'blocker'), '条件つきで自身がブロッカーを得る');
  assert.ok(has('紅神龍オグリストヴァル', 'tbreaker'), 'パワー15000以上で自身がT・ブレイカー');
  assert.ok(has('クラウド・メイフライ', 'wbreaker'), '「得、」の形');
  assert.ok(has('神滅竜騎ガルザーク', 'power'), '「このクリーチャーに…を与える」');
  assert.ok(!has('聖天使ジーク・バリキューラ', 'blocker'), '自分の他のクリーチャーに与えるだけ');
  assert.ok(!has('ブラッディ・チャージャー', 'slayer'), '呪文は数えない');
  assert.ok(!has('パワード・スタリオン', 'tbreaker'), 'クロスギアは数えない');
  assert.ok(!has('シャイニング・ディフェンス', 'blocker'));
  assert.ok(!has('クリティカル・ブレード', 'blocker'));
});
test('SV−／WS−／MM− などの接頭つきの行も、そのキーワードを持つと数える', () => {
  assert.ok(has('ブレイドラッシュ・ワイバーンδ', 'wbreaker'));
  assert.ok(has('ブレイドラッシュ・ワイバーンδ', 'sv'));
  assert.ok(has('鉄壁の守護者ガリア・ゾールα', 'blocker'));
  assert.ok(has('スフィンティラノスβ', 'speed'));
});
test('サバイバーは能力の行に加え、種族がサバイバーのクリーチャーも数える', () => {
  assert.ok(has('ゼータ・トゥレイト', 'sv'));
  assert.ok(has('プロメフィウスα', 'sv'));
  assert.strictEqual(kinds('sv'), 20);
});
test('S・トリガーとS・トリガーXは別、説明文の「S・トリガー」は含まない', () => {
  assert.ok(has('アクテリオン・フォース', 'striggerx'));
  assert.ok(!has('アクテリオン・フォース', 'strigger'));
  assert.ok(!has('デビル・ドレーン', 'strigger'));
});
test('ステルス・スレイヤー・進化・クルー・ブレイカー', () => {
  assert.ok(has('世界樹ユグドラジーガ', 'stealth'));
  assert.ok(has('邪口虫ラフレシア・ワーム', 'stealth'), 'WS−で自身が闇ステルスを得る');
  assert.ok(!has('ブラック・スレイヤー', 'slayer'));
  assert.ok(has('英霊王スターマン', 'evolution'));
  assert.ok(has('超竜ザシャック', 'crewbreaker'));
});
test('進化クリーチャー（タイプ）と進化の行が一致する', () => {
  for (const c of cards) assert.strictEqual(E.keywordsOf(c).includes('evolution'), c.type.includes('進化'), c.name);
});
test('接頭の種類（SS・WS・MM・AC・TR・TT）と G・ゼロ・シンパシー', () => {
  assert.ok(has('烈脚戦士ブラッド', 'ss'));
  assert.ok(has('ピーカプのドライバー', 'tt'));
  assert.strictEqual(kinds('gzero'), 14);
  assert.strictEqual(kinds('sympathy'), 7);
});
test('自分を含む仲間全体に与えるクリーチャーは数え、自分が含まれなければ数えない', () => {
  assert.ok(has('恐慌の魔黒デス・スペクター', 'slayer'), '自分のゴースト（自身もゴースト）');
  assert.ok(has('支援団長ガンクローク', 'wbreaker'), '自分の火のクリーチャー（自身も火）');
  assert.ok(has('星雲の精霊キルスティン', 'blocker'), '自分のクリーチャーすべて');
  assert.ok(has('暗黒皇女メガリア', 'slayer'), 'クリーチャーすべて');
  assert.ok(!has('邪妃グレゴリア', 'blocker'), 'デーモン・コマンドに与える（自身はダークロード）');
  assert.ok(!has('ミラフォース・ドラゴン', 'power'), 'ドラゴン以外に与える');
  assert.ok(!has('刃滅人形ポール', 'slayer'), 'TTで1体選んで与えるものは数えない');
});
