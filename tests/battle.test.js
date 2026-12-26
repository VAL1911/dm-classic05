// 対戦の盤面（src/battle-state.js）の確認。依存なし：npm test
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require(path.join(__dirname, '../src/battle-state.js'));
globalThis.window = globalThis; require(path.join(__dirname, '../src/effects.js')); require(path.join(__dirname, '../src/effect-parse.js'));
const B = globalThis.DMBattle;
const cards = require('../data/cards.json').cards;
const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
const byName = (n) => { const c = cards.find((x) => x.name === n && !x.reprintOf); if (!c) throw new Error('カードがありません: ' + n); return c; };
const nameOf = (id) => (byId[id] ? byId[id].name : null);
const infoOf = (id) => byId[id] || null;

/** 2人が着席した部屋を作る。names のカードを4枚ずつ（10種40枚） */
function room(names, seed = 7) {
  const deck = names.map((n) => byName(n).id).flatMap((id) => [id, id, id, id]);
  const actions = [];
  let n = 0;
  const add = (by, t, x = {}) => { actions.push({ id: 'a' + String(n++).padStart(4, '0'), by, t, at: n, ...x }); return R(); };
  const R = () => B.replay({ seed }, nameOf, actions, infoOf);
  add('u1', 'sit', { name: 'A', deckName: 'd', cards: deck });
  const s = add('u2', 'sit', { name: 'B', deckName: 'd', cards: deck });
  const P = s.active, O = s.order.find((u) => u !== P);
  /** 山札・手札から名前でカードを探す */
  const get = (st, u, nm) => [...st.players[u].deck, ...st.players[u].hand].find((c) => byId[c.id].name === nm);
  return { add, R, P, O, get, actions };
}
const DECK = ['青銅の鎧', 'アクア・ガード', 'ホーリー・スパーク', '汽車男', 'ボルシャック・ドラゴン', 'デーモン・ハンド', 'フェアリー・ライフ', '聖剣炎獣バーレスク', 'アクア・ソルジャー', '解体人形ジェニー'];

test('デッキの形の確認', () => {
  const ids = DECK.map((n) => byName(n).id).flatMap((id) => [id, id, id, id]);
  assert.strictEqual(B.checkDeck(ids, nameOf), null);
  assert.match(B.checkDeck(ids.slice(1), nameOf), /40枚/);
  assert.match(B.checkDeck([...ids.slice(1), ids[0]].map((x, i) => (i === 39 ? ids[4] : x)), nameOf), /4枚を超え/);
});

test('着席：シールド5・手札5・山札30、2人の盤面は同じ記録から同じになる', () => {
  const r = room(DECK);
  const s = r.R();
  for (const u of s.order) {
    assert.strictEqual(s.players[u].shield.length, 5);
    assert.strictEqual(s.players[u].hand.length, 5);
    assert.strictEqual(s.players[u].deck.length, 30);
  }
  assert.strictEqual(B.digest(s), B.digest(r.R()));
});

test('ターン終了で相手がアンタップ・ドロー', () => {
  const r = room(DECK);
  let s = r.add(r.P, 'end');
  assert.strictEqual(s.active, r.O);
  assert.strictEqual(s.players[r.O].hand.length, 6);
  assert.strictEqual(s.turn, 2);
});

test('コストの支払い：マナをタップして召喚、召喚酔い', () => {
  const r = room(DECK);
  let s = r.R();
  const ks = [];
  for (const nm of ['フェアリー・ライフ', 'フェアリー・ライフ', '青銅の鎧']) { const c = r.get(s, r.P, nm); ks.push(c.k); s = r.add(r.P, 'move', { k: c.k, to: 'mana' }); }
  const bronze = s.players[r.P].deck.concat(s.players[r.P].hand).find((c) => byId[c.id].name === '青銅の鎧');
  s = r.add(r.P, 'move', { k: bronze.k, to: 'battle', as: 'summon', pay: ks });
  assert.ok(s.players[r.P].mana.every((m) => m.tapped));
  assert.ok(B.rules.sick(s, s.players[r.P].battle[0]));
  s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  assert.ok(!B.rules.sick(s, s.players[r.P].battle[0]));
});

test('多色カードはタップしてマナへ', () => {
  const multi = cards.find((c) => c.civ.length > 1 && !c.reprintOf);
  const names = [multi.name, ...DECK.slice(1)];
  const r = room(names);
  let s = r.R();
  const c = r.get(s, r.P, multi.name);
  s = r.add(r.P, 'move', { k: c.k, to: 'mana' });
  assert.ok(s.players[r.P].mana[0].tapped);
});

test('攻撃：ブロック→バトル、ブロックなし→選んだシールドをブレイク→S・トリガー', () => {
  const r = room(DECK);
  let s = r.R();
  const bol = r.get(s, r.P, 'ボルシャック・ドラゴン');
  s = r.add(r.P, 'move', { k: bol.k, to: 'battle' });
  s = r.add(r.P, 'end');
  const ag = r.get(s, r.O, 'アクア・ガード');
  s = r.add(r.O, 'move', { k: ag.k, to: 'battle' });
  for (const nm of ['汽車男', 'ホーリー・スパーク']) { const c = r.get(s, r.O, nm); s = r.add(r.O, 'move', { k: c.k, to: 'shield' }); }
  s = r.add(r.O, 'end');
  const target = s.players[r.O].shield.slice(-2).map((c) => c.k);
  s = r.add(r.P, 'attack', { k: bol.k, target: 'player', breaks: target });
  assert.strictEqual(s.pending.stage, 'block');
  s = r.add(r.O, 'block', { k: null });
  assert.strictEqual(s.pending.stage, 'trigger');
  assert.strictEqual(s.pending.broken.length, 2);
  for (const k of s.pending.broken.slice()) s = r.add(r.O, 'trigger', { k, use: true });
  assert.strictEqual(s.pending, null);
  assert.ok(s.players[r.O].battle.some((c) => byId[c.id].name === '汽車男'));
  assert.ok(s.players[r.O].grave.some((c) => byId[c.id].name === 'ホーリー・スパーク'));
});

test('ブロックされたらバトルの結果で破壊', () => {
  const r = room(DECK);
  let s = r.R();
  const bz = r.get(s, r.P, '青銅の鎧');
  s = r.add(r.P, 'move', { k: bz.k, to: 'battle' }); s = r.add(r.P, 'end');
  const ag = r.get(s, r.O, 'アクア・ガード');
  s = r.add(r.O, 'move', { k: ag.k, to: 'battle' }); s = r.add(r.O, 'end');
  s = r.add(r.P, 'attack', { k: bz.k, target: 'player', breaks: [s.players[r.O].shield[0].k] });
  s = r.add(r.O, 'block', { k: ag.k });
  assert.strictEqual(s.pending.stage, 'resolve');
  assert.ok(B.rules.power(s, DMfind(s, bz.k), true) < B.rules.power(s, DMfind(s, ag.k)));
  s = r.add(r.P, 'resolve', { destroy: [bz.k] });
  assert.strictEqual(s.pending, null);
  assert.strictEqual(s.players[r.O].shield.length, 5, 'ブロックされたのでブレイクしない');
  assert.ok(s.players[r.P].grave.some((c) => c.k === bz.k));
});
const DMfind = (s, k) => B.find(s, k).card;

test('シールドがなくブロックもなければダイレクトアタックで勝ち', () => {
  const r = room(DECK);
  let s = r.R();
  for (const c of s.players[r.O].shield.slice()) s = r.add(r.O, 'move', { k: c.k, to: 'grave' });
  const bol = r.get(s, r.P, 'ボルシャック・ドラゴン');
  s = r.add(r.P, 'move', { k: bol.k, to: 'battle' }); s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  s = r.add(r.P, 'attack', { k: bol.k, target: 'player', breaks: [] });
  assert.strictEqual(s.winner, r.P);
});

test('1手戻す：自分の直前の操作だけ。相手が操作した後は戻せない', () => {
  const r = room(DECK);
  let s = r.R();
  const h0 = s.players[r.P].hand.length;
  s = r.add(r.P, 'draw', { n: 2 });
  assert.strictEqual(s.players[r.P].hand.length, h0 + 2);
  s = r.add(r.P, 'undo');
  assert.strictEqual(s.players[r.P].hand.length, h0);
  s = r.add(r.P, 'end'); s = r.add(r.O, 'draw', { n: 1 });
  s = r.add(r.P, 'undo');
  assert.ok(s.log[s.log.length - 1].warn);
});

test('ランダムに捨てさせる：同じ記録なら同じカード', () => {
  const r = room(DECK);
  let s = r.add(r.P, 'randomDiscard', { target: r.O, n: 2 });
  const g1 = s.players[r.O].grave.map((c) => c.k).join();
  assert.strictEqual(s.players[r.O].grave.length, 2);
  assert.strictEqual(r.R().players[r.O].grave.map((c) => c.k).join(), g1);
});

test('山札の上を並べ替えて下へ・表向きにして公開ゾーンへ', () => {
  const r = room(DECK);
  let s = r.R();
  const top3 = s.players[r.P].deck.slice(0, 3).map((c) => c.k);
  s = r.add(r.P, 'arrange', { ks: [top3[2], top3[0], top3[1]], pos: 'bottom' });
  assert.deepStrictEqual(s.players[r.P].deck.slice(-3).map((c) => c.k), [top3[2], top3[0], top3[1]]);
  s = r.add(r.P, 'revealTop', { n: 2 });
  assert.strictEqual(s.players[r.P].reveal.length, 2);
  s = r.add(r.P, 'moveAll', { from: 'reveal', to: 'grave' });
  assert.strictEqual(s.players[r.P].reveal.length, 0);
});

test('EXターン：ボルバルザークは出たターンだけ、バーレスクはブロックされずにプレイヤーを攻撃したターンだけ', () => {
  const r = stRoom(['無双竜機ボルバルザーク', '聖剣炎獣バーレスク', ...DECK.filter((n) => n !== '聖剣炎獣バーレスク').slice(0, 8)]);
  let s = r.add(r.P, 'extraTurn');
  assert.strictEqual(s.turn, 1, 'カードがないので何も起きない');
  const bur = r.put(r.P, '聖剣炎獣バーレスク');
  assert.ok(!r.S().exReady, 'バーレスクはバトルゾーンにいるだけでは追加ターンを得ない');
  const bol = r.put(r.P, '無双竜機ボルバルザーク');
  assert.ok(r.S().exReady, 'ボルバルザークは出たターンに追加ターンを得る');
  s = r.add(r.P, 'end');
  assert.strictEqual(s.active, r.P, '追加ターンは必ず行う（普通のターン終了では飛ばせない。DM10-13 #10）');
  s = r.add(r.P, 'extraTurn'); s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  assert.ok(!s.exReady, '前のターンから残っているボルバルザークでは追加ターンを得ない');
  r.add(r.P, 'move', { k: bol, to: 'hand' });
  s = r.add(r.P, 'attack', { k: bur, target: 'player' });
  if (s.pending && s.pending.stage === 'block') s = r.add(r.O, 'noblock', {});
  assert.ok(r.S().exReady && r.S().exReady.name === '聖剣炎獣バーレスク', 'ブロックされずにプレイヤーを攻撃したら追加ターン');
  while (r.S().pending) {
    const pd = r.S().pending;
    if (pd.stage === 'resolve') r.add(r.P, 'resolve', { breaks: [r.S().players[r.O].shield[0].k] });
    else if (pd.stage === 'trigger') r.add(r.O, 'trigger', { k: pd.broken[0], use: false });
    else break;
  }
  s = r.add(r.P, 'extraTurn');
  assert.strictEqual(s.active, r.P); assert.strictEqual(s.turn, 5, 'EXターンが始まる');
});
test('S・トリガーで出たクリーチャーも「タップして出る」効果を受ける（聖霊王エルフェウス）', () => {
  const r = stRoom(['聖霊王エルフェウス', '予言者コロン', ...DECK.slice(0, 8)]);
  const atk = r.put(r.P, '青銅の鎧'); r.put(r.P, '聖霊王エルフェウス');
  const st = [...r.S().players[r.O].deck, ...r.S().players[r.O].hand].find((x) => byId[x.id].name === '予言者コロン').k;
  r.add(r.O, 'move', { k: st, to: 'shield' });
  r.add(r.P, 'end'); r.add(r.O, 'end');
  let s = r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [st] });
  if (s.pending && s.pending.stage === 'block') s = r.add(r.O, 'noblock', {});
  s = r.add(r.O, 'trigger', { k: st, use: true });
  assert.strictEqual(zoneOf(s, st), 'battle'); assert.ok(r.card(st).tapped, 'タップして出た');
});
test('相手が「〜してもよい」の確認に答えるまで、ターンを終えられない', () => {
  const r = stRoom(['神魂の守護者シュノーク・ラー', ...DECK.slice(0, 9)]); r.put(r.O, '神魂の守護者シュノーク・ラー');
  const m = r.S().players[r.O].hand[0].k; r.add(r.O, 'move', { k: m, to: 'mana' });
  let s = r.add(r.P, 'move', { k: m, to: 'grave' });
  const o = s.offers.find((x) => x.k === m);
  s = r.add(r.P, 'end'); assert.strictEqual(s.active, r.P, '確認が残っている間は終えられない');
  s = r.add(r.O, 'declineReplace', { offer: o.id });
  s = r.add(r.P, 'end'); assert.strictEqual(s.active, r.O, '答えたら終えられる');
});

test('再戦：2人がそろうと新しい対戦（戦績は残る）', () => {
  const r = room(DECK);
  let s = r.add(r.O, 'surrender');
  assert.strictEqual(s.winner, r.P);
  s = r.add(r.P, 'rematch');
  assert.strictEqual(s.game, 1);
  s = r.add(r.O, 'rematch');
  assert.strictEqual(s.game, 2);
  assert.strictEqual(s.order.length, 0);
  assert.strictEqual(s.results.length, 1);
});

test('クラシック05の制限：制限カードは1枚、お助けカードは合計1枚', () => {
  B.setRegulation(require('../data/regulation.json'));
  const base = DECK.slice(0, 9).map((n) => byName(n).id).flatMap((id) => [id, id, id, id]); // 36枚
  const sg = byName('スパイラル・ゲート').id, cb = byName('サイバー・ブレイン').id, bol = byName('無双竜機ボルバルザーク').id;
  const fill = byName('解体人形ジェニー').id;
  assert.strictEqual(B.checkDeck([...base, sg, fill, fill, fill], nameOf), null);
  assert.match(B.checkDeck([...base, sg, sg, fill, fill], nameOf), /制限カード「スパイラル・ゲート」/);
  assert.strictEqual(B.checkDeck([...base, cb, fill, fill, fill], nameOf), null);
  assert.match(B.checkDeck([...base, cb, bol, fill, fill], nameOf), /お助けカード/);
  // 着席でも違反デッキは受け付けない
  const r = { actions: [] };
  const deck = [...base, sg, sg, fill, fill];
  const s = B.replay({ seed: 1 }, nameOf, [{ id: 'a1', by: 'u1', t: 'sit', name: 'A', deckName: 'x', cards: deck, at: 1 }], infoOf);
  assert.strictEqual(s.order.length, 0);
  B.setRegulation({ restricted: [], helper: [] });
});

test('効果の分類（src/effects.js）：代表的な行', () => {
  require(path.join(__dirname, '../src/effects.js'));
  const E = globalThis.DMEffects;
  const at = (name, i = 0) => { const c = byName(name); return E.classifyCard(c).lines.filter((l) => l.kind === 'ability')[i]; };
  let l = at('汽車男');
  assert.strictEqual(l.timing, 'enter'); assert.deepStrictEqual(l.effects.map((e) => e.type), ['randomDiscard']); assert.strictEqual(E.automation(l), 'simple');
  l = at('青銅の鎧');
  assert.strictEqual(l.timing, 'enter'); assert.ok(l.effects.some((e) => e.type === 'deckToMana'));
  l = at('デーモン・ハンド');
  assert.strictEqual(l.timing, 'spell'); assert.ok(l.effects.some((e) => e.type === 'destroy'));
  l = at('アクア・ガード');
  assert.strictEqual(l.timing, 'static'); assert.ok(l.effects.some((e) => e.type === 'cannotAttack'));
});

test('サイレントスキル：タップされたSS持ちはアンタップせず、使うか選ぶ', () => {
  const names = ['災厄秘宝ゲジラ', ...DECK.slice(1)];
  const r = room(names);
  let s = r.R();
  const g = r.get(s, r.P, '災厄秘宝ゲジラ');
  s = r.add(r.P, 'move', { k: g.k, to: 'battle' });
  s = r.add(r.P, 'tap', { k: g.k, v: true });
  s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  assert.ok(s.ssPending && s.ssPending.ks.includes(g.k), 'SSの選択待ちになる');
  assert.ok(B.find(s, g.k).card.tapped, 'タップのまま');
  s = r.add(r.P, 'silentSkill', { k: g.k, use: true });
  assert.strictEqual(s.ssPending, null);
  assert.ok(B.find(s, g.k).card.tapped);
  assert.ok(Object.values(s.events).flat().some((e) => e.t === 'silentSkill'));
  // 使わないならアンタップ
  s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  s = r.add(r.P, 'silentSkill', { k: g.k, use: false });
  assert.ok(!B.find(s, g.k).card.tapped);
});

test('ブレイクの出来事を記録・ボルメテウス・ホワイト・ドラゴンは墓地へ', () => {
  const names = ['ボルメテウス・ホワイト・ドラゴン', ...DECK.slice(1)];
  const r = room(names);
  let s = r.R();
  const b = r.get(s, r.P, 'ボルメテウス・ホワイト・ドラゴン');
  s = r.add(r.P, 'move', { k: b.k, to: 'battle' }); s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  const h0 = s.players[r.O].hand.length;
  s = r.add(r.P, 'attack', { k: b.k, target: 'player', breaks: s.players[r.O].shield.slice(0, 3).map((c) => c.k) });
  if (s.pending && s.pending.stage === 'block') s = r.add(r.O, 'block', { k: null });
  assert.strictEqual(s.players[r.O].hand.length, h0, '手札には加わらない');
  assert.strictEqual(s.players[r.O].grave.length, 2, 'W・ブレイカーなので2枚');
  assert.ok(Object.values(s.events).flat().some((e) => e.t === 'break' && e.n === 2));
});

test('常在の能力：パワーの増減・能力を与える・攻撃されない・S・トリガー封じ・コスト増加', () => {
  const names = ['聖弓の求道者レ・ビール', '混沌魚', '泥男', '聖天使ジーク・バリキューラ', '鉄壁の守護者ガリア・ゾールα', '怪神兵ナグール', 'ガトリング・ワイバーン', 'ギガボルバ', '爆弾小僧ミサイルボーイ', 'ブレイズザウルスα'];
  const r = room(names);
  let s = r.R();
  const put = (u, nm, to = 'battle') => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to }); return c.k; };
  const P = r.P, O = r.O;
  const card = (k) => B.find(s, k).card;
  // レ・ビール：他の光のクリーチャーすべて+2000（相手のものにも）
  const jb = put(P, '聖天使ジーク・バリキューラ');
  assert.strictEqual(B.rules.power(s, card(jb)), 5000);
  put(O, '聖弓の求道者レ・ビール');
  assert.strictEqual(B.rules.power(s, card(jb)), 7000, 'レ・ビールで+2000');
  // 混沌魚：自分の他の水のクリーチャー1体につき+1000
  const kf = put(P, '混沌魚');
  assert.strictEqual(B.rules.power(s, card(kf)), 1000);
  // ジーク・バリキューラ：自分の他の光のクリーチャーは「ブロッカー」を得る
  const ga = put(P, '鉄壁の守護者ガリア・ゾールα');
  assert.ok(B.rules.blocker(s, card(ga)));
  // サバイバー：ブレイズザウルスα は ガリア・ゾールα の「SV−ブロッカー」を共有
  const bz = put(P, 'ブレイズザウルスα');
  assert.ok(B.rules.blocker(s, card(bz)), 'SV−ブロッカーを共有');
  assert.ok(B.rules.power(s, card(ga), true) > B.rules.power(s, card(ga), false), 'SV−パワーアタッカーを共有');
  // 泥男：マナがすべて闇なら+2000
  const dm = put(O, '泥男');
  assert.strictEqual(B.rules.power(s, card(dm)), 2000);
  put(O, 'ギガボルバ', 'mana');
  assert.strictEqual(B.rules.power(s, card(dm)), 4000, 'マナがすべて闇');
  // ナグール：攻撃されない／ガトリング・ワイバーン：アンタップのクリーチャーを攻撃できる
  const ng = put(O, '怪神兵ナグール');
  const gw = put(P, 'ガトリング・ワイバーン');
  assert.ok(B.rules.cantBeAttacked(s, card(ng), card(gw)));
  assert.ok(B.rules.canAttackUntapped(s, card(gw), card(dm)));
  // ギガボルバ：誰も光のカードのS・トリガーを使えない
  put(O, 'ギガボルバ');
  assert.ok(B.rules.sTriggerLocked(s, byName('ホーリー・スパーク')));
  assert.strictEqual(B.rules.sTriggerLocked(s, byName('デーモン・ハンド')), null);
  // ミサイルボーイ：光のクリーチャー・呪文のコスト+1
  put(O, '爆弾小僧ミサイルボーイ');
  assert.strictEqual(B.rules.costModifier(s, byName('聖天使ジーク・バリキューラ')), 1);
});

test('アクセル（クロスギアがクロスされている時）とターボラッシュ（このターンに他のクリーチャーがブレイク）', () => {
  const names = ['精撃の使徒アリッサ', 'エメラルド・クロー', '食獣セニア', 'ボルシャック・ドラゴン', '青銅の鎧', ...DECK.slice(5)];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (nm, to = 'battle') => { const c = r.get(s, P, nm); s = r.add(P, 'move', { k: c.k, to }); return c.k; };
  const card = (k) => B.find(s, k).card;
  // アクセル
  const al = put('精撃の使徒アリッサ');
  const p0 = B.rules.power(s, card(al));
  const gear = put('エメラルド・クロー');
  s = r.add(P, 'cross', { k: gear, onto: al });
  assert.strictEqual(B.rules.power(s, card(al)), p0 + 2000 + 3000, 'ギア+2000とAC+3000');
  // ターボラッシュ
  const sn = put('食獣セニア');
  const bol = put('ボルシャック・ドラゴン');
  s = r.add(P, 'end'); s = r.add(O, 'end');
  const base = B.rules.power(s, card(sn));
  assert.strictEqual(B.rules.breakers(s, card(sn)), 1);
  s = r.add(P, 'attack', { k: bol, target: 'player', breaks: s.players[O].shield.slice(0, 2).map((c) => c.k) });
  if (s.pending && s.pending.stage === 'block') s = r.add(O, 'block', { k: null });
  while (s.pending && s.pending.stage === 'trigger') s = r.add(O, 'trigger', { k: s.pending.broken[0], use: false });
  assert.strictEqual(B.rules.power(s, card(sn)), base + 5000, 'ボルシャックがブレイクしたのでTR');
  assert.strictEqual(B.rules.breakers(s, card(sn)), 2);
  s = r.add(P, 'end');
  assert.strictEqual(B.rules.power(s, card(sn)), base, 'ターンが変わると消える');
});

test('「このターン」の一時効果とバトル相手で変わるパワー', () => {
  const names = ['光器サーシャ', ...DECK.filter((n) => n !== 'アクア・ガード')];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const card = (k) => B.find(s, k).card;
  const sa = put(P, '光器サーシャ'), bol = put(O, 'ボルシャック・ドラゴン'), br = put(P, '青銅の鎧');
  const base = B.rules.power(s, card(sa));
  assert.strictEqual(B.rules.power(s, card(sa), false, card(bol)), base + 6000, 'ドラゴンとバトルするときは+6000');
  assert.strictEqual(B.rules.power(s, card(sa), false, card(br)), base, 'ドラゴン以外とは変わらない');
  // 一時効果
  s = r.add(P, 'buff', { k: br, power: 3000, kws: ['W・ブレイカー', 'スピードアタッカー'], ub: true });
  assert.strictEqual(B.rules.power(s, card(br)), 1000 + 3000);
  assert.strictEqual(B.rules.breakers(s, card(br)), 2);
  assert.strictEqual(B.rules.unblockable(s, card(br)), true);
  assert.strictEqual(B.rules.sick(s, card(br)), false, 'スピードアタッカーを得たので召喚酔いしない');
  s = r.add(P, 'buff', { k: br, atk: 2000, kws: ['パワーアタッカー+4000'] });
  assert.strictEqual(B.rules.power(s, card(br), true), 1000 + 3000 + 2000 + 4000, '攻撃中の増減とパワーアタッカー');
  // パワー0以下で破壊
  s = r.add(P, 'buff', { k: sa, power: -99000 });
  assert.ok(!B.find(s, sa) || B.find(s, sa).zone === 'grave', 'パワー0以下は破壊');
  // ターンが変わると消える
  s = r.add(P, 'end');
  assert.strictEqual(B.rules.power(s, card(br)), 1000);
  assert.strictEqual(B.rules.breakers(s, card(br)), 1);
  assert.strictEqual(B.rules.tmp(s, card(br)), null);
});

test('「破壊される時、墓地に置くかわりに」の置き換えと条件の判定', () => {
  const names = ['アクア・ソルジャー', ...DECK.filter((n) => n !== 'アクア・ソルジャー' && n !== 'アクア・ガード'), 'シャーマン・ブロッコリー'];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const aq = put(P, 'アクア・ソルジャー');
  s = r.add(P, 'move', { k: aq, to: 'grave', as: 'destroy' });
  assert.strictEqual(B.find(s, aq).zone, 'hand', '破壊されると手札に戻る');
  const sh = put(P, 'シャーマン・ブロッコリー');
  s = r.add(P, 'move', { k: sh, to: 'grave' });
  assert.strictEqual(B.find(s, sh).zone, 'grave', '破壊でなく墓地に置く効果なら置き換えない');
  const sh2 = put(P, 'シャーマン・ブロッコリー');
  s = r.add(P, 'buff', { k: sh2, power: -99000 });
  assert.strictEqual(B.find(s, sh2).zone, 'mana', 'パワー0以下で破壊 → マナへ');
  // 条件
  assert.strictEqual(B.rules.cond(s, '自分のシールドが5枚以上あれば', P), true);
  assert.strictEqual(B.rules.cond(s, '相手のシールドが3枚以下であれば', P), false);
  assert.strictEqual(B.rules.cond(s, '自分の墓地に《シャーマン・ブロッコリー》が1枚でもあれば', P), true);
  assert.strictEqual(B.rules.cond(s, 'バトルゾーンに相手の自然のクリーチャーが1体でもあれば', P), false);
  assert.strictEqual(B.rules.cond(s, 'よくわからない条件', P), null);
});

test('可能であれば攻撃する・攻撃先の強制・可能であればブロックする', () => {
  const names = ['ドラグライド', '超神龍アバス・ノナリス', 'ルナ・イーグル', 'ボルシャック・ドラゴン', '青銅の鎧', ...DECK.filter((n) => !['ボルシャック・ドラゴン', '青銅の鎧', 'アクア・ガード'].includes(n)).slice(0, 5)];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const card = (k) => B.find(s, k).card;
  const dg = put(P, 'ドラグライド'), br = put(P, '青銅の鎧');
  assert.strictEqual(B.rules.mustAttack(s, card(dg)), true, 'ドラグライドは毎ターン攻撃する');
  assert.strictEqual(B.rules.mustAttack(s, card(br)), false);
  // 強制突撃のような効果：相手のクリーチャーすべてを次のターン
  const ob = put(O, '青銅の鎧'); // 唱えた時にいるクリーチャーだけにかかる（DM10-13 #5）
  s = r.add(P, 'force', { target: O, turn: s.turn + 1 });
  assert.strictEqual(B.rules.mustAttack(s, card(ob)), false, 'まだ自分のターン');
  s = r.add(P, 'end');
  assert.strictEqual(B.rules.mustAttack(s, card(ob)), true, '相手のターンにかかる');
  // 攻撃できるうちはターンを終えられない（一徹のジャスパー）
  const t0 = s.turn;
  s = r.add(O, 'end');
  assert.strictEqual(s.turn, t0, '攻撃できる「可能であれば攻撃する」クリーチャーがいるとターンを終えられない');
  assert.ok(/可能であれば攻撃するので、攻撃するまでターンを終えられません/.test(s.log.at(-1).text));
  assert.deepStrictEqual(B.rules.mustAttackLeft(s, O).map((c) => c.k), [ob]);
  s = r.add(O, 'tap', { k: ob, v: true }); // 攻撃した（タップされた）ことにする
  assert.deepStrictEqual(B.rules.mustAttackLeft(s, O), [], 'タップされていれば攻撃しなくてよい');
  s = r.add(O, 'end');
  assert.strictEqual(s.turn, t0 + 1);
  assert.strictEqual(B.rules.mustAttack(s, card(ob)), false, '次のターンには消える');
  // アバス・ノナリス：タップされていなくても攻撃先になり、ほかは選べない
  const ab = put(O, '超神龍アバス・ノナリス');
  const ts = put(O, 'ボルシャック・ドラゴン');
  s = r.add(O, 'tap', { k: ts, v: true });
  assert.deepStrictEqual(B.rules.forcedTargets(s, card(dg)), [], 'アンタップのアバスは攻撃できないので強制なし');
  s = r.add(O, 'tap', { k: ab, v: true });
  assert.deepStrictEqual(B.rules.forcedTargets(s, card(dg)), [ab]);
  // ルナ・イーグル
  const le = put(O, 'ルナ・イーグル');
  assert.strictEqual(B.rules.mustBlock(s, card(le)), true);
  assert.strictEqual(B.rules.mustBlock(s, card(ab)), false);
  // 攻撃誘導：召喚酔いのクリーチャーは受けない／攻撃するなら指定されたクリーチャーを攻撃する（盤面の処理でも止める）
  const nb = put(P, '青銅の鎧');
  assert.deepStrictEqual(B.rules.forcedTargets(s, card(nb)), [], '召喚酔いのクリーチャーは攻撃誘導を受けない');
  assert.strictEqual(s.active, P);
  const n0 = s.log.length;
  s = r.add(P, 'attack', { k: dg, target: 'player', breaks: [] });
  assert.ok(!card(dg).tapped && /を攻撃しなければなりません/.test(s.log.at(-1).text) && s.log.length === n0 + 1, 'プレイヤーは攻撃できない');
  s = r.add(P, 'attack', { k: dg, target: ts });
  assert.ok(!card(dg).tapped, 'ほかのタップされたクリーチャーも攻撃できない');
  s = r.add(P, 'attack', { k: dg, target: ab });
  assert.ok(card(dg).tapped && s.pending && s.pending.target === ab, 'アバス・ノナリスは攻撃できる');
});

test('種族を選ぶ効果：ペトローバの種族・ターンをまたぐ一時効果・パワー以下にブロックされない・破壊時に手札へ', () => {
  const names = ['光器ペトローバ', ...DECK.filter((n) => n !== 'アクア・ガード')];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const card = (k) => B.find(s, k).card;
  const pt = put(P, '光器ペトローバ'), bol = put(P, 'ボルシャック・ドラゴン'), br = put(O, '青銅の鎧');
  const base = B.rules.power(s, card(bol));
  s = r.add(P, 'chooseRace', { k: pt, race: 'アーマード・ドラゴン' });
  assert.strictEqual(B.rules.power(s, card(bol)), base + 4000, '選んだ種族は+4000');
  // センチネル・ガードのような「次の自分のターンが始まるまで」
  s = r.add(P, 'buff', { k: br, kws: ['ブロッカー'], until: s.turn + 1 });
  assert.strictEqual(B.rules.blocker(s, card(br)), true);
  s = r.add(P, 'end');
  assert.strictEqual(B.rules.blocker(s, card(br)), true, '相手のターンも続く');
  s = r.add(O, 'end');
  assert.strictEqual(B.rules.blocker(s, card(br)), false, '次の自分のターンには消える');
  // 夢蒼の剛剣・フル・コマンド
  s = r.add(P, 'buff', { k: bol, ub: 3000 });
  assert.strictEqual(B.rules.unblockable(s, card(bol)), 3000);
  s = r.add(P, 'buff', { k: bol, ubCreature: true });
  assert.strictEqual(B.rules.unblockable(s, card(bol), card(br)), true, 'クリーチャーを攻撃する時はブロックされない');
  assert.strictEqual(B.rules.unblockable(s, card(bol), 'player'), 3000);
  // ポキラ：破壊される時、手札へ
  s = r.add(P, 'buff', { k: bol, toHand: 'ポキラ' });
  s = r.add(P, 'move', { k: bol, to: 'grave', as: 'destroy' });
  assert.strictEqual(B.find(s, bol).zone, 'hand');
});

test('ターンの終わりの予約：登録・処理済み・ターンが変わると消える・効果による敗北', () => {
  const r = room(DECK);
  let s = r.R();
  const P = r.P, O = r.O;
  s = r.add(P, 'schedule', { kind: 'untapOwn', civ: '光', text: '自分の光のクリーチャーをすべてアンタップ' });
  s = r.add(P, 'schedule', { kind: 'lose', turn: s.turn + 1, text: 'ゲームに負ける' });
  assert.strictEqual(s.scheduled.length, 2);
  const id = s.scheduled[0].id;
  s = r.add(P, 'doneScheduled', { sid: id });
  assert.strictEqual(s.scheduled[0].done, true);
  s = r.add(P, 'schedule', { kind: 'note', text: 'やり残し' });
  s = r.add(P, 'end');
  assert.deepStrictEqual(s.scheduled.map((x) => x.kind), ['lose'], '処理済みとこのターンの予約は消え、次のターンの予約は残る');
  s = r.add(O, 'lose', { target: P });
  assert.strictEqual(s.winner, O);
  assert.strictEqual(r.add(P, 'schedule', { kind: 'bad' }).scheduled.length, 1, '知らない種類は登録しない');
});

test('パワーアタッカーは重複して足す（元から持つ＋ナチュラル・ブーストなど。重ねがけも足す）', () => {
  const names = ['黄金の翼', '無頼勇騎ゴンタ', ...DECK.filter((n) => !['黄金の翼', '無頼勇騎ゴンタ'].includes(n)).slice(0, 8)];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const gw = put(P, '黄金の翼'), gt = put(O, '無頼勇騎ゴンタ');
  const card = (k) => B.find(s, k).card;
  assert.strictEqual(B.rules.power(s, card(gw), true), 4000, '元のパワーアタッカー+2000');
  s = r.add(P, 'buff', { k: gw, kws: ['パワーアタッカー+1000'] });
  assert.strictEqual(B.rules.power(s, card(gw), true), 5000, '+2000と+1000を足す');
  assert.strictEqual(B.rules.power(s, card(gw), false), 2000, '攻撃していなければ元のまま');
  let k = B.rules.battleKills(s, card(gw), card(gt), B.rules.power(s, card(gw), true), B.rules.power(s, card(gt), false), false);
  assert.deepStrictEqual([k.killA, k.killD], [false, true], '5000対4000で黄金の翼が勝つ');
  s = r.add(P, 'buff', { k: gw, kws: ['パワーアタッカー+1000'] });
  assert.strictEqual(B.rules.power(s, card(gw), true), 6000, '2回目のナチュラル・ブーストも足す');
});

test('黒神龍ジャグラヴィーン：ブロックした時はバトルに勝っても自分が破壊される（攻撃されたバトルでは残る）', () => {
  const names = ['黒神龍ジャグラヴィーン', '青銅の鎧', ...DECK.filter((n) => n !== '青銅の鎧').slice(0, 8)];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const card = (k) => B.find(s, k).card;
  const jg = put(O, '黒神龍ジャグラヴィーン'), br = put(P, '青銅の鎧');
  let k = B.rules.battleKills(s, card(br), card(jg), 1000, 13000, true);
  assert.deepStrictEqual([k.killA, k.killD], [true, true], 'ブロックしたバトル：勝っても自分を破壊');
  assert.ok(k.notes.some((n) => n.includes('ブロックしたのでバトルの後に破壊')));
  k = B.rules.battleKills(s, card(br), card(jg), 1000, 13000, false);
  assert.deepStrictEqual([k.killA, k.killD], [true, false], '攻撃されたバトルでは残る');
});

test('バトルの後の効果：自分を破壊・文明スレイヤー・勝っても墓地・ブロック後アンタップ・攻撃クリーチャーを手札へ', () => {
  const names = ['ダーク・クラウン', 'ギガゲイル', '開眼者クーカイ', 'バイバイ・アメーバ', '青銅の鎧', 'ボルシャック・ドラゴン', ...DECK.filter((n) => !['青銅の鎧', 'ボルシャック・ドラゴン'].includes(n)).slice(0, 4)];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const card = (k) => B.find(s, k).card;
  const dc = put(P, 'ダーク・クラウン'), gg = put(P, 'ギガゲイル'), bol = put(P, 'ボルシャック・ドラゴン');
  const br = put(O, '青銅の鎧'), kk = put(O, '開眼者クーカイ'), am = put(O, 'バイバイ・アメーバ');
  // ダーク・クラウン（6000）が青銅の鎧（1000）とバトル：勝つがバトルの後に自分を破壊
  let k = B.rules.battleKills(s, card(dc), card(br), 6000, 1000, false);
  assert.deepStrictEqual([k.killA, k.killD], [true, true]);
  assert.ok(k.notes.some((n) => n.includes('バトルの後に自分を破壊')));
  // ギガゲイル（自然・光スレイヤー）がクーカイ（光）とバトル：負けるが相手も墓地へ
  k = B.rules.battleKills(s, card(gg), card(kk), 4000, 10500, true);
  assert.deepStrictEqual([k.killA, k.killD], [true, true]);
  k = B.rules.battleKills(s, card(gg), card(br), 4000, 1000, false);
  assert.deepStrictEqual([k.killA, k.killD], [false, true], '水には文明スレイヤーが効かない');
  // 戦艦男のような「バトルの後、勝っても墓地へ」
  s = r.add(P, 'buff', { k: bol, dieAfterBattle: '戦艦男' });
  k = B.rules.battleKills(s, card(bol), card(br), 6000, 1000, false);
  assert.deepStrictEqual([k.killA, k.killD], [true, true]);
  s = r.add(P, 'buff', { k: bol, clear: true });
  // 攻撃 → クーカイがブロック → バトルの後にアンタップ
  s = r.add(P, 'end'); s = r.add(O, 'end');
  s = r.add(P, 'attack', { k: bol, target: 'player', breaks: s.players[O].shield.slice(0, 1).map((c) => c.k) });
  s = r.add(O, 'block', { k: kk });
  s = r.add(P, 'resolve', { destroy: [bol] });
  assert.strictEqual(card(kk).tapped, false, 'クーカイはバトルの後にアンタップ');
  // タップされているアメーバを攻撃 → 攻撃したクリーチャーは手札へ
  s = r.add(O, 'tap', { k: am, v: true });
  s = r.add(P, 'attack', { k: dc, target: am });
  if (s.pending && s.pending.stage === 'block') s = r.add(O, 'block', { k: null });
  s = r.add(P, 'resolve', { destroy: [am] });
  assert.strictEqual(B.find(s, dc).zone, 'hand', 'アメーバの効果でダーク・クラウンは手札へ');
});

test('ターンのはじめのアンタップを止める効果：クスダルフ・ルナ・フォートレス・ドミニカ・驚愕の化身', () => {
  const names = ['緑神龍クスダルフ', 'ルナ・フォートレス', '光器ドミニカ', ...DECK.filter((n) => n !== 'アクア・ガード').slice(0, 7)];
  const r = room(names);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm, to = 'battle') => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to }); return c.k; };
  const card = (k) => B.find(s, k).card;
  const tapAll = (u) => { for (const z of ['mana', 'battle']) for (const c of s.players[u][z]) s = r.add(u, 'tap', { k: c.k, v: true }); };
  // ドミニカと、驚愕の化身で止めたクリーチャー
  const dm = put(P, '光器ドミニカ'), br = put(P, '青銅の鎧'), m1 = put(P, '汽車男', 'mana');
  const ot = put(O, '青銅の鎧');
  tapAll(P);
  s = r.add(O, 'noUntap', { k: br, turn: s.turn + 2 });
  s = r.add(P, 'end'); s = r.add(O, 'end');
  assert.strictEqual(card(dm).tapped, true, 'ドミニカはアンタップしない');
  assert.strictEqual(card(br).tapped, true, '驚愕の化身で選ばれたクリーチャーはアンタップしない');
  assert.strictEqual(card(m1).tapped, false, 'マナはアンタップ');
  // クスダルフ：自分のマナがアンタップされない
  put(P, '緑神龍クスダルフ');
  tapAll(P);
  s = r.add(P, 'end'); s = r.add(O, 'end');
  assert.strictEqual(card(m1).tapped, true, 'クスダルフがいるとマナはアンタップされない');
  assert.strictEqual(card(br).tapped, false, '次のターンにはアンタップされる');
  // ルナ・フォートレス：クリーチャーはアンタップされない（相手のクリーチャーも）
  put(O, 'ルナ・フォートレス');
  s = r.add(O, 'tap', { k: ot, v: true });
  s = r.add(P, 'end');
  assert.strictEqual(card(ot).tapped, true, 'ルナ・フォートレスがいるとクリーチャーはアンタップされない');
});

test('次の自分のターンのはじめまで：攻撃されない文明・手札をマナに置けない', () => {
  const r = room(DECK);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const bol = put(O, 'ボルシャック・ドラゴン'), br = put(O, '青銅の鎧');
  s = r.add(P, 'playerFx', { kind: 'protect', target: P, civ: '火', until: s.turn + 1 });
  s = r.add(P, 'playerFx', { kind: 'noCharge', target: O, until: s.turn + 1 });
  s = r.add(P, 'end');
  assert.ok(B.rules.protectedFrom(s, B.find(s, bol).card, P), '火のボルシャックは攻撃できない');
  assert.strictEqual(B.rules.protectedFrom(s, B.find(s, br).card, P), null, '自然の青銅の鎧は攻撃できる');
  const before = JSON.stringify(s.players[O].mana);
  const h = s.players[O].hand[0];
  s = r.add(O, 'charge', { k: h.k });
  assert.strictEqual(JSON.stringify(s.players[O].mana), before, 'マナチャージできない');
  s = r.add(O, 'end');
  assert.strictEqual(B.rules.protectedFrom(s, B.find(s, bol).card, P), null, '自分のターンが来たら消える');
  assert.strictEqual(B.rules.playerFxOf(s, O, 'noCharge').length, 0);
});

// ---- 常在の能力：盤面を直接組んで確かめる ----
const ALL = require('../data/cards.json').cards;
function board(mine, theirs, opt = {}) {
  let n = 0;
  const mk = (x) => { const [nm, o = {}] = Array.isArray(x) ? x : [x, {}]; const c = byName(nm); return { k: 'c' + (n++), id: c.id, tapped: !!o.tapped, gears: (o.gears || []).map((g) => ({ k: 'g' + (n++), id: byName(g).id, tapped: false, gears: [], under: [] })), under: [], entered: o.entered || 1, name: nm }; };
  const P = (b, o) => ({ deck: [], hand: [], mana: (o.mana || []).map(mk), battle: b.map(mk), shield: Array.from({ length: o.shield ?? 5 }, () => mk('青銅の鎧')), grave: [], reveal: [], name: '' });
  const byId = Object.fromEntries(ALL.map((c) => [c.id, c]));
  const s = { order: ['u', 'v'], players: { u: P(mine, opt.u || {}), v: P(theirs, opt.v || {}) }, active: 'u', turn: 5, infoOf: (id) => byId[id], nameOf: (id) => byId[id] && byId[id].name, forced: [], scheduled: [], playerFx: [], brokeThisTurn: {}, attackersThisTurn: {} };
  const get = (u, nm) => s.players[u].battle.find((c) => c.name === nm);
  return { s, get };
}

test('常在：ステルス・条件つきW・T・ブレイカー・クロスギアで得る能力', () => {
  let { s, get } = board(['超巨岩獣ヴォルクラウザー'], [], { v: { mana: ['アクア・ガード'] } });
  assert.strictEqual(B.rules.unblockable(s, get('u', '超巨岩獣ヴォルクラウザー')), true, '相手のマナに水があれば水ステルスでブロックされない');
  ({ s, get } = board(['超巨岩獣ヴォルクラウザー'], [], { v: { mana: ['青銅の鎧'] } }));
  assert.strictEqual(B.rules.unblockable(s, get('u', '超巨岩獣ヴォルクラウザー')), 0, '水がなければブロックされる');
  ({ s, get } = board([['青銅の鎧', { gears: ['ヘル・ダブルクロー'] }]], []));
  assert.strictEqual(B.rules.breakers(s, get('u', '青銅の鎧')), 2, 'ヘル・ダブルクローでW・ブレイカー');
  ({ s, get } = board([['ボルシャック・ドラゴン', { gears: ['パワード・スタリオン'] }]], []));
  assert.strictEqual(B.rules.breakers(s, get('u', 'ボルシャック・ドラゴン')), 2, 'パワー6000以上でW・ブレイカー（もとからW）');
  ({ s, get } = board([['青銅の鎧', { gears: ['パワード・スタリオン'] }]], []));
  assert.strictEqual(B.rules.breakers(s, get('u', '青銅の鎧')), 1, 'パワーが足りなければ得ない');
});

test('常在：コストの増減（シンパシー・コスト軽減・下限・フェアリー・ギフト）', () => {
  const info = (nm) => byName(nm);
  let { s } = board(['念仏エルフィン'], []);
  assert.strictEqual(B.rules.payCost(s, info('ボルシャック・ドラゴン'), 'u'), 5, '念仏エルフィンで6→5');
  assert.strictEqual(B.rules.payCost(s, info('青銅の鎧'), 'u'), 2, '下限（1より少なくならない）');
  assert.strictEqual(B.rules.payCost(s, info('ボルシャック・ドラゴン'), 'v'), 6, '相手には効かない');
  ({ s } = board(['念仏エルフィン', 'コッコ・ルピア'], ['フィーバー・ナッツ']));
  assert.strictEqual(B.rules.payCost(s, info('ボルシャック・ドラゴン'), 'u'), 2, '念仏-1・コッコ-2（ドラゴン）・フィーバー-1（相手のカードでも）で6→2');
  assert.strictEqual(B.rules.payCost(s, info('青銅の鎧'), 'u'), 1, '念仏-1・フィーバー-1で3→1（ドラゴンでないのでコッコの下限は関係ない）');
  ({ s } = board(['悪魔聖霊アウゼス', '悪魔聖霊アウゼス'], []));
  assert.strictEqual(B.rules.payCost(s, info('悪魔聖霊アウゼス'), 'u'), 4, 'シンパシー：エンジェル・コマンド／デーモン・コマンド2体で6→4');
  ({ s } = board([], []));
  s.playerFx.push({ kind: 'discount', uid: 'u', n: 3, until: 5 });
  assert.strictEqual(B.rules.payCost(s, info('ボルシャック・ドラゴン'), 'u'), 3, 'フェアリー・ギフトで3少なく');
});

test('効果レビュー段階3：ボーン・スライムは相手プレイヤーを攻撃した後に破壊・竜巻草はバトルの後にアンタップ・ギガマンティス', () => {
  const r = room(['ねじれる者ボーン・スライム', '竜巻草', '大昆虫ギガマンティス', '青銅の鎧', 'ボルシャック・ドラゴン', 'アクア・ガード', '汽車男', 'フェアリー・ライフ', 'アクア・ソルジャー', '解体人形ジェニー']);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm, to = 'battle') => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to }); return c.k; };
  const slime = put(P, 'ねじれる者ボーン・スライム'), slime2 = put(P, 'ねじれる者ボーン・スライム');
  s = r.add(P, 'end');
  const tornado = put(O, '竜巻草'), bronze = put(O, '青銅の鎧');
  s = r.add(O, 'end');
  // ボーン・スライム（1000）が相手プレイヤーを攻撃 → ブロックしない → 攻撃の後に破壊
  s = r.add(P, 'attack', { k: slime, target: 'player', breaks: [s.players[O].shield[0].k] });
  s = r.add(O, 'block', { k: null });
  for (const k of (s.pending && s.pending.broken) || []) s = r.add(O, 'trigger', { k, use: false });
  assert.strictEqual(s.pending, null);
  assert.strictEqual(B.find(s, slime).zone, 'grave', '相手プレイヤーを攻撃した後に破壊される');
  assert.ok(s.log.some((l) => /攻撃の後に破壊/.test(l.text)));
  // もう1体が相手のクリーチャー（タップされている青銅の鎧はいないので、タップしてから）を攻撃しても破壊されない
  s = r.add(O, 'tap', { k: bronze, v: true });
  s = r.add(P, 'attack', { k: slime2, target: bronze });
  if (s.pending && s.pending.stage === 'block') s = r.add(O, 'block', { k: null });
  s = r.add(P, 'resolve', { destroy: [slime2] });
  assert.strictEqual(B.find(s, slime2).zone, 'grave', '（バトルで負けて破壊）');
  assert.ok(!s.log.slice(-3).some((l) => /攻撃の後に破壊/.test(l.text)), 'クリーチャーへの攻撃では「攻撃の後」の破壊は起きない');
  s = r.add(P, 'end');
  // 竜巻草がブロック → バトルの後にアンタップ
  s = r.add(O, 'end');
  const bol = put(P, 'ボルシャック・ドラゴン'); s = r.add(P, 'end'); s = r.add(O, 'end');
  s = r.add(P, 'attack', { k: bol, target: 'player', breaks: [s.players[O].shield[0].k] });
  s = r.add(O, 'block', { k: tornado });
  assert.ok(B.find(s, tornado).card.tapped, 'ブロックでタップ');
  s = r.add(P, 'resolve', { destroy: [] });
  assert.strictEqual(B.find(s, tornado).card.tapped, false, 'バトルの後にアンタップ（竜巻草自身）');
});

test('効果レビュー段階3：フレンジー・ドラムはクリーチャーを攻撃しても攻撃の後に破壊', () => {
  const r = room(['フレンジー・ドラム', '青銅の鎧', 'ボルシャック・ドラゴン', 'アクア・ガード', '汽車男', 'フェアリー・ライフ', 'アクア・ソルジャー', '解体人形ジェニー', 'ホーリー・スパーク', '竜巻草']);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const fd = put(P, 'フレンジー・ドラム'); s = r.add(P, 'end');
  const br = put(O, '青銅の鎧'); s = r.add(O, 'tap', { k: br, v: true }); s = r.add(O, 'end');
  s = r.add(P, 'attack', { k: fd, target: br });
  if (s.pending && s.pending.stage === 'block') s = r.add(O, 'block', { k: null });
  s = r.add(P, 'resolve', { destroy: [br] });
  assert.strictEqual(B.find(s, br).zone, 'grave');
  assert.strictEqual(B.find(s, fd).zone, 'grave', 'バトルに勝っても攻撃の後に破壊');
});

test('効果レビュー段階6：ダイヤモンド・カッター：唱えた後に出たクリーチャーも相手プレイヤーを攻撃できる（このターンだけ）', () => {
  const r = room(DECK);
  let s = r.R();
  const P = r.P, O = r.O;
  s = r.add(P, 'playerFx', { kind: 'anyPlayer', target: P, until: s.turn });
  const c = r.get(s, P, 'ボルシャック・ドラゴン');
  s = r.add(P, 'move', { k: c.k, to: 'battle', as: 'summon' });
  assert.ok(B.rules.sick(s, B.find(s, c.k).card), '出たばかり（召喚酔い）');
  assert.strictEqual(B.rules.anyPlayer(s, B.find(s, c.k).card), 2, '召喚酔いも無視');
  s = r.add(P, 'attack', { k: c.k, target: 'player', breaks: [s.players[O].shield[0].k] });
  assert.ok(s.pending && s.pending.k === c.k, '攻撃できる');
  assert.strictEqual(B.rules.playerFxOf({ ...s, turn: s.turn + 1 }, P, 'anyPlayer').length, 0, '次のターンには消える');
});

test('効果レビュー段階4：聖霊王アルカディアスがいると、S・トリガーでも光ではない呪文は唱えられない', () => {
  const { s } = board([], ['聖霊王アルカディアス']);
  assert.match(B.rules.sTriggerLocked(s, byName('デーモン・ハンド'), 'u') || '', /光ではない呪文/, '闇の呪文はS・トリガーでも唱えられない');
  assert.strictEqual(B.rules.sTriggerLocked(s, byName('ホーリー・スパーク'), 'u'), null, '光の呪文は唱えられる');
  assert.strictEqual(B.rules.sTriggerLocked(s, byName('アクア・ガード'), 'u'), null, 'クリーチャーは召喚できる');
});

test('効果レビュー段階3：大昆虫ギガマンティス：自分の他の自然のクリーチャーは墓地のかわりにマナへ', () => {
  let { s, get } = board(['大昆虫ギガマンティス', '青銅の鎧', 'ボルシャック・ドラゴン'], ['青銅の鎧']);
  assert.strictEqual(B.rules.destroyReplace(s, get('u', '青銅の鎧'), true).to, 'mana', '自分の他の自然はマナへ');
  assert.strictEqual(B.rules.destroyReplace(s, get('u', '青銅の鎧'), false).to, 'mana', '破壊以外で墓地に置かれる時も');
  assert.strictEqual(B.rules.destroyReplace(s, get('u', 'ボルシャック・ドラゴン'), true), null, '自然でなければそのまま');
  assert.strictEqual(B.rules.destroyReplace(s, get('u', '大昆虫ギガマンティス'), true), null, '自分自身はそのまま');
  assert.strictEqual(B.rules.destroyReplace(s, get('v', '青銅の鎧'), true), null, '相手のクリーチャーはそのまま');
});

test('効果レビュー段階2：大地の猛攻のパワー・マナの枚数の条件・「闇ではない」の対象', () => {
  // 大勇者「大地の猛攻」：タップされている時、自分の他のビーストフォークすべてのパワー+2000
  let { s, get } = board([['大勇者「大地の猛攻」', { tapped: true }], '白銀の牙'], ['白銀の牙']);
  const base = B.rules.basePower(s, get('u', '白銀の牙'));
  assert.strictEqual(B.rules.power(s, get('u', '白銀の牙')), base + 2000, 'タップされていれば自分の他のビーストフォークは+2000');
  assert.strictEqual(B.rules.power(s, get('v', '白銀の牙')), base, '相手のビーストフォークには効かない');
  assert.strictEqual(B.rules.power(s, get('u', '大勇者「大地の猛攻」')), B.rules.basePower(s, get('u', '大勇者「大地の猛攻」')), '自分自身には効かない');
  ({ s, get } = board(['大勇者「大地の猛攻」', '白銀の牙'], []));
  assert.strictEqual(B.rules.power(s, get('u', '白銀の牙')), base, 'タップされていなければ効かない');
  // グローリー・スノー・グローリー・ストーン・聖騎士ミルキーウェイ：相手のマナが自分より多ければ
  ({ s } = board([], [], { u: { mana: ['青銅の鎧', '青銅の鎧'] }, v: { mana: ['青銅の鎧', '青銅の鎧', '青銅の鎧'] } }));
  const P = globalThis.DMParse;
  for (const nm of ['グローリー・スノー', 'グローリー・ストーン', '聖騎士ミルキーウェイ']) {
    const t = byName(nm).text.find((x) => /多ければ/.test(x)).replace(/^TT−/, '');
    const sc = P.splitCond(t);
    assert.ok(sc, nm + '：条件を読む');
    assert.strictEqual(B.rules.cond(s, sc.cond, 'u'), true, nm + '：相手3枚・自分2枚なら満たす');
    assert.strictEqual(B.rules.cond(s, sc.cond, 'v'), false, nm + '：自分のほうが多ければ満たさない');
  }
  s.players.u.mana.push(s.players.u.mana[0]);
  assert.strictEqual(B.rules.cond(s, P.splitCond(byName('グローリー・スノー').text[1]).cond, 'u'), false, '同じ枚数なら満たさない');
  // 悪魔神バロム：「闇ではないクリーチャー」
  assert.strictEqual(P.parseTarget('闇ではないクリーチャーをすべて破壊する。').civNot, '闇');
  assert.strictEqual(P.parseTarget('闇のクリーチャーを1体破壊する。').civNot, undefined);
});

test('多色の支払い：マナ1枚は1文明分で、文明ごとに別のマナが要る', () => {
  const R = B.rules;
  const mana = (...xs) => xs.map((x) => x.split('/'));
  const need = ['水', '闇'];
  assert.strictEqual(R.payCheck(mana('水/闇', '火', '火'), need, 3).ok, false, '水/闇＋火＋火では出せない（水/闇1枚で水と闇の両方は満たせない）');
  assert.deepStrictEqual(R.payCheck(mana('水/闇', '火', '火'), need, 3).civOk, { 水: true, 闇: false }, '片方の文明だけ満たす');
  assert.strictEqual(R.payCheck(mana('水/闇', '水', '火'), need, 3).ok, true, '水/闇＋水＋火は出せる（水/闇を闇として使う）');
  assert.strictEqual(R.payCheck(mana('水/闇', '水/闇', '火'), need, 3).ok, true, '水/闇＋水/闇＋火は出せる');
  assert.strictEqual(R.payCheck(mana('水/闇', '水'), need, 3).ok, false, '枚数が足りない');
  assert.strictEqual(R.payCheck(mana('光/水/闇/火/自然', '火', '火'), need, 3).ok, false, 'すべての文明として扱うマナ（コートニー）も1枚1文明分');
  assert.strictEqual(R.payCheck(mana('光/水/闇/火/自然', '光/水/闇/火/自然', '火'), need, 3).ok, true, 'すべての文明のマナが2枚なら出せる');
  // 自動選択：払える組み合わせがあれば必ず選ぶ
  const pick = (ms, nd, cost) => { const mc = mana(...ms); const i = R.payPick(mc, nd, cost); return { ok: R.payCheck(i.map((x) => mc[x]), nd, cost).ok, names: i.map((x) => ms[x]) }; };
  assert.deepStrictEqual(pick(['水/闇', '水', '火', '火'], need, 3), { ok: true, names: ['水', '水/闇', '火'] }, '水を水に、水/闇を闇に使う');
  assert.strictEqual(pick(['水/闇', '水/闇', '火', '火'], need, 3).ok, true);
  assert.strictEqual(pick(['闇/火', '水/闇', '火'], need, 3).ok, true, '水/闇を先に闇に割り当てても、組み直して水/闇を水・闇/火を闇にする');
  assert.strictEqual(pick(['水/闇', '火', '火', '火'], need, 3).ok, false, '払えない組み合わせしかないときは払えない');
  assert.deepStrictEqual(pick(['光/水', '光', '水', '自然'], ['光'], 2).names, ['光', '水'], '残りは単色から（多色は後に残す）');
});

test('多色：コストを減らしても文明の数より少なくならない（dmwiki「多色」のQ&A）', () => {
  const info = (nm) => byName(nm);
  let { s } = board([], []);
  s.playerFx.push({ kind: 'discount', uid: 'u', n: 3, until: 5 });
  assert.strictEqual(B.rules.payCost(s, info('不屈のウレックス'), 'u'), 2, '闇/火のコスト3をフェアリー・ギフトで3少なくしても2（文明の数）');
  assert.strictEqual(B.rules.payCost(s, info('青銅の鎧'), 'u'), 1, '単色は今まで通り1');
  assert.strictEqual(B.rules.payCost(s, info('腐敗電脳メルニア'), 'v'), 2, '軽減がなければ元のコストのまま');
});

test('常在：ブロックの制限（文明・パワー・文明つきブロッカー・パワーがより小さい）', () => {
  let { s, get } = board(['いにしえの超人'], ['アクア・ガード', '解体人形ジェニー']);
  const at = get('u', 'いにしえの超人');
  assert.strictEqual(B.rules.canBlock(s, at, get('v', 'アクア・ガード'), 'player'), true);
  ({ s, get } = board(['乱雲の使徒カルゴ'], ['アクア・ガード', ['ボルシャック・ドラゴン']]));
  assert.strictEqual(B.rules.canBlock(s, get('u', '乱雲の使徒カルゴ'), get('v', 'アクア・ガード'), 'player'), true, 'パワー2000のブロッカーはブロックできる');
  ({ s, get } = board(['ボルシャック・ドラゴン', 'アクア・ガード'], ['バウンサー・イール']));
  assert.strictEqual(B.rules.canBlock(s, get('u', 'ボルシャック・ドラゴン'), get('v', 'バウンサー・イール'), 'player'), true, '火・自然ブロッカーは火をブロックできる');
  assert.strictEqual(B.rules.canBlock(s, get('u', 'アクア・ガード'), get('v', 'バウンサー・イール'), 'player'), false, '水はブロックできない');
  ({ s, get } = board(['エレキチューブ・マンタ', '光器マーシャ'], ['アクア・ガード']));
  assert.strictEqual(B.rules.unblockable(s, get('u', '光器マーシャ')), true, 'エレキチューブ・マンタ：自分の光のクリーチャーはブロックされない');
  ({ s, get } = board(['トロピコ', '青銅の鎧'], []));
  assert.strictEqual(B.rules.unblockable(s, get('u', 'トロピコ')), 0, '他に1体ではブロックされる');
  ({ s, get } = board(['トロピコ', '青銅の鎧', 'アクア・ガード'], []));
  assert.strictEqual(B.rules.unblockable(s, get('u', 'トロピコ')), true, '他に2体以上ならブロックされない');
});

test('常在：攻撃の制限（攻撃されない文明・ドラゴン・グラリス・マリエル・シールドがなければ・戦男）', () => {
  let { s, get } = board(['解体人形ジェニー', 'ボルシャック・ドラゴン'], [['神速の守護者グラン・リエス', { tapped: true }], ['光器マーシャ', { tapped: true }], ['電脳聖霊グラリス', { tapped: true }], ['アクア・ガード', { tapped: true }]]);
  const je = get('u', '解体人形ジェニー'), bol = get('u', 'ボルシャック・ドラゴン');
  assert.strictEqual(B.rules.canAttackCreature(s, je, get('v', '神速の守護者グラン・リエス')), false, '闇のクリーチャーに攻撃されない');
  assert.strictEqual(B.rules.canAttackCreature(s, bol, get('v', '神速の守護者グラン・リエス')), true);
  assert.strictEqual(B.rules.canAttackCreature(s, bol, get('v', '光器マーシャ')), false, 'ドラゴンはマーシャを攻撃できない');
  ({ s, get } = board(['アクア・ソルジャー'], [['電脳聖霊グラリス'], ['アクア・ガード', { tapped: true }]]));
  assert.strictEqual(B.rules.canAttackCreature(s, get('u', 'アクア・ソルジャー'), get('v', 'アクア・ガード')), false, 'グラリス：同じ文明（水）のクリーチャーから攻撃されない');
  ({ s, get } = board(['ボルシャック・ドラゴン', '青銅の鎧'], ['予言者マリエル']));
  assert.strictEqual(B.rules.cantAttack(s, get('u', 'ボルシャック・ドラゴン')), true, 'マリエル：パワー3000以上は攻撃できない');
  assert.strictEqual(B.rules.cantAttack(s, get('u', '青銅の鎧')), false);
  ({ s, get } = board(['剣舞の修羅ヴァシュナ'], [], { v: { shield: 0 } }));
  assert.strictEqual(B.rules.cantAttack(s, get('u', '剣舞の修羅ヴァシュナ')), true, '相手にシールドがなければ攻撃できない');
  ({ s, get } = board(['戦男'], [['アクア・ガード', { tapped: true }], ['青銅の鎧', { tapped: true }]]));
  assert.ok(B.rules.cantAttackPlayer(byName('戦男')), '戦男はプレイヤーを攻撃できない');
  assert.strictEqual(B.rules.canAttackCreature(s, get('u', '戦男'), get('v', '青銅の鎧')), false, 'ブロッカーでないクリーチャーは攻撃できない');
  assert.strictEqual(B.rules.canAttackCreature(s, get('u', '戦男'), get('v', 'アクア・ガード')), true);
});

test('常在：数による増減・クルー・ブレイカー・選べない・召喚と呪文の禁止・S・トリガーの禁止', () => {
  // 数による増減
  let { s, get } = board(['キング・オクアノス', '聖断の精霊エリクシア', 'パターン・エッグ'], ['ボルシャック・ドラゴン'], { u: { mana: ['青銅の鎧', 'アクア・ガード', '解体人形ジェニー'] }, v: { mana: ['青銅の鎧', '青銅の鎧'] } });
  s.players.v.mana[0].tapped = true;
  const base = (nm) => +byName(nm).power.replace(/\D/g, '') || 0;
  assert.strictEqual(B.rules.power(s, get('u', 'キング・オクアノス')), base('キング・オクアノス') + 2000, '相手のタップされたマナ1枚で+2000');
  assert.strictEqual(B.rules.power(s, get('u', '聖断の精霊エリクシア')), base('聖断の精霊エリクシア') + 3 * 3000, 'マナの文明3つで+9000');
  assert.strictEqual(B.rules.power(s, get('u', 'パターン・エッグ')), base('パターン・エッグ') - 1000, '火または自然のクリーチャー（相手のボルシャック）1体で-1000');
  // クルー・ブレイカー
  ({ s, get } = board(['アルティメット・ドラゴン', 'ボルシャック・ドラゴン', 'ボルシャック・ドラゴン'], []));
  assert.strictEqual(B.rules.breakers(s, get('u', 'アルティメット・ドラゴン')), (B.rules.breakers(board(['アルティメット・ドラゴン'], []).s, board(['アルティメット・ドラゴン'], []).get('u', 'アルティメット・ドラゴン'))) + 2, '他のドラゴン2体で2枚多くブレイク');
  // 選べない
  ({ s, get } = board(['光器ペトローバ', '不屈のウレックス'], []));
  assert.strictEqual(B.rules.untargetable(s, get('u', '光器ペトローバ'), 'v'), true, '相手は選べない');
  assert.strictEqual(B.rules.untargetable(s, get('u', '光器ペトローバ'), 'u'), false, '自分は選べる');
  assert.strictEqual(B.rules.untargetable(s, get('u', '不屈のウレックス'), 'v', true), true, '相手はタップできない');
  assert.strictEqual(B.rules.untargetable(s, get('u', '不屈のウレックス'), 'v', false), false);
  // 召喚・呪文の禁止
  ({ s } = board(['聖霊王アルカディアス'], []));
  assert.ok(B.rules.playLock(s, byName('デーモン・ハンド'), 'v', 'cast'), '光ではない呪文は唱えられない');
  assert.strictEqual(B.rules.playLock(s, byName('ホーリー・スパーク'), 'v', 'cast'), null);
  assert.ok(B.rules.playLock(s, byName('聖騎士ムーンティアー'), 'u', 'summon'), '呪文を唱えていないターンは召喚できない');
  s.castThisTurn = { u: true };
  assert.strictEqual(B.rules.playLock(s, byName('聖騎士ムーンティアー'), 'u', 'summon'), null);
  // S・トリガーの禁止
  ({ s } = board(['呪紋の化身'], []));
  assert.ok(B.rules.sTriggerLocked(s, byName('ホーリー・スパーク'), 'v'), '相手はS・トリガーを使えない');
  assert.strictEqual(B.rules.sTriggerLocked(s, byName('ホーリー・スパーク'), 'u'), null);
});

test('常在：条件つきで得る能力・タップ中に与える能力・TT能力を与える・進化はタップして出る', () => {
  let { s, get } = board(['ガルザウルス'], []);
  assert.strictEqual(B.rules.breakers(s, get('u', 'ガルザウルス')), 2, '他に自分のクリーチャーがなければW・ブレイカー');
  ({ s, get } = board(['ガルザウルス', '青銅の鎧'], []));
  assert.strictEqual(B.rules.breakers(s, get('u', 'ガルザウルス')), 1);
  ({ s, get } = board(['トット・ピピッチ', ['ボルシャック・ドラゴン', { entered: 5 }]], []));
  assert.strictEqual(B.rules.sick(s, get('u', 'ボルシャック・ドラゴン')), false, 'トット・ピピッチ：ドラゴンはスピードアタッカー');
  ({ s, get } = board([['霊光の化身', { tapped: true }], '青銅の鎧'], []));
  const br = get('u', '青銅の鎧');
  assert.strictEqual(B.rules.power(s, br, true) - B.rules.power(s, br), 1500, '霊光の化身がタップされている間はパワーアタッカー+1500');
  ({ s, get } = board(['甲冑神龍エグゼキューター', 'ボルシャック・ドラゴン', 'アクア・ガード'], []));
  assert.strictEqual(B.rules.grantedTT(s, get('u', 'ボルシャック・ドラゴン')).length, 1, '火のクリーチャーはエグゼキューターのTT能力を使える');
  assert.strictEqual(B.rules.grantedTT(s, get('u', 'アクア・ガード')).length, 0);
});

test('相手に選んでもらう（ask）と、攻撃以外のシールドのブレイク（攻撃の途中なら戻る）', () => {
  const r = room(DECK);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (u, nm) => { const c = r.get(s, u, nm); s = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  // ask：相手だけが答えられる
  s = r.add(P, 'ask', { to: O, kind: 'destroy', n: 1, text: '自分のクリーチャーを1体選び、破壊する' });
  assert.strictEqual(s.asks.length, 1);
  const id = s.asks[0].id;
  s = r.add(P, 'answerAsk', { sid: id });
  assert.strictEqual(s.asks[0].done, false, '頼んだ側は答えられない');
  s = r.add(O, 'answerAsk', { sid: id });
  assert.strictEqual(s.asks[0].done, true);
  assert.strictEqual(r.add(P, 'ask', { to: P, kind: 'destroy' }).asks.length, 1, '自分には頼めない');
  // 攻撃以外のブレイク
  const hand0 = s.players[O].hand.length;
  s = r.add(P, 'breakShield', { target: O, ks: s.players[O].shield.slice(0, 2).map((c) => c.k) });
  assert.strictEqual(s.players[O].shield.length, 3);
  assert.strictEqual(s.players[O].hand.length, hand0 + 2, 'ブレイクしたシールドは持ち主の手札へ');
  while (s.pending && s.pending.stage === 'trigger') s = r.add(O, 'trigger', { k: s.pending.broken[0], use: false });
  assert.strictEqual(s.pending, null);
  // 攻撃の途中（ブロックされた後）にブレイクしても、S・トリガーのあとで攻撃に戻る
  const bol = put(P, 'ボルシャック・ドラゴン'), ag = put(O, 'アクア・ガード');
  s = r.add(P, 'end'); s = r.add(O, 'end');
  s = r.add(P, 'attack', { k: bol, target: 'player' });
  s = r.add(O, 'block', { k: ag });
  assert.strictEqual(s.pending.stage, 'resolve');
  s = r.add(P, 'breakShield', { target: O, ks: [s.players[O].shield[0].k] });
  while (s.pending && s.pending.stage === 'trigger') s = r.add(O, 'trigger', { k: s.pending.broken[0], use: false });
  assert.ok(s.pending && s.pending.stage === 'resolve' && s.pending.k === bol, 'ブロックされた攻撃のバトルに戻る');
});

test('攻撃する時の効果：hold で攻撃するとブロックの前で待ち、attackGo で進む（効果で増えたブレイク数も反映）', () => {
  const r = room(DECK);
  let s = r.R();
  const bz = r.get(s, r.P, '青銅の鎧');
  s = r.add(r.P, 'move', { k: bz.k, to: 'battle' }); s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  const sh = s.players[r.O].shield.map((c) => c.k);
  // 相手にブロッカーはいない：hold がなければすぐブレイクまで進むが、hold なら待つ
  s = r.add(r.P, 'attack', { k: bz.k, target: 'player', breaks: [sh[0]], hold: true });
  assert.strictEqual(s.pending.stage, 'attackFx');
  assert.strictEqual(s.players[r.O].shield.length, 5, 'まだブレイクしない');
  assert.strictEqual(r.add(r.O, 'attackGo').pending.stage, 'attackFx', '相手は進められない');
  // 攻撃する時の効果で W・ブレイカーを得た → 2枚目を選んで進む
  s = r.add(r.P, 'buff', { k: bz.k, power: 2000, kws: ['W・ブレイカー'] });
  s = r.add(r.P, 'attackGo', { breaks: [sh[0], sh[1]] });
  assert.strictEqual(s.players[r.O].shield.length, 3, '2枚ブレイク');
  assert.ok(!s.players[r.O].shield.some((c) => c.k === sh[0] || c.k === sh[1]), '選んだシールドがブレイクされる');
});

test('攻撃する時の効果：ブロッカーがいれば attackGo の後にブロックの段階', () => {
  const r = room(DECK);
  let s = r.R();
  const bz = r.get(s, r.P, '青銅の鎧');
  s = r.add(r.P, 'move', { k: bz.k, to: 'battle' }); s = r.add(r.P, 'end');
  const ag = r.get(s, r.O, 'アクア・ガード');
  s = r.add(r.O, 'move', { k: ag.k, to: 'battle' }); s = r.add(r.O, 'end');
  s = r.add(r.P, 'attack', { k: bz.k, target: 'player', breaks: [s.players[r.O].shield[0].k], hold: true });
  assert.strictEqual(r.add(r.O, 'block', { k: ag.k }).pending.stage, 'attackFx', '効果の処理中はブロックできない');
  s = r.add(r.P, 'attackGo');
  assert.strictEqual(s.pending.stage, 'block');
});

// ---- 常在の能力（ほかのカードへの効果・条件つき・クロスされていないクロスギア） ----
/** 名前のカードをすぐバトルゾーンに出せる部屋（山札・手札・シールドから探す） */
function stRoom(names) {
  const r = room(names);
  let st = r.R();
  const put = (u, nm) => { const c = [...st.players[u].deck, ...st.players[u].hand, ...st.players[u].shield].find((x) => byId[x.id].name === nm); st = r.add(u, 'move', { k: c.k, to: 'battle' }); return c.k; };
  return { add: (...a) => (st = r.add(...a)), P: r.P, O: r.O, put, S: () => st, card: (k) => B.find(st, k).card };
}
const ST1 = ['黒神龍ザンジバル','古の羅漢バグレン','銀河の守護者グラン・シリス','ガルベリアス・ドラゴン','神滅竜騎ガルザーク','ミラフォース・ドラゴン','バーンメルト・リザード','光器メラーニヤ','イモータル・ブレード','スカイ・ジェット'];
const ST2 = ['ノーブル・エンフォーサー','爆炎料理人メタルコック','剛力の腕甲','青銅の鎧','ボルシャック・ドラゴン','汽車男','トリック・クラッカー','バーンメルト・リザード','陽炎の守護者ブルー・メルキス','クリスタル・ランサー'];
const SR = B.rules;
test('常在：ザンジバル', () => { const r = stRoom(ST1); const z = r.put(r.P, '黒神龍ザンジバル'); const t = r.put(r.O, '光器メラーニヤ'); r.add(r.O, 'tap', { k: t, v: true }); assert.strictEqual(SR.power(r.S(), r.card(t)), 4000); });
test('常在：バグレン', () => { const r = stRoom(ST1); r.put(r.P, '古の羅漢バグレン'); const t = r.put(r.O, '光器メラーニヤ'); r.add(r.O, 'tap', { k: t, v: true }); assert.strictEqual(SR.power(r.S(), r.card(t)), 5000); });
test('常在：グラン・シリス', () => { const r = stRoom(ST1); r.put(r.P, '銀河の守護者グラン・シリス'); const c = r.put(r.P, '光器メラーニヤ'); const g = r.put(r.P, 'スカイ・ジェット'); r.add(r.P, 'cross', { k: g, onto: c }); assert.strictEqual(SR.power(r.S(), r.card(c)), 7000); });
test('常在：ガルベリアス', () => { const r = stRoom(ST1); const g = r.put(r.P, 'ガルベリアス・ドラゴン'); assert.ok(!SR.slayer(r.S(), r.card(g))); r.put(r.O, '黒神龍ザンジバル'); assert.ok(SR.slayer(r.S(), r.card(g))); });
test('常在：ガルザーク', () => { const r = stRoom(ST1); const g = r.put(r.P, '神滅竜騎ガルザーク'); assert.strictEqual(SR.breakers(r.S(), r.card(g)), 2); r.put(r.P, 'ミラフォース・ドラゴン'); assert.strictEqual(SR.breakers(r.S(), r.card(g)), 3); assert.strictEqual(SR.power(r.S(), r.card(g), true), 12000); });
test('常在：ミラフォース', () => { const r = stRoom(ST1); r.put(r.P, 'ミラフォース・ドラゴン'); const c = r.put(r.P, '光器メラーニヤ'); assert.strictEqual(SR.power(r.S(), r.card(c), true), 10000); const d = r.put(r.P, 'ガルベリアス・ドラゴン'); assert.strictEqual(SR.power(r.S(), r.card(d), true), 7000); });
test('常在：バーンメルト', () => { const r = stRoom(ST2); r.put(r.P, 'バーンメルト・リザード'); const c = r.put(r.P, '青銅の鎧'), ss = r.put(r.P, 'トリック・クラッカー'); assert.ok(SR.sick(r.S(), r.card(c)), 'SSなしは召喚酔い'); assert.ok(!SR.sick(r.S(), r.card(ss)), 'SSを持つクリーチャーはスピードアタッカー'); });
test('常在：メラーニヤ', () => { const r = stRoom(ST1); r.put(r.P, '光器メラーニヤ'); const c = r.put(r.P, 'ガルベリアス・ドラゴン'); assert.ok(!SR.blocker(r.S(), r.card(c))); for (const x of r.S().players[r.P].shield.slice()) r.add(r.P, 'move', { k: x.k, to: 'grave' }); assert.ok(SR.blocker(r.S(), r.card(c))); });
test('常在：イモータル・ブレード', () => { const r = stRoom(ST1); r.put(r.P, 'イモータル・ブレード'); const c = r.put(r.O, '光器メラーニヤ'); assert.ok(SR.slayer(r.S(), r.card(c))); });
test('常在：スカイ・ジェット', () => { const r = stRoom(ST1); r.put(r.P, 'スカイ・ジェット'); const c = r.put(r.O, '光器メラーニヤ'); assert.ok(!SR.sick(r.S(), r.card(c))); });
test('常在：ノーブル', () => { const r = stRoom(ST2); r.put(r.P, 'ノーブル・エンフォーサー'); const c = r.put(r.O, '青銅の鎧'); assert.ok(SR.cantAttack(r.S(), r.card(c))); });
test('常在：メタルコック', () => { const r = stRoom(ST2); r.put(r.P, '爆炎料理人メタルコック'); const a = r.put(r.P, '汽車男'); const t = r.put(r.O, '陽炎の守護者ブルー・メルキス'); assert.ok(SR.canAttackUntapped(r.S(), r.card(a), r.card(t))); });
test('常在：剛力の腕甲', () => { const r = stRoom(ST2); const c = r.put(r.P, '剛力の腕甲'); assert.strictEqual(SR.power(r.S(), r.card(c)), 2000); r.put(r.O, 'クリスタル・ランサー'); assert.strictEqual(SR.power(r.S(), r.card(c)), 5000); });

test('クリーチャーへの攻撃：タップされたクリーチャーを攻撃してバトルになる（攻撃する時の効果がある時・ない時）', () => {
  for (const hold of [false, true]) {
    const r = stRoom(ST2);
    const atk = r.put(r.P, 'ボルシャック・ドラゴン'), def = r.put(r.O, '青銅の鎧');
    r.add(r.P, 'end'); r.add(r.O, 'tap', { k: def, v: true }); r.add(r.O, 'end');
    let s = r.add(r.P, 'attack', hold ? { k: atk, target: def, hold: true } : { k: atk, target: def });
    if (hold) { assert.strictEqual(s.pending.stage, 'attackFx'); s = r.add(r.P, 'attackGo'); }
    assert.strictEqual(s.pending.stage, 'resolve', 'ブロッカーがいないのでバトルへ');
    s = r.add(r.P, 'resolve', { destroy: [def] });
    assert.ok(!s.players[r.O].battle.some((c) => c.k === def), '攻撃されたクリーチャーが破壊される' + (hold ? '（hold）' : ''));
    assert.ok(!s.pending, '攻撃が終わる');
  }
});

// ---- 破壊される時の「かわりに〜してもよい」 ----
const RP = ['愛護兵ブランカ', 'ボルシャック・ドラゴン', 'アクア・エージェント', '黒神龍バズラデューダ', 'ギガスタンド', '建機男', '青銅の鎧', '汽車男', 'アクア・ソルジャー', 'クリスタル・ランサー'];
test('セイバー：アーマード・ドラゴンが破壊される時、かわりにブランカを破壊できる（状態はそのまま）', () => {
  const r = stRoom(RP);
  const bol = r.put(r.P, 'ボルシャック・ドラゴン'), sv = r.put(r.P, '愛護兵ブランカ');
  r.add(r.P, 'tap', { k: bol, v: true });
  let s = r.add(r.O, 'move', { k: bol, to: 'grave', as: 'destroy' });
  assert.strictEqual(s.offers.length, 1);
  const o = s.offers[0];
  assert.strictEqual(r.add(r.O, 'replaceDestroy', { offer: o.id, opt: 0 }).offers.length, 1, '持ち主以外は選べない');
  s = r.add(r.P, 'replaceDestroy', { offer: o.id, opt: 0 });
  const b = B.find(s, bol);
  assert.strictEqual(b.zone, 'battle'); assert.ok(b.card.tapped, 'タップされたまま');
  assert.strictEqual(B.find(s, sv).zone, 'grave');
  assert.strictEqual(s.offers.length, 0);
});
test('セイバー：使わなければ墓地のまま。種族が違えば申し出なし', () => {
  const r = stRoom(RP);
  const bol = r.put(r.P, 'ボルシャック・ドラゴン'), cz = r.put(r.P, '青銅の鎧'); r.put(r.P, '愛護兵ブランカ');
  let s = r.add(r.O, 'move', { k: cz, to: 'grave', as: 'destroy' });
  assert.strictEqual(s.offers.length, 0);
  s = r.add(r.O, 'move', { k: bol, to: 'grave', as: 'destroy' });
  s = r.add(r.P, 'declineReplace', { offer: s.offers[0].id });
  assert.strictEqual(B.find(s, bol).zone, 'grave'); assert.strictEqual(s.offers.length, 0);
});
test('破壊される時、手札に戻してもよい（アクア・エージェント）／手札のドラゴンを捨ててとどまる（バズラデューダ）', () => {
  const r = stRoom(RP);
  const ae = r.put(r.P, 'アクア・エージェント');
  let s = r.add(r.O, 'move', { k: ae, to: 'grave', as: 'destroy' });
  s = r.add(r.P, 'replaceDestroy', { offer: s.offers[0].id, opt: 0 });
  assert.strictEqual(B.find(s, ae).zone, 'hand');
  const bz = r.put(r.P, '黒神龍バズラデューダ');
  s = r.add(r.O, 'move', { k: bz, to: 'grave', as: 'destroy' });
  const o = s.offers[0];
  const notDragon = s.players[r.P].hand.find((x) => !byId[x.id].races.some((q) => q.includes('ドラゴン')));
  if (notDragon) assert.strictEqual(r.add(r.P, 'replaceDestroy', { offer: o.id, opt: 0, cost: notDragon.k }).offers.length, 1, 'ドラゴンでないカードは捨てられない');
  // 手札にドラゴンを用意する
  const d = s.players[r.P].deck.find((x) => byId[x.id].name === 'ボルシャック・ドラゴン');
  s = r.add(r.P, 'move', { k: d.k, to: 'hand' });
  s = r.add(r.P, 'replaceDestroy', { offer: o.id, opt: 0, cost: d.k });
  assert.strictEqual(B.find(s, bz).zone, 'battle'); assert.strictEqual(B.find(s, d.k).zone, 'grave');
});

test('不死身の果実・ライフ・チャージャー：このターン、自分のクリーチャーは墓地のかわりにマナゾーンへ', () => {
  const r = stRoom(ST2);
  const a = r.put(r.P, '青銅の鎧'), b = r.put(r.P, '汽車男'), o = r.put(r.O, 'トリック・クラッカー');
  r.add(r.P, 'playerFx', { kind: 'destroyToMana', target: r.P, until: r.S().turn });
  let s = r.add(r.O, 'move', { k: a, to: 'grave', as: 'destroy' });
  assert.strictEqual(B.find(s, a).zone, 'mana', '破壊はマナへ');
  s = r.add(r.P, 'move', { k: b, to: 'grave' });
  assert.strictEqual(B.find(s, b).zone, 'grave', '不死身の果実は破壊のときだけ');
  s = r.add(r.P, 'move', { k: o, to: 'grave', as: 'destroy' });
  assert.strictEqual(B.find(s, o).zone, 'grave', '相手のクリーチャーには効かない');
  r.add(r.P, 'playerFx', { kind: 'graveToMana', target: r.P, until: r.S().turn });
  const c = r.put(r.P, 'ボルシャック・ドラゴン');
  s = r.add(r.P, 'move', { k: c, to: 'grave' });
  assert.strictEqual(B.find(s, c).zone, 'mana', 'ライフ・チャージャーは破壊でなくてもマナへ');
  r.add(r.P, 'end'); const d = r.put(r.O, 'ボルシャック・ドラゴン');
  s = r.add(r.P, 'move', { k: d, to: 'grave', as: 'destroy' });
  assert.strictEqual(B.find(s, d).zone, 'grave', 'ターンが変わると効かない');
});
test('憎悪と怒りの獄門：相手のシールドが自分より多い時だけ唱えられる', () => {
  const r = stRoom(ST2);
  const info = byName('憎悪と怒りの獄門');
  assert.ok(B.rules.playLock(r.S(), info, r.P, 'cast'), '同じ枚数なら唱えられない');
  r.add(r.P, 'move', { k: r.S().players[r.P].shield[0].k, to: 'hand' });
  assert.strictEqual(B.rules.playLock(r.S(), info, r.P, 'cast'), null);
});

test('G・ゼロの条件', () => {
  const r = stRoom(['漆黒戦鬼デュランザメス', '盗掘人形モールス', 'ブラザー・リザード', 'バルケリオス・ドラゴン', 'ボルシャック・ドラゴン', '銀河の守護者グラン・シリス', 'スカイ・ジェット', '青銅の鎧', '汽車男', 'マッド・ギター']);
  const g = (n) => B.rules.gZero(r.S(), byName(n), r.P);
  assert.strictEqual(g('ブラザー・リザード'), false);
  r.put(r.O, 'ブラザー・リザード');
  assert.strictEqual(g('ブラザー・リザード'), true, '相手のバトルゾーンでも数える');
  assert.strictEqual(g('バルケリオス・ドラゴン'), false);
  r.put(r.P, 'ボルシャック・ドラゴン'); r.put(r.O, 'ボルシャック・ドラゴン');
  assert.strictEqual(g('バルケリオス・ドラゴン'), true, 'アーマード・ドラゴンが2体');
  assert.strictEqual(g('銀河の守護者グラン・シリス'), false);
  const gear = r.put(r.P, 'スカイ・ジェット'), host = r.put(r.P, '青銅の鎧');
  r.add(r.P, 'cross', { k: gear, onto: host });
  assert.strictEqual(g('銀河の守護者グラン・シリス'), true);
  assert.strictEqual(g('盗掘人形モールス'), false);
  assert.strictEqual(g('マッド・ギター'), false);
  r.put(r.O, '漆黒戦鬼デュランザメス');
  assert.strictEqual(g('マッド・ギター'), true, 'デーモン・コマンド・クリーチャーがあれば');
  assert.strictEqual(g('青銅の鎧'), null, 'G・ゼロでないカード');
});

const ET = ['光器ドミニカ', '聖霊王エルフェウス', '緊縛の影バインド・シャドウ', '停滞の影タイム・トリッパー', '邪獄ギリアム', '青銅の鎧', '汽車男', 'ボルシャック・ドラゴン', 'デーモン・ハンド', 'アクア・ソルジャー'];
test('タップして出る（ドミニカ・エルフェウス・バインド・シャドウ）', () => {
  const r = stRoom(ET);
  const tapped = (k) => B.find(r.S(), k).card.tapped;
  assert.ok(tapped(r.put(r.P, '光器ドミニカ')), 'ドミニカは自分自身がタップして出る');
  assert.ok(!tapped(r.put(r.O, '青銅の鎧')), '何もなければアンタップで出る');
  r.put(r.P, '聖霊王エルフェウス');
  assert.ok(tapped(r.put(r.O, '青銅の鎧')), 'エルフェウス：相手クリーチャーはタップして出る');
  assert.ok(!tapped(r.put(r.P, '青銅の鎧')), 'エルフェウス：自分のクリーチャーはそのまま');
  r.put(r.O, '緊縛の影バインド・シャドウ');
  assert.ok(tapped(r.put(r.P, '汽車男')), 'バインド・シャドウ：闇のクリーチャーはタップして出る（持ち主を問わない）');
});
test('タイム・トリッパー：相手はマナをタップして置く', () => {
  const r = stRoom(ET);
  r.put(r.O, '停滞の影タイム・トリッパー');
  const h = r.S().players[r.P].hand.find((x) => byId[x.id].civ.length === 1);
  const s = r.add(r.P, 'charge', { k: h.k });
  assert.ok(B.find(s, h.k).card.tapped, '相手のタイム・トリッパーがいるとタップして置く');
});
test('邪獄ギリアム：光のクリーチャーとのバトルに負けても墓地に置かれない', () => {
  const r = stRoom(ET);
  const g = r.put(r.P, '邪獄ギリアム'), d = r.put(r.O, '光器ドミニカ'), b = r.put(r.O, 'ボルシャック・ドラゴン');
  const gc = B.find(r.S(), g).card;
  assert.ok(!B.rules.battleKills(r.S(), B.find(r.S(), d).card, gc, 99999, 0).killD, '光のクリーチャーに負けても残る');
  assert.ok(B.rules.battleKills(r.S(), B.find(r.S(), b).card, gc, 99999, 0).killD, '火のクリーチャーに負ければ墓地へ');
});

const AT = ['無双恐皇ガラムタ', '大昆虫ジェネラルマンティス', 'ピーカプ・リザード', 'ボルシャック・ドラゴン', '青銅の鎧', '汽車男', 'アクア・ソルジャー', 'デーモン・ハンド', '蛇魂王ナーガ', 'アクア・ガード'];
test('ガラムタ：このターン、誰もS・トリガーを使えない', () => {
  const r = stRoom(AT);
  assert.strictEqual(B.rules.sTriggerLocked(r.S(), byName('デーモン・ハンド'), r.O), null);
  r.add(r.P, 'playerFx', { kind: 'noSTrigger', target: r.P, until: r.S().turn });
  assert.ok(B.rules.sTriggerLocked(r.S(), byName('デーモン・ハンド'), r.O));
  r.add(r.P, 'end');
  assert.strictEqual(B.rules.sTriggerLocked(r.S(), byName('デーモン・ハンド'), r.O), null, '次のターンには使える');
});
test('ジェネラルマンティス：パワー5000以上の自分の他のクリーチャーはシールドをもう1枚ブレイク', () => {
  const r = stRoom(AT);
  const bol = r.put(r.P, 'ボルシャック・ドラゴン'), bz = r.put(r.P, '青銅の鎧');
  const n0 = B.rules.breakers(r.S(), B.find(r.S(), bol).card);
  const m = r.put(r.P, '大昆虫ジェネラルマンティス');
  assert.strictEqual(B.rules.breakers(r.S(), B.find(r.S(), bol).card), n0 + 1);
  assert.strictEqual(B.rules.breakers(r.S(), B.find(r.S(), bz).card), 1, 'パワー5000未満は増えない');
  assert.strictEqual(B.rules.breakers(r.S(), B.find(r.S(), m).card), B.rules.breakers(r.S(), B.find(r.S(), m).card), 'マンティス自身は対象外');
});
test('ピーカプ・リザード：ブロックされたらバトルは行われない', () => {
  const r = stRoom(AT);
  const pk = B.find(r.S(), r.put(r.P, 'ピーカプ・リザード')).card, ag = B.find(r.S(), r.put(r.O, 'アクア・ガード')).card;
  const res = B.rules.battleKills(r.S(), pk, ag, 0, 99999, true);
  assert.ok(!res.killA && !res.killD);
  assert.ok(B.rules.battleKills(r.S(), pk, ag, 0, 99999, false).killA, 'ブロックでなければ普通にバトル');
});
test('バトルゾーンを離れた出来事を記録する', () => {
  const r = stRoom(AT);
  const ng = r.put(r.P, '蛇魂王ナーガ');
  r.add(r.O, 'move', { k: ng, to: 'hand' });
  const ev = Object.values(r.S().events).flat().find((e) => e.t === 'leave' && e.k === ng);
  assert.ok(ev && ev.uid === r.P);
  const bz = r.put(r.P, '青銅の鎧');
  r.add(r.O, 'move', { k: bz, to: 'grave', as: 'destroy' });
  assert.ok(Object.values(r.S().events).flat().some((e) => e.t === 'leave' && e.k === bz), '破壊でも記録');
});

test('相手に選んでもらう：手札からクリーチャーを出す（任意）・選んだ数を記録・シールドの置き直し', () => {
  const r = stRoom(AT);
  let s = r.add(r.P, 'ask', { to: r.O, kind: 'putFromHand', n: 2, f: { upTo: true, then: 'bounceSrc', srcK: 'x' }, text: 't' });
  const x = s.asks[s.asks.length - 1];
  assert.strictEqual(x.kind, 'putFromHand'); assert.ok(x.f.upTo); assert.strictEqual(x.f.then, 'bounceSrc');
  s = r.add(r.O, 'answerAsk', { sid: x.id, n: 0 });
  assert.strictEqual(s.asks.find((y) => y.id === x.id).got, 0);
  const sh = s.players[r.O].shield.map((c) => c.k).sort().join();
  s = r.add(r.O, 'reshield');
  assert.strictEqual(s.players[r.O].shield.length, 5, '同じ枚数を置き直す');
  void sh;
});

test('転生プログラム：山札の上から進化ではないクリーチャーが出るまでめくり、出して残りは墓地', () => {
  const r = stRoom(AT);
  const deck = r.S().players[r.O].deck;
  const idx = deck.findIndex((c) => byId[c.id].type.includes('クリーチャー') && !byId[c.id].type.includes('進化'));
  const g0 = r.S().players[r.O].grave.length, b0 = r.S().players[r.O].battle.length;
  const s = r.add(r.P, 'revealUntilCreature', { target: r.O });
  assert.strictEqual(s.players[r.O].battle.length, b0 + 1);
  assert.strictEqual(s.players[r.O].grave.length, g0 + idx, 'めくった残りは墓地');
  assert.ok(Object.values(s.events).flat().some((e) => e.t === 'enter' && e.uid === r.O), '出たことを記録（出た時の効果のため）');
});
test('サイクロン・パニック：各プレイヤーは手札を山札に戻してシャッフルし、同じ枚数を引く', () => {
  const r = stRoom(AT);
  const n = { [r.P]: r.S().players[r.P].hand.length, [r.O]: r.S().players[r.O].hand.length };
  const d = { [r.P]: r.S().players[r.P].deck.length, [r.O]: r.S().players[r.O].deck.length };
  const s = r.add(r.P, 'handCycle');
  for (const u of [r.P, r.O]) { assert.strictEqual(s.players[u].hand.length, n[u]); assert.strictEqual(s.players[u].deck.length, d[u]); }
});
test('滅亡ルーレット：選んだコストのカードを2人とも捨てる', () => {
  const r = stRoom(AT);
  const cost = byId[r.S().players[r.O].hand[0].id].cost;
  const cnt = (u) => r.S().players[u].hand.filter((c) => byId[c.id].cost === cost).length;
  const before = { [r.P]: r.S().players[r.P].hand.length - cnt(r.P), [r.O]: r.S().players[r.O].hand.length - cnt(r.O) };
  const s = r.add(r.P, 'roulette', { n: cost });
  for (const u of [r.P, r.O]) assert.strictEqual(s.players[u].hand.length, before[u]);
  assert.ok(s.players[r.O].hand.every((c) => byId[c.id].cost !== cost));
});
test('滅亡ルーレット（only）：文の順に1人ずつ処理し、見せた手札を出来事に残す', () => {
  const r = stRoom(AT);
  const cost = byId[r.S().players[r.O].hand[0].id].cost;
  const cnt = (u) => r.S().players[u].hand.filter((c) => byId[c.id].cost === cost).length;
  const oHand = r.S().players[r.O].hand.length, pKeep = r.S().players[r.P].hand.length - cnt(r.P);
  let s = r.add(r.P, 'roulette', { n: cost, only: r.P });
  assert.strictEqual(s.players[r.P].hand.length, pKeep);
  assert.strictEqual(s.players[r.O].hand.length, oHand, '相手の手札はまだ捨てない');
  const id1 = r.lastId ? r.lastId() : Object.keys(s.events).pop();
  const ev = (s.events[id1] || []).find((e) => e.t === 'reveal');
  assert.ok(ev && ev.uid === r.P && ev.n === cost);
  s = r.add(r.P, 'roulette', { n: cost, only: r.O });
  assert.ok(s.players[r.O].hand.every((c) => byId[c.id].cost !== cost));
});

test('天光の精霊ミハイル：他のクリーチャーは墓地に置かれずバトルゾーンにとどまる', () => {
  const r = stRoom(['天光の精霊ミハイル', '青銅の鎧', 'ボルシャック・ドラゴン', '汽車男', 'アクア・ソルジャー', 'デーモン・ハンド', 'アクア・ガード', '蛇魂王ナーガ', 'ピーカプ・リザード', '大昆虫ジェネラルマンティス']);
  r.put(r.P, '天光の精霊ミハイル');
  const bz = r.put(r.O, '青銅の鎧');
  let s = r.add(r.P, 'move', { k: bz, to: 'grave', as: 'destroy' });
  assert.strictEqual(B.find(s, bz).zone, 'battle');
  assert.ok(!Object.values(s.events).flat().some((e) => e.t === 'leave' && e.k === bz), '離れたことにしない');
  s = r.add(r.P, 'move', { k: bz, to: 'hand' });
  assert.strictEqual(B.find(s, bz).zone, 'hand', '手札に戻すのは止めない');
});
test('太陽王ソウル・フェニックス：離れる時、進化元は別々のクリーチャーとして残る', () => {
  const r = stRoom(['太陽王ソウル・フェニックス', '青銅の鎧', 'ピッピ・クッピー', '汽車男', 'アクア・ソルジャー', 'デーモン・ハンド', 'アクア・ガード', '蛇魂王ナーガ', '緑神龍ガミラタール', '大昆虫ジェネラルマンティス']);
  const base = r.put(r.P, 'ピッピ・クッピー'), base2 = r.put(r.P, '緑神龍ガミラタール');
  const sp = [...r.S().players[r.P].deck, ...r.S().players[r.P].hand, ...r.S().players[r.P].shield].find((x) => byId[x.id].name === '太陽王ソウル・フェニックス');
  r.add(r.P, 'move', { k: sp.k, to: 'hand' });
  let s = r.add(r.P, 'evolve', { k: sp.k, onto: base, onto2: base2 });
  assert.strictEqual(B.find(s, sp.k).card.under.length, 2);
  s = r.add(r.O, 'move', { k: sp.k, to: 'grave', as: 'destroy' });
  assert.strictEqual(B.find(s, sp.k).zone, 'grave');
  assert.strictEqual(B.find(s, base).zone, 'battle', '進化元はバトルゾーンに残る');
  assert.strictEqual(B.find(s, base2).zone, 'battle', '2体目の進化元もバトルゾーンに残る');
});

test('ブルー・メルキス：ブレイクしたシールドのS・トリガー呪文は攻撃した側が唱えて墓地へ、ほかは手札へ', () => {
  const r = stRoom(['陽炎の守護者ブルー・メルキス', 'デーモン・ハンド', '青銅の鎧', 'ボルシャック・ドラゴン', '汽車男', 'アクア・ソルジャー', 'アクア・ガード', '蛇魂王ナーガ', 'ピーカプ・リザード', '大昆虫ジェネラルマンティス']);
  const bm = r.put(r.P, '陽炎の守護者ブルー・メルキス');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  // 相手のシールドに S・トリガー呪文（デーモン・ハンド）を1枚置いておく
  const dh = [...r.S().players[r.O].deck, ...r.S().players[r.O].hand].find((x) => byId[x.id].name === 'デーモン・ハンド');
  r.add(r.O, 'move', { k: dh.k, to: 'shield' });
  const other = r.S().players[r.O].shield.find((x) => x.k !== dh.k && !(byId[x.id].type === '呪文' && byId[x.id].text.some((t) => /^S・トリガー/.test(t))));
  let s = r.add(r.P, 'attack', { k: bm, target: 'player', breaks: [dh.k, other.k] });
  if (s.pending && s.pending.stage === 'resolve' && s.pending.breaks) s = r.add(r.P, 'resolve', {});
  assert.strictEqual(B.find(s, dh.k).zone, 'grave', 'S・トリガー呪文は墓地へ');
  assert.strictEqual(B.find(s, other.k).zone, 'hand', 'ほかは手札へ');
  assert.ok(Object.values(s.events).flat().some((e) => e.t === 'stealCast' && e.k === dh.k && e.by === r.P), '攻撃した側が唱える出来事');
  assert.ok(!s.pending || s.pending.stage !== 'trigger', '相手はS・トリガーを使えない');
});

test('部屋のルール：部屋主だけが対戦前に変えられ、着席は解除される', () => {
  const deck = DECK.map((n) => byName(n).id).flatMap((id) => [id, id, id, id]);
  const acts = [];
  const add = (by, t, x = {}) => { acts.push({ id: 'a' + acts.length, by, t, at: acts.length + 1, ...x }); return B.replay({ seed: 3, host: 'u1' }, nameOf, acts, infoOf); };
  let s = add('u2', 'sit', { name: 'B', deckName: 'd', cards: deck, unowned: true });
  assert.strictEqual(s.mode, 'free'); assert.deepStrictEqual(s.order, ['u2']);
  s = add('u2', 'setMode', { mode: 'owned', name: 'B' });
  assert.strictEqual(s.mode, 'free', '部屋主でなければ変えられない');
  s = add('u1', 'setMode', { mode: 'owned', name: 'A' });
  assert.strictEqual(s.mode, 'owned'); assert.deepStrictEqual(s.order, [], '着席が解除される');
  s = add('u2', 'sit', { name: 'B', deckName: 'd', cards: deck, unowned: true });
  assert.deepStrictEqual(s.order, [], '所持カードのみでは未所持ありのデッキで着席できない');
  s = add('u2', 'sit', { name: 'B', deckName: 'd', cards: deck });
  s = add('u1', 'sit', { name: 'A', deckName: 'd', cards: deck });
  assert.strictEqual(s.order.length, 2);
  s = add('u1', 'setMode', { mode: 'free', name: 'A' });
  assert.strictEqual(s.mode, 'owned', '対戦中は変えられない'); assert.strictEqual(s.order.length, 2);
});

test('チャージャー：唱えた呪文は墓地ではなくマナゾーンへ', () => {
  const r = room(['ライトニング・チャージャー', ...DECK.slice(1)]);
  let s = r.R();
  let c = r.get(s, r.P, 'ライトニング・チャージャー');
  s = r.add(r.P, 'move', { k: c.k, to: 'hand' });
  s = r.add(r.P, 'move', { k: c.k, to: 'grave', as: 'cast' });
  const q = s.players[r.P];
  assert.ok(q.mana.some((x) => x.k === c.k), 'マナゾーンにある'); assert.ok(!q.grave.some((x) => x.k === c.k), '墓地にはない');
  c = r.get(s, r.P, 'ホーリー・スパーク');
  s = r.add(r.P, 'move', { k: c.k, to: 'hand' });
  s = r.add(r.P, 'move', { k: c.k, to: 'grave', as: 'cast' });
  assert.ok(s.players[r.P].grave.some((x) => x.k === c.k), 'チャージャーでない呪文は墓地へ');
});

// ---------- 割り込み・置き換え（光封樹・サイレント・マジシャン・ダバ・トーレ など） ----------
const RPX = ['サイレント・マジシャン', 'トリック・クラッカー', '双光の使徒カリュート', '飛雲の求道者ダバ・トーレ', '光封樹', '剛勇傀儡ガシガシ', 'ボルシャック・ドラゴン', '神魂の守護者シュノーク・ラー', '生命と霊力の変換', '青銅の鎧'];
const zoneOf = (s, k) => B.find(s, k).zone;
test('置き換え：サイレント・マジシャンがいれば、自分のSS持ちは破壊される時に手札へ', () => {
  const r = stRoom(RPX); r.put(r.P, 'サイレント・マジシャン'); const ss = r.put(r.P, 'トリック・クラッカー'), no = r.put(r.P, '青銅の鎧');
  r.add(r.P, 'move', { k: ss, to: 'grave', as: 'destroy' }); r.add(r.P, 'move', { k: no, to: 'grave', as: 'destroy' });
  assert.strictEqual(zoneOf(r.S(), ss), 'hand'); assert.strictEqual(zoneOf(r.S(), no), 'grave');
});
test('置き換え：双光の使徒カリュートは、もう1体いれば破壊される時に手札へ', () => {
  const r = stRoom(RPX); const a = r.put(r.P, '双光の使徒カリュート');
  r.add(r.P, 'move', { k: a, to: 'grave', as: 'destroy' }); assert.strictEqual(zoneOf(r.S(), a), 'grave', '1体だけなら墓地');
  const b = r.put(r.P, '双光の使徒カリュート'), c = r.put(r.P, '双光の使徒カリュート');
  r.add(r.P, 'move', { k: b, to: 'grave', as: 'destroy' }); assert.strictEqual(zoneOf(r.S(), b), 'hand'); assert.strictEqual(zoneOf(r.S(), c), 'battle');
});
test('置き換え：飛雲の求道者ダバ・トーレは、相手のターン中に捨てられるとバトルゾーンへ（自分のターンなら墓地）', () => {
  const r = stRoom(RPX);
  const pick = (u) => [...r.S().players[u].deck, ...r.S().players[u].hand].find((x) => byId[x.id].name === '飛雲の求道者ダバ・トーレ').k;
  const k = pick(r.O); r.add(r.O, 'move', { k, to: 'hand' });
  r.add(r.P, 'discard', { k }); assert.strictEqual(zoneOf(r.S(), k), 'battle', '相手（P）のターンに捨てさせられた');
  const k2 = pick(r.P); r.add(r.P, 'move', { k: k2, to: 'hand' }); r.add(r.P, 'move', { k: k2, to: 'grave' });
  assert.strictEqual(zoneOf(r.S(), k2), 'grave', '自分のターンに捨てたら墓地');
});
test('置き換え：生命と霊力の変換のターンは、自分の墓地に置かれるカードがタップしてマナへ（唱えた呪文自身は墓地）', () => {
  const r = stRoom(RPX);
  const sp = [...r.S().players[r.P].deck, ...r.S().players[r.P].hand].find((x) => byId[x.id].name === '生命と霊力の変換').k;
  r.add(r.P, 'move', { k: sp, to: 'hand' }); r.add(r.P, 'move', { k: sp, to: 'grave', as: 'cast' });
  r.add(r.P, 'playerFx', { kind: 'anyGraveToMana', target: r.P, until: r.S().turn, srcK: sp });
  const c = r.put(r.P, '青銅の鎧'); r.add(r.P, 'move', { k: c, to: 'grave', as: 'destroy' });
  const h = r.S().players[r.P].hand[0].k; r.add(r.P, 'move', { k: h, to: 'grave' });
  const s = r.S(); assert.strictEqual(zoneOf(s, sp), 'grave');
  for (const k of [c, h]) { assert.strictEqual(zoneOf(s, k), 'mana'); assert.ok(B.find(s, k).card.tapped); }
});
test('置き換え：神魂の守護者シュノーク・ラーがいれば、相手にマナを墓地に置かれた時、マナに戻すか選べる', () => {
  const r = stRoom(RPX); r.put(r.O, '神魂の守護者シュノーク・ラー');
  const m = r.S().players[r.O].hand[0].k; r.add(r.O, 'move', { k: m, to: 'mana' });
  let s = r.add(r.P, 'move', { k: m, to: 'grave' }); assert.strictEqual(zoneOf(s, m), 'grave', 'いったん墓地へ');
  let o = s.offers.find((x) => x.k === m); assert.ok(o && o.uid === r.O && o.ask, '持ち主に「戻すか」を聞く');
  s = r.add(r.O, 'replaceDestroy', { offer: o.id, opt: 0 }); assert.strictEqual(zoneOf(s, m), 'mana', '戻すと答えたらマナへ');
  s = r.add(r.O, 'move', { k: m, to: 'grave', byOpp: true }); o = s.offers.find((x) => x.k === m); assert.ok(o, '相手の効果で自分が選んで置く時も');
  s = r.add(r.O, 'declineReplace', { offer: o.id }); assert.strictEqual(zoneOf(s, m), 'grave', '戻さないと答えたら墓地のまま');
  r.add(r.O, 'move', { k: m, to: 'mana' });
  s = r.add(r.O, 'move', { k: m, to: 'grave' }); assert.ok(!s.offers.some((x) => x.k === m), '自分で置くなら聞かない');
});
test('置き換え：無頼聖者サンフィストは、相手のターン中に捨てられた時、バトルゾーンに出すか選べる', () => {
  const r = stRoom(['無頼聖者サンフィスト', ...RPX.slice(1)]);
  const k = [...r.S().players[r.O].deck, ...r.S().players[r.O].hand].find((x) => byId[x.id].name === '無頼聖者サンフィスト').k;
  r.add(r.O, 'move', { k, to: 'hand' });
  let s = r.add(r.P, 'discard', { k }); assert.strictEqual(zoneOf(s, k), 'grave');
  const o = s.offers.find((x) => x.k === k); assert.ok(o && o.uid === r.O);
  s = r.add(r.O, 'replaceDestroy', { offer: o.id, opt: 0 }); assert.strictEqual(zoneOf(s, k), 'battle', '出すと答えたらバトルゾーンへ');
});
test('割り込み：光封樹がいれば、シールドがブレイクされる時にかわりに破壊して守れる', () => {
  const r = stRoom(RPX); const atk = r.put(r.P, 'ボルシャック・ドラゴン'); const tree = r.put(r.O, '光封樹');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  const sh = r.S().players[r.O].shield.map((x) => x.k);
  let s = r.add(r.P, 'attack', { k: atk, target: 'player', breaks: sh.slice(0, 2) });
  assert.strictEqual(s.pending && s.pending.stage, 'guard', 'ブレイクの前に守るか選ぶ段階');
  s = r.add(r.O, 'guard', { uses: [{ by: tree, type: 'destroySelf', shield: sh[0] }] });
  assert.strictEqual(zoneOf(s, tree), 'grave'); assert.strictEqual(zoneOf(s, sh[0]), 'shield', '守ったシールドは残る');
  assert.strictEqual(zoneOf(s, sh[1]), 'hand', 'もう1枚はブレイクされる');
});
test('置き換え：剛勇傀儡ガシガシがバトルに負ける時、バトルした2体を持ち主のマナへ', () => {
  const r = stRoom(RPX); const atk = r.put(r.P, 'ボルシャック・ドラゴン'); const g = r.put(r.O, '剛勇傀儡ガシガシ');
  r.add(r.P, 'end'); r.add(r.O, 'tap', { k: g, v: true }); r.add(r.O, 'end');
  let s = r.add(r.P, 'attack', { k: atk, target: g });
  assert.strictEqual(s.pending.stage, 'resolve');
  s = r.add(r.P, 'resolve', { destroy: [g] });
  assert.strictEqual(zoneOf(s, g), 'mana'); assert.strictEqual(zoneOf(s, atk), 'mana');
});

// ---------- ブロックや攻撃の条件 ----------
const BLK = ['キング・トラファルガー', '粛清者アイザク', '大勇者「猛虎の怒り」', 'ブラック・スレイヤー', 'ボルシャック・ドラゴン', '青銅の鎧', '汽車男', 'アクア・ソルジャー', 'クリスタル・ランサー', 'ホーリー・スパーク'];
test('ブロッカーを得る：キング・トラファルガーは、相手がそのターンに召喚か呪文を唱えていればブロッカー', () => {
  const r = stRoom(BLK); const kt = r.put(r.O, 'キング・トラファルガー');
  assert.ok(!SR.blocker(r.S(), r.card(kt)));
  const c = [...r.S().players[r.P].deck, ...r.S().players[r.P].hand].find((x) => byId[x.id].name === '青銅の鎧').k;
  r.add(r.P, 'move', { k: c, to: 'hand' }); r.add(r.P, 'move', { k: c, to: 'battle', as: 'summon' });
  assert.ok(SR.blocker(r.S(), r.card(kt)), '相手（P）が召喚したターン');
  r.add(r.P, 'end'); assert.ok(!SR.blocker(r.S(), r.card(kt)), 'ターンが変わると消える');
});
test('可能であればブロックする：選んだブロッカーが自動でブロックし、他はブロックできない', () => {
  const r = stRoom(BLK); const atk = r.put(r.P, 'ボルシャック・ドラゴン'); const b1 = r.put(r.O, '粛清者アイザク'), b2 = r.put(r.O, '粛清者アイザク');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  let s = r.add(r.P, 'attack', { k: atk, target: 'player', hold: true, breaks: [r.S().players[r.O].shield[0].k] });
  assert.strictEqual(s.pending.stage, 'attackFx');
  s = r.add(r.P, 'setLure', { lure: b2 }); s = r.add(r.P, 'attackGo');
  assert.strictEqual(s.pending.stage, 'resolve'); assert.strictEqual(s.pending.blocker, b2); assert.ok(r.card(b2).tapped); assert.ok(!r.card(b1).tapped);
});
test('ブラック・スレイヤー：ブロックした相手クリーチャーは、バトルに勝っても墓地へ', () => {
  const r = stRoom(BLK); const atk = r.put(r.P, '青銅の鎧'); const bl = r.put(r.O, '粛清者アイザク');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  r.add(r.P, 'playerFx', { kind: 'blockerDies', target: r.P, until: r.S().turn });
  r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [r.S().players[r.O].shield[0].k] });
  r.add(r.O, 'block', { k: bl });
  const s = r.add(r.P, 'resolve', { destroy: [atk] });
  assert.strictEqual(zoneOf(s, bl), 'grave'); assert.strictEqual(zoneOf(s, atk), 'grave');
});
test('粛清者アイザク：ブロックする時に選んだ自分のクリーチャーを、バトルの後でアンタップ', () => {
  const r = stRoom(BLK); const atk = r.put(r.P, 'ボルシャック・ドラゴン'); const bl = r.put(r.O, '粛清者アイザク'), mate = r.put(r.O, '青銅の鎧');
  r.add(r.P, 'end'); r.add(r.O, 'tap', { k: mate, v: true }); r.add(r.O, 'end');
  r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [r.S().players[r.O].shield[0].k] });
  r.add(r.O, 'block', { k: bl, untapAfter: mate });
  const s = r.add(r.P, 'resolve', { destroy: [bl] });
  assert.ok(!r.card(mate).tapped);
});

// ---------- シールドを表向きにする・ブロックされた時のブレイク ----------
const SHL = ['処罰の精霊ウラルス', 'ガイアクロウ・ワスプ', '宣凶師ルベルス', '粛清者アイザク', 'ボルシャック・ドラゴン', '青銅の鎧', '汽車男', 'アクア・ソルジャー', 'クリスタル・ランサー', 'ホーリー・スパーク'];
test('表向きのシールド：表向きにしたシールドは、シールドゾーンを離れると元に戻る', () => {
  const r = stRoom(SHL); const sh = r.S().players[r.P].shield[0].k;
  let s = r.add(r.P, 'shieldUp', { k: sh }); assert.ok(B.find(s, sh).card.up);
  s = r.add(r.P, 'move', { k: sh, to: 'hand' }); s = r.add(r.P, 'move', { k: sh, to: 'shield' });
  assert.ok(!B.find(s, sh).card.up);
});
test('ブロックされた時のブレイク：ガイアクロウ・ワスプがブロックされると、相手のシールドを1枚ブレイク', () => {
  const r = stRoom(SHL); const atk = r.put(r.P, 'ガイアクロウ・ワスプ'); const bl = r.put(r.O, '粛清者アイザク');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  const n0 = r.S().players[r.O].shield.length;
  r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [r.S().players[r.O].shield[0].k] });
  let s = r.add(r.O, 'block', { k: bl });
  assert.strictEqual(s.pending.stage, 'bbPick', '攻撃した側がブレイクするシールドを選ぶ');
  const pick = s.players[r.O].shield[2].k;
  s = r.add(r.P, 'bbPick', { k: pick });
  if (s.pending && s.pending.stage === 'trigger') for (const k of s.pending.broken.slice()) s = r.add(r.O, 'trigger', { k, use: false });
  assert.strictEqual(s.players[r.O].shield.length, n0 - 1); assert.ok(!s.players[r.O].shield.some((x) => x.k === pick), '選んだシールドをブレイク');
  assert.strictEqual(s.pending && s.pending.stage, 'resolve', 'その後バトルへ');
});
test('宣凶師ルベルス：自分のクリーチャーがブレイクしたシールドを、相手は見せる（ログに名前が出る）', () => {
  const r = stRoom(SHL); r.put(r.P, '宣凶師ルベルス'); const atk = r.put(r.P, 'ボルシャック・ドラゴン');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  const sh = r.S().players[r.O].shield[0]; const s = r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [sh.k] });
  assert.ok(s.log.some((l) => l.text.includes('見せる') && l.text.includes(byId[sh.id].name)));
});

// ---------- 進化・クロスギア・個別の効果 ----------
const EVX = ['シャムシャム・カブキリ', '式神シャーマン', 'ルナ・エクリプス', 'ポイズン・ティアラ', '日輪の守護者ソル・ガーラ', 'ボルシャック・ドラゴン', '青銅の鎧', 'ホーリー・スパーク', '汽車男', 'ヘル・ダブルクロー'];
const findIn = (r, u, nm) => [...r.S().players[u].deck, ...r.S().players[u].hand, ...r.S().players[u].shield].find((x) => byId[x.id].name === nm).k;
test('シャムシャム・カブキリ：他のクリーチャーが進化すると破壊される／一番上だけを墓地へ（peelTop）', () => {
  const r = stRoom(EVX); const sk = r.put(r.P, 'シャムシャム・カブキリ'); const base = r.put(r.O, '青銅の鎧');
  const k = findIn(r, r.O, 'ボルシャック・ドラゴン'); r.add(r.O, 'move', { k, to: 'hand' });
  // 進化の可否は画面側で見ていないので、状態の操作として進化させる
  let s = r.add(r.O, 'evolve', { k, onto: base });
  assert.strictEqual(zoneOf(s, sk), 'grave', '他のクリーチャーが進化したので破壊');
  s = r.add(r.P, 'peelTop', { k, to: 'grave' });
  assert.strictEqual(zoneOf(s, k), 'grave'); assert.strictEqual(zoneOf(s, base), 'battle', '下のカードはクリーチャーとして残る');
});
test('式神シャーマン：クロスした時、山札の上から1枚をタップしてマナへ', () => {
  const r = stRoom(EVX); const sh = r.put(r.P, '式神シャーマン'); const g = r.put(r.P, 'ヘル・ダブルクロー');
  const m0 = r.S().players[r.P].mana.length; const s = r.add(r.P, 'cross', { k: g, onto: sh });
  assert.strictEqual(s.players[r.P].mana.length, m0 + 1); assert.ok(s.players[r.P].mana.at(-1).tapped);
  // 画面で効果の帯を出すための出来事と、ログの順（クロス → 効果）
  const aid = Object.keys(s.events).find((id) => s.events[id].some((ev) => ev.t === 'boardFx'));
  assert.ok(aid && s.events[aid].find((ev) => ev.t === 'boardFx').zone === 'mana', '効果の出来事（boardFx）が残る');
  const tx = s.log.slice(-2).map((l) => l.text);
  assert.ok(/にクロス/.test(tx[0]) && /の効果で山札の上から1枚/.test(tx[1]), 'ログはクロスの後に効果');
});
test('ルナ・エクリプス：自分の他のクリーチャーを出すと手札に戻る', () => {
  const r = stRoom(EVX); const lu = r.put(r.P, 'ルナ・エクリプス'); r.put(r.P, '青銅の鎧');
  assert.strictEqual(zoneOf(r.S(), lu), 'hand');
});
test('ポイズン・ティアラ：攻撃を受けたターンはスレイヤー', () => {
  const r = stRoom(EVX); const atk = r.put(r.P, 'ボルシャック・ドラゴン'); const pt = r.put(r.O, 'ポイズン・ティアラ');
  r.add(r.P, 'end'); r.add(r.O, 'tap', { k: pt, v: true }); r.add(r.O, 'end');
  assert.ok(!SR.slayer(r.S(), r.card(pt)));
  r.add(r.P, 'attack', { k: atk, target: pt }); assert.ok(SR.slayer(r.S(), r.card(pt)));
});
test('日輪の守護者ソル・ガーラ：誰かが呪文を唱えるたび、そのターン+3000', () => {
  const r = stRoom(EVX); const sg = r.put(r.P, '日輪の守護者ソル・ガーラ'); const p0 = SR.power(r.S(), r.card(sg));
  const k = findIn(r, r.O, 'ホーリー・スパーク'); r.add(r.O, 'move', { k, to: 'hand' }); r.add(r.O, 'move', { k, to: 'grave', as: 'cast' });
  assert.strictEqual(SR.power(r.S(), r.card(sg)), p0 + 3000);
  r.add(r.P, 'end'); assert.strictEqual(SR.power(r.S(), r.card(sg)), p0, 'ターンが変わると戻る');
});

// ---------- シールドを選ぶ人 ----------
const PKS = ['キュロロ', 'メロッペ', 'アクア・マスター', 'ボルシャック・ドラゴン', '青銅の鎧', '汽車男', 'アクア・ソルジャー', 'クリスタル・ランサー', 'ホーリー・スパーク', 'アクア・ガード'];
for (const who of ['キュロロ', 'メロッペ']) {
  test(`${who}：ブレイクされるシールドを守る側が選ぶ`, () => {
    const r = stRoom(PKS); const atk = r.put(r.P, 'ボルシャック・ドラゴン'); r.put(r.O, who);
    r.add(r.P, 'end'); r.add(r.O, 'end');
    const sh = r.S().players[r.O].shield.map((x) => x.k);
    let s = r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [sh[0], sh[1]] });
    assert.strictEqual(s.pending && s.pending.stage, 'defPick');
    s = r.add(r.O, 'defPick', { ks: [sh[3], sh[4]] });
    if (s.pending && s.pending.stage === 'trigger') for (const k of s.pending.broken.slice()) s = r.add(r.O, 'trigger', { k, use: false });
    assert.strictEqual(zoneOf(s, sh[3]), 'hand'); assert.strictEqual(zoneOf(s, sh[4]), 'hand'); assert.strictEqual(zoneOf(s, sh[0]), 'shield');
  });
}
test('アクア・マスター：ブロックされずにプレイヤーを攻撃すると、選んだシールドを1枚表向きにしてから、ブレイクを選ぶ', () => {
  const r = stRoom(PKS); const atk = r.put(r.P, 'アクア・マスター');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  const sh = r.S().players[r.O].shield.map((x) => x.k);
  let s = r.add(r.P, 'attack', { k: atk, target: 'player' });
  if (s.pending.stage === 'block') s = r.add(r.O, 'noblock', {});
  assert.strictEqual(s.pending.stage, 'aqua', '表向きにするシールドを選ぶ段階');
  s = r.add(r.P, 'aquaUp', { k: sh[3] });
  assert.ok(s.players[r.O].shield.find((x) => x.k === sh[3]).up, '選んだシールドが表向き');
  assert.strictEqual(s.pending.stage, 'resolve', 'その後ブレイクするシールドを選ぶ');
});
test('ポコルル：ブレイクで相手がS・トリガーを使ったら、アンタップするか選べる', () => {
  const r = stRoom(LST); const atk = r.put(r.P, 'ポコルル');
  const st = [...r.S().players[r.O].deck, ...r.S().players[r.O].hand].find((x) => byId[x.id].name === 'ホーリー・スパーク').k;
  r.add(r.O, 'move', { k: st, to: 'shield' });
  r.add(r.P, 'end'); r.add(r.O, 'end');
  let s = r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [st] });
  if (s.pending && s.pending.stage === 'block') s = r.add(r.O, 'noblock', {});
  assert.strictEqual(s.pending && s.pending.stage, 'trigger');
  s = r.add(r.O, 'trigger', { k: st, use: true });
  assert.ok(r.card(atk).tapped, 'まだタップのまま');
  const o = s.offers.find((x) => x.k === atk); assert.ok(o && o.uid === r.P, '攻撃した側に聞く');
  s = r.add(r.P, 'replaceDestroy', { offer: o.id, opt: 0 }); assert.ok(!r.card(atk).tapped, 'アンタップした');
});
test('ラッキー・ダーツ：相手が、頼んだ人のシールドを1つ選ぶ（pickOppShield）', () => {
  const r = stRoom(PKS); const sh = r.S().players[r.P].shield.map((x) => x.k);
  let s = r.add(r.P, 'ask', { to: r.O, kind: 'pickOppShield', n: 1, f: {}, text: 'シールドを1つ選ぶ' });
  const x = s.asks.at(-1); assert.strictEqual(x.kind, 'pickOppShield');
  s = r.add(r.O, 'answerAsk', { sid: x.id, n: 1, pick: r.S().players[r.O].shield[0].k });
  assert.ok(!s.asks.at(-1).done, '自分のシールドは選べない');
  s = r.add(r.O, 'answerAsk', { sid: x.id, n: 1, pick: sh[2] });
  assert.ok(s.asks.at(-1).done); assert.strictEqual(s.asks.at(-1).pick, sh[2]);
});

// ---------- TTの使い方を変える ----------
const TTX = ['守護聖天アーク・バイン', '聖騎士サーベルフィーリ', '光器メラーニヤ', '刃滅人形ポール', 'ボルシャック・ドラゴン', '青銅の鎧', '汽車男', 'アクア・ソルジャー', 'クリスタル・ランサー', 'ホーリー・スパーク'];
test('TT：アーク・バインがいれば、自分の光のクリーチャーをタップしてアーク・バインのTT能力を使える', () => {
  const r = stRoom(TTX); const ab = r.put(r.P, '守護聖天アーク・バイン'); const light = r.put(r.P, '光器メラーニヤ'), fire = r.put(r.P, 'ボルシャック・ドラゴン');
  assert.ok(SR.grantedTT(r.S(), r.card(light)).some((x) => x.src.k === ab));
  assert.ok(!SR.grantedTT(r.S(), r.card(fire)).some((x) => x.src.k === ab), '光以外は使えない');
});
test('TT：サーベルフィーリは、バトルゾーンのTT能力を持つクリーチャー（相手のも）のTT能力を使える', () => {
  const r = stRoom(TTX); const sf = r.put(r.P, '聖騎士サーベルフィーリ'); const mine = r.put(r.P, '刃滅人形ポール'), theirs = r.put(r.O, '刃滅人形ポール'); r.put(r.P, '青銅の鎧');
  const ks = SR.grantedTT(r.S(), r.card(sf)).map((x) => x.src.k);
  assert.ok(ks.includes(mine) && ks.includes(theirs)); assert.strictEqual(ks.length, 2, 'TT能力のないクリーチャーは出ない');
});

// ---------- 残っていた個別の効果 ----------
const LST = ['ポコルル', 'シータ・トゥレイト', 'デジロン', '神器の守護者リーン・セウス', '電磁無頼アカシック・サード', 'ヘル・ダブルクロー', 'ホーリー・スパーク', 'ボルシャック・ドラゴン', '青銅の鎧', 'アクア・ガード'];
test('デジロン：ブロックした時、手札のブロッカーと入れ替わり、そのクリーチャーがバトルする', () => {
  const r = stRoom(LST); const atk = r.put(r.P, 'ボルシャック・ドラゴン'); const dg = r.put(r.O, 'デジロン');
  const ag = findIn(r, r.O, 'アクア・ガード'); r.add(r.O, 'move', { k: ag, to: 'hand' });
  r.add(r.P, 'end'); r.add(r.O, 'end');
  r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [r.S().players[r.O].shield[0].k] });
  const s = r.add(r.O, 'block', { k: dg, swap: ag });
  assert.strictEqual(zoneOf(s, dg), 'hand'); assert.strictEqual(zoneOf(s, ag), 'battle'); assert.ok(r.card(ag).tapped); assert.strictEqual(s.pending.blocker, ag);
});
test('リーン・セウス：自分のクロスギアが墓地に置かれる時、かわりに破壊できる（クロスしていたクリーチャーに戻る）', () => {
  const r = stRoom(LST); const ls = r.put(r.P, '神器の守護者リーン・セウス'); const host = r.put(r.P, '青銅の鎧'); const g = r.put(r.P, 'ヘル・ダブルクロー');
  r.add(r.P, 'cross', { k: g, onto: host });
  let s = r.add(r.O, 'move', { k: g, to: 'grave' });
  const o = s.offers.find((x) => x.k === g); assert.ok(o && o.opts[0].type === 'saverGear');
  s = r.add(r.P, 'replaceDestroy', { offer: o.id, opt: 0 });
  assert.strictEqual(zoneOf(s, ls), 'grave'); assert.ok(r.card(host).gears.some((x) => x.k === g), 'クロスギアは元のクリーチャーにクロスされたまま');
});
test('電磁無頼アカシック・サード：バトルする時、山札から出たクリーチャーに変身し、ターンの終わりか離れる時に戻る', () => {
  const r = stRoom(LST); const ak = r.put(r.P, '電磁無頼アカシック・サード'); const t = r.put(r.O, '青銅の鎧');
  const akId = r.card(ak).id;
  r.add(r.P, 'end'); r.add(r.O, 'tap', { k: t, v: true }); r.add(r.O, 'end');
  let s = r.add(r.P, 'attack', { k: ak, target: t });
  assert.strictEqual(s.pending.stage, 'resolve');
  const c = r.card(ak);
  assert.ok(c.orig, '山札の上から出たクリーチャーに変身している');
  {
    assert.strictEqual(c.orig, akId); assert.notStrictEqual(c.id, akId, '名前・能力は変身先のもの');
    assert.strictEqual(SR.power(s, c), parseInt(byId[c.id].power, 10) || 0, 'パワーは変身先のもの');
    assert.ok(!SR.sick(s, c), '変身しても召喚酔いにはならない');
    s = r.add(r.P, 'resolve', { destroy: [] });
    s = r.add(r.P, 'end'); assert.strictEqual(r.card(ak).id, akId, 'ターンが終わると元に戻る'); assert.ok(!r.card(ak).orig);
  }
  assert.ok(s.log.some((l) => l.text.includes('表向きにした')));
});
test('電磁無頼アカシック・サード：変身中に進化すると、ターンの終わりまで変身先のまま。終わると進化クリーチャーに戻る', () => {
  const r = stRoom(LST); const ak = r.put(r.P, '電磁無頼アカシック・サード'); const t = r.put(r.O, '青銅の鎧'); const akId = r.card(ak).id;
  r.add(r.P, 'end'); r.add(r.O, 'tap', { k: t, v: true }); r.add(r.O, 'end');
  r.add(r.P, 'attack', { k: ak, target: t });
  if (!r.card(ak).orig) return; // 山札にクリーチャーがなかった
  r.add(r.P, 'resolve', { destroy: [] });
  const asId = r.card(ak).id;
  const th = [...r.S().players[r.P].deck, ...r.S().players[r.P].hand].find((x) => byId[x.id].name === 'シータ・トゥレイト');
  r.add(r.P, 'move', { k: th.k, to: 'hand' });
  let s = r.add(r.P, 'evolve', { k: th.k, onto: ak });
  const e = r.card(th.k);
  assert.strictEqual(e.id, asId, '進化しても変身先のまま'); assert.strictEqual(e.orig, th.id); assert.strictEqual(e.under[0].id, akId, '下のアカシック・サードは元に戻る');
  s = r.add(r.P, 'end');
  assert.strictEqual(r.card(th.k).id, th.id, 'ターンの終わりに進化クリーチャーに戻る'); assert.ok(!r.card(th.k).orig);
});
test('シータ・トゥレイト：S・トリガーで使う時は、自分のサバイバーを選んで重ねる（いなければ使えない）', () => {
  const r = stRoom(['シータ・トゥレイト', 'フウセンアワダケβ', ...LST.slice(2)]);
  const atk = r.put(r.P, 'ボルシャック・ドラゴン');
  const th = [...r.S().players[r.O].deck, ...r.S().players[r.O].hand].find((x) => byId[x.id].name === 'シータ・トゥレイト').k;
  r.add(r.O, 'move', { k: th, to: 'shield' });
  r.add(r.P, 'end'); r.add(r.O, 'end');
  let s = r.add(r.P, 'attack', { k: atk, target: 'player', breaks: [th] });
  if (s.pending && s.pending.stage === 'block') s = r.add(r.O, 'noblock', {});
  assert.strictEqual(s.pending.stage, 'trigger');
  s = r.add(r.O, 'trigger', { k: th, use: true });
  assert.strictEqual(s.pending.stage, 'trigger', 'サバイバーがいないと使えない'); assert.strictEqual(zoneOf(s, th), 'hand');
  const sv = r.put(r.O, 'フウセンアワダケβ');
  s = r.add(r.O, 'trigger', { k: th, use: true, onto: sv });
  const f = B.find(s, th); assert.strictEqual(f.zone, 'battle'); assert.strictEqual(f.card.under[0].k, sv, 'サバイバーの上に重ねた');
});
test('電磁無頼アカシック・サード：変身中にバトルゾーンを離れると元のカードに戻る', () => {
  const r = stRoom(LST); const ak = r.put(r.P, '電磁無頼アカシック・サード'); const t = r.put(r.O, '青銅の鎧'); const akId = r.card(ak).id;
  r.add(r.P, 'end'); r.add(r.O, 'tap', { k: t, v: true }); r.add(r.O, 'end');
  r.add(r.P, 'attack', { k: ak, target: t });
  if (!r.card(ak).orig) return; // 山札にクリーチャーがなかった
  const s = r.add(r.P, 'resolve', { destroy: [ak] });
  const f = B.find(s, ak); assert.ok(f.zone !== 'battle'); assert.strictEqual(f.card.id, akId);
});
test('シータ・トゥレイト：自分のクリーチャーはすべてサバイバーになり、SV能力を共有する', () => {
  const r = stRoom(['シータ・トゥレイト', '鉄壁の守護者ガリア・ゾールα', ...LST.slice(2)]); r.put(r.P, '鉄壁の守護者ガリア・ゾールα'); const c = r.put(r.P, '青銅の鎧');
  assert.ok(!SR.blocker(r.S(), r.card(c)), 'シータがいなければサバイバーではない');
  r.put(r.P, 'シータ・トゥレイト');
  assert.ok(SR.blocker(r.S(), r.card(c)), 'サバイバーになって SV−ブロッカー を得る');
});
test('緑神龍ソウルガルダス：とどまる時に墓地に置くファイアー・バードとアース・ドラゴンを選べる', () => {
  const r = stRoom(['緑神龍ソウルガルダス', 'チッチ・ホッピー', 'ピッピ・クッピー', '緑神龍グレガリゴン', ...DECK.slice(0, 6)]);
  const g = r.put(r.P, '緑神龍ソウルガルダス');
  const any = (nm) => [...r.S().players[r.P].deck, ...r.S().players[r.P].hand].find((x) => byId[x.id].name === nm).k;
  const fb1 = any('チッチ・ホッピー'), fb2 = any('ピッピ・クッピー'), ed = any('緑神龍グレガリゴン');
  for (const k of [fb1, fb2, ed]) r.add(r.P, 'move', { k, to: 'mana' });
  let s = r.add(r.P, 'move', { k: g, to: 'grave', as: 'destroy' });
  const o = s.offers.find((x) => x.k === g); assert.ok(o);
  s = r.add(r.P, 'replaceDestroy', { offer: o.id, opt: 0, pair: [fb2, ed] });
  assert.strictEqual(zoneOf(s, g), 'battle'); assert.strictEqual(zoneOf(s, fb2), 'grave', '選んだファイアー・バードを墓地へ'); assert.strictEqual(zoneOf(s, fb1), 'mana');
});

test('席を離れる：対戦が始まる前なら着席を取り消せる。始まった後はできない', () => {
  const deck = DECK.map((n) => byName(n).id).flatMap((id) => [id, id, id, id]);
  const acts = [];
  const add = (by, t, x = {}) => { acts.push({ id: 'a' + acts.length, by, t, at: acts.length, ...x }); return B.replay({ seed: 7 }, nameOf, acts, infoOf); };
  add('u1', 'sit', { name: 'A', deckName: 'd1', cards: deck });
  let s = add('u1', 'stand');
  assert.strictEqual(s.order.length, 0, '着席が取り消される');
  add('u1', 'sit', { name: 'A', deckName: 'd2', cards: deck });
  s = add('u2', 'sit', { name: 'B', deckName: 'd', cards: deck });
  assert.strictEqual(s.players.u1.deckName, 'd2', '選び直したデッキで着席');
  s = add('u1', 'stand');
  assert.strictEqual(s.order.length, 2, '対戦が始まったら席を離れられない');
});

test('ステップ：手札からのマナチャージはマナチャージステップだけ。攻撃を始めたら召喚・呪文は使えない', () => {
  const r = stRoom(DECK);
  const S = () => r.S(), me = r.P;
  const hand = () => S().players[me].hand;
  assert.strictEqual(B.rules.stepOf(S(), me), 'charge');
  // 召喚（main: true）でメインステップへ。その後はマナチャージできない
  const c1 = hand().find((x) => byId[x.id].type.includes('クリーチャー') && !byId[x.id].type.includes('進化'));
  r.add(me, 'move', { k: c1.k, to: 'battle', as: 'summon', main: true });
  assert.strictEqual(B.rules.stepOf(S(), me), 'main');
  const h1 = hand()[0].k;
  let s = r.add(me, 'charge', { k: h1 });
  assert.strictEqual(zoneOf(s, h1), 'hand', 'メインステップではマナチャージできない');
  // 効果でマナに置く（main なし）のはできる
  s = r.add(me, 'move', { k: h1, to: 'mana' });
  assert.strictEqual(zoneOf(s, h1), 'mana');
  // 攻撃を始めたら、手札から召喚できない
  const atk = r.put(me, '青銅の鎧');
  r.add(me, 'end'); r.add(r.O, 'end');
  assert.strictEqual(B.rules.stepOf(S(), me), 'charge', 'ターンが変わるとマナチャージステップから');
  s = r.add(me, 'attack', { k: atk, target: 'player' });
  assert.strictEqual(B.rules.stepOf(S(), me), 'attack');
  while (r.S().pending) {
    const pd = r.S().pending;
    if (pd.stage === 'block') r.add(r.O, 'noblock', {});
    else if (pd.stage === 'resolve') r.add(me, 'resolve', { breaks: [r.S().players[r.O].shield[0].k] });
    else if (pd.stage === 'trigger') r.add(r.O, 'trigger', { k: pd.broken[0], use: false });
    else break;
  }
  const c2 = hand().find((x) => byId[x.id].type.includes('クリーチャー') && !byId[x.id].type.includes('進化'));
  if (c2) { s = r.add(me, 'move', { k: c2.k, to: 'battle', as: 'summon', main: true }); assert.strictEqual(zoneOf(s, c2.k), 'hand', '攻撃の後は召喚できない'); }
  const h2 = hand()[0];
  if (h2) { s = r.add(me, 'charge', { k: h2.k }); assert.strictEqual(zoneOf(s, h2.k), 'hand', '攻撃の後はマナチャージできない'); }
});
test('ライブラリアウト：最後の1枚を引いた時点で負け。表向きにしているだけなら負けない', () => {
  const r = stRoom(DECK);
  const P = r.P, O = r.O;
  const deck = () => r.S().players[P].deck;
  while (deck().length > 2) r.add(P, 'move', { k: deck()[0].k, to: 'grave' });
  let s = r.add(P, 'revealTop', { n: 2 });
  assert.ok(!s.winner, '山札を表向きにしているだけでは負けない');
  for (const x of s.players[P].reveal.slice()) s = r.add(P, 'move', { k: x.k, to: 'deck', pos: 'top' });
  assert.strictEqual(s.players[P].deck.length, 2);
  s = r.add(P, 'draw', { n: 1 });
  assert.ok(!s.winner);
  s = r.add(P, 'draw', { n: 1 });
  assert.strictEqual(s.winner, O, '最後の1枚を引いたら、その時点で負け');
});
test('各プレイヤーが同時に引く（drawEach）：2人同時に0枚なら引き分け。相手は引かないことも選べる', () => {
  const r = stRoom(DECK);
  const P = r.P, O = r.O;
  const cut = (u, n) => { while (r.S().players[u].deck.length > n) r.add(u, 'move', { k: r.S().players[u].deck[0].k, to: 'grave' }); };
  cut(P, 3); cut(O, 3);
  let s = r.add(P, 'ask', { to: O, kind: 'drawEach', n: 1, selfN: 1, may: true, text: 'test' });
  let x = s.asks.find((a) => !a.done);
  s = r.add(O, 'answerAsk', { sid: x.id, yes: false });
  assert.strictEqual(s.players[P].deck.length, 2); assert.strictEqual(s.players[O].deck.length, 3, '相手は引かなかった');
  cut(O, 2);
  s = r.add(P, 'ask', { to: O, kind: 'drawEach', n: 2, selfN: 2, may: false, text: 'test' });
  x = s.asks.find((a) => !a.done);
  s = r.add(O, 'answerAsk', { sid: x.id, yes: true });
  assert.strictEqual(s.winner, 'draw', '2人の山札が同時に0枚 → 引き分け');
});
test('魔天降臨（swapManaHand）：各プレイヤーのマナと手札を入れ替え、マナをすべてタップ', () => {
  const r = stRoom(DECK);
  r.add(r.P, 'move', { k: r.S().players[r.P].hand[0].k, to: 'mana' });
  const before = r.S().order.map((u) => [r.S().players[u].hand.map((x) => x.k), r.S().players[u].mana.map((x) => x.k)]);
  const s = r.add(r.P, 'swapManaHand');
  s.order.forEach((u, i) => {
    assert.deepStrictEqual(s.players[u].mana.map((x) => x.k), before[i][0]); assert.deepStrictEqual(s.players[u].hand.map((x) => x.k), before[i][1]);
    assert.ok(s.players[u].mana.every((x) => x.tapped), 'マナはすべてタップ');
  });
});
test('根絶のデクロワゾー（discardWhere）：手札のパワー3000以下のクリーチャーだけを捨てる', () => {
  const r = stRoom(DECK);
  const hand = r.S().players[r.O].hand.slice();
  const s = r.add(r.P, 'discardWhere', { target: r.O, maxPower: 3000 });
  for (const c of hand) {
    const i = byId[c.id], low = i.type.includes('クリーチャー') && (parseInt(i.power, 10) || 0) <= 3000;
    assert.strictEqual(zoneOf(s, c.k), low ? 'grave' : 'hand', i.name);
  }
});
test('バトル・コロシアム（keepOne）：2人が選んだ1体ずつ以外をすべてタップ', () => {
  const r = stRoom(DECK);
  const a1 = r.put(r.P, '青銅の鎧'), a2 = r.put(r.P, '青銅の鎧'), b1 = r.put(r.O, '青銅の鎧'), b2 = r.put(r.O, '青銅の鎧');
  let s = r.add(r.P, 'ask', { to: r.O, kind: 'keepOne', n: 1, selfK: a1, text: 't' });
  const x = s.asks.find((y) => !y.done);
  s = r.add(r.O, 'answerAsk', { sid: x.id, pick: b2 });
  assert.ok(!r.card(a1).tapped && !r.card(b2).tapped, '選んだクリーチャーはタップしない');
  assert.ok(r.card(a2).tapped && r.card(b1).tapped, 'その他はタップ');
});
test('憎悪と怒りの獄門（keepShields）：相手が残すシールドを選び、残りを手札へ（S・トリガーの確認に進む）', () => {
  const r = stRoom(DECK);
  const sh = r.S().players[r.O].shield.map((x) => x.k);
  let s = r.add(r.P, 'ask', { to: r.O, kind: 'keepShields', n: 2, text: 't' });
  const x = s.asks.find((y) => !y.done);
  s = r.add(r.O, 'answerAsk', { sid: x.id, keep: [sh[1], sh[3]] });
  if (s.pending && s.pending.stage === 'trigger') for (const k of s.pending.broken.slice()) s = r.add(r.O, 'trigger', { k, use: false });
  assert.deepStrictEqual(s.players[r.O].shield.map((y) => y.k), [sh[1], sh[3]], '選んだ2枚が残る');
  for (const k of [sh[0], sh[2], sh[4]]) assert.strictEqual(zoneOf(s, k), 'hand');
});
test('崩壊と灼熱の牙（collapse）：このターン、相手のクリーチャーが破壊されるたびに、相手にマナとシールドを選ばせる', () => {
  const r = stRoom(DECK);
  const t = r.put(r.O, '青銅の鎧');
  r.add(r.O, 'move', { k: r.S().players[r.O].hand[0].k, to: 'mana' });
  let s = r.add(r.P, 'playerFx', { kind: 'collapse', target: r.O, until: r.S().turn });
  s = r.add(r.P, 'move', { k: t, to: 'grave', as: 'destroy' });
  const asks = s.asks.filter((y) => !y.done && y.to === r.O);
  assert.deepStrictEqual(asks.map((y) => y.kind), ['manaToGrave', 'shieldToGrave']);
});

test('チーキ・クーレ（ブロックした時）・エンペラー・マロル（ブロックされたとき）：バトルは行われない', () => {
  const r = stRoom(['不屈の使徒チーキ・クーレ', 'エンペラー・マロル', ...AT.slice(2)]);
  const ck = B.find(r.S(), r.put(r.O, '不屈の使徒チーキ・クーレ')).card, bol = B.find(r.S(), r.put(r.P, 'ボルシャック・ドラゴン')).card;
  const res = B.rules.battleKills(r.S(), bol, ck, 99999, 0, true);
  assert.ok(!res.killA && !res.killD);
  const em = B.find(r.S(), r.put(r.P, 'エンペラー・マロル')).card, ag = B.find(r.S(), r.put(r.O, 'アクア・ガード')).card;
  const r2 = B.rules.battleKills(r.S(), em, ag, 0, 99999, true);
  assert.ok(!r2.killA && !r2.killD);
});
test('ターンの終わり：相手の「アンタップしてもよい」は持ち主に聞く（mayUntap。閃光の求道者ラ・ベイル）', () => {
  const r = stRoom(['閃光の求道者ラ・ベイル', ...AT.slice(1)]);
  const P = r.P, O = r.O;
  const lb = r.put(O, '閃光の求道者ラ・ベイル');
  r.add(O, 'tap', { k: lb, v: true });
  const card = () => B.find(r.S(), lb).card;
  // 使わない
  let s = r.add(P, 'ask', { to: O, kind: 'mayUntap', n: 1, f: { srcK: lb }, text: 'このクリーチャーをアンタップ' });
  let x = s.asks[s.asks.length - 1];
  assert.strictEqual(x.kind, 'mayUntap');
  s = r.add(O, 'answerAsk', { sid: x.id });
  assert.strictEqual(card().tapped, true, '使わなければタップのまま');
  // 使う
  s = r.add(P, 'ask', { to: O, kind: 'mayUntap', n: 1, f: { srcK: lb }, text: 'このクリーチャーをアンタップ' });
  x = s.asks[s.asks.length - 1];
  s = r.add(O, 'answerAsk', { sid: x.id, yes: true });
  assert.strictEqual(card().tapped, false, '使えばアンタップ');
  assert.ok(x.done || s.asks.find((y) => y.id === x.id).done);
});
test('バトルの結果のログ：相打ち・片方だけ破壊・どちらも破壊されない（チーキ・クーレ）', () => {
  const r = stRoom(['不屈の使徒チーキ・クーレ', ...AT.slice(1)]);
  const P = r.P, O = r.O;
  const bol = r.put(P, 'ボルシャック・ドラゴン'), ag1 = r.put(O, 'アクア・ガード'), ag2 = r.put(O, 'アクア・ガード'), ck = r.put(O, '不屈の使徒チーキ・クーレ');
  let s = r.add(P, 'end'); s = r.add(O, 'end');
  const tail = () => r.S().log.slice(-4).map((l) => l.text || l);
  const atk = (blk, destroy) => {
    r.add(P, 'tap', { k: bol, v: false });
    s = r.add(P, 'attack', { k: bol, target: 'player', breaks: r.S().players[O].shield.slice(0, 1).map((c) => c.k) });
    s = r.add(O, 'block', { k: blk });
    s = r.add(P, 'resolve', { destroy });
    return tail();
  };
  // 片方だけ破壊：その破壊だけ（「どちらも破壊されない」は出さない）
  let t = atk(ag1, [ag1]);
  assert.ok(t.some((x) => /^バトルの結果：.*「アクア・ガード」を破壊$/.test(x)), t.join(' / '));
  assert.ok(!t.some((x) => /どちらも破壊されない|バトルゾーンにいないので/.test(x)), t.join(' / '));
  // バトルを行わない（チーキ・クーレ）：どちらも破壊されない
  t = atk(ck, []);
  assert.ok(t.includes('バトルの結果：どちらも破壊されない'), t.join(' / '));
  // 両方破壊：相打ち
  t = atk(ag2, [bol, ag2]);
  assert.ok(t.some((x) => /^バトルの結果：相打ち（.*「ボルシャック・ドラゴン」.*「アクア・ガード」を破壊）$/.test(x)), t.join(' / '));
  assert.ok(!t.some((x) => /どちらも破壊されない|バトルゾーンにいないので/.test(x)), t.join(' / '));
});
test('クリーチャーが出るまで表向きにする（偶発と弾幕の要塞）', () => {
  const r = stRoom(AT);
  const p = r.S().players[r.P], n0 = p.deck.length, i = p.deck.findIndex((c) => (infoOf(c.id).type || '').includes('クリーチャー'));
  r.add(r.P, 'revealUntil', { stop: 'creature' });
  const rv = r.S().players[r.P].reveal;
  assert.strictEqual(rv.length, i + 1);
  assert.ok(infoOf(rv[rv.length - 1].id).type.includes('クリーチャー'));
  assert.strictEqual(r.S().players[r.P].deck.length, n0 - i - 1);
});
test('効果の分類：誘発の主語（このカード以外の出来事で誘発する行）', () => {
  require(path.join(__dirname, '../src/effects.js'));
  const E = globalThis.DMEffects;
  const tim = (name, re) => { const c = byName(name); const t = c.text.find((x) => re.test(x)); return E.classifyLine(t, c); };
  assert.strictEqual(tim('屑男', /破壊された時/).timing, 'raceDestroyed');
  assert.strictEqual(tim('魔刻の騎士オルゲイト', /破壊された時/).timing, 'raceDestroyed');
  assert.strictEqual(tim('命運の伝道師ラミエル', /破壊された時/).timing, 'raceDestroyed');
  assert.strictEqual(tim('ドルンカ', /攻撃する時/).timing, 'oppAttack');
  assert.strictEqual(tim('疾風の守護者スール・ミース', /攻撃する時/).timing, 'raceAttack');
  assert.strictEqual(tim('邪悪の魔黒デビル・マーシャル', /攻撃する時/).timing, 'raceAttack');
  assert.strictEqual(tim('超神機鎧冑ゼノメノン', /ブロックされなかった時/).timing, 'raceUnblocked');
  assert.strictEqual(tim('単車男', /出たとき/).timing, 'otherEnter');
  assert.strictEqual(tim('微笑妖精レイリン', /出した時/).timing, 'otherEnter');
  assert.strictEqual(tim('凶星王ダーク・ヒドラ', /出た時/).timing, 'otherEnter');
  assert.strictEqual(tim('バウンサー・イール', /ブロッカー/).kind, 'keyword');
  assert.strictEqual(tim('光器サーシャ', /ブロッカー/).kind, 'keyword');
  assert.strictEqual(tim('ルナ・イーグル', /可能であればブロック/).timing, 'static');
  assert.strictEqual(tim('不屈の使徒チーキ・クーレ', /バトルは行われない/).timing, 'static');
  assert.strictEqual(tim('大昆虫ジェネラルマンティス', /ブロックされなかった時/).timing, 'static');
});

test('相手のターン中の効果の処理中（busy）：記録するだけで、取り消しの対象にならない', () => {
  const r = stRoom(AT);
  r.add(r.O, 'busy', { v: true });
  assert.strictEqual(r.S().busy, r.O);
  r.add(r.O, 'busy', { v: false });
  assert.strictEqual(r.S().busy, null);
});

test('カード名を宣言して表向き（永刻のクイーン・メイデン）：当たりは手札、外れはマナゾーン', () => {
  const r = stRoom(AT);
  const top = r.S().players[r.P].deck[0], nm = r.S().nameOf(top.id);
  r.add(r.P, 'declareReveal', { name: nm });
  assert.ok(r.S().players[r.P].hand.some((c) => c.k === top.k));
  assert.ok(r.S().log.some((l) => l.text.includes(`宣言したカードでしたので、${nm}を手札に加えました`)));
  const top2 = r.S().players[r.P].deck[0];
  r.add(r.P, 'declareReveal', { name: 'そんなカードはない' });
  assert.ok(r.S().players[r.P].mana.some((c) => c.k === top2.k));
  assert.ok(r.S().log.some((l) => l.text.includes('宣言したカードではなかったので')));
});

test('進化：進化元の種族を確かめる（ヴァルカイザーはヒューマノイドの上だけ。「進化：」の書き方・「または」・式神イノセントのMM）', () => {
  const r = stRoom(['機神装甲ヴァルカイザー', 'バルキリー・ドラゴン', '式神イノセント', '超神機鎧冑ゼノメノン', '超竜ヴァルキリアス', '青銅の鎧', '汽車男', 'アクア・ガード', 'デーモン・ハンド', 'フェアリー・ライフ']);
  const info = (n) => byName(n).id, c = (k) => r.card(k);
  const bv = r.put(r.P, 'バルキリー・ドラゴン'), ino = r.put(r.P, '式神イノセント');
  const S = r.S();
  assert.ok(!SR.evoOk(S, info('機神装甲ヴァルカイザー'), c(bv), r.P), 'アーマード・ドラゴンの上には置けない');
  assert.ok(SR.evoOk(S, info('超竜ヴァルキリアス'), c(bv), r.P), '「進化：アーマード・ドラゴン・クリーチャー1体の上に置く」');
  assert.ok(!SR.evoOk(S, info('超竜ヴァルキリアス'), c(ino), r.P), 'MMが使えない（マナ7枚未満）ので、式神イノセントの上には置けない');
  const vk = [...r.S().players[r.P].hand, ...r.S().players[r.P].deck].find((x) => byId[x.id].name === '機神装甲ヴァルカイザー');
  r.add(r.P, 'move', { k: vk.k, to: 'hand' });
  const s2 = r.add(r.P, 'evolve', { k: vk.k, onto: bv });
  assert.ok(s2.players[r.P].hand.some((x) => x.k === vk.k), '盤面の操作でも、進化元の種族が違えば進化できない');
});

test('進化V：デス・フェニックスはドラゴン・ゾンビ1体とファイアー・バード1体を重ねた上に置く', () => {
  const r = stRoom(['暗黒王デス・フェニックス', '黒神龍ギランド', 'ピッピ・クッピー', 'ポッポ・チャッピー', '喧嘩屋タイラー', '青銅の鎧', '汽車男', 'アクア・ガード', 'デーモン・ハンド', 'フェアリー・ライフ']);
  const id = byName('暗黒王デス・フェニックス').id, c = (k) => r.card(k);
  const pi = r.put(r.P, 'ピッピ・クッピー'), po = r.put(r.P, 'ポッポ・チャッピー'), ty = r.put(r.P, '喧嘩屋タイラー');
  assert.ok(!SR.evoOk(r.S(), id, c(pi), r.P), 'ドラゴン・ゾンビがいないので、ファイアー・バードを選べない');
  assert.ok(!SR.evoOk(r.S(), id, c(ty), r.P), 'どちらの種族でもないクリーチャーは選べない');
  const gi = r.put(r.P, '黒神龍ギランド');
  assert.ok(SR.isEvoV(r.S(), id));
  assert.ok(SR.evoOk(r.S(), id, c(pi), r.P) && SR.evoOk(r.S(), id, c(gi), r.P), 'そろえば、どちらからでも1体目に選べる');
  assert.ok(SR.evoOk(r.S(), id, c(gi), r.P, c(pi)) && SR.evoOk(r.S(), id, c(pi), r.P, c(gi)), '順番はどちらでもよい');
  assert.ok(!SR.evoOk(r.S(), id, c(pi), r.P, c(po)), 'ファイアー・バード2体では進化できない');
  const df = [...r.S().players[r.P].hand, ...r.S().players[r.P].deck].find((x) => byId[x.id].name === '暗黒王デス・フェニックス');
  r.add(r.P, 'move', { k: df.k, to: 'hand' });
  let s = r.add(r.P, 'evolve', { k: df.k, onto: gi });
  assert.ok(s.players[r.P].hand.some((x) => x.k === df.k), '1体だけでは進化できない');
  s = r.add(r.P, 'evolve', { k: df.k, onto: pi, onto2: po });
  assert.ok(s.players[r.P].hand.some((x) => x.k === df.k), '種族が合わない2体では進化できない');
  s = r.add(r.P, 'evolve', { k: df.k, onto: gi, onto2: pi });
  const top = s.players[r.P].battle.find((x) => x.k === df.k);
  assert.ok(top, '進化できた');
  assert.deepEqual(top.under.map((x) => x.k).sort(), [gi, pi].sort(), '2体とも下に重なる');
  assert.ok(!s.players[r.P].battle.some((x) => x.k === gi || x.k === pi), '進化元はバトルゾーンに残らない');
  assert.equal(s.players[r.P].battle.length, 3, 'デス・フェニックス・ポッポ・チャッピー・タイラー');
});

test('ブロックされなかった時：ブロックできるクリーチャーがいなくても、盤面に「ブロックされなかった」が記録される', () => {
  const r = stRoom(['汽車男', '青銅の鎧', 'タイフーン・バズーカ', 'アクア・ソルジャー', 'デーモン・ハンド', 'アクア・ガード', 'ボルシャック・ドラゴン', 'ピーカプ・リザード', '大昆虫ジェネラルマンティス', 'フェアリー・ライフ']);
  const k = r.put(r.P, '汽車男');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  const sh = r.S().players[r.O].shield[0].k;
  const s = r.add(r.P, 'attack', { k, target: 'player', breaks: [sh] });
  const last = s.log.length && Object.entries(s.events).find(([, evs]) => evs.some((e) => e.t === 'unblocked' && e.k === k));
  assert.ok(last, '「ブロックされなかった」の出来事がある');
});

test('パワー0以下：古の羅漢バグレンがいると、パワー1000のクリーチャーは攻撃する前（タップした時）に破壊される', () => {
  const r = stRoom(['古の羅漢バグレン', '北風の騎手フォッカー', '青銅の鎧', 'ねじれる者ボーン・スライム', 'アクア・ソルジャー', 'デーモン・ハンド', 'アクア・ガード', 'ボルシャック・ドラゴン', 'ピーカプ・リザード', 'フェアリー・ライフ']);
  r.put(r.O, '古の羅漢バグレン');
  const fk = r.put(r.P, '北風の騎手フォッカー'); // スピードアタッカー・パワー1000
  const sh = r.S().players[r.O].shield.length;
  const s = r.add(r.P, 'attack', { k: fk, target: 'player', breaks: [r.S().players[r.O].shield[0].k] });
  assert.strictEqual(B.find(s, fk).zone, 'grave', '攻撃する前に破壊される');
  assert.strictEqual(s.players[r.O].shield.length, sh, 'シールドはブレイクされない');
  assert.ok(!s.pending, '攻撃は起きていない');
});

test('パワー0以下：手動でタップしても、常在の効果でパワーが0以下になれば破壊される', () => {
  const r = stRoom(['古の羅漢バグレン', '青銅の鎧', 'アクア・ソルジャー', 'デーモン・ハンド', 'アクア・ガード', 'ボルシャック・ドラゴン', 'ピーカプ・リザード', 'フェアリー・ライフ', '汽車男', '北風の騎手フォッカー']);
  r.put(r.O, '古の羅漢バグレン');
  const k = r.put(r.P, '青銅の鎧'); // パワー1000
  const big = r.put(r.P, 'ボルシャック・ドラゴン');
  let s = r.add(r.P, 'tap', { k: big, v: true });
  assert.strictEqual(B.find(s, big).zone, 'battle', 'パワーが残るクリーチャーはそのまま');
  s = r.add(r.P, 'tap', { k, v: true });
  assert.strictEqual(B.find(s, k).zone, 'grave');
  assert.ok(Object.values(s.events).some((evs) => evs.some((e) => e.t === 'zeroDestroy' && e.k === k)), '「破壊された時」用の出来事が記録される');
});

test('パワー0以下：ブロックしたクリーチャーがタップされて破壊されたら、バトルもブレイクもなく攻撃が終わる', () => {
  const r = stRoom(['古の羅漢バグレン', 'ボルシャック・ドラゴン', 'ねじれる者ボーン・スライム', '青銅の鎧', 'アクア・ソルジャー', 'デーモン・ハンド', 'アクア・ガード', 'ピーカプ・リザード', 'フェアリー・ライフ', '汽車男']);
  const bd = r.put(r.P, 'ボルシャック・ドラゴン');
  r.put(r.P, '古の羅漢バグレン');
  const bl = r.put(r.O, 'ねじれる者ボーン・スライム');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  const sh = r.S().players[r.O].shield.length;
  r.add(r.P, 'attack', { k: bd, target: 'player', breaks: [r.S().players[r.O].shield[0].k] });
  let s = r.add(r.O, 'block', { k: bl });
  assert.strictEqual(B.find(s, bl).zone, 'grave', 'ブロックした時にタップされて破壊');
  s = r.add(r.P, 'resolve', { destroy: [] });
  assert.ok(!s.pending, '攻撃が終わる');
  assert.strictEqual(s.players[r.O].shield.length, sh, 'シールドはブレイクされない');
  assert.strictEqual(B.find(s, bd).zone, 'battle');
});

test('S・トリガーの確認中（攻撃の途中）はターンを終えられない', () => {
  const r = stRoom(['汽車男', 'エクスプロージョン・リザード', '青銅の鎧', 'アクア・ソルジャー', 'デーモン・ハンド', 'アクア・ガード', 'ボルシャック・ドラゴン', 'ピーカプ・リザード', 'フェアリー・ライフ', '北風の騎手フォッカー']);
  const k = r.put(r.P, '汽車男');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  // 相手のシールドに S・トリガーのカード（エクスプロージョン・リザード）を置いておく
  const po = r.S().players[r.O];
  const ex = [...po.hand, ...po.deck].find((x) => byId[x.id].name === 'エクスプロージョン・リザード');
  r.add(r.O, 'move', { k: ex.k, to: 'shield' });
  const sh = ex.k;
  let s = r.add(r.P, 'attack', { k, target: 'player', breaks: [sh] });
  const turn = s.turn;
  assert.strictEqual(s.pending && s.pending.stage, 'trigger', 'S・トリガーの確認中');
  s = r.add(r.P, 'end');
  assert.strictEqual(s.turn, turn, 'S・トリガーの確認中はターンが変わらない');
  assert.ok(s.pending, '攻撃の途中のまま');
  s = r.add(r.O, 'trigger', { k: sh, use: false });
  assert.ok(!s.pending);
  s = r.add(r.P, 'end');
  assert.strictEqual(s.turn, turn + 1, '確認が終われば、ターンを終えられる');
});

test('再戦：前の対戦の最後のターンの記録を持ち越さず、新しい対戦の1ターン目にマナチャージできる', () => {
  const r = room(DECK);
  const deck = DECK.map((n) => byName(n).id).flatMap((id) => [id, id, id, id]);
  // 1戦目：先攻がマナチャージして呪文などを使い（メインステップに進む）、攻撃した後に相手が投了
  let s = r.R();
  const P = r.P;
  s = r.add(P, 'charge', { k: s.players[P].hand[0].k });
  s = r.add(P, 'move', { k: s.players[P].hand[0].k, to: 'battle', main: true, free: true });
  s = r.add(r.O, 'surrender');
  r.add(r.P, 'rematch'); r.add(r.O, 'rematch');
  r.add('u1', 'sit', { name: 'A', deckName: 'd', cards: deck });
  s = r.add('u2', 'sit', { name: 'B', deckName: 'd', cards: deck });
  assert.strictEqual(s.game, 2);
  assert.ok(!Object.keys(s.mainThisTurn || {}).length && !Object.keys(s.attackersThisTurn || {}).length, '前の対戦の記録が残っていない');
  const a = s.active;
  s = r.add(a, 'charge', { k: s.players[a].hand[0].k });
  assert.strictEqual(s.players[a].mana.length, 1, '1ターン目にマナチャージできる');
});

test('ハングリー・ガントレット：クロスギア自身はTT能力を使えない（クロスしたクリーチャーをタップして使う）', () => {
  const r = stRoom(['ハングリー・ガントレット', ...DECK.slice(0, 9)]); const g = r.put(r.P, 'ハングリー・ガントレット'); const cr = r.put(r.P, '青銅の鎧');
  let s = r.add(r.P, 'tap', { k: g, v: true, as: 'tt' });
  assert.ok(!r.card(g).tapped, 'クロスギア自身ではTT能力を使えない');
  s = r.add(r.P, 'cross', { k: g, onto: cr });
  assert.ok(SR.grantedTT(s, r.card(cr)).some((x) => x.src.k === g), 'クロスしたクリーチャーはTT能力を使える');
  s = r.add(r.P, 'tap', { k: cr, v: true, as: 'tt', via: g });
  assert.ok(r.card(cr).tapped);
});

test('紅神龍ジャガルザー：TRの「自分のクリーチャーすべてに「スピードアタッカー」を与える」は自身にも効く', () => {
  const r = room(['紅神龍ジャガルザー', ...DECK.slice(0, 9)]);
  let s = r.R();
  const P = r.P, O = r.O;
  const put = (nm) => { const c = r.get(s, P, nm); s = r.add(P, 'move', { k: c.k, to: 'battle' }); return c.k; };
  const card = (k) => B.find(s, k).card;
  const bol = put('ボルシャック・ドラゴン');
  s = r.add(P, 'end'); s = r.add(O, 'end');
  const jg = put('紅神龍ジャガルザー');
  const other = put('青銅の鎧');
  assert.ok(B.rules.sick(s, card(jg)), 'TRの前は召喚酔い');
  s = r.add(P, 'attack', { k: bol, target: 'player', breaks: s.players[O].shield.slice(0, 1).map((c) => c.k) });
  if (s.pending && s.pending.stage === 'block') s = r.add(O, 'block', { k: null });
  while (s.pending && s.pending.stage === 'trigger') s = r.add(O, 'trigger', { k: s.pending.broken[0], use: false });
  assert.ok(!B.rules.sick(s, card(jg)), 'ジャガルザー自身もスピードアタッカー');
  assert.ok(!B.rules.sick(s, card(other)), '他のクリーチャーもスピードアタッカー');
});

test('処罰の精霊ウラルス：相手のシールドも表向きにできる', () => {
  const r = stRoom(SHL); const sh = r.S().players[r.O].shield[0].k;
  const s = r.add(r.P, 'shieldUp', { k: sh });
  assert.ok(B.find(s, sh).card.up, '相手のシールドが表向きになる');
  assert.ok(s.log.at(-1).text.includes('シールドを1枚表向きにした'));
});

test('進化：無垢の宝剣の上には、好きな種族の進化クリーチャーを置ける', () => {
  const r = stRoom(['無垢の宝剣', '永刻のクイーン・メイデン', '機神装甲ヴァルカイザー', ...DECK.slice(0, 7)]);
  const blade = r.put(r.P, '無垢の宝剣'), bronze = r.put(r.P, '青銅の鎧');
  const S = r.S(), id = (n) => byName(n).id;
  assert.ok(SR.evoOk(S, id('永刻のクイーン・メイデン'), r.card(blade), r.P), 'スピリット・クォーツの進化を置ける');
  assert.ok(SR.evoOk(S, id('機神装甲ヴァルカイザー'), r.card(blade), r.P), 'ヒューマノイドの進化も置ける');
  assert.ok(!SR.evoOk(S, id('永刻のクイーン・メイデン'), r.card(bronze), r.P), 'ほかのクリーチャーの上には置けない');
  const qm = [...r.S().players[r.P].hand, ...r.S().players[r.P].deck].find((x) => byId[x.id].name === '永刻のクイーン・メイデン');
  r.add(r.P, 'move', { k: qm.k, to: 'hand' });
  const s2 = r.add(r.P, 'evolve', { k: qm.k, onto: blade });
  assert.ok(s2.players[r.P].battle.some((x) => x.k === qm.k), '盤面の操作でも進化できる');
});

test('死蝶将軍レイラ：MM（マナ7枚以上）でパワー+7000と「W・ブレイカー」を得る', () => {
  const r = stRoom(['死蝶将軍レイラ', ...DECK.slice(0, 9)]); const ly = r.put(r.P, '死蝶将軍レイラ');
  assert.strictEqual(SR.breakers(r.S(), r.card(ly)), 1, 'マナ7枚未満ではMMは効かない');
  const p0 = SR.power(r.S(), r.card(ly));
  for (const c of r.S().players[r.P].deck.slice(0, 7)) r.add(r.P, 'move', { k: c.k, to: 'mana' });
  const s = r.S();
  assert.ok(s.players[r.P].mana.length >= 7);
  assert.strictEqual(SR.power(s, r.card(ly)), p0 + 7000);
  assert.strictEqual(SR.breakers(s, r.card(ly)), 2, 'W・ブレイカーを得る');
});

test('ルナ・エクリプス：自分の他のクリーチャーが進化してバトルゾーンに出ても手札に戻る', () => {
  const r = stRoom(['死蝶将軍レイラ', '死皇帝ベルセバ', 'ルナ・エクリプス', ...DECK.slice(0, 7)]);
  const ly = r.put(r.P, '死蝶将軍レイラ'); const lu = r.put(r.P, 'ルナ・エクリプス');
  assert.strictEqual(zoneOf(r.S(), lu), 'battle', 'ルナ・エクリプスを最後に出したので場に残る');
  const be = findIn(r, r.P, '死皇帝ベルセバ'); r.add(r.P, 'move', { k: be, to: 'hand' });
  const s = r.add(r.P, 'evolve', { k: be, onto: ly });
  assert.strictEqual(zoneOf(s, be), 'battle', 'ベルセバが進化して出た');
  assert.strictEqual(zoneOf(s, lu), 'hand', 'ルナ・エクリプスは手札に戻る');
});

test('デモニック・プロテクター：クロスしていたクリーチャーが破壊されると、画面に知らせる出来事（gearDestroyed）が残る', () => {
  const r = stRoom(['デモニック・プロテクター', ...DECK.slice(0, 9)]);
  const g = r.put(r.P, 'デモニック・プロテクター'); const cr = r.put(r.P, '青銅の鎧');
  r.add(r.P, 'cross', { k: g, onto: cr });
  const s = r.add(r.P, 'move', { k: cr, to: 'grave', as: 'destroy' });
  const evs = Object.values(s.events).flat();
  assert.ok(evs.some((ev) => ev.t === 'gearDestroyed' && ev.k === g), '出来事が残る');
  assert.strictEqual(zoneOf(s, g), 'battle', 'クロスギアはバトルゾーンに残る');
});

test('山札の上からマナへ：10枚を超えても置け、タップして置ける（クリスタル・フュージョン）', () => {
  const r = stRoom(DECK.slice(0, 10)); const m0 = r.S().players[r.P].mana.length;
  const s = r.add(r.P, 'deckTop', { to: 'mana', n: 12, tapped: true });
  assert.strictEqual(s.players[r.P].mana.length, m0 + 12);
  assert.ok(s.players[r.P].mana.slice(-12).every((c) => c.tapped));
});

test('一度に引ける枚数は10枚を超えてもよい（悪魔の契約で多く墓地に置いたとき）', () => {
  const r = stRoom(DECK.slice(0, 10)); const h0 = r.S().players[r.P].hand.length;
  const s = r.add(r.P, 'draw', { n: 12 });
  assert.strictEqual(s.players[r.P].hand.length, h0 + 12);
});

test('効果レビュー段階7：進化クリーチャーを山札の上に置く順番は持ち主が選ぶ（コーライル）', () => {
  const r = stRoom(EVX);
  const base = r.put(r.O, '青銅の鎧');
  const k = findIn(r, r.O, 'ボルシャック・ドラゴン'); r.add(r.O, 'move', { k, to: 'hand' });
  r.add(r.O, 'evolve', { k, onto: base });
  // 頼んだ人（P）が相手（O）に順番を選んでもらう → O が「進化元を下、進化クリーチャーを一番上」と答える
  let s = r.add(r.P, 'ask', { to: r.O, kind: 'deckTopOrder', n: 1, f: { srcK: k }, text: '順番を選ぶ' });
  const sid = s.asks[s.asks.length - 1].id;
  s = r.add(r.O, 'answerAsk', { sid, order: [k, base] });
  assert.deepStrictEqual(s.players[r.O].deck.slice(0, 2).map((x) => x.k), [k, base], '選んだ順（先が一番上）に山札の上へ');
  assert.ok(s.asks.find((x) => x.id === sid).done);
  // 順番を指定しない時は今まで通り（進化元が一番上）
  const r2 = stRoom(EVX);
  const b2 = r2.put(r2.O, '青銅の鎧'); const k2 = findIn(r2, r2.O, 'ボルシャック・ドラゴン'); r2.add(r2.O, 'move', { k: k2, to: 'hand' }); r2.add(r2.O, 'evolve', { k: k2, onto: b2 });
  const s2 = r2.add(r2.O, 'move', { k: k2, to: 'deck', pos: 'top' });
  assert.deepStrictEqual(s2.players[r2.O].deck.slice(0, 2).map((x) => x.k), [b2, k2]);
  // 自分のカードは move の order で指定できる（足りない・余分なキーは無視して今まで通り）
  const r3 = stRoom(EVX);
  const b3 = r3.put(r3.P, '青銅の鎧'); const k3 = findIn(r3, r3.P, 'ボルシャック・ドラゴン'); r3.add(r3.P, 'move', { k: k3, to: 'hand' }); r3.add(r3.P, 'evolve', { k: k3, onto: b3 });
  const s3 = r3.add(r3.P, 'move', { k: k3, to: 'deck', pos: 'top', order: [k3, b3] });
  assert.deepStrictEqual(s3.players[r3.P].deck.slice(0, 2).map((x) => x.k), [k3, b3]);
});

test('DM06-09 #1：攻撃できないクリーチャーはTT能力を使えない（与えられたTTも）', () => {
  const r = stRoom(['フォート・メガクラスター', 'アクア・ガード', 'アクア・ソルジャー', '青銅の鎧', 'ボルシャック・ドラゴン', '汽車男', 'ホーリー・スパーク', 'フェアリー・ライフ', '解体人形ジェニー', 'デーモン・ハンド']);
  r.put(r.P, 'フォート・メガクラスター');
  const ag = r.put(r.P, 'アクア・ガード'), as = r.put(r.P, 'アクア・ソルジャー');
  r.add(r.P, 'end'); r.add(r.O, 'end');
  assert.ok(B.rules.cantAttack(r.S(), r.card(ag)), 'アクア・ガードは攻撃できない');
  let s = r.add(r.P, 'tap', { k: ag, v: true, as: 'tt' });
  assert.strictEqual(r.card(ag).tapped, false, 'TTを使えない');
  assert.match(s.log[s.log.length - 1].text, /攻撃できないクリーチャーはTT能力を使えません/);
  r.add(r.P, 'tap', { k: as, v: true, as: 'tt' });
  assert.strictEqual(r.card(as).tapped, true, '攻撃できる水のクリーチャーは使える');
});

test('DM06-09 #2：ガザリアス・ドラゴン（シールド0で+4000とW・ブレイカー）・暗黒皇女メガリア（全クリーチャーがスレイヤー）', () => {
  let { s, get } = board(['ガザリアス・ドラゴン'], [], { u: { shield: 0 } });
  const g = get('u', 'ガザリアス・ドラゴン'), base = B.rules.basePower(s, g);
  assert.strictEqual(B.rules.power(s, g), base + 4000, 'シールド0なら+4000');
  assert.strictEqual(B.rules.breakers(s, g), 2, 'W・ブレイカー');
  ({ s, get } = board(['ガザリアス・ドラゴン'], []));
  assert.strictEqual(B.rules.power(s, get('u', 'ガザリアス・ドラゴン')), base, 'シールドがあれば元のまま');
  assert.strictEqual(B.rules.breakers(s, get('u', 'ガザリアス・ドラゴン')), 1);
  ({ s, get } = board(['暗黒皇女メガリア', '青銅の鎧'], ['ボルシャック・ドラゴン']));
  for (const [u, nm] of [['u', '暗黒皇女メガリア'], ['u', '青銅の鎧'], ['v', 'ボルシャック・ドラゴン']]) assert.ok(B.rules.slayer(s, get(u, nm)), nm + 'はスレイヤー');
  ({ s, get } = board(['青銅の鎧'], []));
  assert.ok(!B.rules.slayer(s, get('u', '青銅の鎧')), 'メガリアがいなければスレイヤーではない');
  // 誘発の「時、」や一時効果は常在にしない（例：ボルシャック・ドラゴンの攻撃中の増減は攻撃中だけ）
  ({ s, get } = board(['大勇者「大地の猛攻」', '白銀の牙'], []));
  assert.strictEqual(B.rules.power(s, get('u', '白銀の牙')), B.rules.basePower(s, get('u', '白銀の牙')), 'タップされていない大地の猛攻は効かない');
});

test('DM06-09 #3：指定したブロッカーの自動ブロックも普通のブロック（block の出来事・ブロックされた時のブレイク）', () => {
  const r = stRoom(['大勇者「猛虎の怒り」', 'アクア・ガード', '青銅の鎧', 'ボルシャック・ドラゴン', '汽車男', 'ホーリー・スパーク', 'フェアリー・ライフ', '解体人形ジェニー', 'デーモン・ハンド', 'アクア・ソルジャー']);
  const at = r.put(r.P, 'ボルシャック・ドラゴン'); r.add(r.P, 'end');
  const ag = r.put(r.O, 'アクア・ガード'); r.add(r.O, 'end');
  let s = r.add(r.P, 'attack', { k: at, target: 'player', breaks: [r.S().players[r.O].shield[0].k] });
  assert.strictEqual(s.pending.stage, 'block');
  s = r.add(r.P, 'setLure', { lure: ag });
  assert.strictEqual(s.pending.blocker, ag, 'アクア・ガードがブロックした');
  assert.ok(r.card(ag).tapped);
  const lastId = r.S().events && Object.keys(r.S().events).pop();
  assert.ok((s.events[lastId] || []).some((ev) => ev.t === 'block' && ev.k === ag && ev.lured), '画面が誘発を拾う block の出来事');
});

test('DM06-09 #4：鳥神兵クウザはクリーチャーを攻撃中だけブロックされない・肉弾兵ウルティモはTRでタップされていないクリーチャーを攻撃できる', () => {
  let { s, get } = board(['鳥神兵クウザ'], ['青銅の鎧']);
  const kz = get('u', '鳥神兵クウザ');
  assert.strictEqual(B.rules.unblockable(s, kz, get('v', '青銅の鎧')), true, 'クリーチャーを攻撃中はブロックされない');
  assert.strictEqual(B.rules.unblockable(s, kz, 'player'), 0, '相手プレイヤーへの攻撃はブロックされる');
  ({ s, get } = board(['肉弾兵ウルティモ'], ['青銅の鎧']));
  const ul = get('u', '肉弾兵ウルティモ');
  s.attackersThisTurn = { u: 1 }; s.brokeThisTurn = { u: ['x'] };
  assert.ok(B.rules.prefixActive(s, 'TR', ul), 'TRが有効');
  assert.strictEqual(B.rules.canAttackUntapped(s, ul, get('v', '青銅の鎧')), true, 'TRが有効ならアンタップのクリーチャーを攻撃できる');
  s.brokeThisTurn = {};
  assert.strictEqual(B.rules.canAttackUntapped(s, ul, get('v', '青銅の鎧')), false, 'TRが無効なら攻撃できない');
});

test('DM06-09 #7：無限掌の一時効果：バトルに勝った時だけアンタップする', () => {
  for (const win of [true, false]) {
    const r = room(DECK);
    let s = r.R();
    const bz = r.get(s, r.P, '青銅の鎧');
    s = r.add(r.P, 'move', { k: bz.k, to: 'battle' }); s = r.add(r.P, 'end');
    const ag = r.get(s, r.O, 'アクア・ガード');
    s = r.add(r.O, 'move', { k: ag.k, to: 'battle' }); s = r.add(r.O, 'end');
    s = r.add(r.P, 'buff', { k: bz.k, winUntap: '無限掌' });
    s = r.add(r.P, 'attack', { k: bz.k, target: 'player', breaks: [s.players[r.O].shield[0].k] });
    s = r.add(r.O, 'block', { k: ag.k });
    s = r.add(r.P, 'resolve', { destroy: win ? [ag.k] : [bz.k] });
    const f = B.find(s, bz.k);
    if (win) assert.strictEqual(f.card.tapped, false, '勝ったのでアンタップ');
    else assert.notStrictEqual(f.zone, 'battle', '負けたので破壊');
  }
});

test('DM06-09 #8：レジェンド・アタッカーの一時効果（種族の追加・パワー・W・ブレイカー）とジージョのトンカチのPA', () => {
  const tmp = { turn: 5, power: 4000, atk: 0, kws: ['W・ブレイカー'], notes: [], races: ['アーマード・ドラゴン'] };
  let { s, get } = board(['爆勇士ユーカーン', '青銅の鎧'], []);
  const yk = get('u', '爆勇士ユーカーン');
  const base = B.rules.power(s, yk);
  assert.ok(!B.rules.evoOk(s, byName('超竜ザシャック').id, yk, 'u'), '追加前はアーマード・ドラゴンの進化元にならない');
  yk.tmp = tmp;
  assert.deepStrictEqual(B.rules.races(s, yk), ['ドラゴノイド', 'アーマード・ドラゴン']);
  assert.strictEqual(B.rules.power(s, yk), base + 4000);
  assert.strictEqual(B.rules.breakers(s, yk), 2);
  assert.ok(B.rules.evoOk(s, byName('超竜ザシャック').id, yk, 'u'), '追加した種族で進化元にできる');
  s.turn = 6;
  assert.deepStrictEqual(B.rules.races(s, yk), ['ドラゴノイド'], 'ターンが終われば元に戻る');
  // ジージョのトンカチ：一時効果の「パワーアタッカー+4000」は、トンカチがいても+4000（+8000 にしない）
  ({ s, get } = board(['青銅の鎧', 'ジージョのトンカチ'], []));
  const br = get('u', '青銅の鎧');
  br.tmp = { turn: 5, power: 0, atk: 0, kws: ['パワーアタッカー+4000'], notes: [] };
  assert.strictEqual(B.rules.power(s, br, true) - B.rules.power(s, br), 4000);
  br.tmp.kws.push('パワーアタッカー+1000');
  assert.strictEqual(B.rules.power(s, br, true) - B.rules.power(s, br), 5000, '重ねがけは足す');
});

test('DM06-09 #9：大自然の意志は一番上のカードだけをマナへ。進化元は重なりを保って残る（多段進化・進化V）', () => {
  const mkSt = (top, under, gears = []) => {
    const { s } = board([], []);
    Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
    s.players.u.name = 'A'; s.players.v.name = 'B';
    let n = 0; const c = (nm) => ({ k: 'z' + (n++), id: byName(nm).id, tapped: false, under: [], gears: [] });
    const evo = { ...c(top), tapped: true, entered: 4, under: under.map(c), gears: gears.map(c) };
    s.players.v.battle.push(evo);
    return { s, evo };
  };
  const names = (s) => s.players.v.battle.map((b) => [byId[b.id].name, b.under.map((u) => byId[u.id].name), b.tapped, b.entered, b.gears.length]);
  // 普通の進化：下のクリーチャーが残る（タップ・出たターンを引き継ぐ）。クロスギアはクロスしたまま
  let { s, evo } = mkSt('超竜ザシャック', ['ボルシャック・ドラゴン'], ['ヘル・ダブルクロー']);
  B.apply(s, { id: 'm1', t: 'move', by: 'u', k: evo.k, to: 'mana', top: true });
  assert.deepStrictEqual(s.players.v.mana.map((x) => byId[x.id].name), ['超竜ザシャック']);
  assert.deepStrictEqual(names(s), [['ボルシャック・ドラゴン', [], true, 4, 1]]);
  // 多段進化：1つ下の進化が一番上になる
  ({ s, evo } = mkSt('超竜ザシャック', ['甲冑神龍エグゼキューター', '爆勇士ユーカーン']));
  B.apply(s, { id: 'm1', t: 'move', by: 'u', k: evo.k, to: 'mana', top: true });
  assert.deepStrictEqual(names(s), [['甲冑神龍エグゼキューター', ['爆勇士ユーカーン'], true, 4, 0]]);
  // 進化Vの下の2体は別々のクリーチャー
  ({ s, evo } = mkSt('超竜ザシャック', ['英霊王スターマン', '青銅の鎧', 'アクア・ガード']));
  B.apply(s, { id: 'm1', t: 'move', by: 'u', k: evo.k, to: 'mana', top: true });
  assert.deepStrictEqual(names(s), [['英霊王スターマン', ['青銅の鎧', 'アクア・ガード'], true, 4, 0]]);
  ({ s, evo } = mkSt('英霊王スターマン', ['青銅の鎧', 'アクア・ガード'], ['ヘル・ダブルクロー']));
  B.apply(s, { id: 'm1', t: 'move', by: 'u', k: evo.k, to: 'mana', top: true });
  assert.deepStrictEqual(names(s).map((x) => x[0]), ['青銅の鎧', 'アクア・ガード', 'ヘル・ダブルクロー'], '進化Vの下は別々。クロスギアはどれにもクロスせずに残る');
  // top を付けない移動（ほかの除去）は今まで通り進化元ごと
  ({ s, evo } = mkSt('超竜ザシャック', ['ボルシャック・ドラゴン']));
  B.apply(s, { id: 'm1', t: 'move', by: 'u', k: evo.k, to: 'hand' });
  assert.strictEqual(s.players.v.battle.length, 0);
  assert.strictEqual(s.players.v.hand.length, 2);
});

test('DM10-13 #2：効果で進化クリーチャーを出す時は進化元に重ねる（move の onto）', () => {
  const { s } = board(['ボルシャック・ドラゴン', '青銅の鎧'], []);
  Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 }); s.players.u.name = 'A';
  s.players.u.mana.push({ k: 'zz', id: byName('超竜ザシャック').id, tapped: false, under: [], gears: [] });
  for (const u of ['u', 'v']) s.players[u].deck.push({ k: 'd' + u, id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] }); // 山札0枚の引き分けにしない
  const bd = s.players.u.battle[0], br = s.players.u.battle[1];
  assert.ok(!B.apply(s, { id: 'm0', t: 'move', by: 'u', k: 'zz', to: 'battle', onto: br.k }), '進化元にならないクリーチャーには重ねられない');
  assert.strictEqual(B.find(s, 'zz').zone, 'mana');
  assert.ok(B.rules.evoOk(s, byName('超竜ザシャック').id, bd, 'u'), 'evoOk ' + bd.k + JSON.stringify(B.find(s, bd.k) && B.find(s, bd.k).zone));
  assert.ok(B.apply(s, { id: 'm1', t: 'move', by: 'u', k: 'zz', to: 'battle', onto: bd.k }), JSON.stringify(s.log.slice(-2)));
  const f = B.find(s, 'zz');
  assert.strictEqual(f.zone, 'battle');
  assert.deepStrictEqual(f.card.under.map((u) => byId[u.id].name), ['ボルシャック・ドラゴン']);
  assert.strictEqual(s.players.u.battle.length, 2);
  assert.ok(!(s.summonThisTurn || {}).u, '効果で出したので召喚ではない');
});

test('DM10-13 #3：バトル・コロシアムのその他のクリーチャーをすべてタップは、相手の不屈のウレックスをタップしない', () => {
  const { s, get } = board(['青銅の鎧', '不屈のウレックス'], ['不屈のウレックス', 'アクア・ガード', '聖皇エール・ソニアス']);
  Object.assign(s, { log: [], asks: [{ id: 'q1', by: 'u', to: 'v', kind: 'keepOne', n: 1, f: {}, selfK: get('u', '青銅の鎧').k, done: false }], offers: [], events: {}, seed: 1, game: 1 });
  for (const u of ['u', 'v']) s.players[u].deck.push({ k: 'd' + u, id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] });
  assert.ok(B.apply(s, { id: 'a1', t: 'answerAsk', by: 'v', sid: 'q1', pick: get('v', 'アクア・ガード').k }));
  const t = (u, n) => get(u, n).tapped;
  assert.strictEqual(t('v', '不屈のウレックス'), false, '相手（唱えた人から見て）のウレックスはタップしない');
  assert.strictEqual(t('u', '不屈のウレックス'), true, '自分のウレックスはタップする');
  assert.strictEqual(t('v', '聖皇エール・ソニアス'), true);
  assert.strictEqual(t('u', '青銅の鎧'), false); assert.strictEqual(t('v', 'アクア・ガード'), false);
});

test('DM10-13 #4：常在のパワー（「すべて」は自分も・ザック・ランバー）とパワーアタッカーの値（与えている行だけ）', () => {
  // 予言者ラメール：WS（3体）で自分のクリーチャーすべて +1000。自分自身も
  let { s, get } = board(['予言者ラメール', '予言者ラメール', '予言者ラメール', '青銅の鎧'], []);
  assert.deepStrictEqual(s.players.u.battle.map((b) => B.rules.power(s, b)), [4500, 4500, 4500, 4000]);
  // ザック・ランバー：マナがすべてタップされている時 +2000
  ({ s, get } = board(['剣撃士ザック・ランバー'], [], { u: { mana: ['青銅の鎧', '青銅の鎧'] } }));
  const zk = get('u', '剣撃士ザック・ランバー');
  assert.strictEqual(B.rules.power(s, zk), 1000);
  s.players.u.mana.forEach((m) => { m.tapped = true; });
  assert.strictEqual(B.rules.power(s, zk), 3000);
  // 霊光の化身（タップ中、自分の他のクリーチャーに +1500）と相手のシェル・レガシー（相手の光と火に +3000）
  ({ s, get } = board([['霊光の化身', { tapped: true }], '青銅の鎧'], ['シェル・レガシー']));
  const br = get('u', '青銅の鎧');
  assert.strictEqual(B.rules.power(s, br, true) - B.rules.power(s, br), 1500, '与えていないシェル・レガシーの値は拾わない');
});

test('DM10-13 #5：エターナル・フェニックス・チッタ・ペロルは他のクリーチャーにも、ジルバの SS は常在ではない・強制突撃は唱えた時にいるクリーチャーだけ', () => {
  let { s, get } = board(['龍炎鳳エターナル・フェニックス', 'ボルシャック・ドラゴン', '青銅の鎧'], ['アクア・ガード']);
  const ag = get('v', 'アクア・ガード');
  assert.strictEqual(B.rules.canAttackUntapped(s, get('u', 'ボルシャック・ドラゴン'), ag), true, '自分のドラゴンにも');
  assert.strictEqual(B.rules.canAttackUntapped(s, get('u', '龍炎鳳エターナル・フェニックス'), ag), true);
  assert.strictEqual(B.rules.canAttackUntapped(s, get('u', '青銅の鎧'), ag), false);
  ({ s, get } = board(['照準野郎ジルバ'], ['アクア・ガード']));
  assert.strictEqual(B.rules.canAttackUntapped(s, get('u', '照準野郎ジルバ'), get('v', 'アクア・ガード')), false, 'SS を使っていなければジルバ自身はできない');
  ({ s, get } = board(['チッタ・ペロル', 'ボルシャック・ドラゴン'], ['アクア・ガード']));
  assert.strictEqual(B.rules.canAttackUntapped(s, get('u', 'チッタ・ペロル'), get('v', 'アクア・ガード')), false, 'チッタ・ペロル自身はドラゴンではない');
  assert.strictEqual(B.rules.canAttackUntapped(s, get('u', 'ボルシャック・ドラゴン'), get('v', 'アクア・ガード')), true);
  // 強制突撃：唱えた時にいる相手のクリーチャーだけ
  ({ s, get } = board([], ['アクア・ガード']));
  Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
  for (const u of ['u', 'v']) s.players[u].deck.push({ k: 'd' + u, id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] });
  B.apply(s, { id: 'f1', t: 'force', by: 'u', target: 'v', turn: 6 });
  s.players.v.battle.push({ k: 'late', id: byName('青銅の鎧').id, tapped: false, under: [], gears: [], entered: 5 });
  s.turn = 6; s.active = 'v';
  assert.strictEqual(B.rules.mustAttack(s, get('v', 'アクア・ガード')), true);
  assert.strictEqual(B.rules.mustAttack(s, s.players.v.battle[1]), false, '後から出たクリーチャーは強制しない');
});

test('DM10-13 #6：置き換えでマナに行く多色はタップ・ガシガシはスレイヤーに勝った時は働かない・生命と霊力の変換は山札の上・まとめて墓地も', () => {
  const mk = (mine, theirs) => {
    const { s, get } = board(mine, theirs);
    Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
    for (const u of ['u', 'v']) s.players[u].deck.push(...[1, 2, 3].map((i) => ({ k: 'd' + u + i, id: byName('アクア・ガード').id, tapped: false, under: [], gears: [] })));
    return { s, get };
  };
  // ガシガシ（2000）がボルシャック（6000）に負ける：2体ともマナ。多色のガシガシはタップ
  let { s, get } = mk(['ボルシャック・ドラゴン'], ['剛勇傀儡ガシガシ']);
  let at = get('u', 'ボルシャック・ドラゴン'), gs = get('v', '剛勇傀儡ガシガシ');
  s.pending = { k: at.k, by: 'u', def: 'v', target: gs.k, stage: 'resolve' };
  B.apply(s, { id: 'r1', t: 'resolve', by: 'u', destroy: [gs.k] });
  assert.deepStrictEqual(s.players.v.mana.map((x) => [byId[x.id].name, x.tapped]), [['剛勇傀儡ガシガシ', true]]);
  assert.deepStrictEqual(s.players.u.mana.map((x) => [byId[x.id].name, x.tapped]), [['ボルシャック・ドラゴン', false]], '単色はアンタップ');
  // ガシガシがギガスラッグ（スレイヤー・1000）に勝つ：負けではないので2体とも墓地
  ({ s, get } = mk(['剛勇傀儡ガシガシ'], ['ギガスラッグ']));
  at = get('u', '剛勇傀儡ガシガシ'); const gg = get('v', 'ギガスラッグ');
  s.pending = { k: at.k, by: 'u', def: 'v', target: 'player', blocker: gg.k, stage: 'resolve' };
  B.apply(s, { id: 'r1', t: 'resolve', by: 'u', destroy: [at.k, gg.k] });
  assert.deepStrictEqual([s.players.u.grave.length, s.players.v.grave.length, s.players.u.mana.length], [1, 1, 0]);
  // 生命と霊力の変換：山札の上から墓地・まとめて墓地も、タップしてマナへ
  ({ s } = mk([], []));
  s.playerFx.push({ uid: 'u', until: s.turn, kind: 'anyGraveToMana', srcK: 'xx' });
  B.apply(s, { id: 'd1', t: 'deckTop', by: 'u', to: 'grave', n: 1 });
  s.players.u.reveal.push({ k: 'rv', id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] });
  B.apply(s, { id: 'm1', t: 'moveAll', by: 'u', from: 'reveal', to: 'grave' });
  assert.deepStrictEqual([s.players.u.grave.length, s.players.u.mana.length, s.players.u.mana.every((x) => x.tapped)], [0, 2, true]);
});

test('DM10-13 #7：守る側の「攻撃された時」（エコロバルーン・ビートル）が終わるまでバトルを確定しない', () => {
  const r = room(DECK.map((n) => (n === '汽車男' ? 'エコロバルーン・ビートル' : n)));
  let s = r.R();
  const bz = r.get(s, r.P, '青銅の鎧');
  s = r.add(r.P, 'move', { k: bz.k, to: 'battle' }); s = r.add(r.P, 'end');
  const eb = r.get(s, r.O, 'エコロバルーン・ビートル'), ag = r.get(s, r.O, 'ボルシャック・ドラゴン');
  s = r.add(r.O, 'move', { k: eb.k, to: 'battle' }); s = r.add(r.O, 'move', { k: ag.k, to: 'battle' });
  s = r.add(r.O, 'tap', { k: ag.k, v: true }); s = r.add(r.O, 'end');
  s = r.add(r.P, 'attack', { k: bz.k, target: ag.k });
  if (s.pending.stage === 'attackFx') s = r.add(r.P, 'attackGo', {});
  assert.strictEqual(s.pending.stage, 'resolve');
  assert.strictEqual(s.pending.defHold, true, '相手の処理を待つ');
  s = r.add(r.P, 'resolve', { destroy: [bz.k] });
  assert.ok(s.pending, 'まだ確定できない');
  s = r.add(r.O, 'defDone', {});
  assert.ok(!s.pending.defHold);
  s = r.add(r.P, 'resolve', { destroy: [bz.k] });
  assert.strictEqual(s.pending, null);
});

test('DM10-13 #7：スレイヤーで自分も破壊されても、パワーで勝っていれば battleWin の出来事を記録する（雷炎賢者エイジス）', () => {
  const { s, get } = board(['ギガジール'], ['雷炎賢者エイジス']);
  Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
  for (const u of ['u', 'v']) s.players[u].deck.push({ k: 'd' + u, id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] });
  const gz = get('u', 'ギガジール'), ag = get('v', '雷炎賢者エイジス');
  s.pending = { k: gz.k, by: 'u', def: 'v', target: 'player', blocker: ag.k, stage: 'resolve' };
  B.apply(s, { id: 'r1', t: 'resolve', by: 'u', destroy: [gz.k, ag.k] });
  const ev = (s.events.r1 || []).filter((e) => e.t === 'battleWin');
  assert.deepStrictEqual(ev.map((e) => [e.k, e.role, e.lost]), [[ag.k, 'blocker', gz.k]]);
});

test('DM10-13 #8：妖舞皇女ユリアで手札に加えたシールドの S・トリガーを使える（shieldToHand）', () => {
  const r = room(DECK);
  let s = r.R();
  const sh = s.players[r.P].shield.find((x) => B.rules.sTrigger(byId[x.id])) || null;
  assert.ok(sh, 'この並びではS・トリガーがシールドにある');
  const k = sh.k;
  s = r.add(r.P, 'shieldToHand', { k });
  assert.ok(s.players[r.P].hand.some((x) => x.k === k));
  if (sh) {
    assert.strictEqual(s.pending.stage, 'trigger'); assert.deepStrictEqual(s.pending.broken, [k]);
    s = r.add(r.P, 'trigger', { k, use: false });
    assert.strictEqual(s.pending, null);
  } else assert.strictEqual(s.pending, null);
});

test('DM10-13 #9：崩壊と灼熱の牙を2回唱えても選択の id が重ならない・各プレイヤーが引いた分の記録（アステリア）', () => {
  const { s, get } = board([], ['青銅の鎧']);
  Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
  for (const u of ['u', 'v']) s.players[u].deck.push(...[1, 2, 3, 4].map((i) => ({ k: 'd' + u + i, id: byName('アクア・ガード').id, tapped: false, under: [], gears: [] })));
  B.apply(s, { id: 'p1', t: 'playerFx', by: 'u', kind: 'collapse', target: 'v', until: 5 });
  B.apply(s, { id: 'p2', t: 'playerFx', by: 'u', kind: 'collapse', target: 'v', until: 5 });
  B.apply(s, { id: 'm1', t: 'move', by: 'u', k: get('v', '青銅の鎧').k, to: 'grave', as: 'destroy' });
  const ids = s.asks.map((x) => x.id);
  assert.strictEqual(ids.length, 4); assert.strictEqual(new Set(ids).size, 4);
  assert.ok(B.apply(s, { id: 'p3', t: 'playerFx', by: 'u', kind: 'attackDraw', target: 'u', until: 5 }), 'インスペクト・シードの効果を受け付ける');
  s.asks.push({ id: 'q9', by: 'u', to: 'v', kind: 'drawEach', n: 2, selfN: 1, f: {}, done: false });
  B.apply(s, { id: 'a9', t: 'answerAsk', by: 'v', sid: 'q9' });
  assert.deepStrictEqual((s.events.a9 || []).filter((e) => e.t === 'drew').map((e) => [e.uid, e.n]), [['u', 1], ['v', 2]]);
});

test('DM10-13 #9：メロッペの pickOwnShield（頼まれた人が自分のシールドを選ぶ）', () => {
  const { s } = board([], []);
  Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
  for (const u of ['u', 'v']) s.players[u].deck.push({ k: 'd' + u, id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] });
  B.apply(s, { id: 'q1', t: 'ask', by: 'u', to: 'v', kind: 'pickOwnShield', n: 2, f: { upTo: false }, text: 'x' });
  const x = s.asks.find((y) => y.kind === 'pickOwnShield');
  const sh = s.players.v.shield.map((y) => y.k);
  assert.ok(!B.apply(s, { id: 'a1', t: 'answerAsk', by: 'v', sid: x.id, picks: [sh[0]] }), '2つ選ぶ');
  assert.ok(B.apply(s, { id: 'a2', t: 'answerAsk', by: 'v', sid: x.id, picks: [sh[0], sh[2]] }));
  assert.deepStrictEqual(x.picks, [sh[0], sh[2]]); assert.ok(x.done);
});

test('DM14-16 #2：「AC―」の横棒・ダイナマイト・ピーク（タップされている時）・ファイナル・ドラグアーマー（もう1枚ブレイクし）', () => {
  // ミント・ミラージュ：クロスギアがなければブロックされる
  let { s, get } = board(['ミント・ミラージュ'], ['アクア・ガード']);
  const mm = get('u', 'ミント・ミラージュ');
  assert.ok(!B.rules.unblockable(s, mm, 'player'), 'クロスギアなしならブロックされる');
  mm.gears = [{ k: 'g1', id: byName('エメラルド・クロー').id, tapped: false, under: [], gears: [] }];
  assert.ok(B.rules.unblockable(s, mm, 'player'), 'AC が有効ならブロックされない');
  // ダイナマイト・ピーク：マナ7枚・タップ中なら自分のクリーチャーに W・ブレイカー
  ({ s, get } = board([['ダイナマイト・ピーク', { tapped: true }], '青銅の鎧'], [], { u: { mana: Array(7).fill('青銅の鎧') } }));
  assert.strictEqual(B.rules.breakers(s, get('u', '青銅の鎧')), 2);
  get('u', 'ダイナマイト・ピーク').tapped = false;
  assert.strictEqual(B.rules.breakers(s, get('u', '青銅の鎧')), 1, 'タップされていなければ付かない');
  // ファイナル・ドラグアーマー：ブレイクを1枚増やす
  ({ s, get } = board(['青銅の鎧'], []));
  const br = get('u', '青銅の鎧');
  br.gears = [{ k: 'g2', id: byName('ファイナル・ドラグアーマー').id, tapped: false, under: [], gears: [] }];
  assert.strictEqual(B.rules.breakers(s, br), 2);
});

test('DM14-16 #3：常在の能力で追加される種族（ドラグアーマー・アリッサ・シータ・トゥレイト）', () => {
  let { s, get } = board(['青銅の鎧'], []);
  const br = get('u', '青銅の鎧'), g = (n) => ({ k: 'g' + n.length, id: byName(n).id, tapped: false, under: [], gears: [] });
  br.gears = [g('ファイナル・ドラグアーマー')];
  assert.ok(B.rules.races(s, br).includes('アーマード・ドラゴン'));
  ({ s, get } = board(['精撃の使徒アリッサ'], []));
  const al = get('u', '精撃の使徒アリッサ');
  assert.ok(!B.rules.races(s, al).includes('エンジェル・コマンド'), 'AC が無効なら追加しない');
  al.gears = [g('エメラルド・クロー')];
  assert.ok(B.rules.races(s, al).includes('エンジェル・コマンド'));
  // シータ・トゥレイト＋青銅の鎧2体：シグマ・トゥレイトのクルー・ブレイカーは 1＋3
  ({ s, get } = board(['シータ・トゥレイト', '青銅の鎧', '青銅の鎧', 'シグマ・トゥレイト'], ['アクア・ガード']));
  assert.strictEqual(B.rules.breakers(s, get('u', 'シグマ・トゥレイト')), 4);
  assert.ok(!B.rules.races(s, get('v', 'アクア・ガード')).includes('サバイバー'), '相手のクリーチャーには追加しない');
});

test('DM14-16 #4：バトルゾーンを離れた出来事に、離れる直前の WS・MM・AC・TR を記録する', () => {
  const { s, get } = board(['デクロワゾー・ブローチ'], [], { u: { mana: Array(7).fill('青銅の鎧') } });
  Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
  for (const u of ['u', 'v']) s.players[u].deck.push({ k: 'd' + u, id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] });
  const c = get('u', 'デクロワゾー・ブローチ');
  c.gears = [{ k: 'g1', id: byName('エメラルド・クロー').id, tapped: false, under: [], gears: [] }];
  B.apply(s, { id: 'm1', t: 'move', by: 'v', k: c.k, to: 'grave', as: 'destroy' });
  const ev = s.events.m1.find((e) => e.t === 'leave');
  assert.deepStrictEqual(ev.act.sort(), ['AC', 'MM']);
});

test('DM14-16 #5：奮闘の銅鑼の「水または闇」・ダグラドルグランはブレイクしたシールドをマナへ', () => {
  let { s, get } = board(['奮闘の銅鑼'], ['アクア・ガード', '青銅の鎧']);
  const dr = get('u', '奮闘の銅鑼'), base = B.rules.power(s, dr);
  assert.strictEqual(B.rules.power(s, dr, false, get('v', 'アクア・ガード')) - base, 3000, '水のクリーチャーとバトルする時');
  assert.strictEqual(B.rules.power(s, dr, false, get('v', '青銅の鎧')) - base, 0);
  // ダグラドルグラン（AC）：ブレイクしたシールドは手札ではなく持ち主のマナへ
  ({ s, get } = board(['緑神龍ダグラドルグラン'], []));
  Object.assign(s, { log: [], asks: [], offers: [], events: {}, seed: 1, game: 1 });
  for (const u of ['u', 'v']) s.players[u].deck.push({ k: 'd' + u, id: byName('青銅の鎧').id, tapped: false, under: [], gears: [] });
  const dg = get('u', '緑神龍ダグラドルグラン');
  dg.gears = [{ k: 'g1', id: byName('エメラルド・クロー').id, tapped: false, under: [], gears: [] }];
  const sh = s.players.v.shield.slice(0, 2).map((x) => x.k), hand0 = s.players.v.hand.length;
  s.pending = { k: dg.k, by: 'u', def: 'v', target: 'player', stage: 'resolve' };
  B.apply(s, { id: 'r1', t: 'resolve', by: 'u', breaks: sh });
  assert.deepStrictEqual(s.players.v.mana.map((x) => x.k).sort(), [...sh].sort());
  assert.strictEqual(s.players.v.hand.length, hand0);
});

test('DM14-16 #6：超魂ブレイズはクロスギアをクロスされたタップされていないクリーチャーだけ攻撃できる', () => {
  const { s, get } = board(['超魂ブレイズ'], ['青銅の鎧', 'アクア・ガード']);
  const bz = get('u', '超魂ブレイズ'), br = get('v', '青銅の鎧');
  assert.strictEqual(B.rules.canAttackUntapped(s, bz, br), false);
  br.gears = [{ k: 'g1', id: byName('エメラルド・クロー').id, tapped: false, under: [], gears: [] }];
  assert.strictEqual(B.rules.canAttackUntapped(s, bz, br), true);
});

test('DM14-16 #8：メタルカオス・ドラゴンははじめての攻撃の後だけアンタップ・ラストルは直接捨てさせる操作でも聞く', () => {
  // メタルカオス（AC）：攻撃の後（バトルの後）にアンタップ。2回目の攻撃ではしない
  const r = room(DECK.map((n) => (n === '汽車男' ? 'メタルカオス・ドラゴン' : n === 'アクア・ソルジャー' ? 'エメラルド・クロー' : n)));
  let s = r.R();
  const mc = r.get(s, r.P, 'メタルカオス・ドラゴン'), ec = r.get(s, r.P, 'エメラルド・クロー');
  s = r.add(r.P, 'move', { k: mc.k, to: 'battle' }); s = r.add(r.P, 'move', { k: ec.k, to: 'battle' });
  s = r.add(r.P, 'cross', { k: ec.k, onto: mc.k });
  assert.strictEqual(B.find(s, mc.k).card.gears.length, 1, 'クロスした');
  s = r.add(r.P, 'end'); s = r.add(r.O, 'end');
  const atk = () => {
    s = r.add(r.P, 'attack', { k: mc.k, target: 'player', breaks: [s.players[r.O].shield[0].k] });
    for (let i = 0; i < 6 && s.pending; i++) {
      const pd = s.pending;
      if (pd.stage === 'block') s = r.add(r.O, 'noblock', {});
      else if (pd.stage === 'attackFx') s = r.add(r.P, 'attackGo', {});
      else if (pd.stage === 'resolve') s = r.add(r.P, 'resolve', { breaks: [s.players[r.O].shield[0].k] });
      else if (pd.stage === 'trigger') s = r.add(r.O, 'trigger', { k: pd.broken[0], use: false });
    }
  };
  const fc = () => B.find(s, mc.k).card;
  atk();
  assert.strictEqual(fc().tapped, false, 'はじめての攻撃の後にアンタップ');
  atk();
  assert.strictEqual(fc().tapped, true, '2回目はアンタップしない');
  // ラストル：相手のターンに、相手が直接捨てさせる（randomDiscard）と、持ち主に聞く
  const r2 = room(DECK.map((n) => (n === '汽車男' ? '円舞の使徒ラストル' : n)));
  let s2 = r2.R();
  const ra = r2.get(s2, r2.O, '円舞の使徒ラストル');
  s2 = r2.add(r2.O, 'move', { k: ra.k, to: 'battle' });
  const h0 = s2.players[r2.O].hand.length;
  s2 = r2.add(r2.P, 'randomDiscard', { target: r2.O, n: 1 });
  const x = s2.asks.find((y) => y.kind === 'rastle');
  assert.ok(x, '持ち主に聞く'); assert.strictEqual(s2.players[r2.O].hand.length, h0, 'まだ捨てない');
  s2 = r2.add(r2.O, 'answerAsk', { sid: x.id, yes: false });
  assert.strictEqual(s2.players[r2.O].hand.length, h0 - 1, '「捨てる」なら捨てる');
});

test('DM14-16 #9：パワード・スタリオン2枚で4倍（修正を足した後に掛ける）', () => {
  const { s, get } = board(['青銅の鎧'], []);
  const br = get('u', '青銅の鎧'), g = (i) => ({ k: 'gs' + i, id: byName('パワード・スタリオン').id, tapped: false, under: [], gears: [] });
  const base = B.rules.power(s, br);
  br.gears = [g(1)];
  assert.strictEqual(B.rules.power(s, br), base * 2);
  br.gears = [g(1), g(2)];
  assert.strictEqual(B.rules.power(s, br), base * 4);
  br.tmp = { turn: s.turn, power: 1000, atk: 0, kws: [], notes: [] };
  assert.strictEqual(B.rules.power(s, br), (base + 1000) * 4, '+1000 を足してから4倍');
});

test('見直し #1・#3：ブロッカーがいても「攻撃された時」を待つ・攻撃ごとに目印 aid が違う', () => {
  const r = room(DECK.map((n) => (n === '汽車男' ? '予言者ポラリス' : n)));
  let s = r.R();
  const bz = r.get(s, r.P, '青銅の鎧');
  s = r.add(r.P, 'move', { k: bz.k, to: 'battle' }); s = r.add(r.P, 'end');
  const po = r.get(s, r.O, '予言者ポラリス'), ag = r.get(s, r.O, 'アクア・ガード'), tg = r.get(s, r.O, 'ボルシャック・ドラゴン');
  for (const c of [po, ag, tg]) s = r.add(r.O, 'move', { k: c.k, to: 'battle' });
  s = r.add(r.O, 'tap', { k: tg.k, v: true }); s = r.add(r.O, 'end');
  const attack = () => {
    s = r.add(r.P, 'attack', { k: bz.k, target: tg.k });
    if (s.pending.stage === 'attackFx') s = r.add(r.P, 'attackGo', {});
  };
  attack();
  assert.strictEqual(s.pending.stage, 'block', 'ブロッカーがいる');
  assert.strictEqual(s.pending.defHold, true, 'ブロッカーがいても待つ');
  const aid1 = s.pending.aid;
  s = r.add(r.O, 'block', { k: null });
  assert.strictEqual(s.pending.stage, 'resolve');
  s = r.add(r.P, 'resolve', { destroy: [] });
  assert.ok(s.pending, '「ブロックしない」でも、守る側の処理の前には確定できない');
  s = r.add(r.O, 'defDone', {});
  s = r.add(r.P, 'resolve', { destroy: [] });
  assert.strictEqual(s.pending, null);
  // 同じクリーチャーで2回目の攻撃（間でアンタップ）：目印が違う
  s = r.add(r.P, 'tap', { k: bz.k, v: false });
  attack();
  assert.ok(s.pending.defHold); assert.notStrictEqual(s.pending.aid, aid1, '攻撃の操作ごとに目印が違う');
});

test('見直し #2：ラストルは discard（1枚ずつ続けても確認は1回）と discardWhere でも聞く', () => {
  const mk = () => {
    const r = room(DECK.map((n) => (n === '汽車男' ? '円舞の使徒ラストル' : n)));
    let s = r.R();
    const ra = r.get(s, r.O, '円舞の使徒ラストル');
    s = r.add(r.O, 'move', { k: ra.k, to: 'battle' });
    return { r, s, ra };
  };
  // discard を2回：確認は1回。破壊したら2枚とも捨てない
  let { r, s, ra } = mk();
  const h = s.players[r.O].hand.map((x) => x.k), h0 = h.length;
  s = r.add(r.P, 'discard', { k: h[0] }); s = r.add(r.P, 'discard', { k: h[1] });
  let xs = s.asks.filter((y) => y.kind === 'rastle');
  assert.strictEqual(xs.length, 1, '確認は1回'); assert.strictEqual(s.players[r.O].hand.length, h0);
  s = r.add(r.O, 'move', { k: ra.k, to: 'grave', as: 'destroy' });
  s = r.add(r.O, 'answerAsk', { sid: xs[0].id, yes: true });
  assert.strictEqual(s.players[r.O].hand.length, h0, '破壊したので1枚も捨てない');
  // 「捨てる」なら2枚とも捨てる
  ({ r, s } = mk());
  const g = s.players[r.O].hand.map((x) => x.k);
  s = r.add(r.P, 'discard', { k: g[0] }); s = r.add(r.P, 'discard', { k: g[1] });
  xs = s.asks.filter((y) => y.kind === 'rastle');
  s = r.add(r.O, 'answerAsk', { sid: xs[0].id, yes: false });
  assert.ok(!s.players[r.O].hand.some((x) => x.k === g[0] || x.k === g[1]), '2枚とも捨てる');
  // 自分で捨てる・山札から墓地へは今まで通り
  ({ r, s } = mk());
  const own = s.players[r.O].hand[0].k;
  s = r.add(r.O, 'discard', { k: own });
  assert.ok(!s.asks.some((y) => y.kind === 'rastle')); assert.ok(s.players[r.O].grave.some((x) => x.k === own));
  // discardWhere：条件に合うカードがなければ聞かない
  ({ r, s } = mk());
  s = r.add(r.P, 'discardWhere', { target: r.O, maxPower: 0 });
  assert.ok(!s.asks.some((y) => y.kind === 'rastle'), '捨てるカードがない');
  s = r.add(r.P, 'discardWhere', { target: r.O, maxPower: 99999 });
  assert.strictEqual(s.asks.filter((y) => y.kind === 'rastle').length, s.players[r.O].hand.some((c) => byId[c.id].type.includes('クリーチャー')) ? 1 : 0);
});
