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

test('対象の読み取り：きっかけの「このクリーチャーを」や条件の「N枚以上」は対象の条件にしない', () => {
  globalThis.window = globalThis;
  require(path.join(__dirname, '../src/effect-parse.js'));
  const P = globalThis.DMParse;
  P.useRaces(cards.flatMap((c) => c.races));
  // 賢察するエンシェント・ホーン：マナゾーンのカードはクリーチャー以外もすべてアンタップする
  const horn = P.parseTarget('このクリーチャーをバトルゾーンに出した時、自分のシールドが5枚以上あれば、自分のマナゾーンのカードをすべてアンタップする。');
  assert.strictEqual(horn.creature, false);
  assert.strictEqual(horn.all, true);
  // 爆神兵ザルメス：「シールドが2枚以下」は対象の数ではない（破壊するのは1体）
  assert.strictEqual(P.parseTarget('このクリーチャーをバトルゾーンに出した時、相手のシールドが2枚以下であれば、パワー3000以下の相手のクリーチャーを1体破壊してもよい。').n, 1);
  // 対象がクリーチャーのときは、これまで通りクリーチャーに絞る
  assert.strictEqual(P.parseTarget('このクリーチャーをバトルゾーンに出した時、自分の墓地からクリーチャーを1体手札に戻してもよい。').creature, true);
});

test('効果の順番：文に書かれた順に処理する（腐敗勇騎ガレック：破壊→捨てさせる、エマージェンシー・タイフーン：引く→捨てる）', () => {
  const eff = (n) => E.classifyLine(cards.find((c) => c.name === n && !c.reprintOf).text.find((t) => !/^S・トリガー/.test(t))).effects.map((e) => e.type);
  assert.deepStrictEqual(eff('腐敗勇騎ガレック'), ['destroy', 'randomDiscard']);
  assert.deepStrictEqual(eff('エマージェンシー・タイフーン'), ['draw', 'selfDiscard']);
  assert.deepStrictEqual(eff('陰謀と計略の手'), ['bounce', 'randomDiscard']);
});

test('カードの文のかぎかっこは全角（「」）にそろえる（腐敗勇騎ガレックの｢ブロッカー｣など）', () => {
  assert.ok(!cards.some((c) => c.text.some((t) => /[｢｣]/.test(t))), '半角のかぎかっこが残っていない');
  assert.ok(!cards.some((c) => c.text.some((t) => /＋[0-9]/.test(t))), 'パワーの全角の＋が残っていない（死蝶将軍レイラ）');
  globalThis.window = globalThis;
  require(path.join(__dirname, '../src/effect-parse.js'));
  const P = globalThis.DMParse;
  P.useRaces(cards.flatMap((c) => c.races));
  assert.strictEqual(P.parseTarget(cards.find((c) => c.name === '腐敗勇騎ガレック').text[0]).blocker, true, '「ブロッカー」を持つクリーチャーだけが対象');
});

test('parseTarget：効果の元のクリーチャーとくらべたパワー', () => {
  const P = globalThis.DMParse;
  assert.strictEqual(P.parseTarget('TT−これをクロスしたクリーチャーとパワーが同じかそれより小さいクリーチャーをすべて破壊する。').vsSrcPower, 'le');
  assert.strictEqual(P.parseTarget('このクリーチャーが攻撃する時、パワーがこのクリーチャーより小さい相手のクリーチャーを1体破壊する。').vsSrcPower, 'lt');
  assert.strictEqual(P.parseTarget('相手のクリーチャーを1体破壊する。').vsSrcPower, undefined);
});

test('「山札の上から1枚目を裏向きのまま自分のシールドに加える」は1つの手順（グロリアス・ヘブンズアーム）', () => {
  const t = 'これをクロスしたクリーチャーが相手プレイヤーを攻撃してブロックされなかった時、自分の山札の上から1枚目を裏向きのまま自分のシールドに加える。';
  assert.deepStrictEqual(E.classifyLine(t).effects.map((e) => e.type), ['deckToShield']);
});
test('「〜を出した時、山札の上から1枚目を…シールドに加える」も1つの手順（光器ベロチカ）', () => {
  const t = 'このクリーチャーをバトルゾーンに出した時、自分のシールドが5枚以上あれば、自分の山札の上から1枚目を裏向きのまま自分のシールドに加える。';
  assert.deepStrictEqual(E.classifyLine(t).effects.map((e) => e.type), ['deckToShield']);
});
test('「山札の一番上のカードを自分のマナゾーンに置いてもよい」は山札からマナへ（銀の戦斧）', () => {
  const r = E.classifyLine('このクリーチャーが攻撃する時、自分の山札の一番上のカードを自分のマナゾーンに置いてもよい。');
  assert.deepStrictEqual(r.effects.map((e) => e.type), ['deckToMana']);
  assert.ok(r.optional);
});
test('「マナゾーンにあるカードと同じ枚数のカードを、山札の上からマナゾーンにタップして置く」は山札からマナへ（クリスタル・フュージョン）', () => {
  const r = E.classifyLine('自分のマナゾーンにあるカードと同じ枚数のカードを、自分の山札の上からマナゾーンにタップして置く。');
  assert.deepStrictEqual(r.effects.map((e) => e.type), ['deckToMana']);
});
