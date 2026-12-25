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
