// 効果のデータ（data/effects.json）が、今の読み取り処理の結果と一致しているかの確認：npm test
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require(path.join(__dirname, '../src/effects.js'));
const E = globalThis.DMEffects;
const cards = require('../data/cards.json').cards;
const data = require('../data/effects.json');

test('data/effects.json が最新（node tools/build-effects.js で作り直す）', () => {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(E.buildData(cards))), data);
});
test('データから返す分類・キーワード能力が、その場で読み取った結果と全カードで一致する', () => {
  E.useData(null);
  const want = cards.map((c) => [E.computeCard(c), E.computeKeywords(c)]);
  assert.ok(E.useData(data));
  cards.forEach((c, i) => {
    assert.deepStrictEqual(E.classifyCard(c), want[i][0], c.id + ' の分類');
    assert.deepStrictEqual(E.keywordsOf(c), want[i][1], c.id + ' のキーワード能力');
  });
  // 文が違う（データが古い）カードは、その場で読み取る
  const changed = { ...cards[0], text: [...cards[0].text, 'カードを1枚引く。'] };
  assert.deepStrictEqual(E.classifyCard(changed), E.computeCard(changed));
  E.useData(null);
});
