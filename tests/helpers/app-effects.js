// src/app.js の効果処理の部分（「ターンの終わりの処理」〜「描画」の手前）を Node で読み込む（tools/automation-audit.js と同じやり方）。
// 画面の関数（searchSpec・effectPlan など）を単体テストで確かめるため。盤面は空で、画面への出力はすべて何もしない
const fs = require('fs');
const path = require('path');
globalThis.window = globalThis;
require('../../src/effects.js');
require('../../src/effect-parse.js');
globalThis.DMParse.useRaces(require('../../data/cards.json').cards.flatMap((c) => c.races));
require('../../src/battle-state.js');

function load() {
  const { CIV_RE, parseTarget, BUFF_KW, parseBuff, DELAY_RE, splitDelayed, parseAsk, splitCond, isCostLine, parseReveal } = globalThis.DMParse; // eslint-disable-line no-unused-vars
  const DMBattle = globalThis.DMBattle, DMEffects = globalThis.DMEffects; // eslint-disable-line no-unused-vars
  const all = require('../../data/cards.json').cards;
  const byId = Object.fromEntries(all.map((c) => [c.id, c]));
  const src = fs.readFileSync(path.join(__dirname, '../../src/app.js'), 'utf8');
  const from = src.indexOf('  // ---------- ターンの終わりの処理'), to = src.indexOf('  // ---------- 描画');
  const R = { ...DMBattle.rules }; // eslint-disable-line no-unused-vars
  const P0 = () => ({ deck: [], hand: [], mana: [], battle: [], shield: [], grave: [], reveal: [], name: '' });
  const bt = { state: { order: ['u', 'v'], players: { u: P0(), v: P0() }, active: 'u', turn: 3, firstPlayer: 'v', infoOf: (i) => byId[i], nameOf: (i) => byId[i] && byId[i].name, forced: [], scheduled: [], playerFx: [], brokeThisTurn: {}, attackersThisTurn: {} }, net: { uid: 'u' }, effQueue: [], hints: [] };
  const localStorage = { getItem: () => null }; // eslint-disable-line no-unused-vars
  const noop = () => {};
  const card = (i) => byId[i], send = noop, mv = noop, toast = noop, h = noop, render = noop, closeModal = noop, civStyle = () => '', askConfirm = async () => true; // eslint-disable-line no-unused-vars
  let pendingModal = null; // eslint-disable-line no-unused-vars, prefer-const
  const $ = () => ({ replaceChildren: noop, classList: { add: noop } }); // eslint-disable-line no-unused-vars
  // eslint-disable-next-line no-eval
  eval(src.slice(from, to).replace(/^ {2}(const|let) /gm, '  var '));
  // set(name, fn)：画面の関数を差し替える（例：set('askPick', async (title, cs, min, max) => [...])）
  const swap = (name, fn) => { globalThis.__dmSwap = fn; eval(name + ' = globalThis.__dmSwap'); }; // eslint-disable-line no-eval
  return { bt, byId, byName: (n) => all.find((c) => c.name === n && !c.reprintOf), get: (name) => eval(name), set: swap }; // eslint-disable-line no-eval
}
module.exports = { load };
