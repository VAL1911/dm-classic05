// 画面側の効果処理（src/app.js）の確認。tests/helpers/app-effects.js で効果処理の部分だけを読み込む
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./helpers/app-effects.js');

test('山札から探す効果：任意なのは手札に加える部分だけ（行全体に「使う／使わない」を聞かない）。ラグナは呪文1枚だけ', async () => {
  const A = load();
  const searchSpec = A.get('searchSpec'), optionalInsideSearch = A.get('optionalInsideSearch'), effectPlan = A.get('effectPlan');
  const want = { 真理の伝道師レイーラ: '呪文', ディメンジョン・ゲート: 'クリーチャー', 鳴動するギガ・ホーン: 'クリーチャー', ロジック・キューブ: '呪文', キング・ボニータス: '水のカード', 護りの角フィオナ: '自然のクリーチャー', シザーズ・ビートル: 'ジャイアント・インセクト', 閃光の伝道師ラグナ: '呪文' };
  for (const [nm, what] of Object.entries(want)) {
    const c = A.byName(nm), line = globalThis.DMEffects.classifyCard(c).lines.find((l) => l.kind === 'ability' && l.effects.some((e) => e.type === 'search'));
    assert.ok(line.optional, nm + '：文としては任意');
    assert.ok(optionalInsideSearch(line), nm + '：任意は探す部分だけ（行全体には聞かない）');
    const sp = searchSpec(line.text);
    assert.strictEqual(sp.what, what, nm);
    assert.ok(sp.may && sp.show && sp.dest[0] === 'hand', nm + '：0枚も選べ、選んだら相手に見せて手札へ');
    assert.deepStrictEqual(line.effects.map((e) => e.type), ['search', 'shuffle'], nm + '：その後シャッフルする');
  }
  // ラグナ：山札の呪文だけが候補になり、0枚も選べる
  const rg = A.byName('閃光の伝道師ラグナ'), deck = ['ホーリー・スパーク', 'アクア・スナイパー', 'ソーラー・レイ'].map((n, i) => ({ k: 'd' + i, id: A.byName(n).id }));
  A.bt.state.players.u.deck = deck;
  let got = null;
  A.set('askPick', async (title, cs, min, max) => { got = { names: cs.map((c) => A.byId[c.id].name), min, max }; return []; });
  const plan = effectPlan({ type: 'search' }, rg.text[0], { k: null });
  assert.ok(/呪文を1枚まで/.test(plan.desc), plan.desc);
  assert.strictEqual(await plan.run(), 'none', '0枚なら何もしないで次（シャッフル）へ');
  assert.deepStrictEqual(got, { names: ['ホーリー・スパーク', 'ソーラー・レイ'], min: 0, max: 1 });
  // 神秘の宝箱：「自然以外のカード」は自然のカードを候補にしない
  A.bt.state.players.u.deck = ['ホーリー・スパーク', 'からみカズラ'].map((n, i) => ({ k: 'e' + i, id: A.byName(n).id }));
  await effectPlan({ type: 'search' }, A.byName('神秘の宝箱').text[0], { k: null }).run();
  assert.deepStrictEqual(got.names, ['ホーリー・スパーク']);
  // 必ず選ぶ効果（クリスタル・メモリー）は行全体も任意ではない
  const cm = globalThis.DMEffects.classifyCard(A.byName('クリスタル・メモリー')).lines.find((l) => l.kind === 'ability');
  assert.ok(!cm.optional && !optionalInsideSearch(cm));
});

test('効果レビュー段階2：悪魔神バロムは闇のクリーチャーを破壊しない・グローリー・スノーは相手のマナが多い時だけ', () => {
  const A = load();
  const mk = (n, i) => ({ k: 'b' + n + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  const st = A.bt.state;
  st.players.u.battle = [mk('悪魔神バロム', 0), mk('青銅の鎧', 1)];
  st.players.v.battle = [mk('暗黒の騎士ザガーン', 2), mk('ボルシャック・ドラゴン', 3)];
  const text = A.byName('悪魔神バロム').text.find((t) => /闇ではない/.test(t));
  const cs = A.get('candidates')(globalThis.DMParse.parseTarget(text), ['battle'], 'b悪魔神バロム0');
  assert.deepStrictEqual(cs.map((c) => A.byId[c.id].name).sort(), ['ボルシャック・ドラゴン', '青銅の鎧'].sort(), '闇のバロム自身とザガーンは残る');
  // グローリー・スノー：相手のマナが自分より多くなければ「効果なし」の案内になり、処理待ちに入らない
  const gs = A.byName('グローリー・スノー');
  const run = (mine, theirs) => {
    st.players.u.mana = Array.from({ length: mine }, (_, i) => mk('青銅の鎧', 'm' + i));
    st.players.v.mana = Array.from({ length: theirs }, (_, i) => mk('青銅の鎧', 'n' + i));
    A.bt.effQueue = [];
    const rest = A.get('enqueueEffects')(gs.id, 'spell', 'u', null);
    return { queued: A.bt.effQueue.length, rest };
  };
  assert.strictEqual(run(3, 2).queued, 0, '自分3枚・相手2枚では置かない');
  assert.ok(/条件「相手のマナゾーンのカードが自分のより多ければ」を満たしていない/.test(run(3, 2).rest.join()), '満たしていないと案内する');
  assert.strictEqual(run(2, 2).queued, 0, '同じ枚数でも置かない');
  assert.strictEqual(run(2, 3).queued, 1, '相手のほうが多ければ処理する');
});

test('効果レビュー段階3：ライト・ブーメラン・エメラル・盤面の処理に任せる能力', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  const moves = [];
  A.set('mv', (k, to) => { moves.push([k, to]); const p = st.players.u; for (const z of ['grave', 'mana', 'hand', 'shield']) { const i = p[z].findIndex((x) => x.k === k); if (i >= 0) { const [x] = p[z].splice(i, 1); p[to].push(x); break; } } });
  A.set('sleep', async () => {});
  // ライト・ブーメラン：唱えた呪文（墓地）をマナへ。その後、マナから1枚手札へ（手札のカードはマナに置かない）
  const lb = A.byName('ライト・ブーメラン');
  st.players.u.grave = [mk('ライト・ブーメラン', 'lb')]; st.players.u.mana = [mk('青銅の鎧', 'm1')]; st.players.u.hand = [mk('アクア・ガード', 'h1')];
  let picked = null;
  A.set('askPick', async (title, cs) => { picked = cs.map((c) => c.k); return ['clb']; });
  const plan = A.get('specialPlan')(lb.text[1], { k: 'clb' });
  assert.ok(plan, '専用の処理がある');
  await plan.run();
  assert.deepStrictEqual(moves[0], ['clb', 'mana'], 'この呪文自身をマナゾーンへ');
  assert.deepStrictEqual(picked.sort(), ['clb', 'cm1'].sort(), 'いま置いた呪文も選べる');
  assert.deepStrictEqual(st.players.u.hand.map((x) => x.k).sort(), ['ch1', 'clb'].sort(), '手札のカードはマナに置かれない');
  // エメラル：手札をシールドにしたら、シールドを必ず1枚手札へ（クリーチャーではない）
  moves.length = 0;
  st.players.u.hand = [mk('アクア・ガード', 'h2')]; st.players.u.shield = [mk('青銅の鎧', 's1')];
  const picks = [];
  A.set('askPick', async (title, cs, min, max) => { picks.push({ zones: [...new Set(cs.map((c) => c.zone))], min, max }); return [cs[0].k]; });
  await A.get('specialPlan')(A.byName('エメラル').text[0], { k: 'cem' }).run();
  assert.deepStrictEqual(picks, [{ zones: ['hand'], min: 0, max: 1 }, { zones: ['shield'], min: 1, max: 1 }], '手札は0枚も選べ、シールドは必ず1枚');
  // 盤面の処理に任せる能力は、効果の処理待ちに入れない
  for (const [nm, timing] of [['ねじれる者ボーン・スライム', 'attack'], ['竜巻草', 'block'], ['風撃の求道者ラ・バイル', 'block'], ['大昆虫ギガマンティス', 'destroyed']]) {
    A.bt.effQueue = [];
    const c = A.byName(nm);
    st.players.u.battle = [mk(nm, 'x')];
    const rest = A.get('enqueueEffects')(c.id, timing, 'u', 'cx');
    assert.strictEqual(A.bt.effQueue.length + rest.length, 0, nm + '：処理待ちにも案内にも出さない');
  }
});

test('効果レビュー段階4：ギガベロス・引く枚数の表示・対象が0枚の時', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  const moves = [];
  A.set('mv', (k, to) => moves.push([k, to]));
  A.set('sleep', async () => {});
  // ギガベロス：他のクリーチャーが3体なら2体を必ず選ぶ（0〜1体では決定できない）。2体ならその2体、1体以下ならギガベロスを墓地へ
  const gb = A.byName('ギガベロス'), gtext = gb.text.find((t) => /2体を自分の墓地に置く/.test(t));
  let asked = null;
  A.set('askPick', async (title, cs, min, max) => { asked = { min, max }; return cs.slice(0, 2).map((c) => c.k); });
  const run = async (others) => { moves.length = 0; asked = null; st.players.u.battle = [mk('ギガベロス', 'gb'), ...others.map((n, i) => mk(n, 'o' + i))]; await A.get('specialPlan')(gtext, { k: 'cgb' }).run(); return moves; };
  await run(['青銅の鎧', 'アクア・ガード', '汽車男']);
  assert.deepStrictEqual(asked, { min: 2, max: 2 }, '3体なら2体を必ず選ぶ');
  assert.ok(!moves.some(([k]) => k === 'cgb'), 'ギガベロスは残る');
  assert.deepStrictEqual((await run(['青銅の鎧', 'アクア・ガード'])).map(([k]) => k), ['co0', 'co1'], '2体ならその2体を置く（選ばない）');
  assert.strictEqual(asked, null);
  assert.deepStrictEqual(await run(['青銅の鎧']), [['cgb', 'grave']], '1体ならギガベロスを墓地へ');
  // 引く枚数の表示：「N枚引いてもよい」は「引かないかN枚」
  const effectPlan = A.get('effectPlan');
  const kp = A.byName('キング・ポセイドン').text.find((t) => /引いてもよい|引いてよい/.test(t));
  const kl = globalThis.DMEffects.classifyCard(A.byName('キング・ポセイドン')).lines.find((l) => l.text === kp);
  const dp = kl.effects.map((e) => effectPlan(e, kp, { k: null })).find((p) => p && /引く/.test(p.desc));
  assert.ok(/引かないか/.test(dp.desc) && !/まで/.test(dp.desc), dp.desc);
  // 対象が0枚：選ぶものがないので自動で終わる（処理待ちに残さない）
  st.players.u.battle = []; st.players.v.battle = [];
  const dh = A.byName('デーモン・ハンド');
  const plan = effectPlan({ type: 'destroy' }, dh.text.find((t) => /破壊/.test(t)), { k: null });
  assert.strictEqual(plan.auto, true, '候補が0枚なら選ぶものがない');
  assert.strictEqual(await plan.run(), 'none', '何もしないで終わる（false＝やめた、ではない）');
});

test('効果レビュー段階5：サバイバーはほかのサバイバーの SV 能力（攻撃する時・破壊された時・出た時・ターンの終わり）も持つ', () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  const enq = A.get('enqueueEffects'), shared = A.get('svSharedLines');
  const queued = (nm, timing, k) => { A.bt.effQueue = []; const rest = enq(A.byName(nm).id, timing, 'u', k); return [...A.bt.effQueue.map((x) => x.line.orig || x.line.text), ...rest].join('\n'); };
  // 攻撃する時：ツインヘッド・タートルβが攻撃すると、ダーク・ティアラγの「相手は手札を1枚捨てる」も誘発する
  st.players.u.battle = [mk('ダーク・ティアラγ', 't'), mk('ツインヘッド・タートルβ', 'h'), mk('青銅の鎧', 'b')];
  assert.match(queued('ツインヘッド・タートルβ', 'attack', 'ch'), /手札を1枚選び、捨てる/, 'タートルβの攻撃でティアラγの能力');
  assert.match(queued('ダーク・ティアラγ', 'attack', 'ct'), /カードを1枚引いてもよい/, 'ティアラγの攻撃でタートルβの能力');
  assert.ok(!/手札を1枚選び、捨てる\n.*手札を1枚選び、捨てる/s.test(queued('ダーク・ティアラγ', 'attack', 'ct')), '自分の能力と同じ行は二重にしない');
  assert.strictEqual(shared(A.byName('青銅の鎧'), 'cb', 'u').length, 0, 'サバイバーでなければ共有しない');
  // 破壊された時：フウセンアワダケβがいれば、破壊されたほかのサバイバーもマナへ
  st.players.u.battle = [mk('フウセンアワダケβ', 'f')]; st.players.u.grave = [mk('ツインヘッド・タートルβ', 'h2')];
  assert.match(queued('ツインヘッド・タートルβ', 'destroyed', 'ch2'), /破壊された時、自分のマナゾーンに置く/);
  // 出た時：シェル・ファクトリーγがいれば、出たサバイバーも山札からサバイバーを探す
  st.players.u.grave = []; st.players.u.battle = [mk('シェル・ファクトリーγ', 's'), mk('ツインヘッド・タートルβ', 'h3')];
  assert.match(queued('ツインヘッド・タートルβ', 'enter', 'ch3'), /サバイバーを1体選び/);
  // ターンの終わり：戦空の伝道士バルスβの「これをアンタップする」をほかのサバイバーも持つ
  st.players.u.battle = [mk('戦空の伝道士バルスβ', 'v'), mk('ツインヘッド・タートルβ', 'h4')];
  assert.ok(shared(A.byName('ツインヘッド・タートルβ'), 'ch4', 'u').some((l) => l.timing === 'turnEnd' && /アンタップ/.test(l.text)));
});

test('効果レビュー段階6：ダイヤモンド・カッター・ミラクル・サーチャーはプレイヤーにかける（唱えた時には引かない）', async () => {
  const A = load();
  const sent = [];
  A.set('send', (a) => sent.push(a));
  A.bt.state.turn = 7;
  await A.get('specialPlan')(A.byName('ダイヤモンド・カッター').text[0], { k: null }).run();
  assert.deepStrictEqual({ t: sent[0].t, kind: sent[0].kind, until: sent[0].until }, { t: 'playerFx', kind: 'anyPlayer', until: 7 });
  sent.length = 0;
  await A.get('specialPlan')(A.byName('ミラクル・サーチャー').text.find((t) => /ブレイクするたび/.test(t)), { k: null }).run();
  assert.deepStrictEqual(sent.map((a) => [a.t, a.kind, a.n]), [['playerFx', 'breakDraw', 2]], '唱えた時は引かず、効果をかけるだけ');
  // ブレイクした時：2枚引くか選ぶ
  sent.length = 0;
  A.set('askConfirm', async () => true);
  await A.get('specialPlan')(A.get('MIRACLE_TEXT'), { k: null }).run();
  assert.deepStrictEqual(sent, [{ t: 'draw', n: 2 }]);
  sent.length = 0;
  A.set('askConfirm', async () => false);
  await A.get('specialPlan')(A.get('MIRACLE_TEXT'), { k: null }).run();
  assert.deepStrictEqual(sent, [], '引かなくてもよい');
});

test('効果レビュー段階7：コーライル：進化クリーチャーなら持ち主が順番を選ぶ（相手のカードは相手に頼む）', async () => {
  const A = load();
  const st = A.bt.state, sent = [];
  A.set('send', (a) => sent.push(a));
  A.set('sleep', async () => {});
  const evo = { k: 'ce', id: A.byName('ボルシャック・ドラゴン').id, tapped: false, gears: [], under: [{ k: 'cu', id: A.byName('青銅の鎧').id, tapped: false, gears: [], under: [] }] };
  const text = A.byName('コーライル').text[0];
  // 相手の進化クリーチャー：相手に順番を選んでもらう
  st.players.v.battle = [evo]; st.players.u.battle = [];
  await A.get('effectPlan')({ type: 'toDeckTop' }, text, { k: null }).run();
  assert.deepStrictEqual({ t: sent[0].t, to: sent[0].to, kind: sent[0].kind, srcK: sent[0].f.srcK }, { t: 'ask', to: 'v', kind: 'deckTopOrder', srcK: 'ce' });
  // 自分の進化クリーチャー（効果で自分のを選ぶ場合）：自分で選んで order を付けて動かす
  sent.length = 0;
  st.players.v.battle = []; st.players.u.battle = [evo];
  let asked = null;
  A.set('askPick', async (title, cs, min, max) => { asked = { n: cs.length, min, max }; return ['ce', 'cu']; });
  await A.get('deckTopOrder')(evo).then((o) => assert.deepStrictEqual(o, ['ce', 'cu']));
  assert.deepStrictEqual(asked, { n: 2, min: 2, max: 2 }, '2枚の順番を全部選ぶ');
});

test('効果レビュー段階7：1枚のカードの中の効果は同じまとまり（文の順に処理し、入れ替えさせない）', () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('青銅の鎧', 1)]; st.players.v.battle = [mk('アクア・ガード', 2)];
  A.bt.effQueue = [];
  A.get('enqueueEffects')(A.byName('いけにえの鎖').id, 'spell', 'u', null);
  const q = A.bt.effQueue;
  assert.strictEqual(q.length, 2, '2つの効果');
  assert.ok(/相手のクリーチャー/.test(q[0].line.orig || q[0].line.text) && /自分のクリーチャー/.test(q[1].line.orig || q[1].line.text), '文の順');
  assert.ok(q[0].batch && q[0].batch === q[1].batch, '同じまとまり');
  A.get('enqueueEffects')(A.byName('ハイドロ・ハリケーン').id, 'spell', 'u', null);
  assert.notStrictEqual(A.bt.effQueue[2].batch, q[0].batch, '別のカードは別のまとまり');
});

test('DM06-09 #3：エンペラー・マロルはブロックしたクリーチャーだけを手札に戻す', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('エンペラー・マロル', 'em')]; st.players.v.battle = [mk('アクア・ガード', 'ag'), mk('青銅の鎧', 'br')];
  st.pending = { k: 'cem', by: 'u', def: 'v', target: 'player', blocker: 'cag', stage: 'resolve' };
  const moves = [];
  A.set('mv', (k, to) => moves.push([k, to]));
  A.set('askPick', async () => { throw new Error('選ぶ画面は出さない'); });
  const t = A.byName('エンペラー・マロル').text.find((x) => /ブロックされたとき/.test(x));
  await A.get('specialPlan')(t, { k: 'cem' }).run();
  assert.deepStrictEqual(moves, [['cag', 'hand']]);
});

test('DM06-09 #5：ジャスティス・ジャミングは闇か火を選び、その文明のクリーチャーをすべてタップする', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('青銅の鎧', 'br'), mk('暗黒の騎士ザガーン', 'dm')];
  st.players.v.battle = [mk('ガトリング・ワイバーン', 'bz'), mk('アクア・ガード', 'ag')];
  const tapped = [];
  A.set('send', (a) => { if (a.t === 'tap') tapped.push(a.k); });
  A.set('sleep', async () => {});
  let opts;
  A.set('askOption', async (msg, o) => { opts = o.map((x) => x[1]); return '火'; });
  const t = A.byName('ジャスティス・ジャミング').text[0];
  await A.get('specialPlan')(t, { k: 'cjj' }).run();
  assert.deepStrictEqual(opts, ['闇', '火']);
  assert.deepStrictEqual(tapped, ['cbz'], '火のクリーチャーだけ（相手のも）');
});

test('DM06-09 #5：ディメンジョン・チョーカーは種族にドラゴンとあるものだけを墓地から戻す', () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.grave = [mk('ボルシャック・ドラゴン', 'bd'), mk('ガトリング・ワイバーン', 'bz'), mk('暗黒の騎士ザガーン', 'dm')];
  const t = A.byName('ディメンジョン・チョーカー').text.find((x) => /墓地から/.test(x));
  const cs = A.get('candidates')(globalThis.DMParse.parseTarget(t), ['grave'], 'cdc');
  assert.deepStrictEqual(cs.map((c) => c.k), ['cbd']);
});

test('DM06-09 #6：インビンシブル・テクノロジーは好きな枚数（0枚から）を選び、見せて手札へ', async () => {
  const A = load();
  const sp = A.get('searchSpec')(A.byName('インビンシブル・テクノロジー').text[0]);
  assert.ok(sp && sp.any && sp.may && sp.show && sp.dest[0] === 'hand');
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.deck = [mk('青銅の鎧', 'a'), mk('アクア・ガード', 'b'), mk('ボルシャック・ドラゴン', 'c')];
  let mm; const moves = [], sent = [];
  A.set('askPick', async (title, cs, min, max) => { mm = [min, max, title]; return ['ca', 'cc']; });
  A.set('mv', (k, to) => moves.push([k, to])); A.set('send', (a) => sent.push(a.t)); A.set('sleep', async () => {});
  const plan = A.get('effectPlan')({ type: 'search' }, A.byName('インビンシブル・テクノロジー').text[0], { k: 'cit' });
  assert.ok(await plan.run());
  assert.strictEqual(mm[0], 0); assert.strictEqual(mm[1], 3); assert.match(mm[2], /好きな枚数/);
  assert.deepStrictEqual(moves, [['ca', 'hand'], ['cc', 'hand']]);
  assert.ok(sent.includes('chat'), '相手に見せる');
});

test('DM06-09 #6：インビンシブル・フォートレスは3つまで（少なく選べる）・ガラティアヌスの画面は上に戻すだけ', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.v.shield = [mk('青銅の鎧', 's1'), mk('青銅の鎧', 's2'), mk('青銅の鎧', 's3'), mk('青銅の鎧', 's4')];
  let mm;
  A.set('askPick', async (title, cs, min, max) => { mm = [min, max]; return []; });
  A.set('sleep', async () => {});
  await A.get('specialPlan')(A.byName('インビンシブル・フォートレス').text[0], { k: 'cif' }).run();
  assert.deepStrictEqual(mm, [0, 3]);
  st.players.u.deck = [mk('青銅の鎧', 'a'), mk('青銅の鎧', 'b'), mk('青銅の鎧', 'c'), mk('青銅の鎧', 'd')];
  await A.get('effectPlan')({ type: 'topLook', n: 3 }, A.byName('ガラティアヌス').text[1], { k: 'cg' }).run();
  assert.strictEqual(A.bt.modal.kind, 'deckTop'); assert.strictEqual(A.bt.modal.topOnly, true);
  await A.get('effectPlan')({ type: 'topLook', n: 3 }, 'このクリーチャーをバトルゾーンに出した時、自分の山札の上から3枚を見る。', { k: 'cx' }).run();
  assert.ok(!A.bt.modal.topOnly, 'ほかのカードの画面は今まで通り');
});

test('DM06-09 #7：マーチング・スプライトは「他の」サイバーが出た時の誘発（自分が出た時ではない）', () => {
  const c = load().byName('マーチング・スプライト');
  const l = globalThis.DMEffects.classifyLine(c.text[0], c);
  assert.strictEqual(l.timing, 'otherEnter');
  assert.ok(l.optional, '引いてもよい');
});

test('DM06-09 #8：レジェンド・アタッカーは、使った時点の自分のドラゴノイドに種族・パワー・W・ブレイカーを付ける', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('爆勇士ユーカーン', 'y1'), mk('超砲手ボルカノドン', 'y2'), mk('青銅の鎧', 'br')];
  st.players.v.battle = [mk('爆勇士ユーカーン', 'op')];
  const sent = [];
  A.set('send', (a) => sent.push(a)); A.set('sleep', async () => {});
  A.set('askPick', async (t, cs) => cs.map((c) => c.k));
  const t = A.byName('レジェンド・アタッカー').text[0];
  await A.get('effectPlan')({ type: 'grantKeyword' }, t, { k: 'cla' }).run();
  const b = sent.find((a) => a.t === 'buff');
  assert.ok(b, '一時効果を付ける');
  assert.deepStrictEqual([b.k, ...(b.more || [])].sort(), ['cy1', 'cy2']);
  assert.strictEqual(b.power, 4000); assert.deepStrictEqual(b.races, ['アーマード・ドラゴン']); assert.deepStrictEqual(b.kws, ['W・ブレイカー']);
});

test('DM06-09 #9：大自然の意志は一番上のカードだけを動かす操作（top）を送る', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i, under = []) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under });
  st.players.v.battle = [mk('超竜ザシャック', 'zs', [mk('ボルシャック・ドラゴン', 'bd')]), mk('青銅の鎧', 'br')];
  const moves = [];
  A.set('mv', (k, to, x) => moves.push([k, to, x])); A.set('sleep', async () => {});
  const t = A.byName('大自然の意志').text[1];
  await A.get('effectPlan')({ type: 'toMana' }, t, { k: 'cdw' }).run();
  assert.deepStrictEqual(moves, [['czs', 'mana', { top: true }]], '相手の進化クリーチャーだけが候補で、一番上だけ');
});

test('DM06-09 #10：選ぶ画面の見出しは、どの label でも自然な文になる', () => {
  const t = load().get('pickTitle');
  const cases = [
    [['battle'], '破壊', '破壊するクリーチャーを選んでください'],
    [['battle'], 'タップ', 'タップするクリーチャーを選んでください'],
    [['mana'], 'アンタップ', 'アンタップするカードを選んでください'],
    [['battle'], '手札に戻す', '手札に戻すクリーチャーを選んでください'],
    [['battle'], '墓地に置く', '墓地に置くクリーチャーを選んでください'],
    [['battle'], '山札の上に置く', '山札の上に置くクリーチャーを選んでください'],
    [['battle'], '可能であれば攻撃させる', '可能であれば攻撃させるクリーチャーを選んでください'],
    [['hand'], '手札を捨てる', '捨てる手札を選んでください'],
    [['hand'], '手札をシールドに加える', 'シールドに加える手札を選んでください'],
    [['shield'], 'シールドを墓地に置く', '墓地に置くシールドを選んでください'],
    [['shield'], 'シールドを手札に加える', '手札に加えるシールドを選んでください'],
    [['grave'], '墓地から手札に戻す', '墓地から手札に戻すカードを選んでください'],
    [['grave', 'mana'], '墓地とマナゾーンから手札に戻す', '墓地とマナゾーンから手札に戻すカードを選んでください'],
    [['mana'], 'マナゾーンからシールドに加える', 'マナゾーンからシールドに加えるカードを選んでください'],
    [['hand'], 'マナゾーンに置く（手札から）', '手札からマナゾーンに置くカードを選んでください'],
    [['battle'], 'マナゾーンに置く（バトルゾーンから）', 'バトルゾーンからマナゾーンに置くクリーチャーを選んでください'],
  ];
  for (const [z, l, want] of cases) assert.strictEqual(t(l, z, {}), want, l);
  assert.strictEqual(t('破壊', ['battle'], { gear: true }), '破壊するカードを選んでください', 'クロスギアが対象ならカード');
});

test('DM10-13 #1：「進化」で始まる効果の文（魂と記憶の盾・ガウルザガンタ）はキーワードの行ではない', async () => {
  const A = load(), E = globalThis.DMEffects;
  const sh = A.byName('魂と記憶の盾'), gz = A.byName('霊樹海嶺ガウルザガンタ');
  assert.strictEqual(E.classifyLine(sh.text[0], sh).kind, 'ability');
  assert.strictEqual(E.classifyLine(gz.text[1], gz).timing, 'otherEnter');
  for (const n of ['超巨岩獣ドボルガイザー', '英霊王スターマン', '聖霊王アルファディオス']) { const c = A.byName(n); assert.strictEqual(E.classifyLine(c.text[0], c).kind, 'keyword', n + '：進化元の指定の行はキーワード'); }
  const st = A.bt.state, mk = (n, i, under = []) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under });
  st.players.v.battle = [mk('超竜ザシャック', 'zs', [mk('ボルシャック・ドラゴン', 'bd')]), mk('青銅の鎧', 'br')];
  let cands; const moves = [];
  A.set('askPick', async (t, cs) => { cands = cs.map((c) => c.k); return [cs[0].k]; });
  A.set('mv', (k, to) => moves.push([k, to]));
  await A.get('effectPlan')({ type: 'toShieldNew' }, sh.text[0], { k: 'csh' }).run();
  assert.deepStrictEqual(moves, [['cbr', 'shield']], '進化ではないクリーチャーだけ（1体なので自動）');
});

test('DM10-13 #2：効果で出す時、進化元のない進化クリーチャーは候補に出ず、あれば重ねる先を選ぶ', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.mana = [mk('超竜ザシャック', 'zs'), mk('ボルシャック・ドラゴン', 'bd')];
  let cands; const moves = [];
  A.set('askPick', async (t, cs) => { cands = cs.map((c) => c.k); return [cs[0].k]; });
  A.set('mv', (k, to, x) => moves.push([k, to, x]));
  A.set('sleep', async () => {});
  await A.get('manaToBattle')((x) => true, 'ドラゴン');
  assert.deepStrictEqual(cands, ['cbd'], '進化元がないのでザシャックは出ない');
  st.players.u.battle = [mk('ボルシャック・ドラゴン', 'b1'), mk('ボルシャック・ドラゴン', 'b2')];
  moves.length = 0;
  const picks = [];
  A.set('askPick', async (t, cs) => { picks.push([t, cs.map((c) => c.k)]); return [cs[cs.length - 1].k]; });
  await A.get('manaToBattle')((x) => A.byId[x.id].name === '超竜ザシャック', 'ドラゴン');
  assert.match(picks[1][0], /重ねる進化元/);
  assert.deepStrictEqual(moves, [['czs', 'battle', { onto: 'cb2' }]]);
});

test('DM10-13 #3：pickCreatures は相手の選べないクリーチャーを出さず、すべてタップでも不屈のウレックスはタップしない', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('青銅の鎧', 'my'), mk('不屈のウレックス', 'mu')];
  st.players.v.battle = [mk('聖皇エール・ソニアス', 'so'), mk('不屈のウレックス', 'ur'), mk('青銅の鎧', 'br')];
  let cands;
  A.set('askPick', async (t, cs) => { cands = cs.map((c) => c.k); return []; });
  await A.get('pickCreatures')('x', () => true, 0, 1);
  assert.deepStrictEqual(cands.sort(), ['cbr', 'cmu', 'cmy', 'cur'], '選べないソニアスは出ない');
  await A.get('pickCreatures')('x', () => true, 0, 1, true);
  assert.deepStrictEqual(cands.sort(), ['cbr', 'cmu', 'cmy'], 'タップする効果ではウレックスも出ない');
  const taps = [];
  A.set('send', (a) => { if (a.t === 'tap') taps.push(a.k); }); A.set('sleep', async () => {});
  await A.get('tapAllWhere')(() => true);
  assert.deepStrictEqual(taps.sort(), ['cbr', 'cmu', 'cmy', 'cso'], '相手のウレックスだけタップしない（ソニアスは選ぶ効果ではないのでタップ）');
});

test('DM10-13 #4：偶発と弾幕の要塞は「6000+」のパワーを6000として比べる・ワイルド・ベジーズの表記', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.reveal = [mk('ボルシャック・ドラゴン', 'rv')];
  st.players.v.battle = [mk('青銅の鎧', 'br'), mk('ボルメテウス・ホワイト・ドラゴン', 'bw')];
  const moves = [];
  A.set('send', () => {}); A.set('sleep', async () => {}); A.set('mv', (k, to) => moves.push([k, to]));
  const t = A.byName('偶発と弾幕の要塞').text.find((x) => /クリーチャーが出るまで/.test(x));
  await A.get('specialPlan')(t, { k: 'cyo' }).run();
  assert.deepStrictEqual(moves, [['cbr', 'grave']]);
  for (const n of ['ロイヤル・ドリアン', 'マッチョ・メロン', 'ニンジャ・パンプキン']) assert.deepStrictEqual(A.byName(n).races, ['ワイルド・ベジーズ'], n);
});

test('DM10-13 #5：魂縛・強制突撃は相手のターンに唱えるとそのターン', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.v.battle = [mk('青銅の鎧', 'br')];
  const sent = [];
  A.set('send', (a) => sent.push(a)); A.set('sleep', async () => {});
  const t = A.byName('強制突撃').text.find((x) => /可能であれば攻撃/.test(x));
  st.active = 'v';
  await A.get('effectPlan')({ type: 'mustAttack' }, t, { k: 'cks' }).run();
  assert.strictEqual(sent.at(-1).turn, st.turn, '相手のターンに唱えたら、そのターン');
  st.active = 'u';
  await A.get('effectPlan')({ type: 'mustAttack' }, t, { k: 'cks' }).run();
  assert.strictEqual(sent.at(-1).turn, st.turn + 1, '自分のターンに唱えたら、相手の次のターン');
});

test('DM10-13 #8：対象・条件の読み違い（天動の化身・ハリケーン・ボルバルザーク・ルナ・ウイング・ダブルソード・ベリックス・ブロンクス・ドラゴン・シャウト・ゲッチェル・ベルセバ・城塞・ユリア）', async () => {
  const A = load(), P = globalThis.DMParse, E = globalThis.DMEffects;
  const st = A.bt.state, mk = (n, i, o = {}) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [], ...o });
  const line = (n, re) => A.byName(n).text.find((t) => re.test(t));
  let moves = [], sent = [], picks = [];
  const reset = () => { moves = []; sent = []; picks = []; st.players.u = { ...st.players.u, battle: [], mana: [], hand: [], shield: [], grave: [] }; st.players.v = { ...st.players.v, battle: [], mana: [], hand: [], shield: [], grave: [] }; };
  A.set('mv', (k, to, x) => { moves.push([k, to, x]); }); A.set('send', (a) => sent.push(a)); A.set('sleep', async () => {});
  const sp = (n, re, src = 'cs') => A.get('specialPlan')(line(n, re), { k: src }).run();
  // 天動の化身：マナ→手札、手札→マナ（タップ）
  reset(); st.players.u.mana = [mk('青銅の鎧', 'm1')]; st.players.u.hand = [mk('アクア・ガード', 'h1')];
  await sp('天動の化身', /同時に/);
  assert.deepStrictEqual(moves, [['cm1', 'hand', undefined], ['ch1', 'mana', { tapped: true }]]);
  // ハリケーン・クロウラー：手札2枚をマナへ。その後、2枚を選んで戻す（元のマナ1枚＋置いた2枚の中から）
  reset(); st.players.u.mana = [mk('青銅の鎧', 'm1')]; st.players.u.hand = [mk('アクア・ガード', 'h1'), mk('アクア・ガード', 'h2')];
  A.set('mv', (k, to) => { moves.push([k, to]); const pl = st.players.u; const i = pl.hand.findIndex((x) => x.k === k); if (to === 'mana' && i >= 0) pl.mana.push(...pl.hand.splice(i, 1)); });
  A.set('askPick', async (t, cs, min, max) => { picks.push([cs.length, min, max]); return cs.slice(0, min).map((c) => c.k); });
  await sp('ハリケーン・クロウラー', /同じ枚数/);
  assert.deepStrictEqual(picks, [[3, 2, 2]]);
  assert.strictEqual(moves.filter((m) => m[1] === 'hand').length, 2);
  A.set('mv', (k, to, x) => { moves.push([k, to, x]); });
  // ボルバルザーク：相手のパワー6000も（自分自身は除く）
  const bt0 = P.parseTarget(line('無双竜機ボルバルザーク', /パワー6000/));
  assert.strictEqual(bt0.owner, 'any'); assert.ok(bt0.other);
  // ルナ・ウイング：バトルゾーンのカードも候補
  reset(); st.players.v.battle = [mk('青銅の鎧', 'b1')]; st.players.u.mana = [mk('アクア・ガード', 'm1')];
  A.set('askPick', async (t, cs) => { picks.push(cs.map((c) => c.k)); return [cs[0].k]; });
  await sp('ルナ・ウイング', /どちらかのプレイヤー/);
  assert.deepStrictEqual(picks[0].sort(), ['cb1', 'cm1']);
  // ダブルソード：合計パワーが自分（7000?）より小さい時だけ破壊
  reset(); st.players.u.battle = [mk('ダブルソード・レッド・ドラゴン', 'ds')]; st.players.v.battle = [mk('ボルシャック・ドラゴン', 'b1', { tapped: true }), mk('青銅の鎧', 'b2', { tapped: true })];
  const my = A.get('srcPower')('cds');
  A.set('askPick', async (t, cs) => cs.map((c) => c.k));
  await sp('ダブルソード・レッド・ドラゴン', /合計パワー/, 'cds');
  assert.deepStrictEqual(moves.length, 6000 + 1000 < my ? 2 : 0, `合計7000と${my}`);
  // ベリックス：呪文カードだけ
  reset(); st.players.u.mana = [mk('青銅の鎧', 'm1'), mk('ホーリー・スパーク', 'm2')];
  const cs = A.get('candidates')(P.parseTarget(line('宣凶師ベリックス', /呪文カード/)), ['mana'], 'cbx');
  assert.deepStrictEqual(cs.map((c) => c.k), ['cm2']);
  // ブロンクス：一番小さいパワーだけ
  reset(); st.players.u.battle = [mk('ボルシャック・ドラゴン', 'b1')]; st.players.v.battle = [mk('青銅の鎧', 'b2'), mk('アクア・ガード', 'b3')];
  A.set('askPick', async (t, cs) => { picks.push(cs.map((c) => c.k)); return [cs[0].k]; });
  await sp('殴神兵ブロンクス', /一番小さい/);
  if (A.byName('アクア・ガード').power === '1000') assert.deepStrictEqual(picks[0].sort(), ['cb2', 'cb3']);
  else assert.deepStrictEqual(moves.map((m) => m[0]), ['cb2'], '一番小さいのが1体なら自動');
  // ドラゴン・シャウト：選んだ数字と同じパワーだけ
  reset(); st.players.u.battle = [mk('ボルシャック・ドラゴン', 'b1')]; st.players.v.battle = [mk('青銅の鎧', 'b2')];
  let opts; A.set('askOption', async (m, o) => { opts = o.map((x) => x[1]); return 1000; });
  await sp('ドラゴン・シャウト', /数字/);
  assert.deepStrictEqual(opts, [1000, 6000]); assert.deepStrictEqual(moves.map((m) => m[0]), ['cb2']);
  // ゲッチェル：マナかシールドを選ぶ
  reset(); st.players.u.hand = [mk('青銅の鎧', 'h1')];
  A.set('askPick', async (t, cs) => [cs[0].k]); A.set('askOption', async (m, o) => { opts = o.map((x) => x[1]); return 'mana'; });
  await sp('放出のゲッチェル', /マナゾーンか/);
  assert.deepStrictEqual(opts, ['mana', 'shield']); assert.deepStrictEqual(moves, [['ch1', 'mana', undefined]]);
  // ベルセバ：自分が持ち主なら自分のマナだけ
  reset(); st.players.u.mana = [mk('青銅の鎧', 'm1')]; st.players.v.mana = [mk('青銅の鎧', 'm2')];
  A.set('askPick', async (t, cs) => { picks.push(cs.map((c) => c.k)); return [cs[0].k]; });
  const bl = line('死皇帝ベルセバ', /持ち主/);
  const plan = A.get('effectPlan')({ type: 'manaToGrave' }, bl, { k: 'cbs' });
  await plan.run();
  assert.deepStrictEqual(moves.map((m) => m[0]), ['cm1']);
  // 城塞：破壊は強制（行全体に使うかを聞かない）・タップはパワーを問わない
  reset(); st.players.v.battle = [mk('青銅の鎧', 'b1'), mk('ボルシャック・ドラゴン', 'b2')];
  const tl = line('雷撃と火炎の城塞', /タップしてもよい/);
  assert.ok(A.get('PARTIAL_MAY').test(tl));
  A.set('askPick', async (t, cs, min) => { picks.push([cs.map((c) => c.k), min]); return [cs[cs.length - 1].k]; });
  await sp('雷撃と火炎の城塞', /タップしてもよい/);
  assert.deepStrictEqual(picks[0], [['cb1'], 1]);
  // ユリア：強制（使うかを聞かない）。盤面の shieldToHand を送る
  const yu = A.byName('妖舞皇女ユリア'), yl = E.classifyLine(yu.text.find((t) => /シールド/.test(t)), yu);
  assert.strictEqual(yl.optional, false);
  reset(); st.players.u.shield = [mk('青銅の鎧', 's1'), mk('ホーリー・スパーク', 's2')];
  A.set('askPick', async (t, cs, min) => { picks.push(min); return [cs[1].k]; });
  await sp('妖舞皇女ユリア', /シールド/);
  assert.deepStrictEqual(picks, [1]); assert.strictEqual(sent.at(-1).t, 'shieldToHand'); assert.strictEqual(sent.at(-1).k, 'cs2');
});

test('DM10-13 #9：緊急再誕・インスペクト・シード・ギガブランド', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i, o = {}) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [], ...o });
  const moves = [], sent = [];
  A.set('sleep', async () => {}); A.set('send', (a) => sent.push(a));
  // 緊急再誕：破壊したら、マナの枚数以下のコストのクリーチャーを手札から出す
  st.players.u.battle = [mk('青銅の鎧', 'b1')]; st.players.u.mana = [mk('青銅の鎧', 'm1'), mk('青銅の鎧', 'm2')];
  st.players.u.hand = [mk('アクア・ガード', 'h1'), mk('ボルシャック・ドラゴン', 'h2')];
  A.set('mv', (k, to, x) => { moves.push([k, to, x]); if (to === 'grave') { const pl = st.players.u; pl.grave.push(...pl.battle.splice(pl.battle.findIndex((y) => y.k === k), 1)); } });
  const picks = [];
  A.set('askPick', async (t, cs) => { picks.push(cs.map((c) => c.k)); return [cs[0].k]; });
  const t = A.byName('緊急再誕').text.find((x) => /手札から出す/.test(x));
  await A.get('specialPlan')(t, { k: 'cks' }).run();
  assert.deepStrictEqual(picks[1], ['ch1'], 'コスト2以下だけ');
  assert.deepStrictEqual(moves.at(-1), ['ch1', 'battle', {}]);
  // インスペクト・シード：使った時は引かず、このターンの攻撃の時に聞く（行全体には使うかを聞かない）
  const ins = A.byName('インスペクト・シード').text.find((x) => /^SS/.test(x));
  assert.ok(A.get('PARTIAL_MAY').test(ins));
  await A.get('specialPlan')(ins, { k: 'cis' }).run();
  assert.strictEqual(sent.at(-1).t, 'playerFx'); assert.strictEqual(sent.at(-1).kind, 'attackDraw');
  // ギガブランド：自分のターンでも、相手が2枚以上引いていれば
  st.players.u.battle = [mk('ギガブランド', 'gb')]; st.active = 'u'; st.drawCount = { v: 2 };
  const gl = A.byName('ギガブランド').text.find((x) => /2枚以上/.test(x));
  const sp = A.get('endSpec')(gl, st.players.u.battle[0], st.players.u.battle[0], 'u');
  assert.ok(sp, '自分のターンでも働く');
  await sp.run(); assert.deepStrictEqual(sent.at(-1), { t: 'discardAll', target: 'v' });
});

test('DM10-13 #9：メロッペがいると、「選ぶ」効果で相手のシールドは相手が選ぶ（ガジラビュート・フォートレス・ウィン）、ラッキー・ダーツは自分で選ぶ', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  globalThis.askChoice = async () => 'ok'; // 画面の外の関数（結果を見せるだけ）
  st.players.v.battle = [mk('メロッペ', 'me')];
  st.players.v.shield = [mk('青銅の鎧', 's1'), mk('青銅の鎧', 's2'), mk('青銅の鎧', 's3'), mk('青銅の鎧', 's4')];
  st.players.u.shield = [mk('青銅の鎧', 'u1')]; // 呪文ではない（唱えるかは聞かない）
  const asked = [], moves = [];
  A.set('askOwnShields', async (n, min, text) => { asked.push([n, min]); return ['cs2']; });
  A.set('askPick', async () => { throw new Error('自分では選ばない'); });
  A.set('mv', (k, to) => moves.push([k, to])); A.set('sleep', async () => {}); A.set('send', () => {}); A.set('toast', () => {});
  const gz = A.byName('冥府の覇者ガジラビュート').text.find((t) => /シールドを1枚選び/.test(t));
  await A.get('effectPlan')({ type: 'shieldToGrave' }, gz, { k: 'cgz' }).run();
  assert.deepStrictEqual([asked.at(-1), moves.at(-1)], [[1, 1], ['cs2', 'grave']]);
  await A.get('specialPlan')(A.byName('インビンシブル・フォートレス').text[0], { k: 'cif' }).run();
  assert.deepStrictEqual(asked.at(-1), [3, 0]);
  await A.get('peekShields')({ n: 1, owners: ['v'], attack: false, sel: true });
  assert.deepStrictEqual(asked.at(-1), [1, 0], '予言者ウィン（選んで見る）');
  // ラッキー・ダーツ：自分のシールドを自分で選ぶ（相手に頼まない）
  const sent = []; let own;
  A.set('send', (a) => sent.push(a)); A.set('askPick', async (t, cs) => { own = cs.map((c) => c.k); return [cs[0].k]; });
  globalThis.showCard = () => {};
  await A.get('specialPlan')(A.byName('ラッキー・ダーツ').text[0], { k: 'cld' }).run();
  assert.deepStrictEqual(own, ['cu1']); assert.ok(!sent.some((a) => a.t === 'ask'));
  // メロッペがいなければ、今まで通り自分が選ぶ
  st.players.v.battle = []; asked.length = 0;
  A.set('askPick', async (t, cs) => [cs[0].k]);
  await A.get('effectPlan')({ type: 'shieldToGrave' }, gz, { k: 'cgz' }).run();
  assert.strictEqual(asked.length, 0);
});

test('DM10-13 #10：墳墓のマナは両者を合わせて数える・象徴はブロッカー1枚・挽歌は唱えた時のクリーチャーだけ・スピリチュアルスター・宝剣は相手を待つ', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  const moves = [], sent = [];
  A.set('mv', (k, to) => moves.push([k, to])); A.set('send', (a) => sent.push(a)); A.set('sleep', async () => {}); A.set('toast', () => {});
  const sp = (n, re, src = 'cs') => A.get('specialPlan')(A.byName(n).text.find((t) => re.test(t)), { k: src }).run();
  // 墳墓：自分と相手に1枚ずつの同名カードも墓地へ
  st.players.u.mana = [mk('青銅の鎧', 'm1'), mk('アクア・ガード', 'm2')]; st.players.v.mana = [mk('青銅の鎧', 'm3')];
  await sp('天使と悪魔の墳墓', /マナゾーンに同じ名前/);
  assert.deepStrictEqual(moves.map((m) => m[0]).sort(), ['cm1', 'cm3']);
  // 象徴：ブロッカーが2枚なら1枚を選ぶ。残りは山札の下へ
  moves.length = 0;
  st.players.u.reveal = []; const shown = [mk('アクア・ガード', 'r1'), mk('アクア・ガード', 'r2'), mk('青銅の鎧', 'r3'), mk('青銅の鎧', 'r4')];
  A.set('send', (a) => { sent.push(a); if (a.t === 'revealTop') st.players.u.reveal.push(...shown); });
  let picked; A.set('askPick', async (t, cs) => { picked = cs.map((c) => c.k); return [cs[1].k]; });
  let bottom; A.set('toBottomInOrder', async (cs) => { bottom = cs.map((c) => c.k); });
  await sp('守護と偶然の象徴', /ブロッカー/);
  assert.deepStrictEqual(picked, ['cr1', 'cr2']); assert.deepStrictEqual(moves, [['cr2', 'hand']]); assert.deepStrictEqual(bottom, ['cr1', 'cr3', 'cr4']);
  // 挽歌：ブレイクの能力は唱えた時にいるクリーチャーだけ（ks）
  st.players.u.battle = [mk('青銅の鎧', 'b1')]; sent.length = 0;
  await sp('獣達の挽歌', /ブロックされた時/);
  assert.deepStrictEqual(sent.find((a) => a.t === 'playerFx').ks, ['cb1']);
  // スピリチュアルスター：ドラゴンから進化するものだけ
  moves.length = 0;
  st.players.u.deck = [mk('超竜バジュラ', 'd1'), mk('青銅の鎧', 'd2'), mk('超巨岩獣ドボルガイザー', 'd3')];
  A.set('askPick', async (t, cs) => { picked = cs.map((c) => c.k); return [cs[0].k]; });
  await sp('スピリチュアルスター・ドラゴン', /進化する/);
  assert.deepStrictEqual(picked, ['cd1']); assert.deepStrictEqual(moves, [['cd1', 'hand']]); assert.strictEqual(sent.at(-1).t, 'shuffle');
  assert.ok(A.get('PARTIAL_MAY').test(A.byName('スピリチュアルスター・ドラゴン').text[1]), '山札を見るかは聞かない');
  // 英知と追撃の宝剣：相手がクリーチャーを選び終わってから、マナを選ぶ
  st.players.v.battle = [mk('青銅の鎧', 'v1'), mk('アクア・ガード', 'v2')]; st.players.v.mana = [mk('青銅の鎧', 'vm1'), mk('青銅の鎧', 'vm2'), mk('青銅の鎧', 'vm3')];
  st.asks = []; const order = [];
  A.set('send', (a) => { sent.push(a); if (a.t === 'ask') { order.push('ask:' + a.zone); st.asks.push({ id: 'q' + st.asks.length, by: 'u', kind: a.kind, done: false }); } });
  A.set('sleep', async () => { const q = st.asks.find((x) => !x.done); if (q) { q.done = true; order.push('answered'); } });
  st.players.v.battle.push(mk('青銅の鎧', 'v3'));
  A.set('askPick', async (t, cs) => { order.push('pick:' + (/マナ/.test(t) ? 'mana' : 'cre')); return cs.slice(0, 2).map((c) => c.k); });
  await sp('英知と追撃の宝剣', /2体選ぶ/);
  assert.deepStrictEqual(order, ['pick:cre', 'ask:battle', 'answered', 'pick:mana', 'ask:mana']);
});

test('DM14-16 #1：進化設計図は表向きの6枚の進化クリーチャーを手札へ、残りを山札の下へ。バトルゾーンは動かさない', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('超竜バジュラ', 'bz')];
  const shown = [mk('超竜バジュラ', 'r1'), mk('青銅の鎧', 'r2'), mk('超竜ザシャック', 'r3'), mk('青銅の鎧', 'r4'), mk('アクア・ガード', 'r5'), mk('青銅の鎧', 'r6')];
  st.players.u.reveal = [];
  const moves = []; let bottom;
  A.set('send', (a) => { if (a.t === 'revealTop') st.players.u.reveal.push(...shown); });
  A.set('mv', (k, to) => moves.push([k, to])); A.set('sleep', async () => {});
  A.set('toBottomInOrder', async (cs) => { bottom = cs.map((c) => c.k); });
  const t = A.byName('進化設計図').text[1];
  assert.ok(A.get('specialOf')(t), '専用の処理');
  assert.ok(!A.get('effectPlan')({ type: 'returnToDeck' }, t, { k: 'cx' }), 'バトルゾーンから山札の下に送る汎用の処理にはしない');
  await A.get('specialPlan')(t, { k: 'cx' }).run();
  assert.deepStrictEqual(moves, [['cr1', 'hand'], ['cr3', 'hand']]);
  assert.deepStrictEqual(bottom, ['cr2', 'cr4', 'cr5', 'cr6']);
  assert.ok(!moves.some((m) => m[0] === 'cbz'), 'バトルゾーンは動かさない');
});

test('DM14-16 #3：ゼータ・トゥレイトはシータ・トゥレイトで追加したサバイバーも数える', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('シータ・トゥレイト', 'th'), mk('青銅の鎧', 'b1'), mk('青銅の鎧', 'b2'), mk('ゼータ・トゥレイト', 'ze')];
  const sent = []; A.set('send', (a) => sent.push(a)); A.set('sleep', async () => {});
  const t = A.byName('ゼータ・トゥレイト').text.find((x) => /サバイバーの数/.test(x));
  const plan = A.get('effectPlan')({ type: 'draw' }, t, { k: 'cze' });
  await plan.run();
  assert.strictEqual(sent.find((a) => a.t === 'draw').n, 4);
});

test('DM14-16 #4：「破壊された時」の MM・AC は破壊される直前の状態で判定する（英霊貴族ムーンライト）', () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.grave = [mk('英霊貴族ムーンライト', 'ml')];
  const id = A.byName('英霊貴族ムーンライト').id, enq = A.get('enqueueEffects');
  A.bt.leftAct = {}; A.bt.effQueue = [];
  enq(id, 'destroyed', 'u', 'cml');
  assert.strictEqual(A.bt.effQueue.length, 0, 'MM でなかった');
  A.bt.leftAct = { cml: ['MM'] };
  enq(id, 'destroyed', 'u', 'cml');
  assert.strictEqual(A.bt.effQueue.length, 1, '離れる直前に MM なら誘発する');
});

test('DM14-16 #5：ドルンカ（火または自然）・アドミラル・クイーン・アクシデント・アイ・アンギラー', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i, o = {}) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [], ...o });
  const sent = [], moves = [];
  A.set('send', (a) => sent.push(a)); A.set('mv', (k, to) => moves.push([k, to])); A.set('sleep', async () => {});
  // アドミラル・クイーン：相手を選んだら、相手に頼む
  A.set('askOption', async (m, o) => o[1][1]);
  await A.get('specialPlan')(A.byName('アドミラル・クイーン').text.find((t) => /プレイヤー/.test(t)), { k: 'caq' }).run();
  assert.deepStrictEqual([sent.at(-1).t, sent.at(-1).kind, sent.at(-1).n, sent.at(-1).to], ['ask', 'manaToHand', 2, 'v']);
  // アクシデント・アイ：クロスギアをクロスしているクリーチャーを破壊
  st.players.u.battle = [mk('青銅の鎧', 'b1', { gears: [mk('エメラルド・クロー', 'g1')] }), mk('青銅の鎧', 'b2')];
  st.players.v.battle = [mk('アクア・ガード', 'b3', { gears: [mk('エメラルド・クロー', 'g2')] })];
  await A.get('specialPlan')(A.byName('アクシデント・アイ').text[0], { k: 'cae' }).run();
  assert.deepStrictEqual(moves.map((m) => m[0]), ['cb1', 'cb3']);
  // アンギラー：ウェーブストライカーを持つクリーチャーだけ
  st.players.u.grave = [mk('青銅の鎧', 'gr1'), mk('電脳奇面アンギラー', 'gr2')];
  let cands; A.set('askPick', async (t, cs) => { cands = cs.map((c) => c.k); return []; });
  await A.get('specialPlan')(A.byName('電脳奇面アンギラー').text.find((t) => /墓地/.test(t)), { k: 'can' }).run();
  assert.deepStrictEqual(cands, ['cgr2']);
});

test('DM14-16 #6：ドリル・ボウガン（墓地に置いた後のパワー）・ワープ・ライフル・ウラヌス', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i, o = {}) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [], ...o });
  const moves = [];
  A.set('sleep', async () => {}); A.set('send', () => {});
  // ドリル・ボウガン：エメラルド・クロー（+?）を外した後のパワーで判定
  st.players.v.battle = [mk('青銅の鎧', 'b1', { gears: [mk('エメラルド・クロー', 'g1')] })];
  A.set('mv', (k, to) => { moves.push([k, to]); if (k === 'cg1') st.players.v.battle[0].gears = []; });
  A.set('askPick', async (t, cs) => [cs[0].k]);
  await A.get('specialPlan')(A.byName('ドリル・ボウガン').text[0], { k: 'cdb' }).run();
  assert.deepStrictEqual(moves, [['cg1', 'grave'], ['cb1', 'grave']], '外した後は1000なので破壊');
  // ワープ・ライフル：クロスしていたクリーチャーも手札へ
  moves.length = 0;
  st.players.v.battle = [mk('青銅の鎧', 'b2', { gears: [mk('エメラルド・クロー', 'g2')] })];
  A.set('mv', (k, to) => moves.push([k, to]));
  await A.get('specialPlan')(A.byName('ワープ・ライフル').text[0], { k: 'cwr' }).run();
  assert.deepStrictEqual(moves, [['cg2', 'hand'], ['cb2', 'hand']]);
  // 聖騎士ウラヌス：相手のウラヌスのクロスギアは候補に出ない
  st.players.v.battle = [mk('聖騎士ウラヌス', 'ur', { gears: [mk('エメラルド・クロー', 'g3')] }), mk('青銅の鎧', 'b3', { gears: [mk('エメラルド・クロー', 'g4')] })];
  const cs = A.get('candidates')(globalThis.DMParse.parseTarget(A.byName('ワープ・ライフル').text[0]), ['battle'], 'cwr');
  assert.deepStrictEqual(cs.map((c) => c.k), ['cg4']);
});

test('DM14-16 #7：メスタポは専用の処理の山札を見る効果も止める・バルガゲイザーの進化ドラゴン・戦技の化身', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  const sent = [], moves = [];
  A.set('send', (a) => sent.push(a)); A.set('mv', (k, to, x) => moves.push([k, to, x])); A.set('sleep', async () => {}); A.set('toast', () => {});
  // メスタポ：サブマリン・プロジェクト（上から4枚を見る）は何もしない
  st.players.v.battle = [mk('巡霊者メスタポ', 'ms')]; st.players.u.deck = [mk('青銅の鎧', 'd1'), mk('青銅の鎧', 'd2'), mk('青銅の鎧', 'd3'), mk('青銅の鎧', 'd4')];
  A.set('askPick', async () => { throw new Error('見られない'); });
  const plan = A.get('specialPlan')(A.byName('サブマリン・プロジェクト').text.find((t) => /上から4枚/.test(t)), { k: 'csp' });
  assert.match(plan.desc, /山札を見る効果は何もしない/);
  await plan.run();
  assert.deepStrictEqual(moves, []);
  st.players.v.battle = [];
  // 戦技の化身：クリーチャーかクロスギアだけ。見せて手札へ、その後シャッフル
  st.players.u.deck = [mk('青銅の鎧', 'd1'), mk('ホーリー・スパーク', 'd2'), mk('エメラルド・クロー', 'd3')];
  let cands; A.set('askPick', async (t, cs) => { cands = cs.map((c) => c.k); return [cs[1].k]; });
  await A.get('specialPlan')(A.byName('戦技の化身').text.find((t) => /山札を見る/.test(t)), { k: 'csg' }).run();
  assert.deepStrictEqual(cands, ['cd1', 'cd3']); assert.deepStrictEqual(moves, [['cd3', 'hand', undefined]]); assert.strictEqual(sent.at(-1).t, 'shuffle');
  assert.ok(A.get('PARTIAL_MAY').test(A.byName('戦技の化身').text.find((t) => /山札を見る/.test(t))));
  // バルガゲイザー：めくれた進化ドラゴンは、進化元がなければ「そうでなければ」の墓地へ
  moves.length = 0; st.players.u.reveal = []; st.players.u.battle = [];
  st.players.u.deck = [mk('超竜ジャバハ', 'j1')];
  A.set('send', (a) => { sent.push(a); if (a.t === 'revealTop') st.players.u.reveal.push(st.players.u.deck.shift()); });
  A.set('waitFor', async (f) => f());
  const bg = A.byName('紅神龍バルガゲイザー').text.find((t) => /表向き/.test(t));
  await A.get('revealPlan')(bg).run();
  assert.deepStrictEqual(moves, [['cj1', 'grave', undefined]]);
  // メスタポ：表向きにする効果も止める
  moves.length = 0; st.players.v.battle = [mk('巡霊者メスタポ', 'ms2')]; st.players.u.deck = [mk('ボルシャック・ドラゴン', 'j2')]; const n0 = sent.length;
  await A.get('revealPlan')(bg).run();
  assert.ok(!sent.slice(n0).some((a) => a.t === 'revealTop'), '表向きにしない'); assert.deepStrictEqual(moves, []);
  // ヘル・スラッシュ：見る部分は止まり、相手のシャッフルは行う（相手に頼む）
  const hs = A.get('specialPlan')(A.byName('ヘル・スラッシュ').text[0], { k: 'chs' });
  await hs.run();
  assert.deepStrictEqual([sent.at(-1).t, sent.at(-1).kind, sent.at(-1).to], ['ask', 'shuffle', 'v']);
  st.players.v.battle = [];
});

test('DM14-16 #8：光器ドミニカのアンタップがターンの終わりの一覧に入る', () => {
  const A = load();
  const st = A.bt.state, mk = (n, i, o = {}) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [], ...o });
  st.players.u.battle = [mk('光器ドミニカ', 'dm', { tapped: true })];
  st.active = 'v'; st.attackersThisTurn = { v: 1 };
  const items = A.get('endItems')();
  assert.ok(items.some((x) => /アンタップ/.test(x.desc) && x.cardId === A.byName('光器ドミニカ').id));
  st.attackersThisTurn = {};
  assert.ok(!A.get('endItems')().some((x) => x.cardId === A.byName('光器ドミニカ').id), '相手が攻撃していなければ出ない');
});

test('見直し #4：殴神兵ブロンクスは選べないクリーチャーも、一番小さければ破壊できる', async () => {
  const A = load();
  const st = A.bt.state, mk = (n, i) => ({ k: 'c' + i, id: A.byName(n).id, tapped: false, gears: [], under: [] });
  st.players.u.battle = [mk('ボルシャック・ドラゴン', 'b1')];
  st.players.v.battle = [mk('光器ペトローバ', 'pt'), mk('ボルシャック・ドラゴン', 'b2')];
  const pw = A.get('R').power(st, st.players.v.battle[0]);
  const moves = []; let cands = null;
  A.set('mv', (k, to) => moves.push([k, to])); A.set('sleep', async () => {});
  A.set('askPick', async (t, cs) => { cands = cs.map((c) => c.k); return [cs[0].k]; });
  await A.get('specialPlan')(A.byName('殴神兵ブロンクス').text.find((t) => /一番小さい/.test(t)), { k: 'cbx' }).run();
  assert.ok(pw < 6000);
  assert.deepStrictEqual(moves, [['cpt', 'grave']], '選べないペトローバでも、一番小さいので破壊');
  // 同じパワーが複数なら、選べないものも含めて使った側が決める
  st.players.u.battle.push(mk('光器ペトローバ', 'p2')); moves.length = 0;
  await A.get('specialPlan')(A.byName('殴神兵ブロンクス').text.find((t) => /一番小さい/.test(t)), { k: 'cbx' }).run();
  assert.deepStrictEqual(cands.sort(), ['cp2', 'cpt']);
});
