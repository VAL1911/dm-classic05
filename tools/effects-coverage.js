// 効果の網羅状況を集計する：node tools/effects-coverage.js
//  docs/effects-coverage.csv（能力1行ずつ）と docs/effects-coverage.md（要約）を作る
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../src/effects.js'));
const E = globalThis.DMEffects;
const cards = require('../data/cards.json').cards.filter((c) => !c.reprintOf);
const EFFECT_LABEL = {
  randomDiscard: '見ないで捨てさせる', peekDiscard: '手札を見て捨てさせる', oppDiscardAll: '手札をすべて捨てさせる', oppChooseDiscard: '相手が選んで捨てる', selfDiscard: '自分の手札を捨てる',
  topLook: '山札の上N枚を見る', revealTop: '山札の上を表向き', search: '山札を探す', oppDeck: '相手の山札', draw: 'ドロー', deckToShield: '山札からシールド', deckToMana: '山札からマナ', deckToGrave: '山札から墓地',
  shieldPeek: 'シールドを見る', shieldToHand: 'シールドを手札へ', handToShield: '手札をシールドへ', graveToHand: '墓地から手札', graveToBattle: '墓地からバトルゾーン', manaToHand: 'マナから手札',
  manaToGrave: 'マナから墓地', shieldToGrave: 'シールドから墓地', toDeckTop: '山札の上に置く', toShieldNew: 'シールドに加える', toGrave: '墓地に置く',
  bounce: '手札に戻す', toMana: 'マナに置く', destroy: '破壊', tap: 'タップ', untap: 'アンタップ', powerUp: 'パワー+', powerDown: 'パワー−', grantKeyword: '能力を与える',
  cannotAttack: '攻撃できない', cannotBlock: 'ブロックできない', unblockable: 'ブロックされない', mustAttack: '攻撃しなければならない', attackUntapped: 'アンタップを攻撃できる',
  extraBreak: '追加ブレイク', breakShield: 'シールドをブレイク', costReduce: 'コスト軽減', freeCast: 'コストを支払わずに', replaceDestroy: '破壊の置き換え', extraTurn: '追加ターン', lose: '敗北',
  returnToDeck: '山札に戻す', shuffle: 'シャッフル', battleOrder: 'バトルさせる', summon: 'バトルゾーンに出す',
};
const AUTO_LABEL = { simple: '自動化しやすい', partial: '一部自動化（条件・難しい効果を含む）', static: '常在（盤面の計算に組み込む）', manual: '手動（読み取れない）' };

const rows = [];
for (const c of cards) for (const l of E.classifyCard(c).lines) if (l.kind === 'ability') rows.push({ c, l, auto: E.automation(l) });
const count = (list, key) => { const m = {}; for (const r of list) { const k = key(r); m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
const pct = (n, d) => `${(n / d * 100).toFixed(1)}%`;

// CSV
const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const csv = [['カード番号', 'カード名', 'タイプ', '前置き', 'タイミング', '効果', '任意', '条件付き', '自動化', '効果テキスト'].map(esc).join(',')];
for (const { c, l, auto } of rows) csv.push([c.id, c.name, c.type, l.prefix, E.TIMING_LABEL[l.timing] || '', l.effects.map((e) => EFFECT_LABEL[e.type] + (e.n ? e.n : '')).join(' / '), l.optional ? '○' : '', l.conditional ? '○' : '', AUTO_LABEL[auto], l.text].map(esc).join(','));
fs.mkdirSync(path.join(__dirname, '../docs'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '../docs/effects-coverage.csv'), '﻿' + csv.join('\n'));

// カード単位：すべての能力行が simple/static ならカードとして「自動化しやすい」
const byCard = {};
for (const r of rows) (byCard[r.c.id] ||= []).push(r.auto);
const vanilla = cards.filter((c) => !byCard[c.id]).length;
const cardClass = (as) => (as.includes('manual') ? 'manual' : as.includes('partial') ? 'partial' : as.every((a) => a === 'static') ? 'static' : 'simple');
const cardCounts = count(Object.values(byCard).map((as) => ({ as })), (x) => cardClass(x.as));

const md = [];
md.push('# 効果の網羅状況', '', `\`node tools/effects-coverage.js\` で作り直せる（分類は \`src/effects.js\`）。一覧は [effects-coverage.csv](effects-coverage.csv)。`, '');
md.push('## カード単位', '', `対象：${cards.length}種（再録はまとめる）。能力のないカード（キーワード能力だけ・バニラ）：${vanilla}種`, '');
md.push('| 区分 | 種類数 | 割合 |', '|---|---|---|');
for (const [k, n] of cardCounts) md.push(`| ${AUTO_LABEL[k]} | ${n} | ${pct(n, cards.length)} |`);
md.push(`| キーワード能力だけ・能力なし | ${vanilla} | ${pct(vanilla, cards.length)} |`, '');
md.push('カードの区分は、そのカードの能力の行のうち一番難しいものに合わせる。', '');
md.push('## 能力の行単位', '', `能力の行：${rows.length}行`, '', '| 区分 | 行数 | 割合 |', '|---|---|---|');
for (const [k, n] of count(rows, (r) => r.auto)) md.push(`| ${AUTO_LABEL[k]} | ${n} | ${pct(n, rows.length)} |`);
md.push('', '## タイミング別', '', '| タイミング | 行数 |', '|---|---|');
for (const [k, n] of count(rows, (r) => r.l.timing)) md.push(`| ${E.TIMING_LABEL[k] || '（読み取れない）'} | ${n} |`);
md.push('', '## 効果の種類別（多い順）', '', '| 効果 | 行数 | 自動化しやすい行 |', '|---|---|---|');
const eff = {};
for (const r of rows) for (const e of r.l.effects) { (eff[e.type] ||= { n: 0, simple: 0 }).n++; if (r.auto === 'simple') eff[e.type].simple++; }
for (const [k, v] of Object.entries(eff).sort((a, b) => b[1].n - a[1].n)) md.push(`| ${EFFECT_LABEL[k] || k} | ${v.n} | ${v.simple} |`);
md.push('', '## 手動（読み取れない）行の例', '');
for (const r of rows.filter((x) => x.auto === 'manual').slice(0, 30)) md.push(`- ${r.c.name}：${r.l.text}`);
fs.writeFileSync(path.join(__dirname, '../docs/effects-coverage.md'), md.join('\n') + '\n');
console.log(md.slice(0, 40).join('\n'));
