// カードの文を読み取った結果（効果のデータ）を data/effects.json に書き出す。
// 読み取りの処理（src/effects.js など）を変えたら作り直す：node tools/build-effects.js
const fs = require('fs'), path = require('path');
require(path.join(__dirname, '../src/effects.js'));
const E = globalThis.DMEffects;
const cards = require('../data/cards.json').cards;
const data = E.buildData(cards);
// 差分を見やすくするため、カード1枚を1行にする
const out = '{"version":' + data.version + ',"cards":{\n' + Object.entries(data.cards).map(([id, c]) => JSON.stringify(id) + ':' + JSON.stringify(c)).join(',\n')
  + '\n},"alias":' + JSON.stringify(data.alias) + '}\n';
fs.writeFileSync(path.join(__dirname, '../data/effects.json'), out);
console.log('data/effects.json', Object.keys(data.cards).length, '枚（再録', Object.keys(data.alias).length, '枚は alias）', out.length, 'bytes');
