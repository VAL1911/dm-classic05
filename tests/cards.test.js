// カードのデータ（data/cards.json）の確認
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { build } = require('../tools/build-cards.js');

const file = path.join(__dirname, '../data/cards.json');

test('data/cards.json は raw/ から作り直した結果と同じ（直接直した変更がない）', () => {
  const want = build(() => {});
  assert.ok(fs.readFileSync(file, 'utf8') === want,
    'data/cards.json が raw/ と合っていません。raw/ のファイル（ルビは raw/ruby/ruby.tsv）を直してから node tools/build-cards.js で作り直してください');
});

test('漢字を含むカード名にはすべてルビがある', () => {
  const { cards } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const miss = cards.filter((c) => /[一-鿿々]/.test(c.name) && !c.ruby).map((c) => `${c.id} ${c.name}`);
  assert.deepStrictEqual(miss, [], 'raw/ruby/ruby.tsv に読みを足して node tools/build-cards.js で作り直してください（読みは DM Wiki の各カードのページの見出し）');
});
