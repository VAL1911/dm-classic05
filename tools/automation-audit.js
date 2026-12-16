// 効果の自動処理の実装状況を、画面と同じ判定で調べる：node tools/automation-audit.js
//  docs/automation-status.md（要約と、手動のまま残っている行の一覧）を作る
//  src/app.js の効果処理の部分を読み込み、盤面は空の状態で判定する（対象の数・条件の成否は「満たしている」とみなす）
const fs = require('fs');
const path = require('path');
globalThis.window = globalThis;
require(path.join(__dirname, '../src/effects.js'));
require(path.join(__dirname, '../src/effect-parse.js'));
globalThis.DMParse.useRaces(require('../data/cards.json').cards.flatMap((c) => c.races));
const { CIV_RE, parseTarget, BUFF_KW, parseBuff, DELAY_RE, splitDelayed, parseAsk, splitCond, isCostLine, parseReveal } = globalThis.DMParse; // eslint-disable-line no-unused-vars
require(path.join(__dirname, '../src/battle-state.js'));
const E = globalThis.DMEffects, B = globalThis.DMBattle;
const cards = require('../data/cards.json').cards.filter((c) => !c.reprintOf);
const byId = Object.fromEntries(require('../data/cards.json').cards.map((c) => [c.id, c]));

// ---- src/app.js の効果処理の部分を、空の盤面で動かす ----
const src = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
const from = src.indexOf('  // ---------- ターンの終わりの処理'), to = src.indexOf('  // ---------- 描画');
const R = { ...B.rules };
const condOrig = R.cond;
R.cond = (...a) => { const v = condOrig(...a); return v === null ? null : true; }; // 条件は満たしているとみなす
R.prefixActive = () => true; // WS・MM・AC・TR は有効とみなす
const P0 = () => ({ deck: [], hand: [], mana: [], battle: [], shield: [], grave: [], reveal: [], name: '' });
const bt = { state: { order: ['u', 'v'], players: { u: P0(), v: P0() }, active: 'u', turn: 3, firstPlayer: 'v', infoOf: (i) => byId[i], nameOf: (i) => byId[i] && byId[i].name, forced: [], scheduled: [], playerFx: [], brokeThisTurn: {}, attackersThisTurn: {} }, net: { uid: 'u' }, effQueue: [] };
const localStorage = { getItem: () => null };
const noop = () => {};
const card = (i) => byId[i], send = noop, mv = noop, toast = noop, h = noop, render = noop, closeModal = noop, civStyle = () => '', askConfirm = async () => true;
let pendingModal = null; // eslint-disable-line no-unused-vars
const $ = () => ({ replaceChildren: noop, classList: { add: noop } });
// eslint-disable-next-line no-eval
eval(src.slice(from, to).replace(/^ {2}(const|let) /gm, '  var ').replace('function buffCondOK(', 'function buffCondOK_(') + '\nvar buffCondOK = () => true;');

// ---- 1行ずつ分類する ----
const AUTO = new Set(['spell', 'enter', 'otherEnter', 'attack', 'destroyed', 'block', 'blocked', 'unblocked', 'tapAbility', 'onShieldBreak', 'attacked', 'silentSkill', 'raceAttack', 'raceBlock', 'raceDestroyed', 'raceUnblocked', 'oppAttack']);
const rows = [];
for (const c of cards) {
  const lines = E.classifyCard(c).lines.filter((l) => l.kind === 'ability');
  // 誘発する行は、画面と同じ enqueueEffects で「自動の処理待ち」か「案内」かを見る
  const queued = new Map(), hinted = new Set();
  const timings = new Set(lines.map((l) => l.timing || (c.type === '呪文' ? 'spell' : null)).filter((t) => t && AUTO.has(t)));
  // 呪文のメタモーフ（MM）：マナ0枚（元の効果）と7枚（MMの効果）の両方で判定する
  const mmSpell = c.type === '呪文' && lines.some((l) => l.prefix === 'MM');
  for (const t of timings) for (const mmMana of mmSpell ? [0, 7] : [0]) {
    bt.effQueue = [];
    // そのカードをバトルゾーンに置いた状態で判定する（WS・MM・AC・TR の判定や「このクリーチャー」の効果のため）
    bt.state.players.u.battle = c.type === '呪文' ? [] : [{ k: 'x', id: c.id, tapped: false, gears: [], under: [] }];
    // 呪文のメタモーフ（MM）は、マナゾーンに7枚ある状態で判定する
    bt.state.players.u.mana = Array.from({ length: mmMana }, (_, i) => ({ k: 'mm' + i, id: c.id, tapped: false, gears: [], under: [] }));
    const hints = enqueueEffects(c.id, t, 'u', c.type === '呪文' ? null : 'x');
    bt.state.players.u.battle = []; bt.state.players.u.mana = [];
    for (const it of bt.effQueue) {
      const k = it.line.orig || it.line.text;
      const plans = it.line.effects.map((e) => effectPlan(e, it.line.text, { k: null }));
      const prev = queued.get(k);
      queued.set(k, { partial: plans.some((p) => !p) || (prev && prev.partial) || /手動/.test(plans.map((p) => (p ? p.desc : '')).join()), schedOnly: it.line.effects.length === 1 && it.line.effects[0].type === 'schedule' });
    }
    for (const x of hints) hinted.add(x);
  }
  if (mmSpell) for (const k of queued.keys()) hinted.delete(k); // どちらかの場合に自動で処理されれば自動
  for (const l of lines) {
    const t = l.timing || (c.type === '呪文' ? 'spell' : null);
    let cat, note = '';
    const q = queued.get(l.text);
    if (q && q.schedOnly && hinted.has(l.text)) { cat = '一部自動'; note = 'ターンの終わりの予約は自動。その場の部分は手動'; }
    else if (q && !hinted.has(l.text)) cat = q.partial ? '一部自動' : '自動';
    else if (isAutoReplace(l.text) || BATTLE_RULE.test(l.text)) cat = '自動（盤面）';
    else if (t === 'turnEnd') {
      const me = { k: 'x', id: c.id, tapped: true, gears: [], under: [] };
      bt.state.players.u.battle = [me];
      bt.state.brokeThisTurn = { u: ['x'], v: ['y'] }; bt.state.attackersThisTurn = { u: 1, v: 1 };
      const body = l.text.replace(/^(?:SV|WS|MM|AC|TR)\s*[−\-ー]/, '');
      let it = endSpec(body, me, me, 'u');
      if (!it) { bt.state.active = 'v'; it = endSpec(body, me, me, 'u'); bt.state.active = 'u'; }
      bt.state.players.u.battle = [];
      cat = it && !it.manual ? '自動（ターンの終わり）' : '手動';
      if (cat === '手動') note = 'ターンの終わりの一覧に「手動」で表示';
    } else if (/^相手のクリーチャーが攻撃した時、そのターンの終わりに|^自分のシールドを相手のクリーチャーがブレイクした時、そのターンの終わりに/.test(l.text)) {
      cat = '自動（ターンの終わり）';
    } else if (t === 'myTurnStart' || t === 'oppTurnStart' || /ターンのはじめに(?:カードを)?(?:引|アンタップ)|^自分のターンに1枚目のカードを引く時/.test(l.text)) {
      const me = { k: 'x', id: c.id, tapped: false, gears: [], under: [] };
      bt.state.players[t === 'oppTurnStart' ? 'v' : 'u'].battle = [me];
      const ok = startItems().length > 0;
      bt.state.players.u.battle = []; bt.state.players.v.battle = [];
      cat = ok ? '自動（ターンのはじめ）' : B.rules.battleKills && /アンタップ(?:されない|しない|できない)/.test(l.text) ? '自動（盤面）' : '手動';
    } else if (!t || t === 'static') {
      cat = E.automation(l) === 'static' ? '常在' : '手動';
    } else if (hinted.has(l.text) || !AUTO.has(t)) cat = '手動';
    else cat = '手動';
    rows.push({ c, l, t, cat, note });
  }
}

// 常在の行は、盤面の計算（battle-state.js の rules）で本当に読み取れているかを確かめる：
// その行がある場合とない場合で、パワー・ブロッカー・攻撃の制限・コストなどの計算結果が変わるかを、いくつかの盤面で比べる
const allCards = require('../data/cards.json').cards.filter((c) => !c.reprintOf);
const CIVS = ['光', '水', '闇', '火', '自然'];
const creatures = allCards.filter((c) => c.type === 'クリーチャー' && /^[0-9]+$/.test(String(c.power)));
const BLOCKERS = [...CIVS.map((v) => creatures.find((c) => c.civ.length === 1 && c.civ[0] === v && c.text.length === 1 && /^ブロッカー/.test(c.text[0]))), creatures.filter((c) => c.text.some((t) => /^ブロッカー/.test(t))).sort((a, b) => +b.power - +a.power)[0], creatures.find((c) => c.type === '進化クリーチャー' && c.text.some((t) => /^ブロッカー/.test(t)))].filter(Boolean);
const pickAlly = (text, exclude) => {
  const races = [...new Set(creatures.flatMap((c) => c.races))].filter((r) => text.includes(r)).sort((a, b) => b.length - a.length);
  const civs = CIVS.filter((c) => text.includes(c));
  const pool = creatures.filter((c) => c.id !== exclude && !c.text.length);
  const out = [];
  for (const r of races.slice(0, 2)) { const x = creatures.find((c) => c.id !== exclude && c.races.includes(r) && c.text.length <= 1); if (x) out.push(x); }
  for (const v of civs.slice(0, 2)) { const x = pool.find((c) => c.civ.length === 1 && c.civ[0] === v); if (x) out.push(x); }
  const dragon = creatures.find((c) => c.races.some((r) => r.includes('ドラゴン')) && c.id !== exclude);
  out.push(pool[0], dragon);
  return out.filter(Boolean);
};
function rulesSig(c, text, variant) {
  const info = { ...c, text };
  const ally = variant.ally, enemy = variant.enemy;
  const infoOf = (id) => (id === c.id ? info : byId[id]);
  const mk = (x, k, tapped) => ({ k, id: x.id, tapped: !!tapped, gears: [], under: [], entered: 1 });
  const me = mk(c, 'me', variant.tapped), al = mk(ally, 'al', false), en = mk(enemy, 'en', true), en2 = mk(enemy, 'en2', false);
  const manaCiv = variant.manaCiv;
  const manaCard = allCards.find((x) => x.civ.length === 1 && x.civ[0] === manaCiv) || allCards[0];
  const P = (b, mana, sh) => ({ deck: [], hand: [mk(ally, 'h1'), mk(enemy, 'h2'), mk(ally, 'h3')], mana: Array.from({ length: mana }, (_, i) => mk(manaCard, 'm' + i + b.length, false)), battle: b, shield: Array.from({ length: sh }, (_, i) => mk(ally, 's' + i + b.length)), grave: [mk(ally, 'g1'), mk(c, 'g2')], reveal: [], name: '' });
  const s = { order: ['u', 'v'], players: { u: P(c.type === 'クロスギア' ? [{ ...al, gears: [me] }] : [me, al], variant.mana, variant.shield), v: P([en, en2], variant.mana, variant.shield) },
    active: variant.active, turn: 5, infoOf, nameOf: (id) => infoOf(id) && infoOf(id).name, forced: [], scheduled: [], playerFx: [], brokeThisTurn: { u: ['al'] }, attackersThisTurn: {} };
  const R0 = B.rules, sig = [];
  const cs = c.type === 'クロスギア' ? [s.players.u.battle[0], en] : [me, al, en];
  for (const x of cs) {
    const safe = (f) => { try { return f(); } catch (e) { return 'ERR'; } };
    sig.push(safe(() => [R0.power(s, x), R0.power(s, x, true), R0.power(s, x, false, en), R0.power(s, x, false, al), R0.blocker(s, x), R0.slayer(s, x), R0.cantAttack(s, x), R0.cantAttackPlayer(infoOf(x.id)), R0.cantAttackCreature(infoOf(x.id)),
      R0.unblockable(s, x), R0.unblockable(s, x, en), R0.breakers(s, x), R0.sick(s, { ...x, entered: 5 }), R0.mustAttack(s, x), R0.mustBlock(s, x), R0.winsAll(s, x),
      R0.cantBeAttacked(s, x, x === en ? me : en), R0.canAttackUntapped(s, x, x === en ? al : en2), R0.forcedTargets(s, x).length, R0.speedAttacker(infoOf(x.id)), R0.destroyReplace(s, x, true),
      ...[[9000, 1000], [1000, 9000]].flatMap(([p1, p2]) => [false, true].map((bl) => { const k = R0.battleKills(s, x, x === en ? me : en, p1, p2, bl); return [k.killA, k.killD]; }))]));
  }
  const samples = [info, ally, enemy, ...allCards.filter((y) => y.type === '呪文' || y.type === 'クロスギア').slice(0, 6), creatures.find((y) => y.races.some((r) => r.includes('ドラゴン')))];
  for (const x of cs) sig.push([R0.untargetable(s, x, 'v'), R0.untargetable(s, x, 'v', true), R0.untargetable(s, x, 'u')]);
  for (const x of samples) for (const u of ['u', 'v']) sig.push(['summon', 'cast', 'tt', 'look'].map((as) => { try { return R0.playLock(s, x, u, as); } catch (e) { return 'ERR'; } }).concat([R0.sTriggerLocked(s, x, u)]));
  for (const x of samples) sig.push([R0.costModifier(s, x), R0.sTriggerLocked(s, x), ...['u', 'v'].map((u) => { try { return R0.payCost(s, x, u, { onto: me }); } catch (e) { return 'ERR'; } })]);
  // ブロックできるか（このカードが攻撃する側・ブロックする側・ほかのクリーチャーどうし）
  const safe2 = (f) => { try { return f(); } catch (e) { return 'ERR'; } };
  const myB = { ...me, tapped: false };
  sig.push(safe2(() => [R0.canBlock(s, en2, myB, 'player'), R0.canBlock(s, en2, { ...al, tapped: false }, 'player')]));
  // 文明ごとのブロッカーと、パワーの大きいブロッカー
  for (const b of BLOCKERS) {
    const bk = mk(b, 'b' + b.id, false);
    s.players.v.battle.push(bk);
    sig.push(safe2(() => [R0.canBlock(s, me, bk, 'player'), R0.canBlock(s, me, bk, en), R0.canBlock(s, al, bk, 'player')]));
    s.players.v.battle.pop();
  }
  return JSON.stringify(sig);
}
const staticRecognized = (c, lineText) => {
  const without = c.text.filter((t) => t !== lineText);
  const enemies = [creatures.find((x) => x.races.some((r) => r.includes('ドラゴン'))), ...CIVS.map((v) => creatures.find((x) => x.civ.length === 1 && x.civ[0] === v && !x.text.length))].filter(Boolean);
  for (const ally of pickAlly(lineText, c.id)) for (const enemy of enemies) for (const manaCiv of CIVS.filter((v) => lineText.includes(v)).concat(['光']).slice(0, 2)) for (const [mana, shield] of [[7, 5], [3, 0]]) for (const active of ['u', 'v']) for (const tapped of [false, true]) {
    const v = { ally, enemy, manaCiv, mana, shield, active, tapped };
    if (rulesSig(c, c.text, v) !== rulesSig(c, without, v)) return true;
  }
  return false;
};
// 調査用の盤面では条件を満たせないが、tests/battle.test.js で読み取れていることを確かめた言い回し
const VERIFIED_BY_TESTS = [
  /パワーが[0-9]+以上の(?:時|とき)、「[WT]・ブレイカー」を得る/, /マナゾーンでタップされているカード1枚につき/, /自分の他のタップされ(?:ている|ていない|てない)クリーチャー1体につき/,
  /^バトルゾーンに自分のクリーチャーが他に[0-9]+体以上出ているなら/, /^バトルゾーンにある相手のクリーチャーの数が自分より多い時/, /「ブロッカー」を持つクリーチャーだけを攻撃できる/,
  /^このクリーチャーは、相手プレイヤーを攻撃できない/, /^バトルゾーンに他に自分のクリーチャーがなければ/, /^バトルゾーンに自分の.+?が他に[0-9]+体(?:もなければ|でもあれば)/,
  /^自分のシールドが[0-9]+枚もない時、このクリーチャーのパワーは/, /^このクリーチャーがタップされている(?:間|時)、/, /自分の墓地にあるクリーチャー1体につき/, /^バトルゾーンにある(?:自分の)?.+?はすべて、?「/,
  /クルー・ブレイカー/, /^このクリーチャーがバトルゾーンにある間、バトルゾーンにある自分の.+?をタップし、攻撃する代わりに次のTT能力/, /^これをクロスしたクリーチャーで攻撃するかわりに/,
  /^このクリーチャーがバトルゾーンにある間、進化クリーチャーはタップされた状態で/, /^自分のシールドが相手のシールドより多ければ、このクリーチャーは攻撃/,
  /^誰も、このクリーチャーがブレイクしたシールドの「S・トリガー」/, /^「スピードアタッカー」を持つクリーチャーは、バトルゾーンに出たターン/, /^相手は、自分自身の墓地にある自然または光の呪文と同じ名前の呪文/,
  /^ブロック中、このクリーチャーのパワーは/, /^このクリーチャーがバトルゾーンにある間、他のクリーチャーがバトルゾーンから墓地に置かれるとき、そのクリーチャーは墓地に置かれるかわりにバトルゾーンにとどまる/, /^このクリーチャーがバトルゾーンを離れる時、一番上のカードだけがバトルゾーンから離れる/, /^このクリーチャーが相手のシールドをブレイクする時、相手はそのシールドを手札に加えるかわりに見せる/, /^このクリーチャーがシールドをブレイクする時、相手はそのシールドを手札に加えるかわりに(?:自身の)?墓地に置く/, /^このクリーチャーの攻撃がブロックされた場合、バトルは行われない/, /^パワー5000以上の自分の他のクリーチャーが、相手プレイヤーを攻撃してブロックされなかった時、シールドをさらにもう1枚ブレイクする/, /^バトルゾーンにある自分の「.+?」を持つクリーチャーは、「/, /^バトルゾーンにあるクリーチャーはすべて、タップされていない多色クリーチャーを攻撃できる/,
  /^クロスギアをクロスしているクリーチャーすべてのパワーは/, /^このクリーチャーは、?タップされた状態でバトルゾーンに出る/, /^このクリーチャーはタップして出る/, /^相手クリーチャーはタップされた状態でバトルゾーンに出る/,
  /^闇のクリーチャーはタップして出る/, /^自分の「サイレントスキル」を持つクリーチャーは、タップしてバトルゾーンに置かれる/, /^相手はカードをマナゾーンに置く時、タップして置く/,
  /^このクリーチャーは、(?:光|水|闇|火|自然)のクリーチャーとのバトルに負けても、墓地には置かれない/, /^自分のマナゾーンにあるカードを、すべての文明のカードとして扱う/, /^バトルゾーンに進化クリーチャーが1体でもあれば、このクリーチャーのパワーは/, /^バトルゾーンにある、タップされている相手のクリーチャー(?:すべて)?のパワーは-/, /^自分のシールドが1枚もない時、自分のクリーチャーはすべて「/, /^自分のクロスギアをジェネレートまたはクロスする時/, /^自分のマナゾーンのカードがすべてタップされている時/,
  /^このカードがどのクリーチャーにもクロスされていない時、(?:クリーチャーは攻撃1回につき|自分のクリーチャーを召喚する時|バトルゾーンにあるクリーチャーはすべて「|パワー[0-9]+以下のクリーチャーは攻撃もブロックもできない)/, /^このクリーチャーにクロスギアをクロスする時、支払うコスト/, /^誰も、自分自身のマナゾーンの呪文カードをアンタップできない/,
  // 割り込み・置き換え（battle-state.js の destroyReplace・handToGrave・guardOptions・resolve・move。tests/battle.test.js の「置き換え：」「割り込み：」）
  /^自分のシールドが1枚ブレイクされる時、かわりにこのクリーチャーを破壊してもよい/, /^このクリーチャーがバトルゾーンにある間、自分のシールドが1枚ブレイクされるとき、かわりにこのクリーチャーを自分の墓地に置いてもよい/,
  /^自分のシールドがブレイクされる時、自分の手札を2枚捨ててもよい。そうした場合、そのシールドはブレイクされない/,
  /^このクリーチャーがバトルに負ける時、このクリーチャーを墓地に置くかわりに、そのバトルをしているクリーチャーを2体とも持ち主のマナゾーンに置く/,
  /^このクリーチャーが破壊される時、自分のマナゾーンに種族にドラゴンとあるクリーチャーが1体でもあれば/, /^このクリーチャーが破壊された時、バトルゾーンに《.+?》が他に1体でもあれば、このクリーチャーを墓地に置くかわりに自分の手札に戻す/,
  /^自分の「サイレントスキル」を持つクリーチャーが破壊される時、墓地に置くかわりに自分の手札に戻す/, /^自分のクリーチャーが破壊される時、バトルゾーンに5文明すべてのカードが揃っていれば/,
  /^このクリーチャーが破壊される時、ファイアー・バード1体とアース・ドラゴン1体を自分のマナゾーンから自分の墓地に置いてもよい/,
  /^(?:相手のターンに、このクリーチャーが自分の手札から自分の墓地に置かれるとき|相手のターン中、このクリーチャーが自分の手札から捨てられる時)、墓地に置くかわりにバトルゾーンに/,
  /^このクリーチャーがバトルゾーンにある間、相手によって自分のマナゾーンのカードが自分の墓地に置かれるとき/,
  // ブロックや攻撃の条件（battle-state.js の oppActedBlocker・setLure・block の untapAfter。tests/battle.test.js の「ブロッカーを得る」「可能であればブロックする」「粛清者アイザク」）
  /^相手がクリーチャーを召喚するか呪文を唱えた場合、そのターンが終わるまで、このクリーチャーは「ブロッカー」を得る/,
  /^このクリーチャーがブロックする時、バトルゾーンにある自分のクリーチャーを1体選んでもよい。このクリーチャーのバトルの後、選んだクリーチャーをアンタップする/,
  // ブロックされた時のブレイク・ルベルス（battle-state.js の blockedBreak・breakShields。tests/battle.test.js の「ブロックされた時のブレイク」「宣凶師ルベルス」）
  /^このクリーチャーがブロックされるとき、相手のシールドが1枚でもあれば、そのうちの1枚をブレイクする/, /^このクリーチャーが相手プレイヤーを攻撃してブロックされたとき、相手のシールドが1枚でもあれば/,
  /^自分のクリーチャーがブレイクしたシールドを、相手は見せる/,
  /^TR\s*[−\-ー]\s*このクリーチャーが相手プレイヤーを攻撃してブロックされたとき、相手のシールドが1枚でもあれば/,
  // 進化・クロスギア・個別の効果（battle-state.js。tests/battle.test.js の「シャムシャム・カブキリ」「式神シャーマン」「ルナ・エクリプス」「ポイズン・ティアラ」「日輪の守護者ソル・ガーラ」）
  /^他のクリーチャーが進化した時、このクリーチャーを破壊する/, /^このクリーチャーにクロスギアをクロスする時、自分の山札の上から1枚目を、タップして自分のマナゾーンに置く/,
  /^自分の他のクリーチャーをバトルゾーンに出す時、このクリーチャーを自分の手札に戻す/, /^攻撃を受けたとき、このクリーチャーはこのターンが終わるまで「スレイヤー」を得る/,
  /^誰かが呪文を唱えた時、そのターンが終わるまで、このクリーチャーのパワーは\+3000される/,
  // 超神龍バイラス・ゲイル（S・トリガーの処理で手札へ）。単体テストはない
  /^このクリーチャーがバトルゾーンにある間、S・トリガーを使って自分の呪文を唱えたとき、その呪文を墓地に置くかわりに自分の手札に戻す/,
  // 進化元の種族は、もともと確かめていない（どのクリーチャーの上にも進化できる）ので、何もしなくてよい
  /^(?:MM\s*[−\-ー]\s*)?(?:好きな|どんな)種族の進化クリーチャーを、このクリーチャーの上に置いてもよい/,
  // シールドを選ぶ人（battle-state.js の defenderPicks・defPick、アクア・マスター。tests/battle.test.js の「キュロロ」「メロッペ」「アクア・マスター」）
  /^自分のシールドを相手が選ぶ時、相手が選ぶかわりに自分が選ぶ/, /^相手のシールドを自分が選ぶ時、自分が選ぶかわりに相手自身が選ぶ/,
  /^このクリーチャーがバトルゾーンにある間、自分のシールドが相手のクリーチャーにブレイクされるとき、ブレイクされるシールドを裏向きのまま自分で選ぶ/,
  /^このクリーチャーが相手プレイヤーを攻撃してブロックされなかった時、相手のシールドをひとつ選び、表向きにする/,
  // 予言者ポラリス（攻撃されている間のパワー）。単体テストはない
  /^自分のクリーチャーが攻撃された時、そのクリーチャーのパワーは\+2000される/,
  // TTの使い方を変える（battle-state.js の grantedTT。tests/battle.test.js の「TT：」）
  /^バトルゾーンにある自分の.+?をタップし、攻撃する代わりに次のTT能力を使ってもよい/, /^このクリーチャーで攻撃する代わりに、タップしてバトルゾーンにあるクリーチャー1体のTT能力を使ってもよい/,
  // 残っていた個別の効果（battle-state.js。tests/battle.test.js の「デジロン」「リーン・セウス」「電磁無頼アカシック・サード」「シータ・トゥレイト」）
  /^このクリーチャーがブロックした時、進化クリーチャーではない、「ブロッカー」を持つクリーチャーを1体、自分の手札からバトルゾーンにタップして置いてもよい/,
  /^セイバー\s*[:：]\s*クロスギア/, /^このクリーチャーがバトルする時、自分の山札の上から、クリーチャーが出るまでカードを表向きにする/, /^自分のクリーチャーはすべて、種族にサバイバーを追加する/,
  // ポコルル（S・トリガーの処理でアンタップ）・聖騎士ウラヌス（画面側で相手のクロスギアを選ぶ時に除く）・ギガブランド（ターンの終わりの一覧）。単体テストはない
  /^このクリーチャーがシールドをブレイクし、相手が「S・トリガー」を使った場合、このクリーチャーをアンタップしてもよい/,
  /^相手がバトルゾーンにあるクロスギアを1枚選ぶ時、このクリーチャーにクロスしてあるクロスギアを選ぶことはできない/,
  /^相手プレイヤーは、カードを2枚以上引いたターンの終わりに、自分自身の手札をすべて捨てる/,
  // ボルベルグ・クロス・ドラゴン：画面側で、このクリーチャーへのクロスはコストを支払わない
  /^自分のクロスギアを、コストを支払わずにこのクリーチャーにクロスしてもよい/,
  // 画面側で処理（攻撃する時のコスト・ターンのはじめの選択）。単体テストはない
  /^バトルゾーンにある、自分の他のクリーチャー1体を自分の墓地に置かなければ、このクリーチャーは攻撃することができない/, /^攻撃のたびに手札を1枚捨てなければ、このクリーチャーは攻撃することができない/,
  /^相手のターンのはじめに、相手はバトルゾーンにある自分自身の攻撃できるクリーチャーを1体選ぶ/,
  // 円舞の使徒ラストル：画面側（相手に手札を捨てさせられる時の選択画面）で処理。単体テストはない
  /^相手のターン中、自分の手札を捨てる時、その手札のかわりにこのクリーチャーを破壊すれば1枚も捨てなくてよい/,
];
// 前置き（WS・MM・AC・TR）つきの常在の能力は、前置きの判定（テスト済み）と、前置きのない同じ言い回しの読み取りの組み合わせ
const PREFIXED = /^(?:WS|MM|AC|TR)\s*[−\-ー―]/;
for (const r of rows) {
  if (r.cat === '常在' && VERIFIED_BY_TESTS.some((re) => re.test(r.l.text.replace(/^(?:SV|WS|MM|AC|TR)\s*[−\-ー]/, '')))) continue;
  if (r.cat === '常在' && PREFIXED.test(r.l.text) && staticRecognized({ ...r.c, text: r.c.text.map((t) => (t === r.l.text ? t.replace(PREFIXED, '') : t)) }, r.l.text.replace(PREFIXED, ''))) continue;
  if (r.cat === '手動' && r.t !== 'tapAbility' && VERIFIED_BY_TESTS.some((re) => re.test(r.l.text))) { r.cat = '常在'; continue; }
  if (r.cat === '常在' && !staticRecognized(r.c, r.l.text)) { r.cat = '手動'; r.note = '常在の能力だが、盤面の計算では読み取れていない'; }
  // 手動と判定した行でも、盤面の計算（バトルの結果・強制ブロック・相手で変わるパワーなど）に入っていれば盤面で自動
  else if (r.cat === '手動' && staticRecognized(r.c, r.l.text)) { r.cat = '自動（盤面）'; r.note = ''; }
}
// 出来事に反応する能力（相手が呪文を唱えた時・カードを引いた時・手札を捨てた時 など）：出来事が起きた時に、行ごとの処理で自動
// バトルに勝った時・バトルゾーンを離れた時も、出来事が起きた時に行ごとの処理で自動
for (const r of rows) if (r.cat === '手動' && (!r.t || !AUTO.has(r.t)) && specialOf(r.l.text)) { r.cat = '自動'; r.note = ''; }
for (const r of rows) if (r.cat === '手動' && /^相手は呪文を唱えた時、自分自身の手札を1枚選んで捨て、自分自身のマナゾーンからカードを1枚選んで持ち主の墓地に置く/.test(r.l.text)) { r.cat = '自動'; r.note = ''; } // デス・タギア：唱えた側の画面で処理
// G・ゼロ：条件を読み取れれば、条件を満たした時に手札のメニューに「G・ゼロで召喚する」を出す
for (const r of rows) if (r.cat === '手動' && /^G・ゼロ/.test(r.l.text) && B.rules.gZero(bt.state, r.c, 'u') !== null) { r.cat = '自動（盤面）'; r.note = ''; }
// 盤面側で未対応と分かっているもの
const STATIC_MANUAL = [
  [/ターンのはじめにカードを引く時以外に、相手がカードを引いた時/, '天恵の精霊アステリア：相手がドローした時に同じ枚数引く'],
];
for (const r of rows) if (r.cat === '常在') for (const [re, n] of STATIC_MANUAL) if (re.test(r.l.text)) { r.cat = '手動'; r.note = n; }

// ---- 出力 ----
const count = (list, key) => { const m = {}; for (const r of list) { const k = key(r); m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
const ORDER = ['自動', '自動（盤面）', '自動（ターンの終わり）', '自動（ターンのはじめ）', '常在', '一部自動', '手動'];
const md = ['# 効果の自動処理の実装状況', '', '`node tools/automation-audit.js` で作り直せる。画面（src/app.js）と同じ判定で、能力1行ずつ調べた結果。', '',
  '対象の数や条件の成否は「満たしている」とみなして判定している（実際の対戦では、条件を満たさなければ「効果なし」、対象を選ぶ必要があれば選択画面になる）。', ''];
const total = rows.length;
md.push('## 要約', '', `能力の行：${total}（${cards.length}種のうち能力のあるカード ${new Set(rows.map((r) => r.c.id)).size}種）`, '', '| 区分 | 行数 | 割合 | 意味 |', '|---|---:|---:|---|');
const MEAN = {
  '自動': '誘発した時に自動処理（対象を選ぶものは選択画面、選ぶもののないものは即時）',
  '自動（盤面）': '盤面の処理そのものに組み込み（破壊の置き換え・アンタップを止める効果など）',
  '自動（ターンの終わり）': 'ターン終了時の一覧で自動処理',
  '自動（ターンのはじめ）': 'ターンのはじめの一覧で処理',
  '常在': 'パワー・ブロッカー・攻撃制限・コストなどの計算に反映（キーワード能力を除く）',
  '一部自動': '一部の手順だけ自動。残りは案内を見て手動',
  '手動': '案内に表示するだけ（自分で操作する）',
};
const cc = Object.fromEntries(count(rows, (r) => r.cat));
for (const k of ORDER) md.push(`| ${k} | ${cc[k] || 0} | ${((cc[k] || 0) / total * 100).toFixed(1)}% | ${MEAN[k]} |`);
const byCard = {};
for (const r of rows) (byCard[r.c.id] ||= []).push(r.cat);
const cardAll = Object.values(byCard);
const fullAuto = cardAll.filter((cs) => cs.every((x) => x !== '手動' && x !== '一部自動')).length;
md.push('', `カード単位：すべての能力が自動か常在のカード ${fullAuto}種 / ${cardAll.length}種（${(fullAuto / cardAll.length * 100).toFixed(1)}%）`, '');
const list = (cat, title) => {
  const rs = rows.filter((r) => r.cat === cat);
  md.push(`## ${title}（${rs.length}行）`, '');
  for (const [t, n] of count(rs, (r) => E.TIMING_LABEL[r.t] || (r.t ? r.t : 'タイミングなし（常在など）'))) {
    md.push(`### ${t}（${n}）`, '');
    for (const r of rs.filter((x) => (E.TIMING_LABEL[x.t] || (x.t ? x.t : 'タイミングなし（常在など）')) === t)) md.push(`- **${r.c.name}**：${r.l.text}${r.note ? `（${r.note}）` : ''}`);
    md.push('');
  }
};
list('一部自動', '一部だけ自動');
list('手動', '手動のまま');
fs.writeFileSync(path.join(__dirname, '../docs/automation-status.md'), md.join('\n'));
console.log(md.slice(0, 20).join('\n'));
if (process.argv.includes('--static')) {
  const st = rows.filter((r) => r.cat === '常在');
  const g = count(st, (r) => r.l.text.replace(/^(?:SV|WS|MM|AC|TR)\s*[−\-ー]/, '').replace(/[0-9]+/g, 'N').replace(/（.*$/, '').slice(0, 26));
  for (const [k, n] of g) console.log(n, k);
}
if (process.argv.includes('--unrec')) {
  const st = rows.filter((r) => r.note === '常在の能力だが、盤面の計算では読み取れていない');
  const g = count(st, (r) => r.l.text.replace(/^(?:SV|WS|MM|AC|TR)\s*[−\-ー]/, '').replace(/[0-9]+/g, 'N').replace(/（.*$/, '').slice(0, 34));
  for (const [k, n] of g) console.log(n, k, '／例：' + st.find((r) => r.l.text.replace(/^(?:SV|WS|MM|AC|TR)\s*[−\-ー]/, '').replace(/[0-9]+/g, 'N').replace(/（.*$/, '').slice(0, 34) === k).c.name);
}
// 手動のまま残っている行を、理由ごとにまとめる
const THEMES = [
  ['G・ゼロ（コストを支払わずに召喚）', /G・ゼロ/],
  ['セイバー（他のクリーチャーの身代わりに破壊）', /セイバー/],
  ['ステルス（相手のマナに特定の文明があるとブロックされない）', /ステルス/],
  ['シンパシー（コスト軽減）', /シンパシー/],
  ['クルー・ブレイカー', /クルー・ブレイカー/],
  ['コストの増減（召喚・呪文・クロスギア）', /コスト(?:を|は|が)?[0-9０-９]*(?:少な|多く|\+)|支払うコスト|召喚コスト/],
  ['呪文・召喚・山札などの禁止', /唱えられない|唱えることはでき|召喚(?:できない|することはでき)|見ることはでき|使うことはでき|召喚できる|置けない|TT能力を使う/],
  ['選ばれない・選び方の制限', /選ぶ時|選べない|選ぶとき/],
  ['S・トリガーにかかわる効果', /S・トリガー/],
  ['クロスギア特有（クロスされていない時・TTの代わり・ジェネレート）', /クロスされていない|クロスしたクリーチャーで攻撃するかわり|ジェネレート|クロスする時|クロスギアを/],
  ['条件つきのパワー・能力（パワーがN以上の時・タップ中・枚数・数による）', /パワーがN以上|パワーが[0-9]+以上|タップされている(?:時|間)|につき|N体|[0-9]+体(?:以上|でも|もなけ)|もなければ|もない時|より多|すべて(?:光|水|闇|火|自然)の|がなければ|があれば|でもあれば/],
  ['特定の相手への攻撃・ブロック制限', /攻撃またはブロック|にブロックされない|から攻撃|に攻撃されない|クリーチャーは攻撃できない|このクリーチャーを攻撃できない|だけを攻撃|ブロックされず/],
  ['相手が選ぶ・プレイヤー全員が行う', /相手は|各プレイヤー|すべてのプレイヤー|そのプレイヤー|プレイヤーをひとり/],
  ['山札・シールド・手札を操作する複雑な効果', /山札を見|シールドを|手札を|山札の上|山札に/],
  ['破壊・バトル・ブロックに割り込む効果', /破壊される時|破壊された時|バトル(?!ゾーン)|ブロック/],
  ['ほかのクリーチャーが出た時・捨てられた時など、まだ誘発させていないタイミング', /他のクリーチャーが|捨てられ|離れる|進化した/],
];
const manual = rows.filter((r) => r.cat === '手動');
const themed = new Map(THEMES.map(([n]) => [n, []]));
const other = [];
for (const r of manual) { const t = THEMES.find(([, re]) => re.test(r.l.text)); if (t) themed.get(t[0]).push(r); else other.push(r); }
const out = fs.readFileSync(path.join(__dirname, '../docs/automation-status.md'), 'utf8').split('\n');
const at = out.findIndex((l) => l.startsWith('## 一部だけ自動'));
const sec = ['## 手動のまま残っている行の内訳（理由別）', '', '| 理由 | 行数 | 例 |', '|---|---:|---|'];
for (const [n, rs] of themed) if (rs.length) sec.push(`| ${n} | ${rs.length} | ${[...new Set(rs.map((r) => r.c.name))].slice(0, 4).join('、')} |`);
sec.push(`| そのほか（個別の効果） | ${other.length} | ${[...new Set(other.map((r) => r.c.name))].slice(0, 4).join('、')} |`, '');
out.splice(at, 0, ...sec);
fs.writeFileSync(path.join(__dirname, '../docs/automation-status.md'), out.join('\n'));
if (process.argv.includes('--themes')) console.log(sec.join('\n'));
if (process.argv.includes('--why')) {
  const AUTO_T = new Set(['spell', 'enter', 'attack', 'destroyed', 'block', 'blocked', 'unblocked', 'tapAbility', 'onShieldBreak', 'attacked', 'silentSkill', 'raceAttack', 'raceBlock', 'raceDestroyed', 'raceUnblocked', 'oppAttack']);
  const tr = rows.filter((r) => r.cat === '手動' && AUTO_T.has(r.t));
  const miss = {}, flags = { conditional: 0, optional: 0, noEffects: 0 };
  for (const r of tr) {
    const l = r.l;
    if (!l.effects.length) flags.noEffects++;
    if (l.conditional) flags.conditional++;
    for (const e of l.effects) if (!effectPlan(e, l.text, { k: null })) (miss[e.type] ||= []).push(r.c.name);
  }
  console.log('誘発で手動の行', tr.length, JSON.stringify(flags));
  for (const [k, v] of Object.entries(miss).sort((a, b) => b[1].length - a[1].length)) console.log(v.length, k, [...new Set(v)].slice(0, 6).join('、'));
}
if (process.argv.includes('--type')) {
  const ty = process.argv[process.argv.indexOf('--type') + 1];
  for (const r of rows.filter((r) => r.cat === '手動' && r.l.effects.some((e) => e.type === ty))) console.log(r.c.name, '〔' + r.t + (r.l.conditional ? '・条件' : '') + '〕', r.l.text.slice(0, 120));
}
if (process.argv.includes('--trig')) {
  const AUTO_T = new Set(['spell', 'enter', 'attack', 'destroyed', 'block', 'blocked', 'unblocked', 'tapAbility', 'onShieldBreak', 'attacked', 'silentSkill', 'raceAttack', 'raceBlock', 'raceDestroyed', 'raceUnblocked', 'oppAttack']);
  for (const r of rows.filter((r) => r.cat === '手動' && AUTO_T.has(r.t))) console.log(r.c.name, '〔' + r.t + (r.l.conditional ? '・条件' : '') + '〕', r.l.effects.map((e) => e.type).join(',') + '｜' + r.l.text.slice(0, 90));
}

// ---- 読み落としの疑い：「自動」になっていても、文のとおりに処理しているかを言い回しから確かめる ----
// 使った人以外が主語（相手は・各プレイヤーは）なのに一般の手順で処理している行／対象の条件（パワー以上・コスト）を読んでいない行／
// 「自分の○○が攻撃する時」など種族をきっかけにする言い回しなのに、種族の誘発になっていない行。
// 確かめて正しく処理していると分かった行は REVIEWED_OK に理由と一緒に書く。--check で、疑いが残っていれば失敗にする
const REVIEWED_OK = [
  [/^このクリーチャーがバトルゾーンに出たとき、各プレイヤーはバトルゾーンにあるパワー3000以下のクリーチャーすべてを、それぞれの墓地に置く/, '持ち主を問わずすべて（妖姫シルフィ）'],
  [/^相手は、バトルゾーンにある自分自身のパワー3000以下のクリーチャーすべてを、持ち主の墓地に置く/, '相手のものをすべて（灼熱波）'],
  [/^各プレイヤーは、自身のマナゾーンにあるカードをすべて手札に戻す/, '持ち主を問わずすべて（神々の逆流）'],
  [/各プレイヤーは自身の手札をすべて、それぞれの墓地に置く/, '各プレイヤーの手札をすべて（闇侯爵ハウクス）'],
  [/^他のクリーチャーがバトルゾーンに出た時、そのクリーチャーの持ち主は/, '出たクリーチャーの持ち主に選んでもらう（死皇帝ベルセバ）'],
  [/相手は次の自分自身のターンのはじめに、そのクリーチャーをアンタップできない/, '専用の処理（驚愕の化身）'],
  [/^次の自分のターンのはじめまで、相手は自身の手札をマナゾーンに置けない/, 'プレイヤーにかかる効果（リアリティ・ヴォイド）'],
  // 2回目の見直しで確かめたもの（数・「その後」の言い回しが手順の説明に出ないが、一覧から手で選ぶ形で文のとおり）
  [/山札を見る。その中から|山札から[^。]*?を1枚さがして/, '山札の一覧から手で選んで移し、そのあとシャッフル'],
  [/相手の手札を見(?:て|る。)(?:、)?(?:その中から)?[0-9]*枚?/, '相手の手札の一覧から手で選んで捨てさせる'],
  [/シールドを(?:[0-9]+(?:枚|つ)(?:まで)?)?(?:選んで)?見/, 'シールドを押して「見る」で見て、元に戻す'],
  [/(?:見る|見て)。その後、(?:それ|これ|そのシールド)を(?:好きな順(?:序|番)で)?元(?:の場所)?に戻す|上から[0-9]+枚見る。その後、これを好きな順番で元に戻す/, '見て元に戻すだけ（盤面は変わらない）'],
  [/種族を1つ選ぶ/, '種族を選ぶ処理にまとめている（ポキラ・光器ペトローバ）'],
  [/^このクリーチャーが破壊される時、墓地に置くかわりに自分の山札に戻す。その後、山札をシャッフルする/, '置き換えは盤面で処理（光器リュドミーラ）'],
  [/^相手のクリーチャーが攻撃した時、そのターンの終わりにこのクリーチャーをアンタップする/, 'ターンの終わりの一覧で処理（光器ドミニカ）'],
];
{
  const AUTO_M = new Set([...AUTO, 'raceAttack', 'raceBlock', 'raceDestroyed', 'raceUnblocked', 'oppAttack']);
  const SELF_T = new Set(['attack', 'block', 'blocked', 'unblocked', 'destroyed', 'enter', 'attacked']);
  const sus = [], seenM = new Set();
  for (const c of cards) for (const t of c.text) {
    if (seenM.has(t)) continue; seenM.add(t);
    const l = E.classifyLine(t, c); if (l.kind !== 'ability') continue;
    const tim = l.timing || (c.type === '呪文' ? 'spell' : null), why = [];
    if (/自分の(?!クリーチャー|他のクリーチャー|ターン|手札|山札|マナ|シールド|墓地)[^、。]+?(?:を|が)(?:バトルゾーンに出|攻撃する|ブロックした|破壊された)(?:時|とき)/.test(t) && !['otherEnter', 'raceAttack', 'raceBlock', 'raceDestroyed', 'raceUnblocked'].includes(tim)) why.push('種族をきっかけにする言い回しだが、種族の誘発になっていない');
    if (AUTO_M.has(tim) && !specialOf(t) && !parseAsk(t) && !parseReveal(t) && !VERIFIED_BY_TESTS.some((r) => r.test(t)) && !REVIEWED_OK.some(([r]) => r.test(t))) {
      if (/(各プレイヤー|すべてのプレイヤー|相手は|持ち主は)/.test(t) && !/相手はそれ(?:ら)?を|相手は(?:自身|自分自身)の手札をすべて捨てる|手札からカードを1枚見ないで選び、相手はそれを|相手は(?:その|この)(?:クリーチャー|シールド)/.test(t)) why.push('使った人以外が主語');
      // 2回目の見直しで足した調べ方：主語・「〜につき」・数・「まで」・「その後」の後半が、作られる手順に出ているか
      const body = t.replace(/^(?:TT|SS|WS|MM|SV|AC|TR)\s*[−\-ー]\s*/, '');
      if (SELF_T.has(tim) && /^(?:相手のターン中に)?(?:自分|相手)の(?!ターン)[^、。]+?が|^他のクリーチャーが|^クロスギアを/.test(body)) why.push('主語がこのカードではない誘発');
      const sc = l.conditional ? splitCond(t) : null, pb = sc ? sc.body : t;
      const plain = pb.replace(/^(?:TT|SS|WS|MM|SV|AC|TR)\s*[−\-ー]\s*/, '').replace(/[（(][^）)]*[）)]/g, '');
      const descs = (sc ? E.classifyLine(sc.body, c).effects : l.effects).map((e) => { try { const p = effectPlan(e, pb, { k: null }); return p ? p.desc : null; } catch (x) { return null; } }).filter(Boolean);
      if (/につき/.test(plain) && !parseBuff(t)) why.push('「〜につき」の数え方');
      if (descs.length) {
        const dn = descs.join(' ').match(/[0-9]+/g) || [];
        const n0 = [...plain.matchAll(/([0-9]+)(?:体|枚|つ)/g)].map((m) => m[1]).find((n) => !dn.includes(n));
        if (n0) why.push(`数${n0}が手順にない`);
        if (/まで/.test(plain.replace(/このターン[^、。]*まで|はじめまで|終わりまで/g, '')) && !descs.some((d) => /まで/.test(d))) why.push('「まで」が手順にない');
        if (/その後、/.test(plain) && descs.length < 2 && !parseBuff(t)) why.push('「その後」の後半');
      }
      const tg = parseTarget(t);
      if (/パワー[0-9]+以上の(?:クリーチャー|カード)を/.test(t) && !tg.minPower) why.push('パワー以上の条件');
      if (/コスト[0-9]+以(?:上|下)の(?:クリーチャー|カード|呪文)を/.test(t) && !tg.maxCost && !tg.minCost) why.push('コストの条件');
    }
    if (why.length) sus.push({ c, t, why });
  }
  const doc = fs.readFileSync(path.join(__dirname, '../docs/automation-status.md'), 'utf8').split('\n');
  const sec2 = ['## 読み落としの疑い', '', `言い回しから、文のとおりに処理していない疑いのある行：**${sus.length}行**（確かめて問題なかった行は tools/automation-audit.js の REVIEWED_OK）`, ''];
  for (const x of sus) sec2.push(`- ${x.c.name}（${x.why.join('・')}）：${x.t}`);
  sec2.push('');
  const at2 = doc.findIndex((l) => l.startsWith('## 手動のまま残っている行の内訳'));
  doc.splice(at2 < 0 ? doc.length : at2, 0, ...sec2);
  fs.writeFileSync(path.join(__dirname, '../docs/automation-status.md'), doc.join('\n'));
  if (process.argv.includes('--check') && sus.length) { console.error(sec2.join('\n')); process.exit(1); }
}
