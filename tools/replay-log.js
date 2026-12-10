// 不具合報告用のログ（☰ メニューの「不具合報告用のログを書き出す」）を読み、盤面を最初から再生して様子を出す。
// node tools/replay-log.js ログ.json [何手目まで]
const fs = require('fs'), path = require('path');
require(path.join(__dirname, '../src/battle-state.js'));
const B = globalThis.DMBattle;
const cards = require('../data/cards.json').cards;
const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
const log = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const upto = process.argv[3] ? +process.argv[3] : log.actions.length;
const s = B.replay(log.room.meta, (id) => (byId[id] ? byId[id].name : null), log.actions.slice(0, upto), (id) => byId[id] || null);
const nm = (c) => (byId[c.id] || {}).name + (c.tapped ? '（タップ）' : '');
console.log(`版 ${log.build}／${log.exportedAt}／操作 ${upto}/${log.actions.length} 手／同期チェック ${B.digest(s)}（書き出し時 ${log.state && log.state.digest}）`);
console.log(`ターン${s.turn} 手番 ${s.players[s.active] && s.players[s.active].name}`, s.pending ? `攻撃の段階：${s.pending.stage}` : '', s.winner ? `勝者 ${s.winner}` : '');
for (const u of s.order) { const p = s.players[u]; console.log(`■ ${p.name}${u === log.me ? '（書き出した人）' : ''}：場 ${p.battle.map(nm).join('、') || 'なし'}／マナ${p.mana.length}／手札${p.hand.length}／シールド${p.shield.length}／山札${p.deck.length}／墓地${p.grave.length}`); }
console.log('処理待ちの確認：', JSON.stringify({ asks: (s.asks || []).filter((a) => !a.done), offers: s.offers, busy: s.busy || null }));
console.log('書き出した人の画面：', JSON.stringify(log.client));
console.log('ログ（最後の15行）：\n  ' + s.log.slice(-15).map((l) => l.text).join('\n  '));
