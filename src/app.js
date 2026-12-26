/* DM Pack Simulator - 画面（DOM）。ロジックは engine.js、保存は storage.js */
(async function () {
  'use strict';
  const CARDS = JSON.parse(document.getElementById('data-cards').textContent);
  // 効果のデータ（カードの文を読み取った結果。tools/build-effects.js で作る）
  DMEffects.useData(JSON.parse(document.getElementById('data-effects').textContent));
  const SETS = JSON.parse(document.getElementById('data-sets').textContent);
  const STARTER = JSON.parse(document.getElementById('data-starter').textContent).decks;
  // クラシック05のデッキ構築の制限（制限カード・お助けカード）
  const REGULATION = JSON.parse(document.getElementById('data-regulation').textContent);
  DMBattle.setRegulation(REGULATION);
  const isRestricted = (c) => REGULATION.restricted.includes(c.name);
  const isHelper = (c) => REGULATION.helper.includes(c.name);
  const regTag = (c) => (isRestricted(c) ? h('span.reg-tag.restricted', { title: `制限カード：同名カードはデッキに${REGULATION.restrictedMax}枚まで` }, '制限')
    : isHelper(c) ? h('span.reg-tag.helper', { title: `お助けカード：お助けカードはデッキに合計${REGULATION.helperMax}枚まで` }, 'お助け') : null);
  /**
   * 初期デッキ（構築済みデッキ DMC-05〜07）を入れる。まだ入れていないデータ（初回・リセット後）のときだけ。
   * 削除したデッキは、リセットするまで戻らない
   */
  function seedStarterDecks() {
    // 初期デッキから外した構築済みデッキ（編集していないもの）は、入っていたら取り除く
    const removed = data.decks.filter((d) => d.starter && !STARTER.some((x) => x.code === d.starter));
    if (removed.length) data.decks = data.decks.filter((d) => !removed.includes(d));
    if (data.starterSeeded) return removed.length > 0;
    const now = Date.now();
    for (const d of STARTER) if (!data.decks.some((x) => x.id === d.id)) data.decks.push({ id: d.id, name: d.name, cards: { ...d.cards }, starter: d.code, createdAt: now, updatedAt: now });
    data.starterSeeded = true;
    return true;
  }
  const engine = DMEngine.createEngine(CARDS, SETS);
  const RAR_ORDER = ['SR', 'VR', 'R', 'UC', 'C']; // パックの封入レアリティ
  const CARD_RAR_ORDER = [...RAR_ORDER, 'P'];   // 表示・並べ替え用（P = プロモ）
  /** パック以外（プロモ・構築済みデッキ・特別なパック）は最初から各4枚所持している扱い */
  const EXTRA_SET = 'EXTRA', EXTRA_COUNT = 4;
  const ORIGIN_NAME = { promo: 'プロモ', deck: '構築済みデッキ', special: '特別なパック' };
  const RAR_NAME = { SR: 'スーパーレア', VR: 'ベリーレア', R: 'レア', UC: 'アンコモン', C: 'コモン', P: 'プロモ' };
  const CIVS = ['光', '水', '闇', '火', '自然'];
  const LOOSE_MAX = 240; // バラパックで一度に開けられる数
  const MODE_NAME = { single: '1パック', loose: 'バラパック', random: 'ランダムバラパック', box: 'ボックス' };
  /** 開封の見出し（ランダムは弾をまたぐので弾IDを付けない） */
  const openingTitle = (o) => (o.mode === 'random' ? '' : o.set + ' ') + MODE_NAME[o.mode];
  const $ = (s, r = document) => r.querySelector(s);
  const CIV_VAR = { '光': '--light', '水': '--water', '闇': '--dark', '火': '--fire', '自然': '--nature' };
  const CIV_CHAR = { '光': '光', '水': '水', '闇': '闇', '火': '火', '自然': '自' };
  /** 文明の色（多色なら2色目を --civ2 に） */
  const civStyle = (c) => `--civ:var(${CIV_VAR[c.civ[0]]});--civ2:var(${CIV_VAR[c.civ[c.civ.length - 1]]})` + (c.civ.length > 1 ? ';--civb:linear-gradient(var(--civ),var(--civ2))' : '');

  /** 安全なDOM生成: h('div.cls', {attr}, children...) */
  function h(tag, attrs, ...kids) {
    const [t, ...cls] = tag.split('.');
    const el = document.createElement(t || 'div');
    if (cls.length) el.className = cls.join(' ');
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className += ' ' + v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return el;
  }

  // ---------- 状態 ----------
  let store = DMStorage.localStore();
  let data = await store.load();
  let recipes = await store.loadRecipes(); // デッキレシピ（所持データとは別保存）
  if (seedStarterDecks()) await store.save(data);
  const ui = {
    tab: 'home', guide: 'howto', set: SETS.sets[0].id, mode: 'single', looseN: 5,
    current: null, revealed: 0, // 開封中の結果
    filter: { set: '', civ: '', rarity: '', type: '', kw: '', race: '', cost: '', q: '', owned: 'owned', sort: 'no' },
    deck: null, // 編集中のデッキ／レシピの下書き（保存するまで反映しない）
    deckView: 'decks', // デッキタブの表示: decks | recipes
    deckFilter: { set: '', civ: '', cost: '', type: '', kw: '', race: '', q: '', owned: '', sort: 'no', page: 0 },
  };
  if (new URLSearchParams(location.search).get('room')) ui.tab = 'battle';
  function setSaveState(t) { $('#save-state').textContent = t; }
  setSaveState('保存先: このブラウザ');
  DMStorage.openStore().then(async (s) => {
    if (s.kind !== 'cloud') return;
    const cloud = await s.load();
    // 初回だけ: クラウドが空でブラウザに記録があれば引き継ぐ
    if (!cloud.stats.cards && data.stats.cards) { await s.save(data); } else data = cloud;
    const cr = await s.loadRecipes();
    if (!cr.length && recipes.length) await s.saveRecipes(recipes); else recipes = cr;
    store = s; if (seedStarterDecks()) persist();
    setSaveState('保存先: アカウント（どの端末でも同じ所持リスト）'); render();
  });
  async function persistRecipes() {
    try { await store.saveRecipes(recipes); } catch (e) { toast('レシピの保存に失敗しました'); console.error(e); }
  }
  async function persist() {
    try { await store.save(data); } catch (e) { toast('保存に失敗しました'); console.error(e); }
  }

  // ---------- 共通部品 ----------
  function cardTile(c, opts = {}) {
    const owned = groupCount(c);
    return h('button.card', {
      class: (c.civ.length > 1 ? 'multi' : '') + (opts.dim && !owned ? ' unowned' : '') + (opts.hit && (c.rarity === 'SR' || c.rarity === 'VR') ? ` hit-${c.rarity}` : '') + (opts.anim ? ' reveal' : ''),
      style: civStyle(c) + (opts.delay != null ? `;animation-delay:${opts.delay}ms` : ''),
      onclick: opts.onclick || (() => showCard(c)), type: 'button', title: opts.tip ? null : c.name, 'data-cid': opts.tip ? c.id : null,
    },
      opts.isNew ? h('span.badge-new', null, 'NEW') : null,
      opts.deckN ? h('span.badge-deck', null, 'デッキ×' + opts.deckN) : null,
      opts.reg !== false && (isRestricted(c) || isHelper(c)) ? h('span.badge-reg', null, regTag(c)) : null,
      opts.onclick ? h('span.info', { title: 'カードの詳細', onclick: (e) => { e.stopPropagation(); showCard(c); } }, '詳細') : null,
      h('div.top', null, h('span.cost', null, c.cost), h('span.rar', { class: c.rarity }, c.rarity), h('span.meta', null, c.id)),
      h('div.name', null, c.name),
      h('div.meta', null, c.type + (c.races.length ? '・' + c.races.join(' / ') : '')),
      printsOf(c).length > 1 ? h('div.prints', null, printsOf(c).map((p) => h(p.id === c.id ? 'span.cur' : 'span', null, p.set))) : null,
      h('div.pow', null, h('b', null, c.power ? c.power : ''), opts.count != null ? h('span.count', null, '×' + opts.count) : null),
    );
  }
  let modalKw = null; // カード詳細の窓で開いているキーワード能力の説明
  function showCard(c, kw = null) {
    modalKw = kw;
    const m = $('#modal');
    const open = modalKw ? kwHelpOf(modalKw.w) : null;
    const box = h('div.box', { style: civStyle(c), onclick: (e) => e.stopPropagation() },
      h('div.row', null, h('span.rar', { class: c.rarity }, RAR_NAME[c.rarity]), h('span.note', null, c.id + '　' + setLabel(c))),
      h('h2', null, c.name), c.ruby ? h('div.card-ruby', null, c.ruby) : null,
      h('dl', null,
        h('dt', null, '文明'), h('dd', null, c.civ.join(' / ') + (c.civ.length > 1 ? '（多色）' : '')),
        h('dt', null, 'コスト'), h('dd', null, c.cost),
        h('dt', null, 'タイプ'), h('dd', null, c.type),
        c.races.length ? [h('dt', null, '種族'), h('dd', null, c.races.join(' / '))] : null,
        c.power ? [h('dt', null, 'パワー'), h('dd', null, c.power)] : null,
        isExtra(c) ? [h('dt', null, '入手'), h('dd', null, c.source)] : null,
        printsOf(c).length > 1 ? [h('dt', null, '収録'), h('dd', null, h('ul.prints-list', null, printsOf(c).map((p) =>
          h(p.id === c.id ? 'li.cur' : 'li', null, h('b', null, p.set), ` ${setById(p.set).name}`, h('span.note', null, `　${p.id}・${p.id === rootOf(p) ? '初収録' : '再録'}・所持${ownedCount(p)}枚`)))))] : null,
        isRestricted(c) || isHelper(c) ? [h('dt', null, 'デッキ構築'), h('dd', null, isRestricted(c) ? `制限カード（同名カードはデッキに${REGULATION.restrictedMax}枚まで）` : `お助けカード（お助けカードはデッキに合計${REGULATION.helperMax}枚まで）`)] : null,
        h('dt', null, '所持'), h('dd', null, groupCount(c) + '枚' + (isExtra(c) ? '（最初から所持）' : printsOf(c).length > 1 ? '（全収録弾の合計）' : '')),
      ),
      h('div.label', null, '効果'),
      h('div.text.cd-text', null, c.text.length ? c.text.map((t) => h('p', null, kwText(t, c.id, modalKw, (v) => showCard(c, v)))) : h('p.note', null, '（能力なし）')),
      open ? h('div.kw-help', null, h('b', null, open[1]), h('div', null, open[2])) : null,
      h('div.row', { style: 'margin-top:14px;justify-content:flex-end' }, h('button.btn', { onclick: closeModal }, '閉じる')),
    );
    m.replaceChildren(box); m.classList.add('on');
  }
  // 確認画面の文の中の「カード名」は、マウスを乗せるとカードの詳細が出るようにする（カード名でないかぎかっこはそのまま）
  let cardNameIndex = null;
  function msgNodes(msg) {
    if (typeof msg !== 'string') return msg;
    if (!cardNameIndex) { cardNameIndex = new Map(); for (const c of CARDS.cards) if (!cardNameIndex.has(c.name)) cardNameIndex.set(c.name, c.id); }
    const out = [];
    let last = 0;
    for (const m of msg.matchAll(/「([^「」]+)」/g)) {
      const id = cardNameIndex.get(m[1]);
      if (!id) continue;
      if (m.index > last) out.push(msg.slice(last, m.index));
      out.push(h('b.card-ref', { 'data-cid': id }, m[0]));
      last = m.index + m[0].length;
    }
    if (!out.length) return msg;
    if (last < msg.length) out.push(msg.slice(last));
    return out;
  }
  function askConfirm(msg, okLabel, cancelLabel = 'やめる') {
    return new Promise((resolve) => {
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
        h('p', { style: 'margin-top:0;white-space:pre-wrap' }, msgNodes(msg)),
        h('div.row', { style: 'justify-content:flex-end' }, h('button.btn', { onclick: () => done(false) }, cancelLabel), h('button.btn.primary', { onclick: () => done(true) }, okLabel)));
      $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      pendingModal = () => resolve(false);
    });
  }
  /** 複数の選択肢から選ぶ。choices: [[値, ラベル, primary?], ...]。閉じたら null */
  function askChoice(...args) { return trackAsk(askChoice0(...args)); }
  function askChoice0(msg, choices) {
    return new Promise((resolve) => {
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
        h('p', { style: 'margin-top:0;white-space:pre-wrap' }, msgNodes(msg)),
        h('div.row', { style: 'justify-content:flex-end;gap:8px' }, choices.map(([v, t, primary]) => h(primary ? 'button.btn.primary' : 'button.btn', { onclick: () => done(v) }, t))));
      $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      pendingModal = () => resolve(null);
    });
  }
  /** 名前を入力してもらう。やめたら null */
  function askName(msg, value, suggestions) {
    return new Promise((resolve) => {
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const input = h('input.text', { value: value || '', maxlength: 40, list: suggestions ? 'ask-name-list' : null });
      const dl = suggestions ? h('datalist', { id: 'ask-name-list' }, suggestions.map((n) => h('option', { value: n }))) : null;
      const ok = () => { const v = input.value.trim(); if (v) done(v); else input.focus(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) ok(); });
      const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
        h('p', { style: 'margin-top:0' }, msg), input, dl,
        h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' }, h('button.btn', { onclick: () => done(null) }, 'やめる'), h('button.btn.primary', { onclick: ok }, '決定')));
      $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      pendingModal = () => resolve(null);
      setTimeout(() => { input.focus(); input.select(); });
    });
  }
  let pendingModal = null;
  function closeModal() { if (pendingModal) { const f = pendingModal; pendingModal = null; f(); } $('#modal').classList.remove('on'); try { if (bt.asking) setTimeout(() => { try { syncBusy(); } catch (e) { /* 対戦外 */ } }, 300); } catch (e) { /* 起動中 */ } }
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2200); }
  const setById = (id) => engine.setsById[id];
  const card = (id) => engine.cardsById[id];
  const isExtra = (c) => c.set === EXTRA_SET;
  /** 所持枚数（パック以外は固定、それ以外は開封で集めた枚数） */
  const ownedCount = (c) => (isExtra(c) ? EXTRA_COUNT : data.collection[c.id] || 0);
  const setLabel = (c) => (isExtra(c) ? `パック以外（${ORIGIN_NAME[c.origin]}）` : setById(c.set).name);
  const EXTRA_CARDS = CARDS.cards.filter(isExtra);
  /** 再録カードのまとめ：初収録カードのIDをキーに、収録されたすべての版（弾順） */
  const rootOf = (c) => c.reprintOf || c.id;
  const PRINTS = {};
  for (const c of CARDS.cards) (PRINTS[rootOf(c)] ||= []).push(c);
  for (const k in PRINTS) PRINTS[k].sort((a, b) => (a.id < b.id ? -1 : 1));
  const printsOf = (c) => PRINTS[rootOf(c)];
  const ORIGINALS = CARDS.cards.filter((c) => !c.reprintOf);
  /** 並び順。どれもカード番号を第2キーにする（初期はカード番号順） */
  const byNo = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const powerOf = (c) => parseInt(c.power || '-1', 10); // パワーなし（呪文など）は最後
  /** 文明順：光→水→闇→火→自然の単色、そのあと多色（1色目→2色目の順） */
  const civKey = (c) => (c.civ.length > 1 ? 100 : 0) + c.civ.reduce((k, cv) => k * 10 + CIVS.indexOf(cv), 0);
  const CARD_SORTS = {
    no: () => 0,
    cost: (a, b) => a.cost - b.cost,
    civ: (a, b) => civKey(a) - civKey(b),
    power: (a, b) => powerOf(b) - powerOf(a),
  };
  /** 弾の絞り込み（所持リスト・デッキ編集で共通）。値は 弾ID / EXTRA / EXTRA:入手元 */
  const SET_FILTER_OPTIONS = [['', 'すべて'], ...SETS.sets.map((s) => [s.id, s.id]), ['EXTRA', `パック以外（${EXTRA_CARDS.length}種）`], ['EXTRA:promo', '　プロモ'], ['EXTRA:deck', '　構築済みデッキ'], ['EXTRA:special', '　特別なパック']];
  const inSetFilter = (c, v) => { if (!v) return true; const [fs, fo] = v.split(':'); return c.set === fs && (!fo || c.origin === fo); };
  const SORT_OPTIONS = [['no', 'カード番号'], ['cost', 'コスト順'], ['civ', '文明順'], ['power', 'パワー順']];
  const cardSorter = (key) => { const f = CARD_SORTS[key] || CARD_SORTS.no; return (a, b) => f(a, b) || byNo(a, b); };
  /** 所持枚数（再録は初収録・再録をまとめた累計） */
  const groupCount = (c) => printsOf(c).reduce((a, p) => a + ownedCount(p), 0);
  const sortPack = (ids) => ids.slice().sort((a, b) => RAR_ORDER.indexOf(card(b).rarity) - RAR_ORDER.indexOf(card(a).rarity));

  function summaryStats(packs, newIds) {
    const s = engine.summarize(packs);
    return h('div.summary', null,
      h('div.stat', null, h('b', null, s.packs), h('span', null, 'パック')),
      h('div.stat', null, h('b', null, s.cards), h('span', null, '枚')),
      RAR_ORDER.map((r) => h('div.stat', null, h('b', null, s.byRarity[r] || 0), h('span', null, r))),
      h('div.stat', null, h('b', null, s.kinds), h('span', null, '種類')),
      h('div.stat', null, h('b', null, s.dupes), h('span', null, 'この開封内のダブり')),
      newIds ? h('div.stat', null, h('b', null, newIds.size), h('span', null, '新しく手に入った種類')) : null,
    );
  }

  /** ランダム開封で選ばれた弾の内訳（それ以外は何も出さない） */
  function setBreakdown(o) {
    if (!o.packSets) return null;
    const cnt = {};
    for (const s of o.packSets) cnt[s] = (cnt[s] || 0) + 1;
    return h('div.rates', null, h('span.note', null, '選ばれた弾：'),
      Object.keys(cnt).sort().map((s) => h('span.chip', null, `${s} ×${cnt[s]}`)));
  }

  // ---------- 開封タブ ----------
  function doOpen() {
    const seed = (Math.random() * 2 ** 32) >>> 0;
    let packs, packSets = null;
    if (ui.mode === 'random') ({ packs, packSets } = engine.openRandomLoosePacks(SETS.sets.map((x) => x.id), ui.looseN, seed));
    else if (ui.mode === 'single') packs = engine.openSinglePack(ui.set, seed);
    else if (ui.mode === 'loose') packs = engine.openLoosePacks(ui.set, ui.looseN, seed);
    else packs = engine.openBox(ui.set, seed);
    const before = data.collection;
    const newIds = new Set(packs.flat().filter((id) => !before[id]));
    const newKeys = new Set(); const seen = new Set(); // NEWは最初に出た1枚だけ
    packs.forEach((p, i) => p.forEach((id) => { if (newIds.has(id) && !seen.has(id)) { seen.add(id); newKeys.add(i + ':' + id); } }));
    const opening = { id: 'o' + Date.now().toString(36), at: new Date().toISOString(), set: packSets ? 'RANDOM' : ui.set, mode: ui.mode, seed, packs };
    if (packSets) opening.packSets = packSets;
    data = DMStorage.applyOpening(data, opening);
    persist();
    ui.current = { opening, newIds, newKeys };
    ui.revealed = ui.mode === 'box' ? 0 : packs.length;
    render();
  }

  function renderOpen() {
    const cfg = setById(ui.set);
    const exp = engine.expectedPerPack(ui.set);
    const box = cfg.boxSlots.rare;
    const ctrl = h('div.panel', null,
      h('div.row', null,
        h('div', null, h('div.label', null, '弾'),
          ui.mode === 'random' ? h('div', { style: 'padding:8px 0', class: 'note' }, `全${SETS.sets.length}弾（${SETS.sets[0].id}〜${SETS.sets[SETS.sets.length - 1].id}）からランダム`) :
          h('select', { onchange: (e) => { ui.set = e.target.value; ui.current = null; render(); } },
            SETS.sets.map((s) => h('option', { value: s.id, selected: s.id === ui.set }, `${s.id} ${s.name}`)))),
        h('div', null, h('div.label', null, '開封方法'),
          h('div.seg', null, ['single', 'loose', 'random', 'box'].map((m) =>
            h('button', { class: ui.mode === m ? 'on' : '', onclick: () => { ui.mode = m; render(); } }, MODE_NAME[m])))),
        (ui.mode === 'loose' || ui.mode === 'random') ? h('div', null, h('div.label', null, 'パック数'),
          h('input', { type: 'number', min: 1, max: LOOSE_MAX, value: ui.looseN, style: 'width:90px',
            onchange: (e) => { ui.looseN = Math.max(1, Math.min(LOOSE_MAX, parseInt(e.target.value, 10) || 1)); e.target.value = ui.looseN; } })) : null,
        h('div', { style: 'align-self:flex-end' }, h('button.btn.primary', { onclick: doOpen }, '開封する')),
      ),
      h('div.rates', null,
        h('span.note', null, ui.mode === 'box'
          ? `1BOX ${cfg.packsPerBox}パック確定：SR ${box.SR}枚・VR ${box.VR}枚・R ${box.R}枚（レア枠の残り${box.UC}枠はUC）`
          : ui.mode === 'random'
            ? `パックごとに弾を等確率で選び、その弾のバラパックを開封（どの弾も封入率は同じなので期待枚数も同じ）：`
            : `1パックの期待枚数（BOX保証なし・別々のBOXから1パックずつ抜く想定）：`),
        ui.mode !== 'box' ? RAR_ORDER.map((r) => h('span.chip', null, h('span.rar', { class: r }, r), (exp[r] || 0) >= 1 ? (exp[r]).toFixed(2) + '枚' : `${(exp[r] * 100).toFixed(1)}%（約${Math.round(1 / exp[r])}パックに1枚）`)) : null,
      ),
    );
    const out = [ctrl];
    const cur = ui.current;
    if (cur) {
      const { opening, newIds, newKeys } = cur;
      const res = h('div.panel', null);
      const head = h('div.row', { style: 'justify-content:space-between;margin-bottom:10px' },
        h('div', null, h('b', null, `${openingTitle(opening)}開封`), h('span.note', { style: 'margin-left:8px' }, `${ui.revealed}/${opening.packs.length}パック開封済み`)));
      if (ui.revealed < opening.packs.length) {
        head.append(h('div.row', null,
          h('button.btn.primary', { onclick: () => { ui.revealed++; render(); } }, '次のパックを開ける'),
          h('button.btn', { onclick: () => { ui.revealed = opening.packs.length; render(); } }, 'すべて開ける')));
      }
      res.append(head);
      if (opening.mode === 'box') {
        res.append(h('div.sealed', null, opening.packs.map((p, i) => h('div.p', { class: i < ui.revealed ? 'open' : i === ui.revealed ? 'next' : '' }, i + 1))));
      }
      const shown = opening.packs.slice(0, ui.revealed);
      if (ui.revealed === opening.packs.length) res.append(...[summaryStats(opening.packs, newIds), setBreakdown(opening), h('div', { style: 'height:14px' })].filter(Boolean)); // setBreakdown はランダム開封以外で null（append は null を「null」と書いてしまう）
      // 新しく開けたパックを上に
      const list = h('div.packs', null);
      const lastIdx = ui.revealed - 1;
      for (let i = shown.length - 1; i >= 0; i--) {
        const anim = opening.mode !== 'box' || i === lastIdx;
        list.append(h('div', null,
          h('div.pack-head', null, `パック ${i + 1}`, opening.packSets ? h('span.chip', null, `${opening.packSets[i]} ${setById(opening.packSets[i]).name}`) : null),
          h('div.pack-grid', null, sortPack(shown[i]).map((id, k) => cardTile(card(id), { hit: true, isNew: newKeys.has(i + ':' + id), anim, delay: anim ? k * 90 : null })))));
      }
      res.append(list);
      out.push(res);
    }
    return out;
  }

  // ---------- キーワード能力のフィルター ----------
  const kwCache = new Map();
  /** カードのキーワード能力（判定は DMEffects.keywordsOf。カードごとに1回だけ計算） */
  const kwOf = (c) => { let r = kwCache.get(c.id); if (!r) { r = DMEffects.keywordsOf(c); kwCache.set(c.id, r); } return r; };
  /** プルダウンの選択肢（件数は絞り込んだ後の一覧の表示件数で分かるので出さない） */
  const KW_OPTIONS = [['', 'すべて'], ...DMEffects.KEYWORDS.map((k) => [k.key, k.label])];
  // 自動テストで盤面を読むための入口（読むだけ。操作はしない）
  window.__dmState = () => ({ state: bt.state, me: bt.net && bt.net.uid, locked: effLock(), n: (bt.actions || []).length, last: (bt.actions || []).slice(-6).map((a) => a.t + (a.kind ? ':' + a.kind : '') + (a.v != null ? ':' + a.v : '') + '@' + String(a.by).slice(-4)), renders: bt.renders || 0, renderMs: Math.round(bt.renderMs || 0), replayMs: Math.round(bt.replayMs || 0), why: JSON.stringify({ effBusy: !!bt.effBusy, q: (bt.effQueue || []).map((x) => x.cardId + ':' + x.timing), asks: ((bt.state && bt.state.asks) || []).filter((a) => !a.done).map((a) => a.kind + ':' + (a.by === (bt.net && bt.net.uid))), busy: bt.state && bt.state.busy, log: bt.state && bt.state.log.slice(-8).map((l) => l.text), askRaw: ((bt.state && bt.state.asks) || []).filter((a) => !a.done) }) });
  // カードの文から値を読む処理（ブラウザに依存しない。tools/build-effects.js でも使う）
  DMParse.useRaces(CARDS.cards.flatMap((c) => c.races));
  const { CIV_RE, parseTarget, BUFF_KW, parseBuff, DELAY_RE, splitDelayed, parseAsk, splitCond, isCostLine, parseReveal } = DMParse;
  /** 種族のフィルター：カードに書かれた種族を1つずつ（「A/B」のカードは A でも B でも出る）。五十音順 */
  const RACE_OPTIONS = [['', 'すべて'], ...[...new Set(CARDS.cards.flatMap((c) => c.races))].sort((a, b) => a.localeCompare(b, 'ja')).map((r) => [r, r])];
  /**
   * 検索欄：入力が止まってから一覧を描き直す。日本語の変換中（IME）は描き直さない
   * （描き直すと入力欄が作り直されて、変換前の文字が確定してしまうため）。変換が終わった時に描き直す
   */
  function searchBox(f, keep, placeholder, after) {
    let t = null;
    const go = (e) => {
      f.q = e.target.value; if (after) after();
      clearTimeout(t);
      t = setTimeout(() => { if (!composing) render(); }, 250);
    };
    return h('input', { type: 'search', value: f.q, placeholder, 'data-keep': keep,
      oninput: (e) => { if (e.isComposing || composing) { f.q = e.target.value; return; } go(e); },
      oncompositionstart: () => { composing = true; },
      oncompositionend: (e) => { composing = false; go(e); } });
  }
  let composing = false;

  // ---------- 所持リスト ----------
  function renderCollection() {
    const f = ui.filter;
    const sel = (key, label, opts) => h('div', null, h('div.label', null, label),
      h('select', { onchange: (e) => { f[key] = e.target.value; render(); } }, opts.map(([v, t]) => h('option', { value: v, selected: f[key] === v }, t))));
    const filters = h('div.panel', null, h('div.filters', null,
      sel('set', '弾', SET_FILTER_OPTIONS),
      sel('civ', '文明', [['', 'すべて'], ...CIVS.map((c) => [c, c + '（多色含む）']), ['mono', '単色のみ'], ['multi', '多色のみ']]),
      sel('rarity', 'レアリティ', [['', 'すべて'], ...CARD_RAR_ORDER.map((r) => [r, r])]),
      sel('type', 'タイプ', [['', 'すべて'], ...[...new Set(CARDS.cards.map((c) => c.type))].map((t) => [t, t])]),
      sel('kw', 'キーワード能力', KW_OPTIONS),
      sel('race', '種族', RACE_OPTIONS),
      sel('cost', 'コスト', [['', 'すべて'], ...[1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), String(n)]), ['8+', '8以上']]),
      sel('owned', '表示', [['owned', '所持カードのみ'], ['all', '未所持も表示'], ['missing', '未所持のみ'], ['dupes', '2枚以上']]),
      sel('sort', '並び順', [...SORT_OPTIONS, ['rarity', 'レアリティ順'], ['count', '所持数順'], ['name', '名前順']]),
      h('div', null, h('div.label', null, '検索（名前・種族・効果）'),
        searchBox(f, 'colsearch', '例: ブロッカー（読みでも探せます）')),
    ));
    const q = f.q.trim();
    // 弾指定なし：再録は初収録の1枚にまとめる／弾指定あり：その弾の版として表示
    let list = (f.set ? CARDS.cards : ORIGINALS).filter((c) => {
      const n = groupCount(c);
      if (f.owned === 'owned' && !n) return false;
      if (f.owned === 'missing' && n) return false;
      if (f.owned === 'dupes' && n < 2) return false;
      if (f.set) {
        const [fs, fo] = f.set.split(':');
        if (c.set !== fs || (fo && c.origin !== fo)) return false;
      }
      if (f.civ === 'mono' ? c.civ.length > 1 : f.civ === 'multi' ? c.civ.length < 2 : f.civ && !c.civ.includes(f.civ)) return false;
      if (f.rarity && c.rarity !== f.rarity) return false;
      if (f.type && c.type !== f.type) return false;
      if (f.kw && !kwOf(c).includes(f.kw)) return false;
      if (f.race && !c.races.includes(f.race)) return false;
      if (f.cost && (f.cost === '8+' ? c.cost < 8 : c.cost !== +f.cost)) return false;
      if (q && !(c.name + (c.ruby || '') + c.races.join() + c.text.join()).includes(q)) return false;
      return true;
    });
    const cmp = {
      ...CARD_SORTS,
      rarity: (a, b) => CARD_RAR_ORDER.indexOf(a.rarity) - CARD_RAR_ORDER.indexOf(b.rarity),
      count: (a, b) => groupCount(b) - groupCount(a), name: (a, b) => a.name.localeCompare(b.name, 'ja'),
    }[f.sort];
    list = list.slice().sort((a, b) => cmp(a, b) || byNo(a, b));
    const ownedKinds = ORIGINALS.filter((c) => groupCount(c)).length;
    const ownedTotal = CARDS.cards.reduce((a, c) => a + ownedCount(c), 0);
    return [filters, h('div.panel', null,
      h('div.row', { style: 'justify-content:space-between;margin-bottom:12px' },
        h('span', null, `${list.length}件表示`), h('span.note', null, `所持 ${ownedKinds}/${ORIGINALS.length}種・合計${ownedTotal}枚（再録は1種として数えます）`)),
      list.length ? h('div.cards', null, list.map((c) => cardTile(c, { dim: true, count: groupCount(c), tip: true })))
        : h('div.empty', null, data.stats.cards ? '条件に合うカードはありません' : 'まだカードがありません。「開封」タブでパックを開けてみましょう'))];
  }

  // ---------- 履歴 ----------
  function renderHistory() {
    if (!data.history.length) return [h('div.panel', null, h('div.empty', null, '開封履歴はまだありません'))];
    return [h('div.panel', null,
      h('div.note', { style: 'margin-bottom:10px' }, `直近${DMStorage.HISTORY_MAX}回分の開封を記録しています（所持リストと集計は全期間）`),
      data.history.map((o) => {
        const s = engine.summarize(o.packs);
        const hits = o.packs.flat().filter((id) => ['SR', 'VR'].includes(card(id).rarity));
        return h('details.hist-item', null,
          h('summary', null, h('b', null, openingTitle(o)), h('span.note', null, new Date(o.at).toLocaleString('ja-JP')),
            h('span.chip', null, `${s.packs}パック`), h('span.chip', null, h('span.rar.SR', null, 'SR'), s.byRarity.SR || 0), h('span.chip', null, h('span.rar.VR', null, 'VR'), s.byRarity.VR || 0),
            hits.length ? h('span.note', null, hits.map((id) => card(id).name).join('、')) : null),
          h('div.body', null, summaryStats(o.packs), setBreakdown(o), h('div', { style: 'height:10px' }),
            h('div.cards', null, Object.entries(s.byCard).sort((a, b) => RAR_ORDER.indexOf(card(a[0]).rarity) - RAR_ORDER.indexOf(card(b[0]).rarity) || (a[0] < b[0] ? -1 : 1))
              .map(([id, n]) => cardTile(card(id), { count: n })))));
      }))];
  }

  // ---------- 集計 ----------
  function renderStats() {
    const col = data.collection;
    const totalByR = {}; let total = 0, dupes = 0;
    for (const [id, n] of Object.entries(col)) { const r = card(id).rarity; totalByR[r] = (totalByR[r] || 0) + n; total += n; dupes += n - 1; }
    const overview = h('div.panel', null, h('div.summary', null,
      h('div.stat', null, h('b', null, data.stats.packs), h('span', null, '開封パック数')),
      h('div.stat', null, h('b', null, data.stats.boxes), h('span', null, 'うちボックス')),
      h('div.stat', null, h('b', null, total), h('span', null, '開封で入手した枚数')),
      h('div.stat', null, h('b', null, Object.keys(col).length), h('span', null, '開封で入手した種類')),
      h('div.stat', null, h('b', null, dupes), h('span', null, 'ダブり枚数')),
      RAR_ORDER.map((r) => h('div.stat', null, h('b', null, totalByR[r] || 0), h('span', null, r))),
      h('div.stat', null, h('b', null, `${EXTRA_CARDS.length}種×${EXTRA_COUNT}`), h('span', null, 'パック以外（最初から所持）'))));
    const rows = SETS.sets.map((s) => {
      const cs = CARDS.cards.filter((c) => c.set === s.id);
      const own = cs.filter((c) => groupCount(c));
      const byR = RAR_ORDER.map((r) => { const all = cs.filter((c) => c.rarity === r); return `${all.filter((c) => groupCount(c)).length}/${all.length}`; });
      const pct = Math.round(own.length / cs.length * 100);
      return h('tr', null, h('td', null, `${s.id} ${s.name}`), h('td', { style: 'min-width:120px' }, h('div.progress', null, h('i', { style: `width:${pct}%` })), h('span.note', null, `${own.length}/${cs.length}種（${pct}%）`)),
        byR.map((t) => h('td.n', null, t)), h('td.n', null, cs.reduce((a, c) => a + (col[c.id] || 0), 0)));
    });
    // パック以外は常に全種所持
    rows.push(h('tr', null, h('td', null, 'パック以外（プロモ・構築済みデッキ・特別なパック）'),
      h('td', { style: 'min-width:120px' }, h('div.progress', null, h('i', { style: 'width:100%' })), h('span.note', null, `${EXTRA_CARDS.length}/${EXTRA_CARDS.length}種（最初から所持）`)),
      RAR_ORDER.map(() => h('td.n', null, '—')), h('td.n', null, EXTRA_CARDS.length * EXTRA_COUNT)));
    const table = h('div.panel', null, h('div.label', null, '弾ごとのコンプリート状況'),
      h('div', { style: 'overflow-x:auto' }, h('table.t', null,
        h('thead', null, h('tr', null, h('th', null, '弾'), h('th', null, '収集率'), RAR_ORDER.map((r) => h('th', { style: 'text-align:right' }, r)), h('th', { style: 'text-align:right' }, '枚数'))),
        h('tbody', null, rows))));
    // 実際の出現率 vs 設定値（期待値）
    const per = {}; let packN = 0;
    for (const o of data.history) for (const p of o.packs) { packN++; for (const id of p) { const r = card(id).rarity; per[r] = (per[r] || 0) + 1; } }
    const exp = engine.expectedPerPack(SETS.sets[0].id);
    const rate = h('div.panel', null, h('div.label', null, `出現率の確認（履歴に残っている${packN}パック分）`),
      packN ? h('table.t', null, h('thead', null, h('tr', null, h('th', null, 'レアリティ'), h('th', { style: 'text-align:right' }, '実際（1パックあたり）'), h('th', { style: 'text-align:right' }, '設定上の期待値'))),
        h('tbody', null, RAR_ORDER.map((r) => h('tr', null, h('td', null, h('span.rar', { class: r }, r)), h('td.n', null, ((per[r] || 0) / packN).toFixed(3) + '枚'), h('td.n', null, (exp[r] || 0).toFixed(3) + '枚')))))
        : h('div.empty', null, 'まだ開封していません'));
    // データ管理
    const fileIn = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none', onchange: importFile });
    const manage = h('div.panel', null, h('div.label', null, 'データの書き出し・読み込み'),
      h('p.note', { style: 'margin-top:0' }, '所持リスト・履歴をJSONファイルにして保存できます。別のアプリに移すときもこのファイルを使います。'),
      h('div.row', null, h('button.btn', { onclick: exportFile }, 'JSONに書き出す'), h('button.btn', { onclick: () => fileIn.click() }, 'JSONを読み込む'), fileIn,
        h('button.btn.danger', { onclick: () => resetAll(false) }, '所持・履歴・集計をリセット（デッキレシピは残す）'),
        h('button.btn.danger', { onclick: () => resetAll(true) }, 'デッキレシピも含めてリセット')),
      h('p.note', null, `リセットすると所持リスト・履歴・集計・デッキが消えます。デッキレシピ（${recipes.length}個）は「デッキレシピも含めてリセット」のときだけ消えます。JSONの書き出し・読み込みにデッキレシピは含まれません（レシピは「デッキ」タブから1つずつ書き出せます）。`));
    return [overview, table, rate, manage];
  }
  async function exportFile() {
    downloadText(`dm-pack-sim-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1));
  }
  async function downloadText(filename, json) {
    try {
      const dl = window.claude && (await window.claude.use('downloads'));
      if (dl) { await dl.save({ filename, data: json }); return; }
    } catch (e) { console.warn(e); }
    const a = h('a', { href: URL.createObjectURL(new Blob([json], { type: 'application/json' })), download: filename });
    document.body.append(a); a.click(); a.remove();
  }
  function importFile(e) {
    const f = e.target.files[0]; if (!f) return;
    f.text().then(async (t) => {
      const d = JSON.parse(t);
      if (d.format !== 'dm-pack-sim') throw new Error('format');
      if (!(await askConfirm('今の所持リスト・履歴・デッキを、読み込んだファイルの内容で置き換えます（デッキレシピはそのまま残ります）。', '置き換える'))) return;
      data = DMStorage.normalize(d); seedStarterDecks(); persist(); render(); toast('読み込みました');
    }).catch(() => toast('このファイルは読み込めません')).finally(() => { e.target.value = ''; });
  }
  async function resetAll(withRecipes) {
    const msg = withRecipes
      ? `所持リスト・履歴・集計・デッキに加えて、デッキレシピ（${recipes.length}個）もすべて消します。元に戻せません。`
      : '所持リスト・履歴・集計・デッキを消します。デッキレシピは残るので、あとからデッキを作り直せます。元に戻せません。';
    if (!(await askConfirm(msg, withRecipes ? 'すべて消す' : 'リセットする'))) return;
    data = DMStorage.emptyData(); seedStarterDecks(); ui.current = null; ui.deck = null; persist();
    if (withRecipes) { recipes = []; persistRecipes(); }
    render(); toast('リセットしました');
  }


  // ---------- デッキ・デッキレシピ ----------
  const DECK_SIZE = DMBattle.DECK_SIZE, MAX_COPIES = DMBattle.MAX_COPIES;
  const deckTotal = (d) => Object.values(d.cards).reduce((a, n) => a + n, 0);
  /** デッキ（またはレシピ）の中身（初収録カードと枚数）。コスト→番号順 */
  const deckEntries = (d) => Object.entries(d.cards).filter(([id, n]) => n > 0 && card(id))
    .map(([id, n]) => ({ c: card(id), n })).sort((a, b) => byNo(a.c, b.c));
  /** 所持枚数が足りないカード。所持は初収録・再録の合計で数える */
  const deckShortage = (d) => deckEntries(d).filter(({ c, n }) => n > groupCount(c)).map(({ c, n }) => ({ c, n, own: groupCount(c), lack: n - groupCount(c) }));
  const deckLack = (d) => deckShortage(d).reduce((a, x) => a + x.lack, 0);
  /** 対戦に使う40枚のカードId */
  const deckCardList = (d) => deckEntries(d).flatMap(({ c, n }) => Array(n).fill(c.id));
  const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const recipeById = (id) => (id ? recipes.find((r) => r.id === id) : null);
  const cleanCards = (cards) => Object.fromEntries(Object.entries(cards).filter(([, n]) => n > 0));
  /** 「名前 (2)」のように、list の中で重ならない名前を作る */
  function uniqueName(name, list) {
    const used = new Set(list.map((x) => x.name));
    if (!used.has(name)) return name;
    for (let i = 2; ; i++) if (!used.has(`${name} (${i})`)) return `${name} (${i})`;
  }

  /** デッキ・レシピの制限違反（制限カード・お助けカード） */
  function deckIssues(d) {
    const counts = {};
    for (const { c, n } of deckEntries(d)) counts[c.name] = (counts[c.name] || 0) + n;
    return DMBattle.regulationIssues(counts);
  }
  const helperCount = (d) => deckEntries(d).filter(({ c }) => isHelper(c)).reduce((a, x) => a + x.n, 0);
  function regBadge(d) {
    const iss = deckIssues(d);
    return iss.length ? h('span.chip.ng', { title: iss.join('\n') }, `制限違反（${iss.length}件）`) : null;
  }
  function unownedBadge(d) {
    const lack = deckLack(d);
    return lack ? h('span.chip.warn', { title: '所持枚数が足りないカードがあります' }, `未所持カードあり（${lack}枚）`) : h('span.chip.ok', null, '所持カードのみ');
  }
  const countChip = (d) => { const t = deckTotal(d); return h('span.chip' + (t === DECK_SIZE ? '' : '.warn'), null, `${t}/${DECK_SIZE}枚`); };
  const civChips = (d) => CIVS.filter((cv) => deckEntries(d).some(({ c }) => c.civ.includes(cv))).map((cv) => h('span.chip', { style: `--civ:var(${CIV_VAR[cv]})` }, h('i.civdot'), cv));

  /**
   * レシピを保存する（新規 or existingId の更新）。同じ名前の別レシピがあれば上書き／別名を選んでもらう。
   * 保存したレシピを返す。やめたら null
   */
  async function putRecipe(draft, existingId) {
    const conflict = recipes.find((r) => r.name === draft.name && r.id !== existingId);
    if (conflict) {
      const choice = await askChoice(`同じ名前のデッキレシピ「${draft.name}」がすでにあります。`,
        existingId ? [['cancel', 'やめる'], ['rename', '別名で保存', true]] : [['cancel', 'やめる'], ['rename', '別名で保存'], ['overwrite', '上書きする', true]]);
      if (!choice || choice === 'cancel') return null;
      if (choice === 'rename') {
        const nn = await askName('デッキレシピの名前を入れてください', uniqueName(draft.name, recipes));
        return nn ? putRecipe({ ...draft, name: nn }, existingId) : null;
      }
      Object.assign(conflict, { cards: cleanCards(draft.cards), memo: draft.memo || '', updatedAt: Date.now() });
      persistRecipes(); return conflict;
    }
    const now = Date.now();
    let r = recipeById(existingId);
    if (r) Object.assign(r, { name: draft.name, cards: cleanCards(draft.cards), memo: draft.memo || '', updatedAt: now });
    else { r = { id: newId('r'), name: draft.name, memo: draft.memo || '', cards: cleanCards(draft.cards), createdAt: now, updatedAt: now }; recipes.push(r); }
    persistRecipes(); return r;
  }

  /** レシピからデッキを作る（未所持でも作れる）。同じ名前のデッキがあれば上書き／別名を選んでもらう */
  async function makeDeckFromRecipe(r, name = r.name) {
    const same = data.decks.find((d) => d.name === name);
    const now = Date.now();
    if (same) {
      const choice = await askChoice(`同じ名前のデッキ「${name}」がすでにあります。`, [['cancel', 'やめる'], ['rename', '別名で保存'], ['overwrite', '上書きする', true]]);
      if (!choice || choice === 'cancel') return false;
      if (choice === 'rename') {
        const nn = await askName('デッキの名前を入れてください', uniqueName(name, data.decks));
        return nn ? makeDeckFromRecipe(r, nn) : false;
      }
      Object.assign(same, { cards: { ...r.cards }, recipeId: r.id, updatedAt: now });
    } else data.decks.push({ id: newId('d'), name, cards: { ...r.cards }, recipeId: r.id, createdAt: now, updatedAt: now });
    persist(); toast(`デッキ「${name}」を作りました`); return true;
  }
  /** 40枚そろったレシピなら、デッキを作るか確認する */
  async function offerDeckFromRecipe(r) {
    if (deckTotal(r) !== DECK_SIZE) return;
    if (await askConfirm(`デッキレシピ「${r.name}」は${DECK_SIZE}枚そろっています。このレシピからデッキを作りますか？`, 'デッキを作る', '作らない')) await makeDeckFromRecipe(r);
  }

  // レシピ1つをファイルに書き出す／読み込む（共有用）
  function exportRecipe(r) {
    const json = JSON.stringify({ format: 'dm-deck-recipe', version: 1, name: r.name, memo: r.memo || '', cards: deckEntries(r).map(({ c, n }) => ({ id: c.id, name: c.name, count: n })) }, null, 1);
    downloadText(`deck-recipe-${r.name.replace(/[\\/:*?"<>|\s]+/g, '_')}.json`, json);
  }
  async function importRecipeFile(e) {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    let src;
    try { src = JSON.parse(await f.text()); } catch { return toast('このファイルは読み込めません'); }
    if (!src || src.format !== 'dm-deck-recipe' || !Array.isArray(src.cards)) return toast('デッキレシピのファイルではありません');
    const byName = Object.fromEntries(ORIGINALS.map((c) => [c.name, c]));
    const cards = {}, perName = {}, problems = [];
    for (const x of src.cards) {
      // ID が見つからなければカード名で探す。再録のIDは初収録カードにまとめる
      const c0 = card(x && x.id) || byName[x && x.name];
      if (!c0) { problems.push(`見つからないカード「${(x && (x.name || x.id)) || '?'}」を外しました`); continue; }
      const c = card(rootOf(c0));
      let n = Math.max(0, Math.floor(+x.count || 0));
      const room = MAX_COPIES - (perName[c.name] || 0);
      if (n > room) { problems.push(`「${c.name}」は${MAX_COPIES}枚までにしました`); n = room; }
      if (n <= 0) continue;
      perName[c.name] = (perName[c.name] || 0) + n;
      cards[c.id] = (cards[c.id] || 0) + n;
    }
    const name = String(src.name || '').trim().slice(0, 40) || '読み込んだレシピ';
    if (problems.length && !(await askConfirm(`読み込みで次の点を直しました。\n・${problems.join('\n・')}\nこのまま登録しますか？`, '登録する'))) return;
    const r = await putRecipe({ name, memo: String(src.memo || '').slice(0, 1000), cards }, null);
    if (!r) return;
    toast(`デッキレシピ「${r.name}」を登録しました`);
    ui.deckView = 'recipes'; render();
    await offerDeckFromRecipe(r); render();
  }

  function renderDeck() {
    if (ui.deck) return renderDeckEditor();
    const nav = h('div.seg', { style: 'margin-bottom:12px' },
      [['decks', `デッキ（${data.decks.length}）`], ['recipes', `デッキレシピ（${recipes.length}）`]].map(([k, t]) => h('button', { class: ui.deckView === k ? 'on' : '', onclick: () => { ui.deckView = k; render(); } }, t)));
    return [nav, ui.deckView === 'recipes' ? renderRecipeList() : renderDeckList()];
  }

  /** ランダムにデッキを作る：1枚ずつランダムに選び、デッキに入れられなくなったカード（同名4枚・制限カード・お助けカード）は候補から外す。
   *  civs：選んだ文明（空ならすべて）。選んだ文明だけでできているカードが候補。{ cards, short } */
  function randomDeckCards(civs) {
    const pool = CARDS.cards.filter((c) => !c.reprintOf && (!civs.length || c.civ.every((x) => civs.includes(x))));
    const byName = new Map(); for (const c of pool) if (!byName.has(c.name)) byName.set(c.name, c);
    let cands = [...byName.values()];
    const count = {}, cards = {}; let helpers = 0, total = 0;
    const capOf = (c) => (isRestricted(c) ? Math.min(MAX_COPIES, REGULATION.restrictedMax) : MAX_COPIES);
    while (total < DECK_SIZE) {
      cands = cands.filter((c) => (count[c.name] || 0) < capOf(c) && !(isHelper(c) && helpers >= REGULATION.helperMax));
      if (!cands.length) break;
      const c = cands[Math.floor(Math.random() * cands.length)];
      count[c.name] = (count[c.name] || 0) + 1; cards[c.id] = (cards[c.id] || 0) + 1; total++;
      if (isHelper(c)) helpers++;
    }
    return { cards, short: DECK_SIZE - total };
  }
  const hasPlainCreature = (cards) => Object.keys(cards).some((id) => { const c = card(id); return R.isCreature(c) && !c.type.includes('進化'); });
  /** ランダム作成：文明を選んでもらい、作って下書きとして開く（名前と保存はプレイヤーが行う） */
  async function openRandomDeck(prev) {
    let civs = prev;
    if (!civs) {
      civs = await new Promise((resolve) => {
        const sel = new Set();
        const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
        const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
          h('p', { style: 'margin-top:0' }, h('b', null, 'ランダムにデッキを作る')),
          h('p.note', null, '文明を選ぶと、選んだ文明だけでできているカードから選びます（2つ以上選ぶと、その文明どうしの多色カードも入ります）。選ばなければ全カードから選びます。所持していないカードも入ります。'),
          h('div.row', { style: 'flex-wrap:wrap;gap:10px;margin:8px 0' }, CIVS.map((c) => h('label.check', null, h('input', { type: 'checkbox', onchange: (e) => { if (e.target.checked) sel.add(c); else sel.delete(c); } }), ' ' + c))),
          h('div.row', { style: 'justify-content:flex-end;gap:8px;margin-top:12px' }, h('button.btn', { onclick: () => done(null) }, 'やめる'), h('button.btn.primary', { onclick: () => done(CIVS.filter((c) => sel.has(c))) }, '作る')));
        $('#modal').replaceChildren(box); $('#modal').classList.add('on');
        pendingModal = () => resolve(null);
      });
      if (!civs) return;
    }
    for (;;) {
      const r = randomDeckCards(civs);
      if (!hasPlainCreature(r.cards) && Object.keys(r.cards).length) {
        if (await askConfirm('クリーチャーが含まれていないので再度選出しますか？（進化ではないクリーチャーが1枚もありません）', '再度選出する', 'このまま開く')) continue;
      }
      const keep = ui.deck && ui.deck.random ? ui.deck : null;
      openEditor('deck');
      ui.deck.cards = r.cards; ui.deck.random = { civs };
      if (keep) { ui.deck.name = keep.name; ui.deck.memo = keep.memo; }
      render();
      toast(r.short ? `候補のカードが足りず、${DECK_SIZE - r.short}枚までしか選べませんでした` : `ランダムに${DECK_SIZE}枚を選びました（${civs.length ? civs.join('・') : 'すべての文明'}）`);
      return;
    }
  }

  /** 編集用の下書きを作る。kind: 'deck' | 'recipe' */
  function openEditor(kind, src = null, asCopy = false) {
    const r = kind === 'deck' && src && !asCopy ? recipeById(src.recipeId) : null;
    ui.deck = {
      kind, id: src && !asCopy ? src.id : null,
      name: src ? (asCopy ? src.name + ' のコピー' : src.name) : '', cards: src ? { ...src.cards } : {},
      memo: kind === 'recipe' ? (src && src.memo) || '' : (r && r.memo) || '',
      recipeId: r ? r.id : null, toRecipe: true, recipeMode: r ? 'update' : 'new',
      orig: JSON.stringify([src && !asCopy ? src.name : '', cleanCards(src ? src.cards : {})]),
    };
    render();
  }

  function renderDeckList() {
    const del = async (d) => {
      if (!(await askConfirm(`デッキ「${d.name}」を削除します。元に戻せません（デッキレシピは残ります）。` + (d.starter ? '\n構築済みデッキは、「集計・データ」タブでリセットするとまた入ります。' : ''), '削除する'))) return;
      data.decks = data.decks.filter((x) => x.id !== d.id); persist(); render(); toast('削除しました');
    };
    return h('div.panel', null,
      h('div.row', { style: 'justify-content:space-between;margin-bottom:12px' },
        h('span.note', null, 'デッキは対戦で使います。リセットすると消えますが、デッキレシピから作り直せます'),
        h('div.row', { style: 'gap:6px' }, h('button.btn', { onclick: () => openRandomDeck() }, 'ランダムに作る'), h('button.btn.primary', { onclick: () => openEditor('deck') }, '新しいデッキを作る'))),
      data.decks.length ? h('div.deck-list', null, data.decks.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((d) => {
        const r = recipeById(d.recipeId);
        return h('div.deck-item', null,
          h('div', null,
            h('b', null, d.name || '（名前なし）'),
            h('div.row', { style: 'gap:6px;margin-top:4px' }, d.starter ? h('span.chip.starter', { title: '最初から入っている構築済みデッキ。削除しても、リセットするとまた入ります' }, '構築済みデッキ') : null,
              countChip(d), regBadge(d), unownedBadge(d), civChips(d),
              r ? h('span.chip', { title: 'このデッキがつながっているデッキレシピ' }, '📄 ' + r.name) : null)),
          h('div.row', { style: 'gap:6px' },
            h('button.btn', { onclick: () => openEditor('deck', d) }, '編集'), h('button.btn', { onclick: () => openEditor('deck', d, true) }, '複製'),
            h('button.btn.danger', { onclick: () => del(d) }, '削除')));
      })) : h('div.empty', null, 'まだデッキがありません。「新しいデッキを作る」か、デッキレシピから作りましょう'));
  }

  function renderRecipeList() {
    const fileIn = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none', onchange: importRecipeFile });
    const del = async (r) => {
      if (!(await askConfirm(`デッキレシピ「${r.name}」を削除します。元に戻せません（作成済みのデッキは残ります）。`, '削除する'))) return;
      recipes = recipes.filter((x) => x.id !== r.id); persistRecipes(); render(); toast('削除しました');
    };
    return h('div.panel', null,
      h('div.row', { style: 'justify-content:space-between;margin-bottom:12px' },
        h('span.note', null, 'デッキレシピはリセットしても残ります（「デッキレシピも含めてリセット」を除く）'),
        h('div.row', { style: 'gap:6px' }, h('button.btn', { onclick: () => fileIn.click() }, 'レシピを読み込む'), fileIn,
          h('button.btn.primary', { onclick: () => openEditor('recipe') }, '新しいレシピを作る'))),
      recipes.length ? h('div.deck-list', null, recipes.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((r) => {
        const full = deckTotal(r) === DECK_SIZE;
        const linked = data.decks.filter((d) => d.recipeId === r.id);
        return h('div.deck-item', null,
          h('div', { style: 'min-width:0;flex:1' },
            h('b', null, r.name),
            h('div.row', { style: 'gap:6px;margin-top:4px' }, countChip(r), regBadge(r), unownedBadge(r), civChips(r),
              linked.length ? h('span.chip', null, 'デッキ：' + linked.map((d) => d.name).join('、')) : null),
            r.memo ? h('div.memo', null, r.memo) : null),
          h('div.row', { style: 'gap:6px' },
            h('button.btn.primary', { disabled: !full, title: full ? '' : `${DECK_SIZE}枚そろうとデッキを作れます`, onclick: async () => { await makeDeckFromRecipe(r); render(); } }, 'デッキを作る'),
            h('button.btn', { onclick: () => openEditor('recipe', r) }, '編集'),
            h('button.btn', { onclick: () => exportRecipe(r) }, '書き出す'),
            h('button.btn.danger', { onclick: () => del(r) }, '削除')));
      })) : h('div.empty', null, 'まだデッキレシピがありません。デッキを保存するときに登録するか、「新しいレシピを作る」から作れます'));
  }

  function renderDeckEditor() {
    const d = ui.deck, f = ui.deckFilter, total = deckTotal(d), isRecipe = d.kind === 'recipe';
    const linked = recipeById(d.recipeId);
    const sameName = (c) => Object.entries(d.cards).filter(([id]) => card(id).name === c.name).reduce((a, [, n]) => a + n, 0);
    const add = (c) => {
      if (total >= DECK_SIZE) return toast(`デッキは${DECK_SIZE}枚までです`);
      if (sameName(c) >= MAX_COPIES) return toast(`同じカードは${MAX_COPIES}枚までです`);
      if (isRestricted(c) && sameName(c) >= REGULATION.restrictedMax) return toast(`「${c.name}」は制限カードなので、デッキに${REGULATION.restrictedMax}枚までです`);
      if (isHelper(c) && helperCount(d) >= REGULATION.helperMax) {
        const cur = deckEntries(d).find(({ c: x }) => isHelper(x));
        return toast(`お助けカードはデッキに合計${REGULATION.helperMax}枚までです（「${cur.c.name}」が入っています）`);
      }
      const id = rootOf(c); // 再録の版を選んでも、デッキには初収録カードとして入れる
      d.cards[id] = (d.cards[id] || 0) + 1; render();
    };
    const sub = (c) => { if (!d.cards[c.id]) return; if (--d.cards[c.id] <= 0) delete d.cards[c.id]; render(); };
    const finish = (view, msg) => { ui.deck = null; ui.deckView = view; render(); if (msg) toast(msg); };

    async function saveDeck() {
      const name = d.name.trim();
      if (!name) return toast('デッキ名を入れてください');
      const iss = deckIssues(d);
      if (iss.length && !(await askConfirm(`クラシック05の制限に違反しています：\n・${iss.join('\n・')}\nこのまま保存すると対戦では使えません。`, 'このまま保存', '作り直す'))) return;
      const short = deckShortage(d);
      if (short.length) {
        const list = short.slice(0, 8).map((x) => `${x.c.name}（デッキ${x.n}枚・所持${x.own}枚）`).join('、') + (short.length > 8 ? ` ほか${short.length - 8}種` : '');
        if (!(await askConfirm(`所持していないカードが含まれています：${list}。\nこのまま保存すると、「所持カードのみ」の部屋では使えません。`, 'このまま保存', '作り直す'))) return;
      }
      let recipeId = linked ? linked.id : null;
      if (d.toRecipe) {
        const r = await putRecipe({ name, cards: d.cards, memo: d.memo }, linked && d.recipeMode === 'update' ? linked.id : null);
        if (!r) return; // レシピの保存をやめたらデッキも保存しない（編集を続ける）
        recipeId = r.id;
      }
      const now = Date.now();
      const x = d.id && data.decks.find((y) => y.id === d.id);
      if (x) { Object.assign(x, { name, cards: cleanCards(d.cards), recipeId, updatedAt: now }); delete x.starter; } // 編集したら構築済みの印は外す
      else data.decks.push({ id: newId('d'), name, cards: cleanCards(d.cards), recipeId, createdAt: now, updatedAt: now });
      persist();
      finish('decks', (total === DECK_SIZE ? '保存しました' : `保存しました（${total}/${DECK_SIZE}枚）`) + (d.toRecipe ? '（デッキレシピにも保存）' : ''));
    }
    async function saveRecipe() {
      const name = d.name.trim();
      if (!name) return toast('レシピ名を入れてください');
      const r = await putRecipe({ name, cards: d.cards, memo: d.memo }, d.id);
      if (!r) return;
      finish('recipes', 'デッキレシピを保存しました');
      await offerDeckFromRecipe(r); render();
    }
    const cancel = async () => {
      const changed = d.orig !== JSON.stringify([d.name, cleanCards(d.cards)]);
      if (changed && !(await askConfirm('変更を保存せずに戻ります。', '保存せずに戻る'))) return;
      finish(isRecipe ? 'recipes' : 'decks');
    };
    // 候補のカード一覧
    const sel = (key, label, opts) => h('div', null, h('div.label', null, label),
      h('select', { onchange: (e) => { f[key] = e.target.value; f.page = 0; render(); } }, opts.map(([v, t]) => h('option', { value: v, selected: f[key] === v }, t))));
    const q = f.q.trim();
    // 弾を絞らないときは再録をまとめた一覧、絞ったときはその弾の版で表示する（所持リストと同じ）
    const list = (f.set ? CARDS.cards : ORIGINALS).filter((c) => {
      if (!inSetFilter(c, f.set)) return false;
      if (f.owned === 'owned' && !groupCount(c)) return false;
      if (f.owned === 'missing' && groupCount(c)) return false;
      if (f.civ === 'multi' ? c.civ.length < 2 : f.civ && !c.civ.includes(f.civ)) return false;
      if (f.type && c.type !== f.type) return false;
      if (f.kw && !kwOf(c).includes(f.kw)) return false;
      if (f.race && !c.races.includes(f.race)) return false;
      if (f.cost && (f.cost === '8+' ? c.cost < 8 : c.cost !== +f.cost)) return false;
      if (q && !(c.name + (c.ruby || '') + c.races.join() + c.text.join()).includes(q)) return false;
      return true;
    }).sort(cardSorter(f.sort));
    const sortEntries = (es) => { const cmp = cardSorter(f.sort); return es.slice().sort((a, b) => cmp(a.c, b.c)); };
    // 1ページ240件（全件を一度に描くと、カードを押すたびの描き直しが重くなるため）
    const PAGE = 240, pages = Math.max(1, Math.ceil(list.length / PAGE));
    f.page = Math.min(f.page || 0, pages - 1);
    const shown = list.slice(f.page * PAGE, (f.page + 1) * PAGE);
    const goPage = (n) => { f.page = Math.max(0, Math.min(pages - 1, n)); render(); const el = $('.deck-edit .cards'); if (el) el.scrollIntoView({ block: 'start' }); };
    const pager = () => pages > 1 ? h('div.pager', null,
      h('button.mini', { onclick: () => goPage(0), disabled: f.page === 0, title: '最初のページ' }, '«'),
      h('button.mini', { onclick: () => goPage(f.page - 1), disabled: f.page === 0, title: '前のページ' }, '‹'),
      Array.from({ length: pages }, (_, i) => h('button.mini', { class: i === f.page ? 'on' : '', onclick: () => goPage(i) }, i + 1)),
      h('button.mini', { onclick: () => goPage(f.page + 1), disabled: f.page === pages - 1, title: '次のページ' }, '›'),
      h('button.mini', { onclick: () => goPage(pages - 1), disabled: f.page === pages - 1, title: '最後のページ' }, '»'),
      h('span.note', null, `${f.page * PAGE + 1}〜${Math.min(list.length, (f.page + 1) * PAGE)}件目`)) : null;
    const lackOf = Object.fromEntries(deckShortage(d).map((x) => [x.c.id, x]));
    const curve = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => deckEntries(d).filter(({ c }) => (n === 8 ? c.cost >= 8 : c.cost === n)).reduce((a, x) => a + x.n, 0));
    const curveMax = Math.max(1, ...curve);
    const memoBox = () => h('textarea.text', { rows: 3, maxlength: 1000, placeholder: 'メモ（戦い方・組んだ意図など）', 'data-keep': 'memo', oninput: (e) => { d.memo = e.target.value; } }, d.memo);
    const recipeOpt = !isRecipe ? h('div.recipe-opt', null,
      h('label.check', null, h('input', { type: 'checkbox', checked: d.toRecipe, onchange: (e) => { d.toRecipe = e.target.checked; render(); } }), ' デッキレシピにも保存する'),
      d.toRecipe && linked ? h('div.seg', { style: 'margin-top:6px' },
        [['update', `「${linked.name}」を更新`], ['new', '新しいレシピとして保存']].map(([k, t]) => h('button', { class: d.recipeMode === k ? 'on' : '', onclick: () => { d.recipeMode = k; render(); } }, t))) : null,
      d.toRecipe && linked && d.recipeMode === 'new' ? h('p.note', { style: 'margin:4px 0 0' }, `このデッキのつながりは新しいレシピに移ります（「${linked.name}」はそのまま残ります）`) : null,
      d.toRecipe ? h('div', { style: 'margin-top:6px' }, memoBox()) : null) : null;
    const side = h('div.panel.deck-side', null,
      h('div.label', null, isRecipe ? 'デッキレシピ名' : 'デッキ名'),
      h('input.text', { value: d.name, maxlength: 40, placeholder: '例：光水ブロッカー', 'data-keep': 'deckname', oninput: (e) => { d.name = e.target.value; } }),
      isRecipe ? h('div', { style: 'margin-top:8px' }, memoBox()) : null,
      h('div.row', { style: 'justify-content:space-between;margin:10px 0 6px' },
        h('b', { class: total === DECK_SIZE ? 'ok-text' : 'warn-text' }, `${total} / ${DECK_SIZE}枚`), unownedBadge(d)),
      h('div.row', { style: 'gap:6px;margin-bottom:6px' },
        h('span.chip', { class: helperCount(d) > REGULATION.helperMax ? 'ng' : '', title: 'お助けカードはデッキに合計1枚まで' }, `お助けカード ${helperCount(d)}/${REGULATION.helperMax}`), regBadge(d)),
      deckIssues(d).length ? h('div.reg-issues', null, deckIssues(d).map((t) => h('div', null, '⚠ ' + t))) : null,
      h('div.curve', null, curve.map((n, i) => h('div', null, h('i', { style: `height:${Math.round(n / curveMax * 36)}px` }), h('span', null, n), h('small', null, i === 7 ? '8+' : i + 1)))),
      h('div.deck-rows', null, deckEntries(d).length ? sortEntries(deckEntries(d)).map(({ c, n }) => h('div.deck-row', { class: lackOf[c.id] ? 'lack' : '', style: civStyle(c) },
        h('span.cost', null, c.cost),
        h('button.link', { onclick: () => showCard(c), 'data-cid': c.id }, c.name),
        regTag(c),
        lackOf[c.id] ? h('span.lack-note', { title: '所持枚数が足りません' }, `未所持${lackOf[c.id].lack}`) : null,
        h('span.n', null, '×' + n),
        h('button.mini', { onclick: () => sub(c), title: '1枚減らす' }, '−'),
        h('button.mini', { onclick: () => add(c), title: '1枚増やす' }, '+'))) : h('p.note', null, '右の一覧のカードを押すと入ります（マウスを乗せると詳細が出ます）')),
      recipeOpt,
      h('div.row', { style: 'margin-top:12px;gap:8px' },
        h('button.btn.primary.save-btn', { onclick: isRecipe ? saveRecipe : saveDeck }, '保存'),
        h('button.btn', { onclick: cancel }, '戻る'),
        h('button.btn.danger', { onclick: async () => { if (total && (await askConfirm('カードをすべて外します。', '外す'))) { d.cards = {}; render(); } } }, '全部外す'),
        d.random ? h('button.btn', { title: `同じ文明の指定（${d.random.civs.length ? d.random.civs.join('・') : 'すべて'}）でもう一度選ぶ`, onclick: async () => { if (await askConfirm('今のカードをすべて入れ替えて、もう一度ランダムに選びます。', '選び直す')) openRandomDeck(d.random.civs); } }, 'もう一度ランダムに作る') : null),
      isRecipe ? h('p.note', null, 'デッキレシピは未所持のカードがあっても、40枚に満たなくても保存できます') : null);
    const filters = h('div.filters', { style: 'margin-bottom:12px' },
      sel('set', '弾', SET_FILTER_OPTIONS),
      sel('owned', '表示', [['', 'すべて'], ['owned', '所持カードのみ'], ['missing', '未所持のみ']]),
      sel('civ', '文明', [['', 'すべて'], ...CIVS.map((c) => [c, c + '（多色含む）']), ['multi', '多色のみ']]),
      sel('type', 'タイプ', [['', 'すべて'], ...[...new Set(CARDS.cards.map((c) => c.type))].map((t) => [t, t])]),
      h('div', null, h('div.label.kw-label', null, 'キーワード能力',
        h('button.help-btn', { type: 'button', title: 'キーワード能力の説明を見る', onclick: () => showKwHelp(Math.max(0, KW_HELP.findIndex((x) => KW_HELP_KEY[x[1]] === f.kw)), (key) => { f.kw = key; f.page = 0; render(); toast(`「${(DMEffects.KEYWORDS.find((k) => k.key === key) || {}).label}」で絞り込みました`); }) }, '？ 説明')),
        h('select', { onchange: (e) => { f.kw = e.target.value; f.page = 0; render(); } }, KW_OPTIONS.map(([v, t]) => h('option', { value: v, selected: f.kw === v }, t)))),
      sel('race', '種族', RACE_OPTIONS),
      sel('cost', 'コスト', [['', 'すべて'], ...[1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), String(n)]), ['8+', '8以上']]),
      sel('sort', '並び順', SORT_OPTIONS),
      h('div', null, h('div.label', null, '検索（名前・種族・効果）'),
        searchBox(f, 'decksearch', '例: ブロッカー（読みでも探せます）', () => { f.page = 0; })));
    const pool = h('div.panel', null, filters,
      h('div.note', { style: 'margin-bottom:8px' }, `${list.length}件　カードを押すと1枚追加。薄いカードは未所持です`),
      pager(),
      h('div.cards', null, shown.map((c) => cardTile(c, { dim: true, count: groupCount(c), deckN: d.cards[rootOf(c)] || 0, reg: true, tip: true, onclick: () => add(c) }))),
      pager());
    return [h('div.edit-title', null, isRecipe ? (d.id ? 'デッキレシピを編集' : '新しいデッキレシピ') : (d.id ? 'デッキを編集' : '新しいデッキ')), h('div.deck-edit', null, side, pool)];
  }

  // ---------- 対戦 ----------
  const MODE_LABEL = { free: '自由ルール（未所持カードも可）', owned: '所持カードのみ' };
  const bt = { net: null, connecting: false, room: null, state: null, actions: [], players: {}, error: '', deckId: '', tried: false, pick: null, modal: null,
    // 対戦画面の表示：左の情報欄を隠す・右の欄（カード詳細／直前の発動）・手動操作の欄・直前に動いたカード
    infoHidden: localStorage.getItem('dm-duel-info') === 'hidden', detail: null, sideTab: 'd', histSel: null, histSeen: 0, manualOpen: false, flash: {}, duelView: false };
  /** 届いた操作をためて、まとめて盤面を作り直す（入室直後に大量に届いても1回で描く） */
  let rebuildQueued = false;
  function queueRebuild() {
    if (rebuildQueued) return;
    rebuildQueued = true;
    // requestAnimationFrame は裏のタブで止まるので setTimeout にする
    setTimeout(() => {
      rebuildQueued = false;
      if (!bt.room) return;
      const prevState = bt.state, snap = mvSnap(), freshActs = [];
      const tR = performance.now();
      bt.state = DMBattle.replay(bt.room.meta, nameOf, bt.actions, infoOf);
      bt.replayMs = (bt.replayMs || 0) + (performance.now() - tR); // 自動テストの調査用
      // 入室直後に届く過去の操作（入室より前の操作）には案内を出さない
      const fresh = Date.now() - bt.enteredAt >= 1500;
      for (; bt.hintSeen < bt.actions.length; bt.hintSeen++) {
        const a = bt.actions[bt.hintSeen];
        if (!fresh && !(typeof a.at === 'number' && a.at >= bt.enteredAt - 2000)) continue;
        try { hintsFromAction(a); } catch (e) { console.warn(e); }
        try { fxOnAction(a); } catch (e) { console.warn(e); }
        freshActs.push(a);
        if (a.t === 'setMode' && a.by !== bt.net.uid) toast(`部屋主が使えるデッキを「${MODE_LABEL[bt.state.mode]}」に変更しました`);
        if (a.by !== bt.net.uid) markFlash(a);
        if (a.by !== bt.net.uid) for (const ev of (bt.state.events && bt.state.events[a.id]) || []) if (ev.t === 'reveal') showReveal(a, ev);
      }
      if (bt.pick && !DMBattle.find(bt.state, bt.pick.k)) bt.pick = null;
      if (ui.tab === 'battle') { closeMenu(); render(); try { if (mvRun(prevState, bt.state, snap, freshActs)) render(); } catch (e) { console.warn(e); } }
      if (bt.effQueue && bt.effQueue.length) setTimeout(runImmediate, 0);
      setTimeout(maybeAttackGo, 0); setTimeout(maybeOffer, 0); setTimeout(maybeAutoResolve, 0); setTimeout(maybeDefDone, 300);
      setTimeout(answerAsks, 0);
      // 入室より前に始まっていたターンには出さない
      const lastTurnAct = [...bt.actions].reverse().find((x) => ['end', 'extraTurn', 'start'].includes(x.t));
      if (!fresh && !(lastTurnAct && typeof lastTurnAct.at === 'number' && lastTurnAct.at >= bt.enteredAt - 2000)) { if (bt.state && bt.state.active) bt.startDone = bt.state.turn; }
      else setTimeout(startTurnFlow, 0);
    }, 16);
  }
  const myName = () => localStorage.getItem('dm-name') || '';
  const nameOf = (id) => (card(id) ? card(id).name : null);

  async function connectNet() {
    if (bt.net || bt.connecting) return;
    bt.connecting = true; bt.error = ''; render();
    try {
      const kind = new URLSearchParams(location.search).get('net') === 'local' ? 'local' : 'firebase';
      const mod = await import('./src/net.js');
      bt.net = await mod.createNet(kind);
      // 自分が作った古い部屋（3日より前）を消す。失敗しても対戦には影響しない
      bt.net.cleanup(3).catch((e) => console.warn(e));
      const code = new URLSearchParams(location.search).get('room');
      if (code && myName()) await joinRoom(code);
    } catch (e) {
      console.error(e);
      bt.error = location.protocol === 'file:' || !/^https?:/.test(location.protocol) ? 'このページでは対戦を使えません。公開版（GitHub Pages）で開いてください' : '接続できませんでした：' + (e.message || e);
    }
    bt.connecting = false; render();
  }
  function enterRoom(r) {
    bt.room = r; bt.actions = []; bt.state = DMBattle.replay(r.meta, nameOf, []); bt.players = {}; bt.pick = null; bt.modal = null;
    bt.hints = []; bt.hintSeen = 0; bt.enteredAt = Date.now(); bt.lastAttack = null; bt.effQueue = []; bt.effBusy = false;
    const qs = new URLSearchParams(location.search); qs.set('room', r.code);
    history.replaceState(null, '', '?' + qs);
    r.onPlayers((p) => { bt.players = p; if (ui.tab === 'battle') render(); });
    r.onAction((a) => { bt.actions.push(a); queueRebuild(); });
    if (r.onClosed) r.onClosed(() => {
      if (bt.room !== r) return;
      bt.room = null; bt.state = null; bt.actions = []; bt.pick = null; bt.modal = null;
      const qs = new URLSearchParams(location.search); qs.delete('room');
      history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : ''));
      toast('部屋が閉じられました'); render();
    });
  }
  async function createRoom(name) {
    try { localStorage.setItem('dm-name', name); enterRoom(await bt.net.createRoom(name, { mode: 'free' })); } catch (e) { bt.error = e.message || String(e); }
    render();
  }
  async function joinRoom(code, name = myName()) {
    try { localStorage.setItem('dm-name', name); enterRoom(await bt.net.joinRoom(code, name)); } catch (e) { bt.error = e.message || String(e); }
    render();
  }
  async function leaveRoom() {
    const others = Object.entries(bt.players).filter(([u, p]) => u !== bt.net.uid && p.online).length;
    const choice = await askChoice(
      '部屋から退出します。\n「部屋を閉じる」を選ぶと、対戦の記録ごと部屋を削除します（相手も入れなくなります）。' + (others ? '\n※まだ部屋にいる人がいます。' : ''),
      [['', 'やめる'], ['close', '部屋を閉じて退出'], ['leave', '退出する（部屋は残す）', true]]);
    if (!choice) return;
    try { if (choice === 'close') await bt.room.close(); else await bt.room.leave(); }
    catch (e) { console.warn(e); if (choice === 'close') toast('部屋を削除できませんでした（Firebaseのルールを更新してください）'); }
    bt.room = null; bt.state = null; bt.actions = []; bt.pick = null; bt.modal = null;
    const qs = new URLSearchParams(location.search); qs.delete('room');
    history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : ''));
    render();
  }

  function renderBattle() {
    bt.renders = (bt.renders || 0) + 1; // 自動テストの調査用（描き直しの回数と時間）
    const tRB = performance.now(); try { return renderBattle0(); } finally { bt.renderMs = (bt.renderMs || 0) + (performance.now() - tRB); }
  }
  function renderBattle0() {
    if (!bt.net) {
      if (!bt.tried) { bt.tried = true; setTimeout(connectNet); }
      return [h('div.panel', null, bt.error ? h('p.err', { style: 'margin:0' }, bt.error, ' ', h('button.btn', { onclick: () => { bt.tried = false; render(); } }, '再試行')) : '対戦サーバーに接続中…')];
    }
    return bt.room ? renderTable() : renderLobby();
  }

  function renderLobby() {
    const nameIn = h('input.text', { placeholder: 'プレイヤー名', value: myName(), maxlength: 20, 'data-keep': 'pname' });
    const codeIn = h('input.text', { placeholder: '部屋コード（6文字）', maxlength: 8, style: 'text-transform:uppercase;width:12em', 'data-keep': 'pcode' });
    const nm = () => nameIn.value.trim() || 'プレイヤー';
    return [h('div.panel', null,
      h('div.label', null, 'プレイヤー名'), nameIn,
      h('div.label', { style: 'margin-top:16px' }, '部屋を作る'),
      h('button.btn.primary', { onclick: () => createRoom(nm()) }, '部屋を作る'),
      h('p.note', null, '使えるデッキのルール（自由ルール／所持カードのみ）は、部屋を作った後に部屋の画面で選べます。'),
      h('div.label', { style: 'margin-top:20px' }, '部屋に参加する'),
      h('div.row', null, codeIn, h('button.btn', { onclick: () => joinRoom(codeIn.value, nm()) }, '参加する')),
      bt.error ? h('p.err', null, bt.error) : null)];
  }

  // ---------- 対戦卓 ----------
  // カード1枚の見た目。face=false なら裏向き（相手の手札・シールド・山札）
  function bcard(bc, opts = {}) {
    if (opts.back) return h('div.bcard.back', { onclick: opts.onclick, class: [opts.cls || '', bc && !bc.init && opts.added ? 'added' : '', flashCls(bc), mvWaitCls(bc), opts.peek && bc ? 'peek' : ''].join(' '), style: flashStyle(bc), 'data-k': bc ? bc.k : null, 'data-cid': opts.peek && bc ? bc.id : null, title: bc && !bc.init && opts.added ? '効果で追加されたシールド' : null }, h('span', null, opts.label || ''));
    const c = card(bc.id);
    const kind = c.type === '呪文' ? 'k-sp' : c.type === 'クロスギア' ? 'k-xg' : 'k-cr';
    return h('div.bcard', {
      class: [kind, c.civ.length > 1 ? 'multi' : '', bc.tapped ? 'tapped' : '', opts.canAtk ? 'can-atk' : '', opts.playable ? 'playable' : '',
        bt.detail && bt.detail.k === bc.k ? 'sel' : '', flashCls(bc), fxCardCls(bc), mvWaitCls(bc), opts.cls || ''].join(' '),
      style: civStyle(c) + ';' + flashStyle(bc) + fxCardStyle(bc), 'data-cid': c.id, 'data-k': bc.k, onclick: opts.onclick, title: opts.canAtk ? '攻撃できます' : null,
    },
      h('div.bc-top', null, h('span.cost', null, c.cost), opts.active && opts.active.length ? h('span.pfx-on', { title: opts.active.map((p) => ({ WS: 'ウェーブストライカー', MM: 'メタモーフ', AC: 'アクセル', TR: 'ターボラッシュ' }[p])).join('・') + 'の能力が有効' }, opts.active.join(' ')) : null, opts.must ? h('span.must-on', { title: '可能であれば攻撃しなければならない' }, '⚔') : null, opts.tmp ? h('span.tmp-on', { title: 'このターンの一時効果：' + tmpText(opts.tmp) }, '⏳') : null, bc.orig ? h('span.morph-on', { title: `変身中（元のカード：「${card(bc.orig).name}」）。このターンの終わりに戻る` }, '変身') : null, bc.tapped ? h('span.tap', null, 'タップ') : null, opts.sick ? h('span.sick', { title: 'このターンに出たクリーチャーは攻撃できません' }, '召喚酔い') : null),
      h('div.bc-name', null, c.name),
      bc.race ? h('div.note', { style: 'font-size:9px;line-height:1.1' }, `選んだ種族：${bc.race}`) : null,
      h('div.bc-bottom', null, opts.power != null && String(opts.power) !== String(parseInt(c.power || '0', 10))
        ? h('span.pw-mod', { title: `元のパワー ${c.power}（常在の能力・クロスギア・一時効果で変化）` }, String(opts.power), h('small', null, opts.power > parseInt(c.power || '0', 10) ? ' ▲' : ' ▼'))
        : c.type === 'クロスギア' ? h('span.badge.gear-b', { title: 'クロスギア' }, gearIcon(), 'ギア')
        : c.type === '呪文' ? h('span.badge.spell-b', null, '呪文')
        : h('span.pw', null, c.power || ''),
        bc.under && bc.under.length ? h('span.bc-under', { title: '進化元' }, `進化元${bc.under.length}`) : null,
        opts.blocker ? h('span.badge.blocker-b', { title: 'ブロッカー' }, blockerIcon(), 'B') : null),
      bc.gears && bc.gears.length && !opts.noGears ? h('div.bc-gears', null, bc.gears.map((g) => h('span.gear', {
        'data-cid': g.id, class: g.tapped ? 'tapped' : '', onclick: opts.onGear ? (e) => { e.stopPropagation(); opts.onGear(e, g); } : null,
      }, '⚙ ' + card(g.id).name))) : null);
  }

  // 札のアイコン（オリジナルの図柄）
  const svgEl = (tag, attrs, ...kids) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.append(...kids); return el; };
  const blockerIcon = () => svgEl('svg', { width: 10, height: 11, viewBox: '0 0 10 11', 'aria-hidden': 'true' },
    svgEl('path', { d: 'M5 .8 9 2.3v3.2c0 2.4-1.7 4.1-4 4.9C2.7 9.6 1 7.9 1 5.5V2.3Z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3 }), svgEl('path', { d: 'M3 5.6h4', stroke: 'currentColor', 'stroke-width': 1.3 }));
  const gearIcon = () => svgEl('svg', { width: 11, height: 11, viewBox: '0 0 12 12', 'aria-hidden': 'true' },
    svgEl('circle', { cx: 6, cy: 6, r: 3.2, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3 }), svgEl('circle', { cx: 6, cy: 6, r: 1, fill: 'currentColor' }),
    svgEl('path', { d: 'M6 .6v1.8M6 9.6v1.8M.6 6h1.8M9.6 6h1.8M2.2 2.2l1.3 1.3M8.5 8.5l1.3 1.3M2.2 9.8l1.3-1.3M8.5 3.5l1.3-1.3', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linecap': 'round' }));
  // ---------- 効果の演出：呪文を唱えた・効果が出た時に、発動元を帯で見せ、影響を受けたカードとゾーンを光らせる ----------
  const FX_MS = 2600;
  const fxState = { banners: [], hit: {}, zone: {}, timer: null };
  const fxColor = (id) => { const c = card(id); return c ? `var(${CIV_VAR[c.civ[0]]})` : 'var(--accent)'; };
  function fxRerender() { clearTimeout(fxState.timer); fxState.timer = setTimeout(() => { if (ui.tab === 'battle' && bt.room) render(); }, FX_MS + 80); }
  /** 盤面のログのうち、この操作で増えたもの */
  const logsOf = (a) => (bt.state.log || []).filter((e) => e.at === a.at && e.by === a.by && !e.chat && !e.warn).map((e) => e.text);
  /** 届いた操作の演出（自分の操作にも相手の操作にも） */
  function fxOnAction(a) {
    const s = bt.state, now = Date.now();
    // 宣言して表向き：専用の演出だけを出す（帯は重なるので出さない。内容はログと演出で分かる）
    if (a.t === 'declareReveal') { if (s.lastDeclare && s.lastDeclare.by === a.by) setTimeout(() => declareFx(s.lastDeclare), 30); return; }
    const isCast = (a.t === 'move' && a.as === 'cast') || (a.t === 'trigger' && a.use && card((DMBattle.find(s, a.k) || { card: {} }).card.id) && card(DMBattle.find(s, a.k).card.id).type === '呪文');
    let srcId = null, label = null, key = null;
    if (isCast) { srcId = DMBattle.find(s, a.k).card.id; label = a.t === 'trigger' ? 'S・トリガー 呪文' : '呪文'; key = 'cast:' + a.id; }
    else if (a.fx && card(a.fx.id)) { srcId = a.fx.id; label = card(a.fx.id).type === '呪文' ? '呪文の効果' : card(a.fx.id).type === 'クロスギア' ? 'クロスギアの効果' : 'クリーチャーの効果'; key = 'fx:' + a.fx.r; }
    // 盤面の処理に組み込んだ効果（式神シャーマン・ルナ・エクリプスなど）：操作に fx がないので、出来事から帯を出す
    if (!srcId) {
      const bf = ((s.events && s.events[a.id]) || []).find((ev) => ev.t === 'boardFx' && card(ev.id));
      if (!bf) return;
      fxState.banners = fxState.banners.filter((x) => now - x.t < FX_MS);
      const lines = bf.text ? [bf.text] : logsOf(a).filter((l) => l.includes(`「${card(bf.id).name}」`));
      fxState.banners = [...fxState.banners, { key: 'board:' + a.id, cardId: bf.id, label: 'クリーチャーの効果', by: bf.uid, who: s.players[bf.uid] ? s.players[bf.uid].name : '', lines: lines.slice(-4), t: now }].slice(-3);
      if (bf.k && DMBattle.find(s, bf.k)) fxState.hit[bf.k] = { t: now, id: bf.id };
      if (bf.zone) fxState.zone[`${bf.uid}:${bf.zone}`] = { t: now, id: bf.id };
      fxRerender();
      return;
    }
    fxState.banners = fxState.banners.filter((x) => now - x.t < FX_MS);
    // 同じ呪文の「唱えた」と、その効果の処理は1つの帯にまとめる。続けて発動した効果は帯を重ねる（3枚まで）
    const b = fxState.banners.find((x) => x.key === key || (x.cardId === srcId && x.by === a.by));
    const lines = isCast ? [] : logsOf(a);
    if (b) { b.t = now; for (const l of lines) if (!b.lines.includes(l)) b.lines.push(l); b.lines = b.lines.slice(-4); if (a.fx) b.key = key; }
    else fxState.banners = [...fxState.banners, { key, cardId: srcId, label, by: a.by, who: s.players[a.by] ? s.players[a.by].name : '', lines: lines.slice(-4), t: now }].slice(-3);
    // 影響を受けたカード・ゾーン
    if (!isCast) {
      const ks = [a.k, a.onto, a.target !== 'player' ? a.target : null, ...(Array.isArray(a.more) ? a.more : []), ...(Array.isArray(a.ks) ? a.ks : [])].filter((k) => typeof k === 'string');
      for (const k of ks) {
        const f = DMBattle.find(s, k);
        if (!f) continue;
        fxState.hit[k] = { t: now, id: srcId };
        if (f.zone !== 'battle' && !f.parent) fxState.zone[`${f.p}:${f.zone}`] = { t: now, id: srcId }; // バトルゾーンのカードは、カード自体を光らせる
      }
      const who = a.target && s.players[a.target] ? a.target : a.by;
      if (a.t === 'deckTop') fxState.zone[`${a.by}:${a.to}`] = { t: now, id: srcId };
      if (a.t === 'draw') fxState.zone[`${a.by}:hand`] = { t: now, id: srcId };
      if (a.t === 'discardAll' || a.t === 'randomDiscard') fxState.zone[`${who}:grave`] = { t: now, id: srcId };
      if (a.t === 'playerFx' || a.t === 'shuffle' || a.t === 'reshield') fxState.zone[`${a.target || a.by}:${a.t === 'reshield' ? 'shield' : 'deck'}`] = { t: now, id: srcId };
    }
    fxRerender();
  }
  const fxAge = (rec) => (rec ? Date.now() - rec.t : Infinity);
  const fxCardCls = (bc) => (bc && fxAge(fxState.hit[bc.k]) < FX_MS ? 'fx-hit' : '');
  const fxCardStyle = (bc) => { const r = bc && fxState.hit[bc.k]; return r && fxAge(r) < FX_MS ? `;--fxc:${fxColor(r.id)};--fxd:-${fxAge(r)}ms` : ''; };
  /** ゾーンを光らせる（zone：hand・mana・grave・shield・battle・deck） */
  const fxZoneAttr = (uid, zone) => { const r = fxState.zone[`${uid}:${zone}`]; return r && fxAge(r) < FX_MS ? { cls: 'fx-zone', style: `--fxc:${fxColor(r.id)};--fxd:-${fxAge(r)}ms` } : { cls: '', style: '' }; };
  /** 発動元の帯（盤面の上に重ねる） */
  function fxBannerView() {
    const list = fxState.banners.filter((b) => fxAge(b) < FX_MS);
    if (!list.length) return null;
    return h('div.fx-stack', null, list.map((b) => {
      const c = card(b.cardId), mine = b.by === bt.net.uid;
      return h('div.fx-banner', { style: `${civStyle(c)};--fxd:-${fxAge(b)}ms`, class: mine ? 'mine' : 'opp', 'data-cid': c.id },
        h('div.fx-head', null, h('span.fx-label', null, b.label), h('span.fx-who', null, mine ? 'あなた' : b.who)),
        h('div.fx-name', null, h('span.cost', null, c.cost), c.name),
        b.lines.length ? h('div.fx-lines', null, b.lines.map((l) => h('div', null, l))) : null);
    }));
  }

  // ---------- カードの動きの演出：攻撃・ブレイク、召喚・破壊・手札に戻る・マナチャージ（モック「2」「3」で合意した動き） ----------
  // 盤面は操作のたびに作り直すので、動くカードは画面の上の層（#mv-layer）に複製して動かし、本物は着くまで隠す
  const MV = { tap: 320, nudge: 360, move: 800 };
  const mvState = { hide: {}, timer: null, slots: {} }; // slots：砕けている途中のシールドの元の位置（uid → [{k, i, until}]）
  const mvReduced = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  function mvLayer() { let l = document.getElementById('mv-layer'); if (!l) { l = h('div', { id: 'mv-layer', 'aria-hidden': 'true' }); document.body.append(l); } return l; }
  /** 盤面の全カードの場所（k → {p, zone}）。進化元は数えない */
  function mvWhere(s) {
    const m = {};
    if (!s) return m;
    for (const [uid, p] of Object.entries(s.players)) {
      for (const z of ['hand', 'battle', 'mana', 'shield', 'grave', 'deck', 'reveal']) {
        for (const c of p[z] || []) {
          m[c.k] = { p: uid, zone: z };
          if (z === 'battle') for (const g of c.gears || []) m[g.k] = { p: uid, zone: 'battle' };
        }
      }
    }
    return m;
  }
  /** 描き直す前の、画面上のカードの位置 */
  function mvSnap() {
    const m = {};
    if (ui.tab !== 'battle' || !bt.room) return m;
    for (const el of document.querySelectorAll('#view [data-k]')) { const r = el.getBoundingClientRect(); if (r.width) m[el.dataset.k] = { el, r }; }
    return m;
  }
  const mvCenter = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const mvZone = (uid, z) => { const el = document.querySelector(`#view [data-z="${uid}:${z}"]`); const r = el && el.getBoundingClientRect(); return r && r.width ? r : null; };
  const mvEl = (k) => document.querySelector(`#view [data-k="${CSS.escape(k)}"]`);
  /** 本物のカードを ms のあいだ隠す（着く前に見えないように） */
  function mvHide(k, ms) {
    const until = Date.now() + ms;
    mvState.hide[k] = Math.max(mvState.hide[k] || 0, until);
    const el = mvEl(k);
    if (el) el.classList.add('mv-wait');
    // 隠し終わる時刻ごとに描き直す（いちばん遅いものまで待つと、先に着いたカードがしばらく消えたままになる）
    setTimeout(() => { const t = Date.now(); for (const [x, u] of Object.entries(mvState.hide)) if (u <= t) delete mvState.hide[x]; if (ui.tab === 'battle' && bt.room) render(); }, ms + 30);
  }
  /** ブレイクしたシールドの場所を、砕け終わるまで空けておく（残りのシールドがすぐ並び直さないように） */
  function mvKeepSlot(uid, k, i, ms, zone = 'shield', r = null) {
    const key = zone === 'shield' ? uid : uid + ':' + zone;
    (mvState.slots[key] ||= []).push({ k, i, until: Date.now() + ms, w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0 });
    mvHide('slot:' + k, ms); // 終わったら描き直す
  }
  /** シールドの並び：砕けている途中のシールドの場所に、見えない札をはさむ */
  function mvShieldRow(uid, list, zone = 'shield') {
    const key = zone === 'shield' ? uid : uid + ':' + zone;
    const now = Date.now(), slots = (mvState.slots[key] || []).filter((x) => x.until > now);
    mvState.slots[key] = slots;
    const row = list.map((c) => ({ c }));
    for (const x of [...slots].sort((a, b) => a.i - b.i)) row.splice(Math.min(x.i, row.length), 0, { slot: x.k, w: x.w, h: x.h });
    return row;
  }
  const mvWaitCls = (bc) => (bc && mvState.hide[bc.k] > Date.now() ? 'mv-wait' : '');
  /** 複製を層に置いて動かす。vars は CSS 変数（移動量など） */
  function mvGhost(src, r, kind, opt = {}) {
    const g = h('div.mv-ghost', { class: 'mv-' + kind });
    if (src) {
      const c = src.cloneNode(true);
      if (opt.untap) c.classList.remove('tapped');
      c.classList.remove('fx-hit', 'flash', 'attacking', 'attacked', 'target', 'chosen', 'picking', 'sel', 'can-atk', 'playable', 'mv-wait');
      c.style.animation = 'none'; c.style.margin = '0';
      g.append(c);
    }
    const delay = opt.delay || 0, dur = opt.dur || MV.move;
    Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', animationDuration: dur + 'ms', animationDelay: delay + 'ms' });
    for (const [k, v] of Object.entries(opt.vars || {})) g.style.setProperty(k, v);
    mvLayer().append(g);
    const n = (window.__mv ||= {}); n[kind] = (n[kind] || 0) + 1; // 確認用の回数
    setTimeout(() => g.remove(), delay + dur + 80);
    return g;
  }
  /** 移動量（r の中心から to の中心へ。rate で手前に止める） */
  const mvVec = (r, to, rate = 1) => { const a = mvCenter(r), b = mvCenter(to); return { '--dx': (b.x - a.x) * rate + 'px', '--dy': (b.y - a.y) * rate + 'px' }; };
  /** 点の演出（衝撃の輪・召喚の輪・ゾーンのゆれ） */
  function mvPoint(kind, r, color, delay, dur) { mvGhost(null, r, kind, { delay, dur, vars: color ? { '--c': color } : {} }); }
  const mvCivColor = (k, s) => { const f = DMBattle.find(s, k); const c = f && card(f.card.id); return c ? `var(${CIV_VAR[c.civ[0]]})` : 'var(--accent)'; };

  /** ブロッカーの印：盾の絵がカードに薄く重なり、攻撃を受け止める */
  const GUARD_SVG = '<svg viewBox="0 0 64 72" aria-hidden="true"><path d="M32 3 L59 13 V35 C59 52 47 63 32 69 C17 63 5 52 5 35 V13 Z" fill="rgba(61,143,224,.35)" stroke="#8fd3ff" stroke-width="3"/><path d="M32 14 L49 20 V35 C49 46 42 54 32 58 C22 54 15 46 15 35 V20 Z" fill="none" stroke="rgba(143,211,255,.7)" stroke-width="2"/></svg>';
  function mvGuard(r, delay, dur) { const g = mvGhost(null, r, 'guard', { delay, dur }); g.innerHTML = GUARD_SVG; }
  /** 攻撃が当たった時の動き。当たった時刻（ms）を返す。当たっていなければ null */
  function mvAttack(ps, ns, before, after, snap, acts) {
    const go = acts.some((a) => ['resolve', 'attack', 'attackGo', 'block'].includes(a.t));
    if (!go) return null;
    const atkAct = [...acts].reverse().find((a) => a.t === 'attack');
    const pd = ps.pending || {};
    const k = atkAct ? atkAct.k : pd.k;
    if (!k || !before[k] && !after[k]) return null;
    const side = (before[k] || after[k]).p;
    const broken = Object.keys(before).filter((x) => before[x].zone === 'shield' && before[x].p !== side && after[x] && after[x].zone !== 'shield');
    const resolved = acts.some((a) => a.t === 'resolve');
    const direct = !!ns.winner && !ps.winner && ns.winner === side;
    if (!resolved && !broken.length && !direct) return null; // 攻撃の宣言だけ（まだ当たっていない）
    const blockAct = [...acts].reverse().find((a) => a.t === 'block' && a.k != null);
    const tk = (blockAct && blockAct.k) || pd.blocker || (atkAct ? (atkAct.target !== 'player' ? atkAct.target : null) : (pd.target !== 'player' ? pd.target : null));
    const src = snap[k] || (mvEl(k) && { el: mvEl(k), r: mvEl(k).getBoundingClientRect() });
    if (!src) return null;
    const def = ns.order.find((u) => u !== side);
    let tr = null;
    if (tk && snap[tk]) tr = snap[tk].r;
    else if (broken.length && broken.every((x) => snap[x])) {
      const rs = broken.map((x) => snap[x].r);
      const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top)), rr = Math.max(...rs.map((r) => r.right)), b = Math.max(...rs.map((r) => r.bottom));
      tr = { left: l, top: t, width: rr - l, height: b - t, right: rr, bottom: b };
    } else tr = mvZone(def, 'shield') || mvZone(def, 'battle');
    if (!tr) return null;
    const end = MV.tap + MV.nudge, hit = Math.round(end * 0.7);
    // 攻撃対象の縁を黄色に光らせる
    const aims = tk && snap[tk] ? [snap[tk].r] : broken.filter((x) => snap[x]).map((x) => snap[x].r);
    for (const r of aims.length ? aims : [tr]) mvGhost(null, r, 'aim', { dur: hit + 450 });
    // 攻撃するカード：その場でタップ → 攻撃したように前後する（相手のほうへ）
    const fwd = mvCenter(tr).y < mvCenter(src.r).y ? -1 : 1;
    mvGhost(src.el, src.r, 'atk', { dur: end, untap: true, vars: { '--ny': fwd * 18 + 'px', '--r0': src.el.classList.contains('tapped') ? '8deg' : '0deg' } });
    if (after[k] && after[k].zone === 'battle') mvHide(k, end);
    // ブロッカー：盾が重なって攻撃を防ぐ
    const bk = (blockAct && blockAct.k) || pd.blocker;
    if (bk && snap[bk]) mvGuard(snap[bk].r, Math.max(0, hit - 220), 900);
    // 当たり：衝撃の輪
    const c = mvCenter(tr);
    mvPoint('boom', { left: c.x - 60, top: c.y - 60, width: 120, height: 120 }, null, hit, 550);
    // 受けたクリーチャーが残った：ゆれる
    if (tk && snap[tk] && after[tk] && after[tk].zone === 'battle') { mvGhost(snap[tk].el, snap[tk].r, 'hurt', { delay: hit, dur: 500 }); mvHide(tk, hit + 500); }
    // ブレイク：ひびが入って砕け、相手の手札（墓地）へ
    for (const x of broken) {
      const i = ps.players[before[x].p].shield.findIndex((y) => y.k === x);
      if (i >= 0) mvKeepSlot(before[x].p, x, i, hit + 800);
      if (!snap[x]) continue;
      const to = mvZone(after[x].p, after[x].zone) || snap[x].r;
      mvGhost(snap[x].el, snap[x].r, 'crack', { delay: hit, dur: 800, vars: mvVec(snap[x].r, to, 0.6) });
    }
    return { k, hit, end };
  }

  /** 届いた操作でカードが動いた時の演出（ps：前の盤面、ns：今の盤面、snap：描き直す前の位置、acts：新しく届いた操作） */
  function mvRun(ps, ns, snap, acts) {
    if (!ps || !ns || !acts.length || mvReduced() || ui.tab !== 'battle' || !bt.room) return;
    const before = mvWhere(ps), after = mvWhere(ns);
    // 宣言して表向きにしたカードは、専用の演出（declareFx）で動かす
    for (const a of acts) if (a.t === 'declareReveal' && ns.lastDeclare) delete after[ns.lastDeclare.k];
    let atk = null;
    const slots0 = Object.values(mvState.slots).flat().length;
    try { atk = mvAttack(ps, ns, before, after, snap, acts); } catch (e) { console.warn(e); }
    // ブロックした：ブロッカーが青く光って前に出る
    for (const a of acts) {
      if (a.t !== 'block' || a.k == null || !snap[a.k] || atk) continue;
      mvGuard(snap[a.k].r, 0, 900);
    }
    for (const [k, b] of Object.entries(before)) {
      const a = after[k];
      if (!a || (a.zone === b.zone && a.p === b.p)) continue;
      if (a.zone === 'battle') {
        // 召喚（出た）：手札などから飛んできて、着いたら文明の色の輪
        const el = mvEl(k);
        if (!el) continue;
        const to = el.getBoundingClientRect();
        const from = (snap[k] && snap[k].r) || mvZone(b.p, b.zone);
        if (!from || !to.width) continue;
        const fc = mvCenter(from), tc = mvCenter(to);
        mvGhost(el, to, 'summon', { vars: { '--fx': fc.x - tc.x + 'px', '--fy': fc.y - tc.y + 'px' } });
        mvHide(k, MV.move);
        mvPoint('ring', { left: tc.x - 75, top: tc.y - 75, width: 150, height: 150 }, mvCivColor(k, ns), MV.move * 0.6, 700);
      } else if (b.zone === 'battle' && snap[k]) {
        // バトルゾーンを離れた：破壊（墓地へ）・手札に戻る・マナへ・そのほか
        const to = mvZone(a.p, a.zone);
        if (!to) continue;
        const delay = atk ? (k === atk.k ? atk.end : atk.hit + 200) : 0;
        const kind = a.zone === 'grave' ? 'destroy' : a.zone === 'mana' ? 'charge' : 'bounce';
        const bi = ps.players[b.p].battle.findIndex((x) => x.k === k);
        if (bi >= 0) mvKeepSlot(b.p, k, bi, delay + MV.move, 'battle', snap[k].r); // 演出が終わるまで場所を空けておく
        mvGhost(snap[k].el, snap[k].r, kind, { delay, vars: mvVec(snap[k].r, to) });
        if (a.zone === 'grave') mvPoint('bump', to, 'var(--fire, #e0533d)', delay + MV.move * 0.85, 500);
        if (a.zone === 'mana') mvHide(k, delay + MV.move);
      } else if (b.zone === 'hand' && a.zone === 'mana') {
        // マナチャージ：浮いて、横になりながらマナゾーンへ
        const to = mvZone(a.p, 'mana');
        const from = snap[k] ? snap[k] : (() => { const r = mvZone(b.p, 'hand'); return r && { el: h('div.bcard.back'), r: { left: mvCenter(r).x - 36, top: mvCenter(r).y - 48, width: 72, height: 96 } }; })();
        if (!to || !from) continue;
        mvGhost(from.el, from.r, 'charge', { vars: mvVec(from.r, to) });
        mvHide(k, MV.move);
      }
    }
    return Object.values(mvState.slots).flat().length > slots0; // シールドの場所を空けた：描き直す
  }

  // 相手が直前に動かしたカード：数秒だけ枠を光らせる（再描画しても途中から続ける）
  const FLASH_MS = 3000;
  const flashAge = (bc) => { const t = bc && bt.flash && bt.flash[bc.k]; return t ? Date.now() - t : Infinity; };
  const flashCls = (bc) => (flashAge(bc) < FLASH_MS ? 'flash' : '');
  const flashStyle = (bc) => (flashAge(bc) < FLASH_MS ? `animation-delay:-${flashAge(bc)}ms` : '');

  // クリックで出す操作メニュー
  /**
   * 手動操作（カードを好きな場所へ動かす・タップ／アンタップ・山札や手札の操作など）を出すか。端末ごとに覚える。初期はオフ
   * 効果はすべて自動処理になったので、普段は隠す。困った時は「手動操作」の欄で切り替える
   */
  const manualOn = () => localStorage.getItem('dm-manual-ops') === 'on';
  /** 手動操作の項目（オフなら出さない） */
  const MAN = (it) => (manualOn() ? it : null);
  /** 自分の効果を処理している間（処理待ちの効果がある・相手に選んでもらっている）か。このあいだは盤面の操作をできなくする */
  function effLock() {
    if (!bt.state || !bt.net || ui.tab !== 'battle' || !bt.state.players[bt.net.uid]) return false;
    const me = bt.net.uid;
    // 相手が自分のターンでないときに効果を処理している間（S・トリガーのボルカニック・アローなど）も待つ
    return !!bt.effBusy || (bt.effQueue || []).length > 0 || (bt.state.asks || []).some((a) => a.by === me && !a.done)
      || (!!bt.state.busy && bt.state.busy !== me && !!bt.state.players[bt.state.busy]);
  }
  /** 選ぶ画面（効果の対象など）を出している間を数える。相手のターン中なら、相手の画面の操作を止める */
  function trackAsk(pr) {
    bt.asking = (bt.asking || 0) + 1; try { syncBusy(); } catch (e) { /* 対戦外 */ }
    const end = () => { bt.asking = Math.max(0, (bt.asking || 0) - 1); setTimeout(() => { try { syncBusy(); } catch (e) { /* 対戦外 */ } }, 300); };
    pr.then(end, end);
    return pr;
  }
  /** カード名を宣言する画面（永刻のクイーン・メイデン）。検索して一覧から選び、確認してから宣言する。やめたら null */
  function askDeclare() {
    const me = bt.net.uid;
    const sit = [...(bt.actions || [])].reverse().find((a) => a.t === 'sit' && a.by === me);
    const deckNames = new Set(((sit && sit.cards) || []).map((id) => (card(id) || {}).name).filter(Boolean));
    const byName = new Map();
    for (const c of CARDS.cards) if (!byName.has(c.name)) byName.set(c.name, c);
    const st = { q: '', deckOnly: true };
    return trackAsk(new Promise((resolve) => {
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const search = () => {
        const input = h('input.text', { value: st.q, placeholder: 'カード名で検索', maxlength: 40 });
        const chk = h('input', { type: 'checkbox', checked: st.deckOnly });
        const list = h('div.pile-list.declare-list');
        const draw = () => {
          st.q = input.value.trim(); st.deckOnly = chk.checked;
          const q = st.q, src = [...byName.values()].filter((c) => !st.deckOnly || deckNames.has(c.name));
          const kana = (t) => t.replace(/[ァ-ヶ]/g, (m) => String.fromCharCode(m.charCodeAt(0) - 0x60));
          const hits = q ? src.filter((c) => c.name.includes(q) || kana(c.name).includes(kana(q)) || (c.ruby && kana(c.ruby).includes(kana(q)))) : (st.deckOnly ? src : []);
          hits.sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'ja'));
          list.replaceChildren(...(hits.length ? hits.slice(0, 200).map((c) => h('div.deck-row', { style: civStyle(c), onclick: () => confirm(c.name) },
            h('span.cost', null, String(c.cost)), h('span.nm', null, c.name), h('span.ty', { style: 'margin-left:auto;font-size:12px;color:var(--muted)' }, c.type)))
            : [h('div.empty', { style: 'color:var(--muted);padding:8px' }, q || st.deckOnly ? '見つかりません' : 'カード名を入力してください')]));
        };
        input.addEventListener('input', (e) => { if (!e.isComposing) draw(); });
        input.addEventListener('compositionend', draw);
        chk.addEventListener('change', draw);
        const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
          h('p', { style: 'margin-top:0' }, h('b', null, 'カード名を1つ宣言してください')), input,
          h('label', { style: 'display:flex;align-items:center;gap:6px;margin:8px 0;color:var(--muted)' }, chk, 'デッキに入れたカードから探す'),
          list, h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' }, h('button.btn', { onclick: () => done(null) }, 'やめる')));
        $('#modal').replaceChildren(box); $('#modal').classList.add('on');
        pendingModal = () => resolve(null);
        draw(); setTimeout(() => input.focus());
      };
      const confirm = (name) => {
        const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
          h('p', { style: 'margin-top:0' }, '「', h('b', null, name), '」を宣言しますか？'),
          h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' }, h('button.btn', { onclick: search }, '選び直す'), h('button.btn.primary', { onclick: () => done(name) }, '宣言する')));
        $('#modal').replaceChildren(box);
      };
      search();
    }));
  }
  /** 宣言して表向きにしたカードの演出（両方の画面）：山札から飛び出してめくれ、当たり・外れを出して、手札かマナゾーンへ動く */
  function declareFx(d) {
    if (!d || mvReduced()) return;
    const c = card(d.id); if (!c) return;
    mvHide(d.k, 2900);
    const ov = h('div.decl-fx', null,
      h('div.decl-tag', null, `宣言：${d.name}`),
      h('div.decl-card', null, h('div.decl-back'), h('div.decl-face', { style: civStyle(c), class: d.hit ? 'hit' : '' }, h('b', null, c.name), h('small', null, `${c.civ.join('・')} / コスト${c.cost} / ${c.type}`))),
      h('div.decl-res', { class: d.hit ? 'hit' : 'miss' }, d.hit ? '当たり！ 手札へ' : '外れ… マナゾーンへ'));
    const deck = document.querySelector(`[data-z="${d.by}:deck"]`) || document.querySelector('.side.me .pile');
    document.body.append(ov);
    const r0 = ov.getBoundingClientRect();
    if (deck) { const r = deck.getBoundingClientRect(); ov.style.setProperty('--sx', `${r.left + r.width / 2 - (r0.left + r0.width / 2)}px`); ov.style.setProperty('--sy', `${r.top + r.height / 2 - (r0.top + r0.height / 2)}px`); }
    setTimeout(() => {
      const t = document.querySelector(`[data-z="${d.by}:${d.hit ? 'hand' : 'mana'}"]`), r = ov.getBoundingClientRect();
      if (t) { const q = t.getBoundingClientRect(); ov.style.setProperty('--dx', `${q.left + q.width / 2 - (r.left + r.width / 2)}px`); ov.style.setProperty('--dy', `${q.top + q.height / 2 - (r.top + r.height / 2)}px`); }
      ov.classList.add('out');
      setTimeout(() => ov.remove(), 520);
    }, 2300);
  }
  /** 不具合報告用のログ：操作の記録（盤面を最初から再生できる）と、その時の画面の状態・設定・版を JSON で書き出す */
  function exportBugLog() {
    const s = bt.state, me = bt.net && bt.net.uid;
    const meta = document.querySelector('meta[name="dm-build"]');
    const brief = (x) => { try { return JSON.parse(JSON.stringify(x)); } catch (e) { return String(x); } };
    const data = {
      kind: 'dm-classic05-bug-log', v: 1, exportedAt: new Date().toISOString(), build: meta ? meta.content : null, userAgent: navigator.userAgent,
      room: bt.room ? { code: bt.room.code, meta: bt.room.meta } : null, me, players: brief(bt.players),
      actions: brief(bt.actions || []),
      client: {
        effQueue: (bt.effQueue || []).map((x) => ({ cardId: x.cardId, name: (card(x.cardId) || {}).name, timing: x.timing, line: x.line && (x.line.orig || x.line.text), step: x.step, k: x.k })),
        effBusy: !!bt.effBusy, hints: (bt.hints || []).map((x) => ({ cardId: x.cardId, timing: x.timing, lines: x.lines })),
        pick: brief(bt.pick), modal: bt.modal ? { kind: bt.modal.kind } : null, modalOpen: $('#modal').classList.contains('on'), modalText: $('#modal').classList.contains('on') ? $('#modal').textContent.slice(0, 500) : null,
        attackFx: brief(bt.attackFx), autoResolved: bt.autoResolved || null, locked: effLock(),
        settings: { effMode: effMode(), manual: manualOn(), endTurnConfirm: localStorage.getItem('dm-endturn-confirm') },
      },
      state: s ? { turn: s.turn, active: s.active, step: brief(s.step), pending: brief(s.pending), asks: brief(s.asks), offers: brief(s.offers), busy: s.busy || null, winner: s.winner || null, digest: DMBattle.digest(s), log: s.log.slice(-60).map((l) => l.text) } : null,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    const a = h('a', { href: url, download: `dm-bug-log_${bt.room ? bt.room.code : 'room'}_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('不具合報告用のログを書き出しました（ダウンロードしたファイルを送ってください）');
  }
  /** 相手のターン中に自分の効果を処理しているかを盤面に記録する（相手の画面で操作を止めるため） */
  function syncBusy() {
    const s = bt.state;
    if (!s || !bt.net || !s.players[bt.net.uid] || !s.active || s.winner) return;
    const me = bt.net.uid, want = s.active !== me && (!!bt.effBusy || (bt.effQueue || []).length > 0 || ((bt.asking || 0) > 0 && $('#modal').classList.contains('on')));
    if (want !== (s.busy === me) && bt.busySent !== want) { bt.busySent = want; send({ t: 'busy', v: want }); }
    else if (want === (s.busy === me)) bt.busySent = undefined;
  }
  function openMenu(e, title, items) {
    e.stopPropagation();
    // 効果の処理中は、見るだけの項目のほかはグレーアウト（効果の対象がなくなるのを防ぐ。「手動で処理する」「この効果を使わない」で抜けられる）
    if (effLock() && !$('#modal').classList.contains('on')) items = items.map((it) => (Array.isArray(it) && !/^(?:詳細|見る|.*を見る|招待URL|不具合報告用のログ|退出)/.test(it[0]) ? [it[0], it[1], true] : it));
    // 手動操作がオフで消えた項目のあとに残る区切り線を整理し、何も残らなければメニューを出さない
    items = items.filter(Boolean).filter((it, i, a) => it !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
    if (!items.some((it) => it !== '-')) { if (!manualOn() && !title) toast('手動モードがオフです（「ターン終了」の下の「手動操作」で切り替えられます）'); return; }
    closeMenu();
    const m = h('div.menu', { id: 'bmenu', onclick: (ev) => ev.stopPropagation() },
      title ? h('div.menu-title', null, title) : null,
      items.filter(Boolean).map((it) => it === '-' ? h('hr') : h('button', { disabled: !!it[2], onclick: () => { closeMenu(); it[1](); } }, it[0])));
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(e.clientX, innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(e.clientY, innerHeight - r.height - 8)) + 'px';
  }
  function closeMenu() { const m = document.getElementById('bmenu'); if (m) m.remove(); }
  document.addEventListener('click', closeMenu);

  // マウスオーバーでカードの効果を表示（data-cid を持つ要素）
  const tip = $('#tip');
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest && e.target.closest('[data-cid]');
    if (!el) { tip.classList.remove('on'); return; }
    const c = card(el.dataset.cid);
    if (!c) return;
    tip.style.cssText = civStyle(c);
    tip.replaceChildren(
      h('div.tip-head', null, h('span.cost', null, c.cost), h('b', null, c.name), c.ruby ? h('span.tip-ruby', null, c.ruby) : null),
      h('div.note', null, `${c.civ.join('/')}・${c.type}${c.races.length ? '・' + c.races.join(' / ') : ''}${c.power ? '・パワー' + c.power : ''}`),
      h('div.tip-text', null, c.text.length ? c.text.map((t) => h('p', null, t)) : h('p.note', null, '（能力なし）')));
    tip.classList.add('on');
  });
  document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('duel')) return;
    const el = e.target.closest && e.target.closest('.duel-wrap .board [data-cid]');
    if (!el) return;
    bt.detail = { cid: el.dataset.cid, k: el.dataset.k || null }; bt.sideTab = 'd'; bt.histSel = null;
    setTimeout(() => { if (ui.tab === 'battle') render(); });
  }, true);
  document.addEventListener('mousemove', (e) => {
    if (!tip.classList.contains('on')) return;
    const r = tip.getBoundingClientRect();
    let x = e.clientX + 16, y = e.clientY + 16;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 16;
    if (y + r.height > innerHeight - 8) y = Math.max(8, innerHeight - r.height - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });

  // 効果の処理中に送る操作には、発動元のカード（fx）を付ける（2人の画面で演出に使う）
  const send = (a) => { closeMenu(); if (bt.curFx && !a.fx && a.t !== 'chat') a = { ...a, fx: bt.curFx }; return bt.room.send(a); };
  const mv = (k, to, extra = {}) => send({ t: 'move', k, to, ...extra });
  /** 支払ったマナ（pay）があれば操作に付ける。コストを支払わないときは付けない */
  const withPay = (a, pay) => (pay === undefined ? a : { ...a, pay });

  /** 対象を選ぶモード（攻撃・進化・クロス） */
  function startPick(kind, k) { bt.pick = { kind, k, shields: [] }; render(); }
  /** 攻撃するクリーチャーがプレイヤーを攻撃できるか、何枚ブレイクするか */
  function attackInfo() {
    const s = bt.state, pick = bt.pick;
    const a = pick && pick.kind === 'attack' && DMBattle.find(s, pick.k);
    if (!a) return null;
    const opp = s.players[s.order.find((u) => u !== bt.net.uid)];
    const forced = R.forcedTargets(s, a.card);
    const protect = R.protectedFrom(s, a.card, s.order.find((u) => u !== bt.net.uid));
    const canPlayer = (!R.cantAttackPlayer(card(a.card.id)) || R.anyPlayer(s, a.card) > 0) && !forced.length && !protect;
    return { canPlayer, forced, protect, need: Math.min(R.breakers(s, a.card), opp.shield.length), breakers: R.breakers(s, a.card), opp };
  }
  /** 攻撃先のシールドを選ぶ／外す（ブレイク数を超えたら古い選択から外す） */
  function toggleShield(k) {
    const ai = attackInfo(); if (!ai) return;
    const sel = bt.pick.shields;
    if (sel.includes(k)) bt.pick.shields = sel.filter((x) => x !== k);
    else { sel.push(k); while (sel.length > ai.need) sel.shift(); }
    render();
  }
  function cancelPick() { bt.pick = null; render(); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && bt.pick) cancelPick(); });

  // ---------- ルールの補助（段階2） ----------
  const R = DMBattle.rules;
  const infoOf = (id) => card(id) || null;
  /** マナのカードの文明。薫風妖精コートニーがいれば、自分のマナゾーンのカードはすべての文明として扱う */
  const ALL_CIVS = ['光', '水', '闇', '火', '自然'];
  function manaCivOf(m, uid = bt.net.uid) {
    const s = bt.state, pl = s && s.players[uid];
    if (pl && pl.battle.some((b) => R.isCreature(card(b.id)) && card(b.id).text.some((t) => /^自分のマナゾーンにあるカードを、すべての文明のカードとして扱う/.test(t)))) return ALL_CIVS;
    return card(m.id).civ;
  }
  /** コストの支払いに使うマナを自動で選ぶ（マナ1枚は1文明分。文明ごとに別のマナを割り当て、残りは単色・文明の少ないカードから）。R.payPick */
  function autoPay(mana, x) {
    const pool = mana.filter((m) => !m.tapped);
    return R.payPick(pool.map((m) => manaCivOf(m)), x.civ, payCost(x)).map((i) => pool[i].k);
  }
  /** 支払いの状態：選んだ枚数がコストと同じで、カードの文明ごとに別のマナがあるか（多色のマナ1枚は1文明分）。R.payCheck */
  function payStatus(mana, sel, x) {
    return R.payCheck(mana.filter((m) => sel.includes(m.k)).map((m) => manaCivOf(m)), x.civ, payCost(x));
  }
  /** 支払うコスト（常在の能力によるコストの増加を含む） */
  const payCost = (x) => (bt.state ? R.payCost(bt.state, x, bt.net.uid, { onto: bt.modal && bt.modal.onto ? (DMBattle.find(bt.state, bt.modal.onto) || {}).card : null }) : x.cost);
  /**
   * コストを支払ってから実行する。doIt(pay) の pay はタップするマナの k の配列（支払わないときは undefined）。
   * 画面は bt.modal = { kind: 'pay', ... } で描く（盤面が変わっても作り直せるように）
   */
  function payThen(k, verb, doIt, onto) {
    const me = bt.state.players[bt.net.uid];
    const c = DMBattle.find(bt.state, k);
    if (!c) return;
    const x = card(c.card.id);
    bt.modal = { kind: 'pay', k, verb, doIt, onto, sel: [] };
    bt.modal.sel = autoPay(me.mana, x);
    render();
  }
  function payModal() {
    const m = bt.modal, me = bt.state.players[bt.net.uid];
    const f = DMBattle.find(bt.state, m.k);
    if (!f) { bt.modal = null; return null; }
    const x = card(f.card.id), st = payStatus(me.mana, m.sel, x);
    // 支払わないときは pay を付けない（undefined は Firebase に書き込めない）
    const finish = (pay) => { bt.modal = null; pendingModal = null; closeModal(); if (pay !== null) m.doIt(pay); render(); };
    const untapped = me.mana.filter((mm) => !mm.tapped);
    const box = h('div.box.wide', { onclick: (e) => e.stopPropagation(), style: civStyle(x) },
      h('h2', { style: 'margin-top:0' }, `「${x.name}」を${m.verb}`),
      h('p', { style: 'margin-top:-6px' }, payCost(x) !== x.cost ? `コスト ${payCost(x)}（元は${x.cost}。常在の能力で${payCost(x) > x.cost ? '+' : ''}${payCost(x) - x.cost}）・文明 ` : `コスト ${x.cost}・文明 `, x.civ.map((cv) => h('span.chip', { class: st.civOk[cv] ? 'ok' : 'warn', style: 'margin-right:4px' }, (st.civOk[cv] ? '✓ ' : '✗ ') + cv)),
        h('span.note', null, `　選んだマナ ${st.n}枚（使えるマナ ${untapped.length}枚）`)),
      untapped.length ? h('div.pay-list', null, untapped.map((mm) => {
        const mc = card(mm.id), on = m.sel.includes(mm.k);
        return h('label.pay-item', { class: on ? 'on' : '', style: civStyle(mc), 'data-cid': mc.id },
          h('input', { type: 'checkbox', checked: on, onchange: () => { m.sel = on ? m.sel.filter((q) => q !== mm.k) : [...m.sel, mm.k]; render(); } }),
          h('span.cost', null, mc.cost), mc.name, h('span.note', null, mc.civ.join('/')));
      })) : h('p.note', null, '使えるマナがありません'),
      !st.ok ? h('p.warn-text', { style: 'margin:8px 0 0;font-size:12px' }, st.n !== payCost(x) ? `マナをちょうど${payCost(x)}枚選んでください。` : 'カードの文明ごとに、別のマナが1枚ずつ要ります（多色のマナ1枚は1つの文明としてだけ使えます）。') : null,
      h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px;flex-wrap:wrap' },
        h('button.btn', { onclick: () => finish(null) }, 'やめる'),
        // コストを支払わずに出すのは、G・ゼロ（専用のメニュー）・S・トリガー・効果の処理だけ。ここには出さない（自動テストだけは dm-test-free で出す）
        localStorage.getItem('dm-test-free') === 'on' ? h('button.btn', { onclick: () => finish(undefined) }, 'コストを支払わずに' + m.verb) : null,
        h('button.btn.primary', { onclick: () => finish(m.sel), disabled: !st.ok }, `支払って${m.verb}`)));
    $('#modal').replaceChildren(box); $('#modal').classList.add('on');
    pendingModal = () => { bt.modal = null; };
    return null;
  }

  /** 攻撃できない理由（できるなら null） */
  function cantAttackReason(c) {
    const s = bt.state;
    if (s.active !== bt.net.uid) return '自分のターンではありません';
    if (s.pending) return '攻撃の処理中です';
    if (c.tapped) return 'タップされています';
    const ap = R.anyPlayer(s, c);
    if (R.cantAttack(s, c) && !ap) return '攻撃できないクリーチャーです';
    if (R.sick(s, c) && ap < 2) return '召喚酔い（このターンに出たクリーチャー）';
    return null;
  }

  /** 「可能であれば攻撃する」クリーチャーで、まだ攻撃できるもの */
  function mustAttackLeft() {
    const s = bt.state, me = bt.net.uid, opp = s.order.find((u) => u !== me);
    void opp;
    return s.players[me].battle.filter((c) => card(c.id).type !== 'クロスギア' && R.mustAttack(s, c) && !cantAttackReason(c) && hasAttackTarget(c));
  }
  /**
   * 攻撃できる先があるか：相手プレイヤー、または攻撃できる相手のクリーチャー（タップされている。アンタップでも攻撃できる能力・一時効果があればアンタップも）。
   * 「相手プレイヤーを攻撃できない」クリーチャーは、攻撃できるクリーチャーがいなければ攻撃先なし
   */
  function hasAttackTarget(c) {
    const s = bt.state, me = bt.net.uid, opp = s.order.find((u) => u !== me);
    const canPlayer = (!R.cantAttackPlayer(card(c.id)) || R.anyPlayer(s, c) > 0) && !R.protectedFrom(s, c, opp);
    if (R.cantAttack(s, c) || R.sick(s, c)) return canPlayer; // 一時効果で「攻撃できない」・召喚酔いを無視しているとき（プレイヤーへの攻撃だけ）
    return canPlayer || s.players[opp].battle.some((t) => R.canAttackCreature(s, c, t));
  }
  /** ターン終了の前に確かめる。「可能であれば攻撃する」クリーチャーが攻撃できるうちは終了できない（盤面の処理でも止める）。終了してよければ true */
  async function mustAttackOK() {
    const left = mustAttackLeft();
    if (!left.length) return true;
    await askChoice(`以下のクリーチャーが攻撃していない為、ターンを終了できません。\n${left.map((c) => '「' + card(c.id).name + '」').join('\n')}`, [['ok', '戻る', true]]);
    return false;
  }


  // ---------- 攻撃する時の効果（ブロックの前に処理する） ----------
  const ATTACK_FX = /^(?:(?:WS|MM|AC|TR|SV)\s*[−\-ー―－])?(?:このクリーチャー|これをクロスしたクリーチャー)が(.*?)攻撃(?:する|した)(?:時|とき)/;
  /** 攻撃するクリーチャー（とクロスしたクロスギア）に、攻撃する時の効果があるか。target：'player' かクリーチャーのキー */
  function attackHasFx(k, target) {
    const s = bt.state, f = DMBattle.find(s, k);
    if (!f) return false;
    if (lureFx(s, f.p)) return true;
    // サバイバーは、ほかのサバイバーの SV 能力（ダーク・ティアラγの「攻撃する時」など）も持つ
    return [f.card, ...(f.card.gears || [])].some((bc) => [...DMEffects.classifyCard(card(bc.id)).lines, ...(bc === f.card ? svSharedLines(card(bc.id), bc.k, f.p) : [])].some((l) => {
      if (l.kind !== 'ability' || l.timing !== 'attack') return false;
      const m = l.text.match(ATTACK_FX);
      if (!m || (/攻撃の後|ブロックされない/.test(l.text) && !LURE_LINE.test(l.text))) return false;
      if (/相手プレイヤーを/.test(m[1]) && target !== 'player') return false;
      if (/クリーチャーを/.test(m[1]) && target === 'player') return false;
      if (['WS', 'MM', 'AC', 'TR'].includes(l.prefix) && !R.prefixActive(s, l.prefix, f.card)) return false;
      return true;
    }));
  }
  /** この攻撃の「攻撃する時」の効果が、まだ処理待ちに残っているか */
  function attackFxQueued(pd) {
    const f = DMBattle.find(bt.state, pd.k);
    const ks = [pd.k, ...((f && f.card.gears) || []).map((g) => g.k)];
    return (bt.effQueue || []).some((x) => (x.timing === 'attack' && ks.includes(x.srcK)) || x.timing === 'raceAttack'); // 「自分の○○が攻撃する時」（悪魔聖霊アウゼスなど）も待つ
  }
  /** ブロックへ進む。効果でブレイクする枚数が増えていたら、追加のシールドを選ぶ */
  async function sendAttackGo() {
    const s = bt.state, pd = s.pending, me = bt.net.uid;
    if (!pd || pd.stage !== 'attackFx' || pd.by !== me || bt.attackGoBusy) return;
    bt.attackGoBusy = true;
    try {
      const f = DMBattle.find(s, pd.k);
      let breaks;
      if (pd.target === 'player' && f && f.zone === 'battle') {
        // 攻撃する時の効果でブレイクするシールドを選び直したとき（スティンガー・ボール）は、そちらを使う
        const ov = bt.attackBreaks && bt.attackBreaks.k === pd.k ? bt.attackBreaks.breaks : null;
        const sh = s.players[pd.def].shield, cur = (ov || pd.breaks || []).filter((k) => sh.some((x) => x.k === k));
        if (ov) breaks = cur;
        const n = Math.min(R.breakers(s, f.card), sh.length);
        if (n > cur.length) {
          const rest = sh.map((x, i) => ({ k: x.k, id: x.id, uid: pd.def, zone: 'shield', label: `シールド${i + 1}` })).filter((x) => !cur.includes(x.k));
          const add = rest.length <= n - cur.length ? rest.map((x) => x.k) : await askPick(`ブレイクする枚数が${n}枚になりました。追加でブレイクするシールドを選んでください（${n - cur.length}枚）`, rest, n - cur.length, n - cur.length);
          if (!add) return;
          breaks = [...cur, ...add];
        }
      }
      bt.attackFx = null; bt.attackBreaks = null;
      send(breaks ? { t: 'attackGo', breaks } : { t: 'attackGo' });
    } finally { bt.attackGoBusy = false; }
  }
  /** 自分のクリーチャーの破壊に「かわりに〜してもよい」（セイバーなど）が使えるとき、使うか聞く */
  async function maybeOffer() {
    const s = bt.state, me = bt.net.uid;
    const done = (bt.offerDone ||= new Set()); // 答えた申し出（盤面に反映されるまでの間に、もう一度聞かないように）
    const o = s && (s.offers || []).find((x) => x.uid === me && !done.has(x.id));
    if (!o || bt.offerAsking === o.id || bt.effBusy || $('#modal').classList.contains('on')) return;
    bt.offerAsking = o.id; done.add(o.id);
    try {
      const nm = card(o.snap.id).name;
      const v = await askChoice(o.ask || `「${nm}」が破壊されます。かわりの処理を使いますか？`, [['no', o.ask ? 'しない' : '使わない'], ...o.opts.map((x, i) => [i, x.label, true])]);
      if (v === null || v === 'no') { send({ t: 'declineReplace', offer: o.id }); return; }
      const opt = o.opts[v], a = { t: 'replaceDestroy', offer: o.id, opt: v };
      if (opt.type === 'saver') a.saver = opt.by;
      const pl = bt.state.players[me];
      if (opt.cost === 'hand') {
        const cs = pl.hand.filter((x) => !opt.race || card(x.id).races.some((r) => r.includes(opt.race))).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
        if (!cs.length) { toast(opt.race ? `手札に${opt.race}のカードがありません` : '手札がありません'); send({ t: 'declineReplace', offer: o.id }); return; }
        const pick = await askPick(opt.race ? `捨てる${opt.race}を1枚選んでください` : '墓地に置く手札を1枚選んでください', cs, 1, 1);
        if (!pick) { send({ t: 'declineReplace', offer: o.id }); return; }
        a.cost = pick[0];
      }
      if (opt.cost === 'manaPair') {
        // 緑神龍ソウルガルダス：墓地に置くファイアー・バードとアース・ドラゴンを1体ずつ選ぶ（1枚しかなければそれ）
        const ofRace = (r, not) => pl.mana.filter((x) => x.k !== not && R.isCreature(card(x.id)) && card(x.id).races.includes(r)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
        const pickOne = async (r, not) => { const cs = ofRace(r, not); if (cs.length <= 1) return cs.length ? cs[0].k : null; const p = await askPick(`墓地に置く${r}を1枚選んでください`, cs, 1, 1); return p ? p[0] : undefined; };
        const fb = await pickOne('ファイアー・バード');
        if (fb === undefined) { send({ t: 'declineReplace', offer: o.id }); return; }
        const ed = await pickOne('アース・ドラゴン', fb);
        if (ed === undefined) { send({ t: 'declineReplace', offer: o.id }); return; }
        if (fb && ed) a.pair = [fb, ed];
      }
      if (opt.cost === 'gear') {
        const pick = await askPick('墓地に置くクロスギアを1枚選んでください', o.snap.gears.map((g) => ({ k: g.k, id: g.id, uid: me, zone: 'battle', label: 'クロスギア' })), 1, 1);
        if (!pick) { send({ t: 'declineReplace', offer: o.id }); return; }
        a.cost = pick[0];
      }
      await send(a);
      // 「そうしたら、自分の手札を1枚捨てる」
      if (opt.after === 'discard') {
        await new Promise((r) => setTimeout(r, 300)); // 手札に戻ったのを反映してから
        const hand = bt.state.players[me].hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
        if (hand.length) { const pick = await askPick(`「${nm}」の効果：手札を1枚捨ててください`, hand, 1, 1); if (pick) mv(pick[0], 'grave'); }
      }
    } finally { bt.offerAsking = null; setTimeout(maybeOffer, 0); }
  }

  /** 自動処理だけの「攻撃する時」の効果は、処理し終えたらそのままブロックへ進む */
  /**
   * バトルの結果（どちらが破壊されるか）とダイレクトアタックを、手動モードがオフなら攻撃した側の画面で自動で確定する。
   * 結果は盤面の演出（破壊・ゆれ）とログで分かる。数値を直したい時は手動モードにすると、確定の画面が出る
   */
  function maybeAutoResolve() {
    const s = bt.state, me = bt.net.uid, pd = s && s.pending;
    if (!pd || s.winner || pd.stage !== 'resolve' || pd.by !== me || manualOn() || bt.effBusy || $('#modal').classList.contains('on')) return;
    if (pd.defHold) return; // 相手の「攻撃された時」の処理を待つ（エコロバルーン・ビートルなど）
    const atk = DMBattle.find(s, pd.k);
    if (!atk) return;
    const inBattle = (k) => { const f = k && DMBattle.find(s, k); return f && f.zone === 'battle' ? f : null; };
    // ブロックしたクリーチャーが、タップされてパワーが0以下になり破壊された（古の羅漢バグレンなど）：バトルなしで攻撃を終える
    if (pd.blocker && !inBattle(pd.blocker)) {
      const key0 = `${s.turn}:${pd.k}:gone:${pd.blocker}`;
      if (bt.autoResolved === key0) return;
      bt.autoResolved = key0; send({ t: 'resolve', destroy: [] }); return;
    }
    const foe = (pd.blocker && inBattle(pd.blocker)) || (pd.target !== 'player' ? inBattle(pd.target) : null);
    const dp = s.players[pd.def];
    if (!foe && dp.shield.length) return; // ブレイクするシールドは自分で選ぶ
    const key = `${s.turn}:${pd.k}:${foe ? foe.card.k : 'direct'}`;
    if (bt.autoResolved === key) return;
    bt.autoResolved = key;
    if (!foe) { send({ t: 'resolve', direct: true }); return; }
    const bk = R.battleKills(s, atk.card, foe.card, R.power(s, atk.card, true, foe.card), R.power(s, foe.card, false, atk.card), !!pd.blocker);
    setTimeout(() => send({ t: 'resolve', destroy: [bk.killA ? atk.card.k : null, bk.killD ? foe.card.k : null].filter(Boolean) }), 250);
  }
  /** 守る側：「攻撃された時」の処理（effQueue）が終わったら、攻撃側に知らせる（defDone） */
  function maybeDefDone() {
    const s = bt.state, pd = s && s.pending;
    if (!pd || !pd.defHold || pd.def !== bt.net.uid || bt.effBusy || (bt.effQueue || []).length || $('#modal').classList.contains('on')) return;
    const key = pd.aid ? `def:${pd.aid}` : `${s.game || ''}:${s.turn}:${pd.k}:def`; // 攻撃の操作ごと（同じクリーチャーの2回目の攻撃・再戦でも通知する）
    if (bt.defDoneSent === key) return;
    bt.defDoneSent = key; send({ t: 'defDone' });
  }
  /** 自動で確定するバトルか（手動モードがオフで、攻撃した側がまだ確定していない） */
  const autoBattle = (s, pd) => !manualOn() && pd.stage === 'resolve' && (!!pd.blocker || pd.target !== 'player' || !s.players[pd.def].shield.length);
  function maybeAttackGo() {
    const s = bt.state, pd = s && s.pending;
    if (!pd || pd.stage !== 'attackFx' || pd.by !== bt.net.uid || bt.effBusy) return;
    if (!bt.attackFx || bt.attackFx.k !== pd.k || bt.attackFx.manual || attackFxQueued(pd)) return;
    sendAttackGo();
  }

  /** 攻撃の処理（ブロック → バトル／ブレイク → S・トリガー）のパネル */
  function pendingPanel() {
    const s = bt.state, pd = s.pending, me = bt.net.uid;
    if (!pd || s.winner) return null;
    const ap = s.players[pd.by], dp = s.players[pd.def];
    const atk = DMBattle.find(s, pd.k);
    if (!atk) return h('div.pending-panel', null, '攻撃したクリーチャーがいなくなりました。', h('button.btn', { onclick: () => send({ t: 'cancelAttack' }) }, '攻撃の処理を終える'));
    const an = card(atk.card.id).name;
    const tgt = pd.target === 'player' ? null : DMBattle.find(s, pd.target);
    const head = h('div.pending-head', null, h('b', null, `⚔ ${ap.name} の「${an}」が ${tgt ? `${dp.name} の「${card(tgt.card.id).name}」` : dp.name} を攻撃`),
      manualOn() ? h('button.btn.mini-btn', { onclick: async () => { if (await askConfirm('攻撃の自動処理をやめて、ここから手動で処理します。', 'やめる')) send({ t: 'cancelAttack' }); } }, '自動処理をやめる') : null);
    let body;
    if (pd.stage === 'attackFx') {
      if (me === pd.by) {
        const waiting = attackFxQueued(pd);
        body = [h('div', null, '攻撃する時の効果を処理してください。処理が終わったら、相手のブロックに進みます。'),
          bt.attackFx && bt.attackFx.k === pd.k && bt.attackFx.manual ? h('div.note', null, '自動で処理できない効果は「効果の案内」を見て手動で処理してください。') : null,
          h('div.row', { style: 'gap:6px;margin-top:6px' }, h('button.btn.primary', { disabled: waiting, title: waiting ? '「効果の処理」の効果が残っています' : null, onclick: () => sendAttackGo() }, waiting ? '効果の処理を待っています…' : 'ブロックへ進む'))];
      } else body = h('div.note', null, `${ap.name} が攻撃する時の効果を処理しています…`);
    } else if (pd.stage === 'block') {
      if (me === pd.def) {
        const ub = R.unblockable(s, atk.card, tgt ? tgt.card : 'player');
        const all = dp.battle.filter((b) => R.canBlock(s, atk.card, b, tgt ? tgt.card : 'player'));
        // 「可能であればブロックする」クリーチャーがいれば、そのどれかでブロックする
        const must = all.filter((b) => R.mustBlock(s, b));
        const blockers = must.length ? must : all;
        body = [h('div', null, must.length ? '「可能であればブロックする」クリーチャーがいるので、ブロックしなければなりません。' : 'ブロックしますか？'),
          h('div.row', { style: 'gap:6px;margin-top:6px' }, blockers.map((b) => h('button.btn', { 'data-cid': b.id, onclick: () => blockWith(b) }, `「${card(b.id).name}」でブロック（${R.power(s, b)}）`)),
            must.length ? null : h('button.btn.primary', { onclick: () => send({ t: 'block', k: null }) }, 'ブロックしない'))];
      } else body = h('div.note', null, `${dp.name} がブロックするか選んでいます…`);
    } else if (pd.stage === 'resolve') {
      const blocker0 = pd.blocker ? DMBattle.find(s, pd.blocker) : null;
      const blocker = blocker0 && blocker0.zone === 'battle' ? blocker0 : null;
      const foe = blocker || tgt;
      if (pd.blocker && !blocker) body = me !== pd.by ? h('div.note', null, `${ap.name} が攻撃を終えています…`)
        : [h('div.note', null, 'ブロックしたクリーチャーは、もうバトルゾーンにいません（パワーが0以下で破壊など）。バトルは行われません。'),
          h('div.row', { style: 'gap:6px;margin-top:6px' }, h('button.btn.primary', { onclick: () => send({ t: 'resolve', destroy: [] }) }, '攻撃を終える'))];
      else if (pd.defHold) body = h('div.note', null, me === pd.by ? `${s.players[pd.def].name} の「攻撃された時」の処理を待っています…` : '「攻撃された時」の効果を処理してください（終わるとバトルに進みます）');
      else if (me !== pd.by) body = h('div.note', null, `${ap.name} が${foe ? 'バトル' : 'ブレイク'}を処理しています…`);
      else if (autoBattle(s, pd)) {
        body = h('div.note', null, foe ? 'バトルの結果を処理しています…' : 'ダイレクトアタック！');
        // 自動で確定するバトルが、効果の処理などで止まったままにならないよう、ここでも確かめる（止まって見えたら押せる）
        setTimeout(maybeAutoResolve, 300);
        if (foe) body = [body, h('button.btn.mini-btn', { style: 'margin-top:6px', onclick: () => { bt.autoResolved = null; maybeAutoResolve(); }, title: '効果の処理などで止まって見える時に、バトルの結果をもう一度確定します' }, '進まない時：バトルを確定する')];
      }
      else if (foe) {
        // バトル：パワーを比べる（数値は効果に合わせて直せる）
        const d = bt.battleDraft && bt.battleDraft.key === pd.k + '/' + foe.card.k ? bt.battleDraft
          : (bt.battleDraft = { key: pd.k + '/' + foe.card.k, ap: R.power(s, atk.card, true, foe.card), dp: R.power(s, foe.card, false, atk.card), touched: false });
        const aSlayer = R.slayer(s, atk.card), dSlayer = R.slayer(s, foe.card);
        // パワーの比較・すべてのバトルに勝つ・スレイヤー・バトルの後に破壊される能力
        const bk = R.battleKills(s, atk.card, foe.card, d.ap, d.dp, !!blocker);
        if (!d.touched) { d.killA = bk.killA; d.killD = bk.killD; }
        const inp = (key) => h('input', { type: 'number', value: d[key], step: 500, style: 'width:7em', onchange: (e) => { d[key] = +e.target.value || 0; d.touched = false; render(); } });
        const chk = (key, label) => h('label.check', null, h('input', { type: 'checkbox', checked: d[key], onchange: (e) => { d[key] = e.target.checked; d.touched = true; render(); } }), label);
        body = [h('div', null, blocker ? `${dp.name} が「${card(blocker.card.id).name}」でブロックしました。バトルの結果を確定してください。` : 'バトルの結果を確定してください。'),
          h('div.battle-cmp', null,
            h('div', null, h('b', { 'data-cid': atk.card.id }, `${an}`), aSlayer ? h('span.chip', null, 'スレイヤー') : null, h('div', null, 'パワー ', inp('ap'))),
            h('span.vs', null, 'VS'),
            h('div', null, h('b', { 'data-cid': foe.card.id }, card(foe.card.id).name), dSlayer ? h('span.chip', null, 'スレイヤー') : null, h('div', null, 'パワー ', inp('dp')))),
          h('div.row', { style: 'gap:16px' }, chk('killA', `「${an}」を破壊`), chk('killD', `「${card(foe.card.id).name}」を破壊`)),
          bk.notes.length ? h('div.note', null, bk.notes.join('。')) : null,
          blocker && card(blocker.card.id).text.some((t) => /^このクリーチャーがブロックした(?:時|とき)、バトルの後(?:で|、)(?:このクリーチャーを)?アンタップする/.test(t)) ? h('div.note', null, `「${card(blocker.card.id).name}」は破壊されなければ、バトルの後にアンタップします`) : null,
          pd.target !== 'player' && card(DMBattle.find(s, pd.target).card.id).text.some((t) => /^このクリーチャーが攻撃された時、バトルの後、攻撃クリーチャーを持ち主の手札に戻す/.test(t)) ? h('div.note', null, `バトルの後、「${an}」は手札に戻ります（「${card(DMBattle.find(s, pd.target).card.id).name}」の効果）`) : null,
          h('p.note', { style: 'margin:4px 0' }, 'パワーは常在の能力・クロスギア・一時効果・バトルの相手による増減を含みます。読み取れない効果で変わるときは数値を直してください。'),
          h('button.btn.primary', { onclick: () => { bt.battleDraft = null; send({ t: 'resolve', destroy: [d.killA ? atk.card.k : null, d.killD ? foe.card.k : null].filter(Boolean) }); } }, 'バトルの結果を確定')];
      } else if (!dp.shield.length) {
        body = [h('div', null, `${dp.name} のシールドはありません。`),
          h('button.btn.primary', { onclick: () => send({ t: 'resolve', direct: true }) }, 'ダイレクトアタック（勝利）')];
      } else {
        const n = Math.min(R.breakers(s, atk.card), dp.shield.length);
        const d = bt.breakDraft && bt.breakDraft.key === pd.k ? bt.breakDraft : (bt.breakDraft = { key: pd.k, ks: dp.shield.slice(0, n).map((x) => x.k) });
        d.ks = d.ks.filter((k) => dp.shield.some((x) => x.k === k));
        body = [h('div', null, `ブレイクするシールドを選んでください（このクリーチャーは${R.breakers(s, atk.card)}枚ブレイク）`),
          h('div.row', { style: 'gap:6px;margin:6px 0' }, dp.shield.map((x, i) => h('button.shield-pick', { class: d.ks.includes(x.k) ? 'on' : '', onclick: () => { d.ks = d.ks.includes(x.k) ? d.ks.filter((k) => k !== x.k) : [...d.ks, x.k]; render(); } }, i + 1))),
          h('button.btn.primary', { disabled: !d.ks.length, onclick: () => { bt.breakDraft = null; send({ t: 'resolve', breaks: d.ks }); } }, `${d.ks.length}枚ブレイクする`)];
      }
    } else if (pd.stage === 'aqua' || pd.stage === 'bbPick') {
      // アクア・マスター（表向きにする）／ブロックされた時のブレイク：攻撃した側がシールドを1枚選ぶ
      const dp = s.players[pd.def], aq = pd.stage === 'aqua';
      const chooser = aq && pd.aquaDef ? pd.def : pd.by; // メロッペ：アクア・マスターで表向きにするシールドは守る側が選ぶ
      if (me !== chooser) body = h('div.note', null, `${s.players[chooser].name} が${aq ? '表向きにする' : 'ブレイクする'}シールドを選んでいます…`);
      else body = [h('div', null, aq ? `「${card(atk.card.id).name}」の効果：表向きにする${dp.name}のシールドを1枚選んでください` : `「${pd.bbName}」の効果：ブロックされたので、ブレイクする${dp.name}のシールドを1枚選んでください`),
        h('div.row', { style: 'gap:6px;margin:6px 0' }, dp.shield.map((x, i) => h('button.shield-pick', { disabled: aq && x.up, title: x.up ? `表向き：${card(x.id).name}` : null, onclick: () => send({ t: aq ? 'aquaUp' : 'bbPick', k: x.k }) }, i + 1)))];
    } else if (pd.stage === 'defPick') {
      // メロッペ・キュロロ：ブレイクされるシールドを守る側が選ぶ
      if (me === pd.def) {
        const dp = s.players[me], n = Math.min(pd.defPick.n, dp.shield.length);
        const d = bt.defDraft && bt.defDraft.key === pd.k + ':' + n ? bt.defDraft : (bt.defDraft = { key: pd.k + ':' + n, ks: [] });
        d.ks = d.ks.filter((k) => dp.shield.some((x) => x.k === k));
        body = [h('div', null, `ブレイクされるシールドを${n}枚、自分で選んでください`),
          h('div.row', { style: 'gap:6px;margin:6px 0' }, dp.shield.map((x, i) => h('button.shield-pick', { class: d.ks.includes(x.k) ? 'on' : '', onclick: () => { d.ks = d.ks.includes(x.k) ? d.ks.filter((y) => y !== x.k) : d.ks.length < n ? [...d.ks, x.k] : d.ks; render(); } }, String(i + 1)))),
          h('button.btn.primary', { disabled: d.ks.length !== n, onclick: () => { bt.defDraft = null; send({ t: 'defPick', ks: d.ks }); } }, `この${n}枚をブレイクさせる`)];
      } else body = [h('div', null, `${s.players[pd.def].name} がブレイクされるシールドを選んでいます…`)];
    } else if (pd.stage === 'guard') {
      // シールドがブレイクされる時の「かわりに」（光封樹・光器ナスターシャ・聖天使グライス・メジキューラ）
      if (me === pd.def) {
        const dp = s.players[me], opts = R.guardOptions(s, me);
        const d = bt.guardDraft && bt.guardDraft.key === pd.k + ':' + pd.guard.ks.join(',') ? bt.guardDraft : (bt.guardDraft = { key: pd.k + ':' + pd.guard.ks.join(','), uses: [] });
        const free = () => pd.guard.ks.filter((k) => !d.uses.some((u) => u.shield === k));
        const posOf = (k) => dp.shield.findIndex((x) => x.k === k) + 1;
        const use = async (o) => {
          const sh = free()[0]; if (!sh) return;
          const u = { by: o.by, type: o.type, shield: sh };
          if (o.type === 'discard2') {
            const used = d.uses.flatMap((x) => x.cost || []);
            const cs = dp.hand.filter((x) => !used.includes(x.k)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
            if (cs.length < 2) { toast('捨てる手札が2枚ありません'); return; }
            const ks = await askPick('捨てる手札を2枚選んでください（シールドを1枚守る）', cs, 2, 2); if (!ks) return;
            u.cost = ks;
          }
          d.uses.push(u); render();
        };
        body = [h('div', null, `シールドが${pd.guard.ks.length}枚ブレイクされます。かわりの処理でシールドを守れます（1つで1枚）。`),
          h('div.trigger-list', null, opts.map((o) => {
            const used = o.type !== 'discard2' && d.uses.some((u) => u.by === o.by);
            return h('div.deck-row', null, h('span', { style: 'flex:1' }, o.label), used ? h('span.note', null, '使う') : h('button.btn', { disabled: !free().length, onclick: () => use(o) }, '使う'));
          })),
          d.uses.length ? h('div.note', null, `守るシールド：${d.uses.map((u) => posOf(u.shield) + '番目').join('・')}`) : null,
          h('div.row', { style: 'gap:6px;margin-top:6px' },
            d.uses.length ? h('button.btn', { onclick: () => { d.uses = []; render(); } }, '選び直す') : null,
            h('button.btn.primary', { onclick: () => { bt.guardDraft = null; send({ t: 'guard', uses: d.uses.map((u) => (u.cost ? u : { by: u.by, type: u.type, shield: u.shield })) }); } }, d.uses.length ? `${d.uses.length}枚守って進む` : '守らない'))];
      } else body = [h('div', null, `${s.players[pd.def].name} がシールドを守るか選んでいます…`)];
    } else if (pd.stage === 'trigger') {
      if (me === pd.def && pd.broken.length >= 2) {
        // S・トリガーが2枚以上：ターンの終わりの処理と同じ、使う順番を決める画面（下の一覧を押した順に並ぶ。選ばなければ使わない）
        const key = `${s.turn}:${pd.broken.join(',')}`;
        if (bt.trigOrderKey !== key && !bt.trigOrderOpen) { bt.trigOrderKey = key; setTimeout(() => openTriggerOrder(), 50); }
        body = [h('div', null, `ブレイクされたシールドに S・トリガーが${pd.broken.length}枚あります。使う順番を決めてください。`),
          h('div.row', { style: 'gap:6px;margin-top:6px' }, h('button.btn.primary', { disabled: !!bt.trigOrderOpen, onclick: () => openTriggerOrder() }, 'S・トリガーの使う順番を決める'))];
      } else if (me === pd.def) {
        body = [h('div', null, 'ブレイクされたシールドに S・トリガーがあります。使いますか？'),
          h('div.trigger-list', null, pd.broken.map((k) => {
            const f = DMBattle.find(s, k); if (!f) return null;
            const x = card(f.card.id);
            return h('div.deck-row', { style: civStyle(x), 'data-cid': x.id }, h('span.cost', null, x.cost), h('span', { style: 'flex:1' }, x.name, h('span.note', null, '　' + x.type)),
              h('button.btn', { onclick: () => send({ t: 'trigger', k, use: false }) }, '使わない'),
              R.sTriggerLocked(s, x) ? h('span.warn-text', { style: 'font-size:12px' }, R.sTriggerLocked(s, x))
                : R.isCreature(x) && x.type.includes('進化') ? (() => {
                  // 進化クリーチャー（シータ・トゥレイト）：進化元を選んで重ねる
                  const srcs = s.players[me].battle.filter((b) => R.evoOk(s, x.id, b, me));
                  if (!srcs.length) return h('span.warn-text', { style: 'font-size:12px' }, '進化元がいないので使えません');
                  return h('button.btn.primary', { onclick: async () => {
                    const pick = srcs.length === 1 ? [srcs[0].k] : await askPick(`「${x.name}」の進化元を選んでください`, srcs.map((b) => ({ k: b.k, id: b.id, uid: me, zone: 'battle', label: 'バトルゾーン' })), 1, 1);
                    if (pick) send({ t: 'trigger', k, use: true, onto: pick[0] });
                  } }, '使う（進化）');
                })()
                : h('button.btn.primary', { onclick: () => send({ t: 'trigger', k, use: true }) }, R.isCreature(x) ? '使う（召喚）' : x.type === 'クロスギア' ? '使う（ジェネレート）' : '使う（唱える）'));
          }))];
      } else body = h('div.note', null, `${dp.name} が S・トリガーを使うか選んでいます…`);
    }
    return h('div.pending-panel', null, head, body);
  }

  // ---------- カードごとの注意と効果の案内（B-2・B-3・C） ----------
  // 効果テキストの1行ずつを「いつ処理するか（タイミング）」と「使える操作（道具）」に分ける。処理そのものはプレイヤーが行う。
  const TIMING_LABEL = DMEffects.TIMING_LABEL;
  const num = (m, i, d = 1) => (m && m[i] ? parseInt(m[i], 10) : d);

  /** 効果テキストの1行から、案内に出す操作ボタンを作る */
  function toolsFor(line) {
    const s = bt.state, me = bt.net.uid, opp = s.order.find((u) => u !== me);
    const tools = [];
    let m;
    if ((m = line.match(/相手の手札(?:を|から)(?:カードを)?(\d+)?枚?見ないで選/))) tools.push([`相手の手札を見ないで${num(m, 1)}枚捨てさせる`, () => send({ t: 'randomDiscard', target: opp, n: num(m, 1) })]);
    else if (/相手の手札を見/.test(line)) tools.push(['相手の手札を見る（選んで捨てさせる）', () => { send({ t: 'peekHand', target: opp }); bt.modal = { kind: 'oppHand', uid: opp }; render(); }]);
    if (/相手は自身の手札をすべて捨て|相手の手札をすべて捨て/.test(line)) tools.push(['相手の手札をすべて捨てさせる', () => send({ t: 'discardAll', target: opp })]);
    if ((m = line.match(/山札の上から(\d+)枚を見/)) && !/相手の山札/.test(line)) tools.push([`山札の上から${m[1]}枚を見る`, () => { const n = +m[1]; send({ t: 'look', n }); bt.modal = { kind: 'deckTop', ks: s.players[me].deck.slice(0, n).map((c) => c.k) }; render(); }]);
    else if (/自分の山札を見|自分の山札から|自分または相手の山札を見/.test(line)) tools.push(['自分の山札を見る', () => { send({ t: 'look' }); bt.modal = { kind: 'deck' }; render(); }]);
    if ((m = line.match(/山札の上から(\d+)枚(?:目)?を表向き/))) tools.push([`山札の上から${m[1]}枚を表向きにする`, () => send({ t: 'revealTop', n: +m[1] })]);
    else if (/出るまで/.test(line) && /表向き|見せ/.test(line)) tools.push(['山札の上から1枚を表向きにする', () => send({ t: 'revealTop', n: 1 })]);
    if ((m = line.match(/カードを(\d+)枚(まで)?引/))) {
      const n = +m[1];
      if (m[2]) for (let i = 1; i <= n; i++) tools.push([`${i}枚ドロー`, () => send({ t: 'draw', n: i })]);
      else tools.push([`${n}枚ドロー`, () => send({ t: 'draw', n })]);
    } else if (/カードを1枚引/.test(line)) tools.push(['1枚ドロー', () => send({ t: 'draw', n: 1 })]);
    if (/山札の上から.*シールドに加え/.test(line)) { m = line.match(/山札の上から(\d+)枚/); const n = num(m, 1); tools.push([`山札の上から${n}枚をシールドへ`, () => send({ t: 'deckTop', to: 'shield', n })]); }
    if (/山札の上から.*マナゾーンに置/.test(line) && !/相手の山札/.test(line)) { m = line.match(/山札の上から(\d+)枚/); const n = num(m, 1); tools.push([`山札の上から${n}枚をマナゾーンへ`, () => send({ t: 'deckTop', to: 'mana', n })]); }
    if (/相手の山札の上から1枚目/.test(line)) tools.push(['相手の山札の上から1枚を見る', () => { send({ t: 'look', target: opp, n: 1 }); bt.modal = { kind: 'oppDeck', uid: opp, n: 1 }; render(); }]);
    else if (/相手の山札を見|自分または相手の山札を見/.test(line)) tools.push(['相手の山札を見る', () => { send({ t: 'look', target: opp }); bt.modal = { kind: 'oppDeck', uid: opp }; render(); }]);
    return tools;
  }

  /** あるタイミングに処理する能力の行（src/effects.js の分類による。呪文はタイミングのない行も含む） */
  function linesAt(c, timing, srcK, owner) {
    const lines = [...DMEffects.classifyCard(c).lines, ...svSharedLines(c, srcK, owner)].filter((l) => l.kind === 'ability');
    if (timing === 'spell') return lines.filter((l) => l.timing === 'spell' || !l.timing).map((l) => l.text);
    if (timing === 'silentSkill') return lines.filter((l) => l.timing === 'silentSkill' || l.prefix === 'SS').map((l) => l.text);
    return lines.filter((l) => l.timing === timing).map((l) => l.text);
  }

  /**
   * 出来事に合わせて、自動処理できる行は処理待ちへ、それ以外の行は案内へ（自分のカードのときだけ）。
   * 同じカード・タイミングの案内は1件にまとめる
   */
  function addHint(cardId, timing, owner, srcK) {
    if (owner !== bt.net.uid) return;
    const c = card(cardId);
    if (!c) return;
    const rest = enqueueEffects(cardId, timing, owner, srcK);
    const lines = rest.filter((t) => linesAt(c, timing, srcK, owner).includes(t));
    if (!lines.length) return;
    bt.hints = (bt.hints || []).filter((x) => !(x.cardId === cardId && x.timing === timing));
    bt.hints.unshift({ id: Math.random().toString(36).slice(2), cardId, timing, lines });
    bt.hints = bt.hints.slice(0, 6);
  }

  /** 新しく届いた操作から、案内を出すべき出来事を拾う */
  /** 相手が動かしたカードを数秒だけ光らせる */
  function markFlash(a) {
    const ks = [a.k, a.target !== 'player' ? a.target : null, ...(Array.isArray(a.breaks) ? a.breaks : []), ...(Array.isArray(a.ks) ? a.ks : [])].filter((k) => k != null && typeof k !== 'object');
    if (!ks.length) return;
    const now = Date.now();
    for (const k of ks) bt.flash[k] = now;
    clearTimeout(bt.flashTimer);
    bt.flashTimer = setTimeout(() => { if (ui.tab === 'battle' && bt.room) render(); }, FLASH_MS + 60);
  }
  /** 種族が条件に合うか（「ドラゴン」は種族名に含まれていればよい） */
  const raceHit = (races, want) => want.some((r) => races.some((cr) => cr.includes(r)));
  /**
   * 「自分の○○が攻撃する時／ブロックした時／破壊された時」：動いたクリーチャー（k）の種族を見て、持ち主のバトルゾーンのカードの能力を誘発させる。
   * そのカード自身もその種族なら、自分の時も誘発する。「このクリーチャーまたは自分の他の○○」は、自分の時はいつでも誘発する
   */
  function raceHints(timing, k, owner) {
    const s = bt.state, f = DMBattle.find(s, k);
    if (!f || !s.players[owner]) return;
    const races = R.races(s, f.card); // このターン追加された種族も（レジェンド・アタッカー）
    // 誘発の主語：「このクリーチャーまたは自分の他の○○」「（相手のターン中に）自分の（他の）○○」「相手の○○」「他のクリーチャー」
    const hit = (t, b, u) => {
      if (/^相手のターン中に/.test(t) && s.active === u) return false;
      if (b.k === k && /^このクリーチャーまたは/.test(t)) return true;
      if (b.k === k && f.zone !== 'battle') return false; // バトルゾーンを離れたカード自身は「このクリーチャーまたは〜」のときだけ
      if (/^他のクリーチャーが/.test(t)) return b.k !== k;
      const m = t.match(/(?:^相手のターン中に|^)(自分|相手)の(他の)?([^、。]+?)が(?:攻撃する|ブロックした|破壊された|相手プレイヤーを攻撃してブロックされなかった)時/); // 「相手のターン中に」を先に外す（命運の伝道師ラミエル）
      if (!m) return false;
      if ((m[1] === '自分') !== (owner === u)) return false;
      if (m[2] && b.k === k) return false;
      if (m[3] === 'クリーチャー') return true;
      // 「火または自然のクリーチャー」（ドルンカ）：文明の名前は文明として、それ以外は種族として見る
      const civ = card(f.card.id).civ || [];
      return m[3].split('または').some((x) => { const y = x.replace(/の?クリーチャー$/, ''); return /^(?:光|水|闇|火|自然)$/.test(y) ? civ.includes(y) : raceHit(races, [y]); });
    };
    for (const u of s.order) {
      const cands = [...s.players[u].battle, ...(u === owner && f.zone !== 'battle' ? [f.card] : [])];
      for (const b of cands) {
        const lines = linesAt(card(b.id), timing).map((t) => t.replace(/^(?:TT|SS|WS|MM|SV|AC|TR)\s*[−\-ー―－]\s*/, ''));
        if (lines.some((t) => hit(t, b, u))) addHint(b.id, timing, u, b.k);
      }
    }
  }
  /** 「他のクリーチャーがバトルゾーンに出た時」：出たクリーチャー（k）を見て、バトルゾーンにあるカードの能力を誘発させる */
  function otherEnterHints(k) {
    const s = bt.state, f = DMBattle.find(s, k);
    if (!f || f.zone !== 'battle') return;
    const gear = card(f.card.id).type === 'クロスギア';
    bt.lastEnter = { k, id: f.card.id }; // 「そのクリーチャーと同じ種族」（凶星王ダーク・ヒドラ）で使う
    if (!gear && !R.isCreature(card(f.card.id))) return;
    for (const u of s.order) for (const b of s.players[u].battle) {
      for (const l of DMEffects.classifyCard(card(b.id)).lines) {
        if (l.kind !== 'ability' || l.timing !== 'otherEnter') continue;
        const t = l.text;
        // 微笑妖精レイリン：「クロスギアをバトルゾーンに出した時」は、自分のクロスギアが出た時だけ。クリーチャーの行はクロスギアでは誘発しない
        if (/^クロスギアをバトルゾーンに出した時/.test(t) !== gear) continue;
        if (gear) { if (f.p !== u) continue; addHint(b.id, 'otherEnter', u, b.k); break; }
        // 自分自身が出た時は「このクリーチャーまたは〜」「自分のクリーチャーが出た時」（凶星王ダーク・ヒドラ）だけ
        if (b.k === k && !/このクリーチャーまたは|^自分のクリーチャーが出た時/.test(t)) continue;
        if (/自分の(?:他の)?クリーチャー(?:を(?:バトルゾーンに)?出した|が(?:バトルゾーンに)?出た)(?:時|とき)/.test(t) && f.p !== u) continue;
        if (/^このクリーチャーがバトルゾーンにある間、自分のドラゴンまたはドラゴノイドがバトルゾーンに出たとき/.test(t) && !(f.p === u && R.races(s, f.card).some((r) => r.includes('ドラゴン') || r.includes('ドラゴノイド')))) continue;
        if (/パワーがこのクリーチャーより大きい他のクリーチャー/.test(t) && !(R.power(s, f.card) > R.power(s, b))) continue;
        // 「自分の○○を出した時」「自分の○○が出たとき」：出たのが自分のその種族のクリーチャーの時だけ
        // 霊樹海嶺ガウルザガンタ：「進化クリーチャーがバトルゾーンに出た時」：どちらのプレイヤーの進化クリーチャーでも
        if (/^進化クリーチャーがバトルゾーンに出た(?:時|とき)/.test(t) && !card(f.card.id).type.includes('進化')) continue;
        // マーチング・スプライト：「自分の他の「サイバー」と付く種族が出たとき」：自分の、種族にその語を含むクリーチャー（自分自身は上で除いている）
        { const m = t.match(/自分の他の「?([^」、。]+?)」?と付く種族がバトルゾーンに出たとき/); if (m && !(f.p === u && raceHit(R.races(s, f.card), [m[1]]))) continue; }
        { const m = t.match(/自分の(?!他の|クリーチャー)([^、。]+?)(?:を|が)バトルゾーンに出(?:した|た)(?:時|とき)/); if (m && !(f.p === u && raceHit(R.races(s, f.card), m[1].split('または')))) continue; }
        // 死皇帝ベルセバ：出たクリーチャーの持ち主がマナを選ぶ。相手のクリーチャーなら、相手の画面で選んでもらう
        if (/そのクリーチャーの持ち主は/.test(t) && f.p !== u) {
          if (u === bt.net.uid) { send({ t: 'ask', to: f.p, kind: 'manaToGrave', n: 1, text: 'マナゾーンのカードを1枚選んで墓地に置く', src: b.id }); break; }
          break;
        }
        addHint(b.id, 'otherEnter', u, b.k);
        break;
      }
    }
  }
  /** 出来事に反応する能力（相手が呪文を唱えた・S・トリガーを使った・カードを引いた・手札を捨てた など）を、能力の持ち主の処理待ちに積む */
  const EVENT_ABILITIES = [
    // [出来事の種類, 能力の言い回し, 誰のカードか（'opp'：出来事を起こした人の相手／'self'：本人）, 出来事の条件]
    ['discard', /^相手のターン中、自分の手札を捨てた時、捨てた枚数と同じ数のカードを引く/, 'self', (ev, s) => s.active !== ev.uid],
    ['discard', /^相手が自分自身の手札を捨てた時、その捨てられたカードと同じ枚数のカードを引いてもよい/, 'opp'],
    ['draw', /^ターンのはじめにカードを引く時以外に、相手がカードを引いた時、同じ枚数のカードを引く/, 'opp', (ev) => ev.src !== 'echo'],
    ['sTrigger', /^このクリーチャーがバトルゾーンにある間、相手が「S・トリガー」を使うとき、カードを2枚まで引く/, 'opp'],
    ['spell', /^相手が光または水の呪文を唱えた時/, 'opp', (ev) => ev.civ.some((v) => v === '光' || v === '水')],
    ['spell', /^相手が火または自然の呪文を唱えた時/, 'opp', (ev) => ev.civ.some((v) => v === '火' || v === '自然')],
    ['sTrigger', /^相手が「S・トリガー」を使った時|^相手が自分自身のシールドの「S・トリガー」を使った時/, 'opp'],
    ['generate', /^自分のクロスギアをジェネレートした時/, 'self'],
  ];
  function eventHints(ev) {
    const s = bt.state, me = bt.net.uid;
    for (const u of s.order) {
      if (u !== me) continue; // 自分のカードの能力だけ、自分の画面で処理する
      for (const b of s.players[u].battle) for (const t of card(b.id).text) {
        for (const [kind, re, who, cond] of EVENT_ABILITIES) {
          if (kind !== ev.kind || !re.test(t)) continue;
          if (who === 'opp' ? ev.uid === u : ev.uid !== u) continue;
          if (cond && !cond(ev, s)) continue;
          if (!specialOf(t)) continue;
          bt.effQueue = [...(bt.effQueue || []), { id: Math.random().toString(36).slice(2), cardId: b.id, srcK: b.k, timing: 'event', line: { kind: 'ability', text: t, timing: 'event', effects: [{ type: 'special', ctx: ev }], optional: false }, step: 0, asked: false }];
        }
      }
    }
    // 崩壊の影デス・タギア：呪文を唱えたのが自分で、相手にデス・タギアがいれば、自分が手札を1枚捨て、マナを1枚墓地に置く
    if (ev.kind === 'spell' && ev.uid === me) {
      for (const u of s.order) if (u !== me) for (const b of s.players[u].battle) if (card(b.id).text.some((t) => /^相手は呪文を唱えた時、自分自身の手札を1枚選んで捨て、自分自身のマナゾーンからカードを1枚選んで持ち主の墓地に置く/.test(t)))
        bt.effQueue = [...(bt.effQueue || []), { id: Math.random().toString(36).slice(2), cardId: b.id, srcK: b.k, timing: 'event', line: { kind: 'ability', text: DEATH_TAGIA, timing: 'event', effects: [{ type: 'special', ctx: ev }], optional: false }, step: 0, asked: false }];
    }
  }
  /** 行ごとの処理（SPECIALS）を、処理待ちに積む。ctx：出来事の中身 */
  function queueSpecial(cardId, srcK, text, ctx) {
    bt.effQueue = [...(bt.effQueue || []), { id: Math.random().toString(36).slice(2), cardId, srcK, timing: 'event', line: { kind: 'ability', text, timing: 'event', effects: [{ type: 'special', ctx }], optional: false }, step: 0, asked: false }];
  }
  /** 攻撃中に、相手のブロッカーを1体選んで「可能であればブロックする」にする（選ばなくてもよい） */
  async function pickLure(src, untappedOnly) {
    const s = bt.state, pd = s.pending, me = bt.net.uid;
    if (!pd || pd.by !== me) { toast('攻撃の途中ではないので使えません'); return; }
    const opp = pd.def, cs = s.players[opp].battle.filter((c) => R.isCreature(card(c.id)) && R.blocker(s, c) && (!untappedOnly || !c.tapped)).map((c) => ({ k: c.k, id: c.id, uid: opp, zone: 'battle', label: '相手' }));
    if (!cs.length) { toast('相手にブロッカーがいません'); return; }
    const ks = await askPick('ブロックさせる相手のブロッカーを選んでください（選ばなくてもよい）', cs, 0, 1);
    if (!ks) return false;
    if (ks.length) send({ t: 'setLure', lure: ks[0] });
  }
  /** 相手の山札を見て、n 枚まで墓地に置く。その後、相手に山札をシャッフルしてもらう */
  async function oppDeckToGrave(src, n) {
    const opp = oppOf(), cs = bt.state.players[opp].deck.map((x) => ({ k: x.k, id: x.id, uid: opp, zone: 'deck', label: '相手の山札', open: true }));
    const ks = cs.length ? await askPick(`墓地に置く相手の山札のカードを選んでください（${n}枚まで）`, cs, 0, n) : [];
    if (!ks) return false;
    send({ t: 'chat', text: '相手の山札を見た' });
    for (const k of ks) { send({ t: 'discard', k }); await sleep(50); }
    await sleep(60); send({ t: 'ask', to: opp, kind: 'shuffle', n: 1, f: {}, text: '山札をシャッフルする', ...srcOf(src) });
  }
  const DEATH_TAGIA = '（相手の「崩壊の影デス・タギア」）呪文を唱えたので、手札を1枚捨て、マナを1枚墓地に置く';
  function hintsFromAction(a) {
    const s = bt.state;
    const idOf = (k) => { const f = DMBattle.find(s, k); return f ? f.card.id : null; };
    const ownerOf = (k) => { const f = DMBattle.find(s, k); return f ? f.p : null; };
    if (a.t === 'move' && a.as === 'cast') addHint(idOf(a.k), 'spell', a.by, a.k);
    else if ((a.t === 'move' && a.to === 'battle') || a.t === 'evolve') { addHint(idOf(a.k), 'enter', ownerOf(a.k), a.k); otherEnterHints(a.k); }
    if (a.t === 'trigger' && a.use) { const id = idOf(a.k); if (id) { addHint(id, card(id).type === '呪文' ? 'spell' : 'enter', a.by, a.k); if (card(id).type !== '呪文') otherEnterHints(a.k); } }
    // エコロバルーン・ビートル：自分のクリーチャーが攻撃された時、手札を1枚捨ててもよい。そうしたら、そのクリーチャーのパワー+3000
    // 攻撃する前に破壊された（タップされてパワーが0以下：古の羅漢バグレンなど）：攻撃は起きていない
    const atkGone = a.t === 'attack' && !((DMBattle.find(bt.state, a.k) || {}).zone === 'battle');
    if (a.t === 'attack' && !atkGone && a.target && a.target !== 'player' && ownerOf(a.target) === bt.net.uid) for (const b of bt.state.players[bt.net.uid].battle) { const t = card(b.id).text.find((x) => /^自分のクリーチャーが攻撃された時、自分の手札を1枚捨ててもよい。そうした場合、そのターンの終わりまで、そのクリーチャーのパワーは\+3000される/.test(x)); if (t) queueSpecial(b.id, b.k, t, { target: a.target }); }
    // 絶望の魔黒ジャックバイパー：自分の他の闇のクリーチャーがバトルゾーンから墓地に置かれた時、手札に戻してもよい
    for (const ev of (bt.state.events && bt.state.events[a.id]) || []) {
      if (ev.t !== 'leave' || ev.uid !== bt.net.uid) continue;
      const f = DMBattle.find(bt.state, ev.k);
      if (!f || f.zone !== 'grave' || !card(ev.id).civ.includes('闇') || !R.isCreature(card(ev.id))) continue;
      for (const b of bt.state.players[bt.net.uid].battle) { const t = card(b.id).text.find((x) => /^このクリーチャーがバトルゾーンにあり、自分の他の闇のクリーチャーがバトルゾーンから墓地に置かれたとき、その闇のクリーチャーを自分の手札に戻してよい/.test(x)); if (t && b.k !== ev.k) queueSpecial(b.id, b.k, t, { left: ev.k }); }
    }
    // 神秘と創造の石碑：このターン、自分のクリーチャーを召喚した時、山札から同じ名前のクリーチャーを1体出してもよい
    if (((a.t === 'move' && a.as === 'summon') || a.t === 'evolve') && a.by === bt.net.uid && (bt.state.playerFx || []).some((x) => x.uid === a.by && x.until >= bt.state.turn && x.kind === 'sekihi')) { const id = idOf(a.k); const n = R.playerFxOf(bt.state, a.by, 'sekihi').length; /* 2回唱えたら、召喚1回につき2回 */ if (id) for (let i = 0; i < n; i++) queueSpecial(id, a.k, SEKIHI_TEXT, {}); }
    if (a.t === 'attack' && !atkGone && a.by === bt.net.uid && lureFx(bt.state, a.by)) { const id = idOf(a.k); if (id) queueSpecial(id, a.k, MC_TEXT, {}); }
    // S・トリガーX：ジェネレートしたクロスギアを、自分のクリーチャーがいれば1体にクロスする（公式Q&Aではクリーチャーがいるならクロスは強制）
    if (a.t === 'trigger' && a.use && a.by === bt.net.uid) { const id = idOf(a.k); if (id && card(id).type === 'クロスギア' && card(id).text.some((t) => /^S・トリガーX/.test(t))) queueSpecial(id, a.k, 'S・トリガーX', {}); }
    // この操作で変身したカード（アカシック・サード）の「攻撃する時」「ブロックした時」などは、もう過ぎているので使わない
    const morphed = (k) => { const f = k && DMBattle.find(bt.state, k); return !!(f && f.card.orig && f.card.asAid === a.id); };
    if (a.t === 'attack' && !atkGone) {
      bt.lastAttack = { k: a.k, by: a.by, target: a.target };
      const hintsBefore = (bt.hints || []).map((x) => x.id).join();
      if (!morphed(a.k)) { addHint(idOf(a.k), 'attack', a.by, a.k); raceHints('raceAttack', a.k, a.by); raceHints('oppAttack', a.k, a.by); }
      // クロスしたクロスギアの「これをクロスしたクリーチャーが攻撃する時」
      const af = DMBattle.find(s, a.k);
      for (const g of (af && af.card.gears) || []) addHint(g.id, 'attack', a.by, g.k);
      if (a.by === bt.net.uid) for (const fx of R.playerFxOf(s, a.by, 'attackDraw')) queueSpecial(fx.src || idOf(a.k), null, INSPECT_TEXT, {}); // インスペクト・シード
      // コマンド・デバイス：自分のコマンド・デバイスをクロスしたクリーチャーと同じ種族のクリーチャーが攻撃する時（どちらのプレイヤーの攻撃でも）
      if (af) { const ar = R.races(s, af.card); for (const h of s.players[bt.net.uid].battle) for (const g of h.gears || []) if (card(g.id).text.some((t) => CMD_DEVICE_LINE.test(t)) && R.races(s, h).some((r) => ar.includes(r))) queueSpecial(g.id, g.k, CMD_DEVICE_TEXT, {}); }
      // 攻撃する時の効果を待っている：案内（手動の行）が出たら「ブロックへ進む」を押してもらう。自動処理だけなら終わりしだい進む
      if (a.hold && a.by === bt.net.uid) bt.attackFx = { k: a.k, manual: (bt.hints || []).map((x) => x.id).join() !== hintsBefore };
      // 攻撃されたクリーチャーの「攻撃された時」
      if (a.target && a.target !== 'player' && !morphed(a.target)) addHint(idOf(a.target), 'attacked', ownerOf(a.target), a.target);
    }
    // TT：ほかのカードから使ったTT能力（a.via）は、そのカードのTT能力を処理する
    if (a.t === 'tap' && a.as === 'tt') { if (a.via && idOf(a.via)) addHint(idOf(a.via), 'tapAbility', a.by, a.via); else addHint(idOf(a.k), 'tapAbility', a.by, a.k); }
    // 盤面側で記録した出来事（シールドのブレイク・サイレントスキル）
    for (const ev of (s.events && s.events[a.id]) || []) {
      if (ev.t === 'break') addHint(idOf(ev.k), 'onShieldBreak', ev.by, ev.k);
      // ミラクル・サーチャー：このターン、自分のクリーチャーがシールドをブレイクするたびに2枚引いてもよい（ブレイクした枚数分。唱えた後に出たクリーチャーも）
      if (ev.t === 'break' && ev.by === bt.net.uid) for (const fx of R.playerFxOf(s, ev.by, 'breakDraw')) for (let i = 0; i < (ev.n || 1); i++) queueSpecial(fx.src || idOf(ev.k), null, MIRACLE_TEXT, {});
      if (ev.t === 'silentSkill') addHint(idOf(ev.k), 'silentSkill', ev.by, ev.k);
      // 相手プレイヤーを攻撃してブロックされなかった（ブロックしなかった・ブロックできるクリーチャーがいなかった）
      if (ev.t === 'unblocked' && !morphed(ev.k)) {
        addHint(idOf(ev.k), 'unblocked', ev.by, ev.k); raceHints('raceUnblocked', ev.k, ev.by);
        // クロスしたクロスギアの「これをクロスしたクリーチャーが相手プレイヤーを攻撃してブロックされなかった時」
        const uf = DMBattle.find(s, ev.k);
        for (const g of (uf && uf.card.gears) || []) addHint(g.id, 'unblocked', ev.by, g.k);
      }
    }
    // 指定したブロッカーの自動ブロック（大勇者「猛虎の怒り」・マインド・キャプチャー）も普通のブロックと同じく誘発する（盤面の出来事 block の lured）
    const lured = ((s.events && s.events[a.id]) || []).find((ev) => ev.t === 'block' && ev.lured);
    const blk = a.t === 'block' ? a : lured ? { k: lured.k, by: lured.by } : null;
    if (blk && bt.lastAttack) bt.lastAttack.blocker = blk.k || null;
    if (blk && bt.lastAttack) {
      // クロスしたクロスギアの「これをクロスしたクリーチャーがブロックされた／されなかった時」も出す（ネオ・スレッジハンマー）
      const gearHints = (k, timing, by) => { const f = DMBattle.find(s, k); for (const g of (f && f.card.gears) || []) addHint(g.id, timing, by, g.k); };
      if (blk.k) { if (!morphed(blk.k)) { addHint(idOf(blk.k), 'block', blk.by, blk.k); raceHints('raceBlock', blk.k, blk.by); } if (!morphed(bt.lastAttack.k)) addHint(idOf(bt.lastAttack.k), 'blocked', bt.lastAttack.by, bt.lastAttack.k); gearHints(bt.lastAttack.k, 'blocked', bt.lastAttack.by); }
      // 相手プレイヤーへの攻撃は、盤面側の出来事（unblocked）で出す
      else if (!morphed(bt.lastAttack.k) && bt.lastAttack.target !== 'player') { addHint(idOf(bt.lastAttack.k), 'unblocked', bt.lastAttack.by, bt.lastAttack.k); gearHints(bt.lastAttack.k, 'unblocked', bt.lastAttack.by); }
    }
    const destroyed = [...(a.t === 'resolve' ? a.destroy || [] : a.t === 'move' && a.as === 'destroy' ? [a.k] : []),
      // パワーが0以下になって破壊された（古の羅漢バグレンなど）
      ...((s.events && s.events[a.id]) || []).filter((ev) => ev.t === 'zeroDestroy').map((ev) => ev.k)];
    // 「かわりに〜してもよい」の答えを待っている破壊は、「破壊された時」をまだ誘発させない（使わなかったら誘発）
    const offered = (k) => (s.offers || []).some((o) => o.k === k);
    const stayed = (k) => { const f = DMBattle.find(s, k); return !!f && f.zone === 'battle'; }; // ミハイルなどで墓地に置かれなかった
    // 離れる直前に条件を満たしていた WS・MM・AC・TR（盤面の出来事 leave の act）。「破壊された時」の MM・AC はこれで判定する（英霊貴族ムーンライト・デクロワゾー・ブローチ）
    for (const ev of (s.events && s.events[a.id]) || []) if (ev.t === 'leave') (bt.leftAct ||= {})[ev.k] = ev.act || [];
    for (const k of destroyed) if (!offered(k) && !stayed(k)) { addHint(idOf(k), 'destroyed', ownerOf(k), k); raceHints('raceDestroyed', k, ownerOf(k)); }
    for (const ev of (s.events && s.events[a.id]) || []) if (ev.t === 'gearDestroyed') addHint(ev.id, 'destroyed', ev.uid, ev.k); // クロスしていたクリーチャーが破壊された時（デモニック・プロテクター）
    if (a.t === 'declineReplace') { const k = String(a.offer).split(':').pop(); addHint(idOf(k), 'destroyed', ownerOf(k), k); raceHints('raceDestroyed', k, ownerOf(k)); }
    if (a.t === 'replaceDestroy' && a.saver && !offered(a.saver)) addHint(idOf(a.saver), 'destroyed', ownerOf(a.saver), a.saver);
    // バトルに勝った時（攻撃したクリーチャーと、ブロックしたか攻撃されたクリーチャーのバトル）
    // 盤面の出来事 battleWin：パワーで勝って相手を破壊した（スレイヤーで自分も破壊されても勝った扱い。雷炎賢者エイジス）
    for (const ev of (s.events && s.events[a.id]) || []) {
      if (ev.t !== 'battleWin' || ev.uid !== bt.net.uid) continue;
      for (const [sk, sid] of [[ev.k, ev.id], ...(ev.gears || [])]) for (const t of card(sid).text) {
        if (!/バトルに勝った時/.test(t) || !specialOf(t)) continue;
        if (/ブロックしてバトルに勝った時/.test(t) && ev.role !== 'blocker') continue;
        queueSpecial(sid, sk, t, { winner: ev.k, loser: ev.lost, lostId: ev.lostId });
      }
    }
    // ブルー・メルキス：ブレイクしたシールドのS・トリガー呪文を、攻撃した側が唱える
    for (const ev of (s.events && s.events[a.id]) || []) if (ev.t === 'stealCast' && ev.by === bt.net.uid) addHint(ev.id, 'spell', ev.by, ev.k);
    for (const ev of (s.events && s.events[a.id]) || []) if (ev.t === 'after' && ev.uid === bt.net.uid) queueSpecial(ev.id, ev.k, ev.text, ev); // 置き換えの「その後」
    // 山札から出たクリーチャー（転生プログラム）の「バトルゾーンに出た時」
    for (const ev of (s.events && s.events[a.id]) || []) if (ev.t === 'enter') { addHint(idOf(ev.k), 'enter', ev.uid, ev.k); otherEnterHints(ev.k); }
    // バトルゾーンを離れた時
    for (const ev of (s.events && s.events[a.id]) || []) {
      if (ev.t !== 'leave' || ev.uid !== bt.net.uid) continue;
      for (const t of card(ev.id).text) {
        if (/(?:バトルゾーンを)?離れた時/.test(t) && specialOf(t)) queueSpecial(ev.id, ev.k, t, { left: ev.k });
        // 「攻撃した時またはバトルゾーンを離れた時」（聖獣王ペガサス・英霊王スターマン）：行の分類は「攻撃した時」なので、離れた時もその行の効果を積む
        else if (/攻撃した時またはバトルゾーンを離れた時/.test(t)) {
          const l = DMEffects.classifyLine(t, card(ev.id));
          bt.effQueue = [...(bt.effQueue || []), { id: Math.random().toString(36).slice(2), cardId: ev.id, srcK: ev.k, timing: 'leave', line: { ...l, text: t, timing: 'leave' }, step: 0, asked: false }];
        }
      }
    }
    // 頼んだ選択の答え：相手が選んだら、こちらも動く（ウェーブ・クロウラー：このクリーチャーを手札に戻す）
    if (a.t === 'answerAsk') {
      const x = (s.asks || []).find((y) => y.id === a.sid);
      if (x && x.by === bt.net.uid && x.f.then === 'bounceSrc' && x.got > 0 && x.f.srcK && DMBattle.find(s, x.f.srcK) && DMBattle.find(s, x.f.srcK).zone === 'battle') mv(x.f.srcK, 'hand');
    }
    // 出来事に反応する能力
    const cast = (a.t === 'move' && a.as === 'cast') || (a.t === 'trigger' && a.use && idOf(a.k) && card(idOf(a.k)).type === '呪文');
    if (cast) eventHints({ kind: 'spell', uid: a.by, civ: card(idOf(a.k)).civ });
    if (a.t === 'trigger' && a.use) eventHints({ kind: 'sTrigger', uid: a.by });
    if (a.t === 'draw') eventHints({ kind: 'draw', uid: a.by, n: a.n || 1, src: a.src });
    for (const ev of (s.events && s.events[a.id]) || []) if (ev.t === 'drew') eventHints({ kind: 'draw', uid: ev.uid, n: ev.n }); // 各プレイヤーが引く効果（drawEach）で引いた分も
    if (a.t === 'move' && a.as === 'generate') eventHints({ kind: 'generate', uid: a.by });
    // S・トリガーX でクロスギアを使った（ジェネレートした）時も（巡霊者シリアス）。効果でバトルゾーンに「出す」のはジェネレートではない
    if (a.t === 'trigger' && a.use && a.k && (card(idOf(a.k)) || {}).type === 'クロスギア' && (DMBattle.find(bt.state, a.k) || {}).zone === 'battle') eventHints({ kind: 'generate', uid: a.by });
    for (const ev of (s.events && s.events[a.id]) || []) if (ev.t === 'discard') eventHints({ kind: 'discard', uid: ev.uid, n: ev.n });
    // マリブ・ダンサー：このクリーチャーがブロックする時
    if (a.t === 'block' && a.k && ownerOf(a.k) === bt.net.uid && card(idOf(a.k)).text.some((t) => /^このクリーチャーがブロックする時、カードを1枚引いてもよい/.test(t))) {
      const t = card(idOf(a.k)).text.find((x) => /^このクリーチャーがブロックする時、カードを1枚引いてもよい/.test(x));
      bt.effQueue = [...(bt.effQueue || []), { id: Math.random().toString(36).slice(2), cardId: idOf(a.k), srcK: a.k, timing: 'event', line: { kind: 'ability', text: t, timing: 'event', effects: [{ type: 'special' }], optional: false }, step: 0, asked: false }];
    }
    // ターンのはじめの効果は「ターンのはじめの処理」パネルで扱う（startTurnFlow）
  }

  function hintsPanel() {
    const list = bt.hints || [];
    if (!list.length) return null;
    const close = (id) => { bt.hints = bt.hints.filter((x) => x.id !== id); render(); };
    return h('div.hints-panel', null,
      h('div.row', { style: 'justify-content:space-between' }, h('b', null, '📋 効果の案内（あなたの画面だけ）'),
        h('div.row', { style: 'gap:8px' },
          h('button.btn.mini-btn', { onclick: () => { bt.hints = []; render(); } }, 'すべて閉じる'))),
      list.map((x) => {
        const c = card(x.cardId);
        return h('div.hint', { style: civStyle(c) },
          h('div.row', { style: 'justify-content:space-between' },
            h('span', null, h('b', { 'data-cid': c.id }, `「${c.name}」`), h('span.chip', { style: 'margin-left:6px' }, TIMING_LABEL[x.timing] || '')),
            h('button.mini', { onclick: () => close(x.id), title: '閉じる' }, '×')),
          x.lines.map((t) => {
            const tools = toolsFor(t);
            return h('div.hint-line', null, h('span', null, t), tools.length ? h('div.row', { style: 'gap:4px;margin-top:3px' }, tools.map(([label, fn]) => h('button.btn.mini-btn', { onclick: fn }, label))) : null);
          }));
      }));
  }

  /** 自分のターン中、「ターンの終わりに」の能力を持つカードがあれば、ターン終了ボタンの近くに注意を出す */
  // ---------- ターンの終わりの処理 ----------
  /** 進化クリーチャーなら、効果でバトルゾーンに出せるか（自分のバトルゾーンに進化元があるか）。進化でなければ true */
  const canPutBattle = (id) => { const x = card(id), me = bt.net.uid; return !R.isCreature(x) || !x.type.includes('進化') || bt.state.players[me].battle.some((b) => R.evoOk(bt.state, id, b, me)); };
  /**
   * 効果で自分のカードをバトルゾーンに出す。進化クリーチャーは進化元を選んで重ねる（進化元がなければ出せない）。
   * 出せたら true、進化元がない・選ぶのをやめたら false
   */
  async function putBattle(k, extra = {}) {
    const s = bt.state, me = bt.net.uid, f = DMBattle.find(s, k), x = f && card(f.card.id);
    if (!x) return false;
    if (!R.isCreature(x) || !x.type.includes('進化')) { mv(k, 'battle', extra); return true; }
    const lab = (b) => ({ k: b.k, id: b.id, uid: me, zone: 'battle', label: 'バトルゾーン' });
    const srcs = s.players[me].battle.filter((b) => R.evoOk(s, x.id, b, me));
    if (!srcs.length) { toast(`「${x.name}」の進化元がバトルゾーンにないので、出せません`); return false; }
    const first = srcs.length === 1 ? [srcs[0].k] : await askPick(`「${x.name}」を重ねる進化元を選んでください`, srcs.map(lab), 1, 1);
    if (!first || !first.length) return false;
    const t = DMBattle.find(s, first[0]).card;
    const isV = x.text.some((l) => /^進化V/.test(l)); // 進化V：進化元を2体
    const pair = isV ? s.players[me].battle.filter((b) => b.k !== t.k && R.evoOk(s, x.id, t, me, b)) : [];
    let onto2;
    if (pair.length) { // 進化V：2体目
      const sec = pair.length === 1 ? [pair[0].k] : await askPick(`「${x.name}」の2体目の進化元を選んでください`, pair.map(lab), 1, 1);
      if (!sec || !sec.length) return false;
      onto2 = sec[0];
    }
    mv(k, 'battle', { ...extra, onto: t.k, ...(onto2 ? { onto2 } : {}) });
    return true;
  }
  /** 自分の山札の条件に合うクリーチャーを1体、バトルゾーンへ（出さなくてもよい）。出したカードのキー */
  async function deckToBattle(pred, label) {
    { const lock = R.playLock(bt.state, { type: '', civ: [], text: [] }, bt.net.uid, 'look'); if (lock) { toast(lock); return null; } } // 巡霊者メスタポ
    const me = bt.net.uid, cs = bt.state.players[me].deck.filter((x) => R.isCreature(card(x.id)) && pred(x) && canPutBattle(x.id)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
    send({ t: 'chat', text: '山札を見た' });
    if (!cs.length) { toast(`山札に${label}がありません`); return null; }
    const ks = await askPick(`バトルゾーンに出す${label}を選んでください（出さなくてもよい）`, cs, 0, 1); if (!ks || !ks.length) return null;
    if (!(await putBattle(ks[0]))) return null;
    await sleep(80); return ks[0];
  }
  /** 自分のマナゾーンの条件に合うクリーチャーを1体、バトルゾーンへ（min 0 なら出さなくてもよい） */
  async function manaToBattle(pred, label, min = 0) {
    const me = bt.net.uid, cs = bt.state.players[me].mana.filter((x) => R.isCreature(card(x.id)) && pred(x) && canPutBattle(x.id)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
    if (!cs.length) { toast(`マナゾーンに${label}がありません`); return; }
    const ks = await askPick(`バトルゾーンに出す${label}を選んでください${min ? '' : '（出さなくてもよい）'}`, cs, Math.min(min, cs.length), 1); if (!ks) return false;
    if (ks.length) await putBattle(ks[0]);
  }
  /** 「可能であればブロックさせる」相手のブロッカーを選ぶ能力（大勇者「猛虎の怒り」） */
  const LURE_LINE = /^このクリーチャーが攻撃するとき、相手の「ブロッカー」を持つクリーチャーを1体選んでもよい/;
  const MIRACLE_TEXT = 'ミラクル・サーチャーの効果：自分のクリーチャーがシールドをブレイクしたので、カードを2枚引いてもよい';
  const CMD_DEVICE_LINE = /^これをクロスしたクリーチャーと同じ種族のクリーチャーが攻撃する時、カードを1枚引いてもよい/;
  const CMD_DEVICE_TEXT = 'コマンド・デバイスの効果：クロスしたクリーチャーと同じ種族のクリーチャーが攻撃するので、カードを1枚引いてもよい';
  const INSPECT_TEXT = 'インスペクト・シードの効果：自分のクリーチャーが攻撃するので、カードを1枚引いてもよい';
  const MC_TEXT = 'マインド・キャプチャーの効果：相手のアンタップされている「ブロッカー」を持つクリーチャーを1体選んでもよい（そのクリーチャーだけがブロックできる）';
  /** マインド・キャプチャーの効果がこのターン自分にかかっているか */
  const SEKIHI_TEXT = '神秘と創造の石碑の効果：自分の山札から、召喚したクリーチャーと同じ名前のクリーチャーを1体出してもよい。その後、山札をシャッフルする';
  const lureFx = (s, uid) => (s.playerFx || []).some((x) => x.uid === uid && x.until >= s.turn && x.kind === 'lure');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /**
   * サバイバーが共有している、ほかのサバイバーの SV 能力の行（rules.abilityLines。自分の文と同じ行は除かれる）。
   * srcK はバトルゾーンにいる（いた）そのクリーチャー。破壊された時は墓地にいても、バトルゾーンのほかのサバイバーから共有する
   */
  function svSharedLines(c, srcK, owner) {
    const f = srcK && DMBattle.find(bt.state, srcK);
    if (!f || !R.isCreature(c) || !owner) return [];
    return R.abilityLines(bt.state, f.card, owner).filter((x) => x.src.k !== f.card.k)
      .map((x) => ({ ...DMEffects.classifyLine(x.t, card(x.src.id)), text: x.t, sharedFrom: x.src.id }));
  }
  /** 手札を n 枚までシールドに加え、同じ枚数のシールドを手札に加える（S・トリガーは使えない。シールドからの移動なので確認は出ない） */
  async function handShieldSwap(src, n) {
    const me = bt.net.uid, hand = bt.state.players[me].hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
    if (!hand.length) { toast('手札がありません'); return; }
    const ks = await askPick(`シールドに加える手札を選んでください（${n}枚まで。加えなくてもよい）`, hand, 0, Math.min(n, hand.length)); if (!ks) return false;
    if (!ks.length) return;
    for (const k of ks) { mv(k, 'shield'); await sleep(60); }
    await sleep(200);
    const sh = bt.state.players[me].shield.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'shield', label: 'シールド' }));
    const back = await askPick(`手札に加えるシールドを${ks.length}枚選んでください（S・トリガーは使えない）`, sh, Math.min(ks.length, sh.length), Math.min(ks.length, sh.length)) || sh.slice(0, ks.length).map((x) => x.k);
    for (const k of back) { mv(k, 'hand'); await sleep(60); }
  }
  const inBattle = (k) => { const f = k && DMBattle.find(bt.state, k); return f && f.zone === 'battle' && !f.parent ? f.card : null; };
  /**
   * このターンの終わりに処理するもの：予約（効果で登録したもの）と、カード自身の毎ターンの効果。
   * { key, cardId, desc, optional, manual, sid（予約のID）, run: async () => void }
   */
  function endItems() {
    const s = bt.state, act = s.active, items = [];
    if (!act || s.winner) return items;
    // 予約
    for (const x of s.scheduled || []) {
      if (x.done || x.turn !== s.turn) continue;
      const it = { key: x.id, sid: x.id, cardId: x.src, owner: x.by, desc: x.text, optional: x.optional, manual: x.kind === 'note' };
      const untap = async (ks) => { for (const k of ks) { const c = inBattle(k); if (c && c.tapped) { send({ t: 'tap', k, v: false }); await sleep(60); } } };
      const own = () => s.players[x.by].battle.filter((c) => card(c.id).type !== 'クロスギア');
      it.run = {
        untap: () => untap(x.ks),
        untapOwn: () => untap(own().filter((c) => !x.civ || card(c.id).civ.includes(x.civ)).map((c) => c.k)),
        untapRace: () => untap(s.order.flatMap((u) => bt.state.players[u].battle).filter((c) => R.races(bt.state, c).includes(x.race)).map((c) => c.k)),
        toHand: async () => { for (const k of x.ks) if (inBattle(k)) { mv(k, 'hand'); await sleep(60); } },
        destroy: async () => { for (const k of x.ks) if (inBattle(k)) { mv(k, 'grave', { as: 'destroy' }); await sleep(60); } },
        pickDestroyEntered: async () => {
          const cs = own().filter((c) => c.entered === s.turn && (!x.race || R.races(s, c).some((r) => r.includes(x.race)))).map((c) => ({ k: c.k, id: c.id, uid: x.by, zone: 'battle' }));
          if (!cs.length) return;
          const ks = cs.length === 1 ? [cs[0].k] : await askPick(`破壊する${x.race || 'クリーチャー'}を選んでください（このターンに出したもの）`, cs, 1, 1);
          for (const k of ks || []) { mv(k, 'grave', { as: 'destroy' }); await sleep(60); }
        },
        lose: async () => { send({ t: 'lose', target: x.by, src: x.src }); await sleep(60); },
        // メッツアーのアイロン：各プレイヤーは自分のマナゾーンからカードを1枚選んで墓地へ（相手には選んでもらう）
        manaEach: async () => {
          const me = bt.net.uid, opp = s.order.find((u) => u !== me), cs = bt.state.players[me].mana.map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'mana', label: 'マナ' }));
          if (cs.length) { const ks = await askPick('墓地に置く自分のマナを1枚選んでください', cs, 1, 1); if (ks && ks[0]) { mv(ks[0], 'grave'); await sleep(60); } }
          if (bt.state.players[opp].mana.length) send({ t: 'ask', to: opp, kind: 'manaToGrave', n: 1, f: {}, text: 'マナゾーンからカードを1枚選んで墓地に置く', ...(x.src ? { src: x.src } : {}) });
        },
        // ビースト・チャージ：このターンにブレイクしたシールド1枚につき、山札からクリーチャーを1体、見せてから手札へ
        beastCharge: async () => {
          const me = bt.net.uid, n = (bt.state.brokenCount || {})[me] || 0;
          if (n) {
            const cs = bt.state.players[me].deck.filter((c) => R.isCreature(card(c.id))).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'deck', label: '山札', open: true }));
            const ks = cs.length ? await askPick(`手札に加えるクリーチャーを選んでください（${n}体まで。相手に見せる）`, cs, 0, Math.min(n, cs.length)) : [];
            if (ks && ks.length) { send({ t: 'chat', text: `ビースト・チャージで手札に加える：${ks.map((k) => '「' + card(DMBattle.find(bt.state, k).card.id).name + '」').join('')}` }); for (const k of ks) { mv(k, 'hand'); await sleep(60); } }
          } else toast('このターンにブレイクしたシールドがありません');
          send({ t: 'shuffle' }); await sleep(60);
        },
        note: async () => {},
      }[x.kind];
      if (x.kind === 'untapRace') it.desc = `「${x.race}」のクリーチャーをすべてアンタップ`;
      items.push(it);
    }
    // カード自身の毎ターンの効果。処理する時に今の盤面で作り直す（refresh。条件・対象は解決する時に確かめる）
    // ターンの人の「自分のクリーチャーを2体タップする」（アクア・オフィサー）があれば、今はタップされていないクリーチャーのアンタップも一覧に出す
    const tapsOwn = s.players[act].battle.some((b) => card(b.id).text.some((t) => /^自分のターンの終わりに、バトルゾーンにある自分のクリーチャーを2体タップする/.test(t)));
    for (const u of s.order) for (const host of s.players[u].battle) for (const c of [host, ...host.gears]) {
      const x = card(c.id);
      // サバイバーは、ほかのサバイバーの SV 能力（戦空の伝道士バルスβの「自分のターンの終わりに、これをアンタップする」など）も持つ
      for (const l of [...DMEffects.classifyCard(x).lines, ...(c === host ? svSharedLines(x, c.k, u) : [])]) {
        // 「〜した時、そのターンの終わりに〜」（光器ドミニカ）は誘発の分類が「攻撃した時」などなので、文で拾う
        if (l.kind !== 'ability' || (l.timing !== 'turnEnd' && !/^(?:(?:SV|WS|MM|AC|TR)\s*[−\-ー―－])?相手のクリーチャーが攻撃した時、そのターンの終わりに/.test(l.text)) || l.prefix === 'TT' || l.prefix === 'SS') continue;
        const pre = ['WS', 'MM', 'AC', 'TR'].includes(l.prefix) ? l.prefix : null;
        const text = l.text.replace(/^(?:SV|WS|MM|AC|TR)\s*[−\-ー―－]/, ''), k = c.k;
        const refresh = () => {
          const f = DMBattle.find(bt.state, k);
          if (!f || f.zone !== 'battle') return null;
          const hst = f.parent || f.card;
          if (pre && !R.prefixActive(bt.state, pre, hst)) return null;
          return endSpec(text, f.card, hst, f.p);
        };
        if (pre && !R.prefixActive(s, pre, host)) continue;
        let it = endSpec(text, c, host, u);
        // 今は条件を満たしていなくても、ほかの能力を処理した後に満たしうるもの（「〜だけであれば」「〜なければ」など、アンタップ）は、処理する時に確かめる
        if (!it) {
          const m = text.match(/^(?:このクリーチャーがバトルゾーンにある間、)?(?:(.+?)、)?(自分の)?ターン(?:の終わりに|が終わる(?:とき|時))、?(.+)$/);
          const mine = m && (!m[2] || act === u) && u === act;
          const condLine = m && /であれば|なければ|あれば、/.test(m[3]);
          const untapLine = m && tapsOwn && /アンタップ/.test(m[3]);
          if (mine && (condLine || untapLine)) it = { desc: m[3].replace(/。$/, ''), optional: /てもよい|てよい/.test(m[3]), cond: true };
        }
        if (it) items.push({ key: c.k + ':' + l.text, cardId: c.id, owner: u, refresh, ...it });
      }
    }
    return items;
  }
  /** カード自身の「ターンの終わりに」の効果を、今のターンに処理するもの（なければ null） */
  function endSpec(t, c, host, u) {
    const s = bt.state, act = s.active, optional = /てもよい|てよい/.test(t);
    const untapSelf = (k, label) => (inBattle(k) && inBattle(k).tapped ? { desc: label, optional, untapK: k, run: async () => send({ t: 'tap', k, v: false }) } : null);
    let m;
    // 相手のターンの終わりに処理するもの
    if (/^自分のシールドを相手のクリーチャーがブレイクした時、そのターンの終わりにこのクリーチャーを破壊/.test(t)) {
      return act !== u && ((s.brokeThisTurn || {})[act] || []).length ? { desc: 'このターンにシールドをブレイクされたので、このクリーチャーを破壊', run: async () => mv(c.k, 'grave', { as: 'destroy' }) } : null;
    }
    if (/^相手のクリーチャーが攻撃した時、そのターンの終わりにこのクリーチャーをアンタップ/.test(t)) {
      return act !== u && (s.attackersThisTurn || {})[act] ? untapSelf(c.k, '相手のクリーチャーが攻撃したので、このクリーチャーをアンタップ') : null;
    }
    if (/^相手プレイヤーは、カードを2枚以上引いたターンの終わりに/.test(t)) {
      // どちらのターンでも、相手がそのターンに2枚以上引いていれば（ギガブランドの持ち主のターンに引かせた時も）
      const opp = s.order.find((x) => x !== u), n = (s.drawCount || {})[opp] || 0;
      return n >= 2 ? { desc: `このターンにカードを${n}枚引いたので、相手は手札をすべて捨てる（「${card(c.id).name}」）`, run: async () => { send({ t: 'discardAll', target: opp }); } } : null;
    }
    m = t.match(/^(?:このクリーチャーがバトルゾーンにある間、)?(?:(.+?)、)?(自分の)?ターン(?:の終わりに|が終わる(?:とき|時))、?(.+)$/);
    if (!m) return null;
    if (m[2] && act !== u) return null;
    if (m[1]) { const v = R.cond(s, m[1], u, host); if (v === false) return null; }
    let body = m[3];
    // 「そのターン、このクリーチャーがシールドをブレイクしていたら」
    if (/^そのターン、このクリーチャーがシールドをブレイクしていたら、/.test(body)) {
      if (!((s.brokeThisTurn || {})[u] || []).includes(c.k)) return null;
      body = body.replace(/^そのターン、このクリーチャーがシールドをブレイクしていたら、/, '');
    }
    if ((m = body.match(/^バトルゾーンにある自分のクリーチャーがこのクリーチャーだけであれば、/))) {
      if (s.players[u].battle.some((b) => b.k !== c.k && card(b.id).type !== 'クロスギア')) return null;
      body = body.slice(m[0].length);
    }
    // 「自分のシールドが1枚もなければ、」などの条件
    if ((m = body.match(/^([^、]+?(?:であれば|なければ|あれば))、/))) {
      const v = R.cond(s, m[1], u, host);
      if (v === false) return null;
      if (v === null) return { desc: body.replace(/。$/, ''), manual: true };
      body = body.slice(m[0].length);
    }
    body = body.replace(/^バトルゾーンにある/, '');
    if (/^自分の墓地に置く/.test(body)) return { desc: 'このクリーチャーを墓地に置く', optional, run: async () => mv(c.k, 'grave') };
    if (/これをクロスしたクリーチャーをアンタップ/.test(body)) return untapSelf(host.k, 'これをクロスしたクリーチャーをアンタップ');
    if (/^(?:このクリーチャー|これ)をアンタップ/.test(body)) return untapSelf(c.k, 'このクリーチャーをアンタップ');
    if (/^自分のクリーチャーをすべてアンタップ/.test(body)) {
      const ks = s.players[u].battle.filter((b) => b.tapped).map((b) => b.k);
      return ks.length ? { desc: '自分のクリーチャーをすべてアンタップ', optional, run: async () => { for (const k of ks) { send({ t: 'tap', k, v: false }); await sleep(60); } } } : null;
    }
    if (/^このクリーチャーを(?:バトルゾーンから)?(?:自分の)?手札に戻す/.test(body)) return { desc: 'このクリーチャーを手札に戻す', optional, run: async () => mv(c.k, 'hand') };
    if (/^破壊する|^このクリーチャーを破壊/.test(body)) return { desc: 'このクリーチャーを破壊', optional, run: async () => mv(c.k, 'grave', { as: 'destroy' }) };
    // アクア・オフィサー：自分のクリーチャーを2体タップする
    if (/^自分のクリーチャーを2体タップする/.test(body)) {
      const cs = s.players[u].battle.filter((b) => R.isCreature(card(b.id)) && !b.tapped).map((b) => ({ k: b.k, id: b.id, uid: u, zone: 'battle', label: '自分' }));
      return { desc: '自分のクリーチャーを2体タップする', run: async () => { if (!cs.length) return; const ks = cs.length <= 2 ? cs.map((x) => x.k) : await askPick('タップする自分のクリーチャーを2体選んでください', cs, 2, 2); for (const k of ks || cs.slice(0, 2).map((x) => x.k)) { send({ t: 'tap', k, v: true }); await sleep(60); } } };
    }
    // 超剛勇幻風ジャガスター：自分のワイルド・ベジーズとレインボー・ファントムを、好きな数アンタップしてもよい
    if (/^自分のワイルド・ベジーズとレインボー・ファントムを、好きな数アンタップしてもよい/.test(body)) {
      const cs = s.players[u].battle.filter((b) => b.tapped && R.races(s, b).some((r) => r === 'ワイルド・ベジーズ' || r === 'レインボー・ファントム')).map((b) => ({ k: b.k, id: b.id, uid: u, zone: 'battle', label: '自分' }));
      return cs.length ? { desc: '自分のワイルド・ベジーズとレインボー・ファントムを、好きな数アンタップ', run: async () => { const ks = await askPick('アンタップするクリーチャーを選んでください（好きな数）', cs, 0, cs.length); for (const k of ks || []) { send({ t: 'tap', k, v: false }); await sleep(60); } } } : null;
    }
    return { desc: body.replace(/。$/, ''), manual: true };
  }
  /** ターン終了（kind: 'end' か 'extraTurn'）。強制攻撃の確認 → ターンの終わりの処理 → ターンを渡す */
  async function endTurnFlow(kind, before) {
    const waitOffer = (bt.state.offers || []).find((o) => o.uid !== bt.net.uid && R.offerIntact(bt.state, o));
    if (waitOffer) return toast(`${bt.state.players[waitOffer.uid].name} が「${card(waitOffer.snap.id).name}」の確認に答えるまで待ってください`);
    if (bt.state.pending) return toast(bt.state.pending.stage === 'trigger' ? '相手がS・トリガーを使うか答えるまで待ってください' : '攻撃の処理が終わるまで待ってください');
    if (!(await mustAttackOK())) return;
    if (before && !(await before())) return;
    bt.endingTurn = true;
    try { await endTurnRest(kind); } finally { bt.endingTurn = false; }
  }
  /** ターン終了の前の確認：攻撃できるクリーチャーが残っている（メニューで切り替え） */
  async function confirmEndTurn() {
    if (localStorage.getItem('dm-endturn-confirm') === 'off') return true;
    const s = bt.state, me = bt.net.uid, p = s.players[me];
    const why = [];
    const atk = p.battle.filter((c) => R.isCreature(card(c.id)) && !cantAttackReason(c) && hasAttackTarget(c));
    if (atk.length) why.push(`${atk.map((c) => '「' + card(c.id).name + '」').join('')}がまだ攻撃できます。`);
    if (!why.length) return true;
    return askConfirm(why.join('\n') + '\nターンを終了しますか？', 'ターン終了');
  }
  /**
   * ターンの終わりの処理。ターンの人の能力を先に（2つ以上あれば順番を選ぶ）、その後に相手の能力を処理する。
   * 1つ処理するたびに、残りの能力は今の盤面で作り直す（条件・対象は解決する時に確かめる）。
   */
  async function endTurnRest(kind) {
    const items = endItems(), me = bt.net.uid;
    if (items.length) {
      const mine = items.filter((it) => it.owner === me), theirs = items.filter((it) => it.owner !== me);
      const choosable = mine.filter((it) => !it.manual);
      let seq;
      if (choosable.length >= 2) {
        seq = await askEndOrder(mine, theirs);
        if (!seq) return;
      } else {
        const sel = await askEndItems(items);
        if (!sel) return;
        seq = choosable.filter((it) => !it.optional || sel.includes(it.key)).map((it) => it.key);
      }
      for (const it of mine) {
        if (it.manual) { if (it.sid) send({ t: 'doneScheduled', sid: it.sid }); continue; }
        if (!seq.includes(it.key) && it.sid) send({ t: 'doneScheduled', sid: it.sid, skip: true });
      }
      const name = (it) => (it.cardId ? `「${card(it.cardId).name}」` : '');
      const runOne = async (it, spec) => {
        await spec.run();
        await sleep(80);
        if (it.sid) send({ t: 'doneScheduled', sid: it.sid });
      };
      // ターンの人の能力（選んだ順）
      for (const key of seq) {
        const it = mine.find((x) => x.key === key);
        const spec = it.refresh ? it.refresh() : it;
        if (!spec || spec.manual || !spec.run) { if (it.cond || it.refresh) toast(`${name(it)}：条件を満たしていないので処理しません`); if (it.sid) send({ t: 'doneScheduled', sid: it.sid, skip: true }); await sleep(80); continue; }
        await runOne(it, spec);
        if (bt.state.winner) return;
      }
      // 相手の能力（ターンの人の能力をすべて処理した後）。「〜してもよい」のアンタップは持ち主に聞く
      for (const it of theirs) {
        if (it.manual) { if (it.sid) send({ t: 'doneScheduled', sid: it.sid }); continue; }
        const spec = it.refresh ? it.refresh() : it;
        if (!spec || spec.manual || !spec.run) { if (it.sid) send({ t: 'doneScheduled', sid: it.sid, skip: true }); continue; }
        if (spec.optional && spec.untapK) {
          const before = new Set((bt.state.asks || []).map((x) => x.id));
          send({ t: 'ask', to: it.owner, kind: 'mayUntap', n: 1, f: { srcK: spec.untapK }, text: spec.desc, src: it.cardId });
          let x = null;
          for (let i = 0; i < 600 && !(x && x.done); i++) { await sleep(300); x = (bt.state.asks || []).find((y) => !before.has(y.id) && y.by === me && y.kind === 'mayUntap'); }
          continue;
        }
        await runOne(it, spec);
        if (bt.state.winner) return;
      }
      await sleep(150);
      if (bt.state.winner) return;
    }
    send({ t: kind });
  }
  /** ターンの終わりの処理の一覧。実行する任意の項目の key の配列、戻るなら null */
  function askEndItems(items) {
    return askItems('⏰ ターンの終わりの処理', '上から順に処理してからターンを終了します。「〜してもよい」はチェックを外すと行いません。手動の項目は、戻って処理してから終了してください。', items, '処理してターン終了', '戻る');
  }
  /** S・トリガーが2枚以上あるとき：使う順番を決める画面を出し、決めた順に「使う」、選ばなかったものは「使わない」を送る */
  async function openTriggerOrder() {
    const s = bt.state, pd = s && s.pending, me = bt.net.uid;
    if (!pd || pd.stage !== 'trigger' || pd.def !== me || bt.trigOrderOpen) return;
    const items = [], blocked = [];
    for (const k of pd.broken) {
      const f = DMBattle.find(s, k); if (!f) continue;
      const x = card(f.card.id), evo = R.isCreature(x) && x.type.includes('進化');
      const srcs = evo ? s.players[me].battle.filter((b) => R.evoOk(s, x.id, b, me)) : null;
      const it = { key: k, cardId: x.id, optional: true, srcs, desc: evo ? '使う（進化）' : R.isCreature(x) ? '使う（召喚）' : x.type === 'クロスギア' ? '使う（ジェネレート）' : '使う（唱える）' };
      const why = R.sTriggerLocked(s, x) || (evo && !srcs.length ? '進化元がいないので使えません' : null);
      if (why) blocked.push({ ...it, why }); else items.push(it);
    }
    bt.trigOrderOpen = true; render();
    let seq;
    try {
      seq = await askEndOrder(items, [], { title: '⚡ S・トリガー', note: 'ブレイクされたシールドの S・トリガーを使う順番を決めます。下の一覧から、使う順にカードを押してください。選ばなかったカードは使いません。', poolLabel: 'ブレイクされたシールドの S・トリガー', blocked, noBack: true, namesOnly: true });
    } finally { bt.trigOrderOpen = false; }
    if (!seq) { render(); return; }  // 画面を閉じた：帯のボタンからもう一度開ける
    const now = bt.state.pending;
    if (!now || now.stage !== 'trigger' || now.def !== me) return;
    for (const key of seq) {
      const it = items.find((x) => x.key === key);
      let onto = null;
      if (it.srcs) {
        const live = bt.state.players[me].battle.filter((b) => R.evoOk(bt.state, it.cardId, b, me));
        const pick = live.length === 1 ? [live[0].k] : live.length ? await askPick(`「${card(it.cardId).name}」の進化元を選んでください`, live.map((b) => ({ k: b.k, id: b.id, uid: me, zone: 'battle', label: 'バトルゾーン' })), 1, 1) : null;
        if (!pick) { send({ t: 'trigger', k: key, use: false }); await sleep(150); continue; }
        onto = pick[0];
      }
      send({ t: 'trigger', k: key, use: true, ...(onto ? { onto } : {}) });
      await sleep(150);
    }
    for (const it of [...items.filter((x) => !seq.includes(x.key)), ...blocked]) { send({ t: 'trigger', k: it.key, use: false }); await sleep(120); }
  }
  /**
   * ターンの人の能力が2つ以上あるとき：処理する順番を決める画面。
   * 下の一覧（同時に誘発した能力）を押した順に、上（処理する順番）へ番号つきで並ぶ。選んだものをもう一度押すと外れて詰まる。
   * 「〜してもよい」は選ばなければ使わない。必ず処理するものをすべて選ぶと確定 → 最終確認（OK／選び直す）。
   * 戻り値：処理する順の key の配列。戻るなら null
   */
  function askEndOrder(mine, theirs, opt = {}) {
    // opt：title・note・poolLabel（下の一覧の見出し）・blocked（使えないもの。理由 why を出し、選べない）・noBack（「戻る」を出さない）
    return new Promise((resolve) => {
      let order = [];
      const pool = mine.filter((it) => !it.manual), manual = mine.filter((it) => it.manual), blocked = opt.blocked || [];
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const nameB = (it) => { const c = it.cardId && card(it.cardId); return c ? h('b', null, `「${c.name}」`) : null; };
      const rowAttrs = (it, extra) => { const c = it.cardId && card(it.cardId); return { style: c ? civStyle(c) : '', 'data-cid': c ? c.id : null, ...extra }; };
      const chips = (it) => [it.sid ? h('span.chip', null, '予約') : null, it.cond ? h('span.chip.warn', null, '処理する時に確かめる') : null, it.optional ? h('span.chip', null, 'してもよい') : null];
      const left = () => pool.filter((it) => !it.optional && !order.includes(it.key)).length;
      const box = (...kids) => h('div.box.wide.end-order', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' }, ...kids);
      const draw = () => {
        const n = left();
        $('#modal').replaceChildren(box(
          h('p', { style: 'margin-top:0' }, h('b', null, opt.title || '⏰ ターンの終わりの処理'), h('br'),
            h('span.note', null, opt.note || '同時に誘発した能力を処理する順番を決めます。下の一覧から、処理する順にカードを押してください。「〜してもよい」の能力は、選ばなければ使いません。')),
          h('div.eo-h', null, '処理する順番'),
          h('div.pay-list.eo-order', null, order.length ? order.map((key, i) => { const it = pool.find((x) => x.key === key); return h('div.pay-item.on', rowAttrs(it), h('span.eo-num', null, String(i + 1)), nameB(it), ' ', it.desc, ...chips(it)); })
            : h('span.note', null, '下の一覧から、処理する順にカードを押してください')),
          h('div.eo-h', null, opt.poolLabel || '同時に誘発した能力（あなたの能力）'),
          h('div.pay-list', null, [
            ...pool.map((it) => { const i = order.indexOf(it.key); return h('button.pay-item.eo-pick', rowAttrs(it, { class: i >= 0 ? 'used' : '', title: i >= 0 ? 'もう一度押すと選択を外します' : '押すと処理する順番に加えます',
              onclick: () => { order = i >= 0 ? order.filter((k) => k !== it.key) : [...order, it.key]; draw(); } }), i >= 0 ? h('span.eo-num', null, String(i + 1)) : h('span.eo-slot'), nameB(it), ' ', it.desc, ...chips(it)); }),
            ...manual.map((it) => h('div.pay-item', rowAttrs(it), h('span.chip', null, '手動'), nameB(it), ' ', it.desc)),
            ...blocked.map((it) => h('div.pay-item.eo-blocked', rowAttrs(it), h('span.eo-slot'), nameB(it), ' ', it.desc, h('span.chip.warn', null, it.why))),
          ]),
          theirs.length ? h('div.eo-h', null, '相手の能力（あなたの能力をすべて処理した後に処理します）') : null,
          theirs.length ? h('div.pay-list', null, theirs.map((it) => h('div.pay-item', rowAttrs(it), nameB(it), ' ', it.desc, it.optional ? h('span.chip', null, '相手が選ぶ') : h('span.chip', null, '相手')))) : null,
          h('div.row', { style: 'margin-top:12px;gap:8px' },
            opt.noBack ? h('span', { style: 'margin-right:auto' }) : h('button.btn', { style: 'margin-right:auto', onclick: () => done(null) }, '戻る'),
            h('button.btn', { onclick: () => { order = []; draw(); } }, '選び直す'),
            h('button.btn.primary', { disabled: n > 0, onclick: () => confirm() }, n ? `確定（あと${n}つ）` : '確定'))));
        $('#modal').classList.add('on');
      };
      const confirm = () => {
        const unused = pool.filter((it) => !order.includes(it.key));
        const line = (it) => { const c = it.cardId && card(it.cardId); return `${c ? `「${c.name}」` : ''}${it.desc}`; };
        $('#modal').replaceChildren(box(
          h('p', { style: 'margin-top:0' }, h('b', null, 'この順番で処理します。よろしいですか？')),
          h('div.pay-list', null, order.map((key, i) => { const it = pool.find((x) => x.key === key); return h('div.pay-item', rowAttrs(it), h('span.eo-num', null, String(i + 1)), nameB(it), ' ', it.desc); })),
          (unused.length || blocked.length) ? h('div.note', { style: 'margin-top:8px' }, '使わない：' + [...unused, ...blocked].map((it) => (opt.namesOnly && it.cardId ? `「${card(it.cardId).name}」` : line(it))).join('、')) : null,
          !order.length ? h('div.note', { style: 'margin-top:4px' }, '（使うものはありません）') : null,
          theirs.length ? h('div.note', { style: 'margin-top:4px' }, '続けて相手の能力：' + theirs.map(line).join('、')) : null,
          h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' },
            h('button.btn', { onclick: () => { order = []; draw(); } }, '選び直す'),
            h('button.btn.primary', { onclick: () => done(order.slice()) }, 'OK'))));
      };
      draw();
      pendingModal = () => resolve(null);
    });
  }
  function askItems(title, note, items, okLabel, cancelLabel) {
    return new Promise((resolve) => {
      const me = bt.net && bt.net.uid, oppOpt = (it) => it.owner && it.owner !== me && it.optional;
      let sel = items.filter((it) => it.optional && !oppOpt(it)).map((it) => it.key);
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const draw = () => {
        const box = h('div.box.wide', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
          h('p', { style: 'margin-top:0' }, h('b', null, title), h('br'), h('span.note', null, note)),
          h('div.pay-list', null, items.map((it) => {
            const c = it.cardId && card(it.cardId);
            const on = !it.optional || sel.includes(it.key);
            return h('label.pay-item', { class: on && !it.manual ? 'on' : '', style: c ? civStyle(c) : '', 'data-cid': c ? c.id : null },
              it.manual ? h('span.chip', null, '手動') : oppOpt(it) ? h('span.chip', null, '相手が選ぶ') : h('input', { type: 'checkbox', checked: on, disabled: !it.optional, onchange: () => { sel = sel.includes(it.key) ? sel.filter((k) => k !== it.key) : [...sel, it.key]; draw(); } }),
              c ? h('b', null, `「${c.name}」`) : null, ' ', it.desc, it.sid ? h('span.note', null, '（予約）') : null,
              it.cond ? h('span.chip.warn', null, '処理する時に確かめる') : null, it.owner && it.owner !== me ? h('span.note', null, '（相手の能力）') : null);
          })),
          h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' },
            cancelLabel ? h('button.btn', { onclick: () => done(null) }, cancelLabel) : null,
            h('button.btn.primary', { onclick: () => done(sel) }, okLabel)));
        $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      };
      draw();
      pendingModal = () => resolve(null);
    });
  }
  // ---------- ターンのはじめの処理 ----------
  /** 選択肢のボタンから1つ選ぶ（options：[表示, 値]）。選んだ値、やめたら null */
  function askOption(...args) { return trackAsk(askOption0(...args)); }
  function askOption0(msg, options) {
    return new Promise((resolve) => {
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
        h('p', { style: 'margin-top:0;white-space:pre-wrap' }, msgNodes(msg)),
        h('div.row', { style: 'flex-wrap:wrap;gap:6px;justify-content:flex-end' }, options.map(([label, v]) => h('button.btn', { onclick: () => done(v) }, label))));
      $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      pendingModal = () => resolve(null);
    });
  }
  /** 自分のターンのはじめに処理するもの（{ key, cardId, desc, optional, manual, run }） */
  function startItems() {
    const s = bt.state, me = bt.net.uid, opp = s.order.find((u) => u !== me), items = [];
    if (s.active !== me || s.winner) return items;
    const P = () => bt.state.players[me];
    const drew = !(s.turn === 1 && s.firstPlayer === me);
    const myCreatures = () => P().battle.filter((c) => card(c.id).type !== 'クロスギア');
    const has = (c, re) => card(c.id).text.some((t) => re.test(t));
    const add = (c, it) => items.push({ key: c.k + ':' + items.length, cardId: c.id, ...it });
    const draws = [], after = [];
    for (const u of s.order) for (const c of s.players[u].battle) {
      const mine = u === me;
      // ポゼスト・マフラー（相手のカード）：相手のターンのはじめに、自分の攻撃できるクリーチャーを1体選ぶ。そのクリーチャーは可能であれば攻撃する
      if (!mine && has(c, /^相手のターンのはじめに、相手はバトルゾーンにある自分自身の攻撃できるクリーチャーを1体選ぶ。そのクリーチャーは、可能であればそのターン攻撃する/)) add(c, { desc: '攻撃できる自分のクリーチャーを1体選ぶ（そのクリーチャーは、可能であればこのターン攻撃する）', run: async () => {
        const st = bt.state, cs = st.players[me].battle.filter((b) => R.isCreature(card(b.id)) && !b.tapped && !R.sick(st, b) && !R.cantAttack(st, b)).map((b) => ({ k: b.k, id: b.id, uid: me, zone: 'battle', label: '自分' }));
        if (!cs.length) { toast('攻撃できるクリーチャーがいません'); return; }
        const ks = cs.length === 1 ? [cs[0].k] : await askPick(`相手の「${card(c.id).name}」の効果：このターン可能であれば攻撃するクリーチャーを1体選んでください`, cs, 1, 1);
        if (ks && ks.length) send({ t: 'force', k: ks[0], turn: st.turn, src: c.id });
      } });
      if (mine && drew && has(c, /自分のターンのはじめにカードを1枚引くとき、もう1枚余分に引いてもよい|^自分のターンに1枚目のカードを引く時、もう1枚余分に引いてもよい/)) draws.push([c, { desc: 'カードをもう1枚余分に引く', optional: true, run: async () => send({ t: 'draw' }) }]);
      if (mine && drew && has(c, /^自分のターンのはじめにカードを1枚引く時、バトルゾーンにある自分の一番パワーの大きいクリーチャーが相手のどのクリーチャーよりも大きければ/)) {
        const mx = (u2) => Math.max(-1, ...s.players[u2].battle.filter((b) => card(b.id).type !== 'クロスギア').map((b) => R.power(s, b)));
        if (mx(me) > mx(opp)) draws.push([c, { desc: '自分の一番パワーの大きいクリーチャーが相手のどれよりも大きいので、もう1枚余分に引く', optional: true, run: async () => send({ t: 'draw' }) }]);
      }
      if (mine && drew && has(c, /^ターンのはじめにカードを引く時、2枚まで余分に引く/)) draws.push([c, { desc: 'カードを2枚まで余分に引く', run: async () => { const n = await askOption('余分に何枚引きますか？（アクア・オフィサー）', [['引かない', 0], ['1枚', 1], ['2枚', 2]]); for (let i = 0; i < (n || 0); i++) { send({ t: 'draw' }); await sleep(60); } } }]);
      if (drew && has(c, /^プレイヤーがターンのはじめにカードを引いた時、そのプレイヤーは自分自身の手札を1枚、持ち主のマナゾーンに置いてもよい/)) after.push([c, { desc: '手札を1枚マナゾーンに置く', optional: true, run: async () => {
        const cs = P().hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand' }));
        const ks = cs.length ? await askPick('マナゾーンに置く手札を選んでください（1枚まで）', cs, 0, 1) : [];
        for (const k of ks || []) mv(k, 'mana'); } }]);
      if (has(c, /^各プレイヤーは、自分のターンのはじめに、自身のクリーチャーを1体破壊する/)) after.push([c, { desc: '自分のクリーチャーを1体破壊する', run: async () => {
        const cs = myCreatures().map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'battle' }));
        if (!cs.length) return;
        const ks = cs.length === 1 ? [cs[0].k] : await askPick('破壊する自分のクリーチャーを選んでください（鬼面超人エル・アンドレ）', cs, 1, 1);
        for (const k of ks || []) mv(k, 'grave', { as: 'destroy' }); } }]);
      // ルナ・フォートレス：タップするマナを好きな枚数選び（1枚だけでもよい）、タップした2枚につき1体、アンタップするクリーチャーを選ぶ
      if (has(c, /^各プレイヤーは、自分のターンのはじめにカードをアンタップした時、自分自身のマナゾーンのカードを好きな枚数タップしてもよい/)) after.push([c, { desc: 'マナを好きな枚数タップし、2枚につき自分のクリーチャーを1体アンタップ', optional: true, run: async () => {
        const mana = P().mana.filter((x) => !x.tapped).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana' }));
        if (!mana.length) { toast('タップできるマナがありません'); return; }
        const tapped = myCreatures().filter((x) => x.tapped).length;
        const ms = await askPick(`タップするマナを選んでください（好きな枚数。2枚につき自分のクリーチャーを1体アンタップ。タップされている自分のクリーチャー：${tapped}体）`, mana, 0, mana.length);
        if (!ms || !ms.length) return;
        for (const k of ms) { send({ t: 'tap', k, v: true }); await sleep(40); }
        const n = Math.floor(ms.length / 2);
        const cs = myCreatures().filter((x) => x.tapped).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'battle' }));
        if (!n || !cs.length) return;
        const ks = await askPick(`アンタップするクリーチャーを選んでください（${Math.min(n, cs.length)}体まで）`, cs, 0, Math.min(n, cs.length));
        for (const k of ks || []) { send({ t: 'tap', k, v: false }); await sleep(60); } } }]);
    }
    for (const [c, it] of [...draws, ...after]) add(c, it);
    return items;
  }
  /** 自分のターンが始まったら、ターンのはじめの処理を出す */
  async function startTurnFlow() {
    const s = bt.state, me = bt.net.uid;
    if (s.active !== me || s.winner || s.pending || (s.ssPending && s.ssPending.uid === me) || bt.startDone === s.turn || bt.startBusy) return;
    bt.startDone = s.turn;
    const items = startItems();
    if (!items.length) return;
    bt.startBusy = true;
    try {
      const sel = await askItems('🌅 ターンのはじめの処理', '上から順に処理します。「〜してもよい」はチェックを外すと行いません。', items, '処理する', null);
      for (const it of items) {
        if (it.manual || (it.optional && !(sel || []).includes(it.key))) continue;
        await it.run();
        await sleep(80);
      }
    } finally { bt.startBusy = false; }
  }

  /**
   * 処理の確認（サイレントスキル・攻撃の処理・効果の処理・案内）を、画面中央のポップアップにまとめる。
   * 小さくすると画面下に細いバーになり、盤面を見られる。自分が操作する新しい処理が来たら自動で開く
   */
  function processDock() {
    const s = bt.state, me = bt.net.uid, pd = s.pending;
    const parts = [
      ['サイレントスキル', silentSkillPanel()],
      ['⚔ 攻撃の処理', pendingPanel()],
      ['✨ 効果の処理', effectPanel()],
      ['📋 効果の案内', hintsPanel()],
    ].filter(([, el]) => el);
    if (!parts.length) { bt.dockSig = null; return null; }
    // 自分が操作するものがあるか（相手の操作を待っているだけなら、小さくしたまま出す）
    const myTurnToAct = !!(pd && !s.winner && (((pd.stage === 'block' || pd.stage === 'trigger' || pd.stage === 'guard' || pd.stage === 'defPick') && pd.def === me) || (((pd.stage === 'resolve' && !autoBattle(s, pd)) || pd.stage === 'attackFx' || (pd.stage === 'aqua' && !pd.aquaDef) || pd.stage === 'bbPick') && pd.by === me) || (pd.stage === 'aqua' && pd.aquaDef && pd.def === me)))
      || (bt.effQueue || []).length > 0 || (bt.hints || []).length > 0 || !!(s.ssPending && s.ssPending.uid === me);
    const sig = JSON.stringify([pd && [pd.stage, pd.k, pd.blocker, (pd.broken || []).length], (bt.effQueue || []).map((x) => x.id + ':' + x.step), (bt.hints || []).map((x) => x.id), s.ssPending && s.ssPending.uid, myTurnToAct]);
    if (sig !== bt.dockSig) { bt.dockSig = sig; bt.dockMin = !myTurnToAct; }
    const title = parts.map(([t]) => t).join('・');
    const toggle = (e) => { if (e) e.stopPropagation(); bt.dockMin = !bt.dockMin; render(); };
    if (bt.dockMin) {
      return h('div.dock.min', { onclick: toggle, title: 'クリックで開く' },
        h('div.dock-head', null, h('span.dock-dot', { class: myTurnToAct ? 'on' : '' }), h('b', null, title), myTurnToAct ? h('span.chip.warn', null, 'あなたの操作待ち') : h('span.note', null, '相手の操作待ち'), h('button.btn.mini-btn', { onclick: toggle }, '▲ 開く')));
    }
    return h('div.dock', null,
      h('div.dock-head', null, h('b', null, title), h('span', { style: 'flex:1' }), h('button.btn.mini-btn', { onclick: toggle, title: '小さくして盤面を見る' }, '▼ 小さくする')),
      h('div.dock-body', null, parts.map(([, el]) => el)));
  }
  /** 相手に選んでもらっている途中のもの */
  function asksNote() {
    const s = bt.state, me = bt.net.uid;
    const open = (s.asks || []).filter((x) => !x.done);
    if (!open.length) return null;
    return h('div.turnend-note', null, open.map((x) => h('span.chip', { 'data-cid': x.src || null }, x.to === me ? `あなたが選ぶ番です：${x.text}` : `${s.players[x.to].name}が選んでいます：${x.text}`)));
  }
  /** 自分のターン中、ターンの終わりに処理するものがあれば、ターン終了ボタンの近くに出す */
  function turnEndReminder() {
    const s = bt.state, me = bt.net.uid;
    if (s.active !== me || s.winner) return null;
    const items = endItems();
    if (!items.length) return null;
    return h('div.turnend-note', null, '⏰ ターンの終わりに処理：', items.map((it) => h('span.chip', { 'data-cid': it.cardId || null, title: it.desc }, (it.cardId ? card(it.cardId).name : '') + (it.sid ? '（予約）' : ''))));
  }

  // ---------- 効果の自動処理（呪文・バトルゾーンに出た時） ----------
  // 自分のカードの能力のうち、src/effects.js で「自動化しやすい」と分類した行を処理待ちに積み、テキスト順に実行する。
  // 実行は既存の手動操作（move・draw・tap など）を送るだけなので、盤面の計算は変わらない。
  const AUTO_TIMINGS = new Set(['spell', 'enter', 'otherEnter', 'attack', 'destroyed', 'block', 'blocked', 'unblocked', 'tapAbility', 'onShieldBreak', 'attacked', 'silentSkill', 'raceAttack', 'raceBlock', 'raceDestroyed', 'raceUnblocked', 'oppAttack']);
  const autoOn = () => localStorage.getItem('dm-auto-effects') !== 'off';

  /** 効果の元のパワー。クロスギアなら、それをクロスしているクリーチャーのパワー（バトルゾーンにいなければ null） */
  function srcPower(srcK) {
    const s = bt.state;
    for (const u of s.order) for (const b of s.players[u].battle) {
      if (b.k === srcK && card(b.id).type !== 'クロスギア') return R.power(s, b);
      if ((b.gears || []).some((g) => g.k === srcK)) return R.power(s, b);
    }
    return null;
  }
  /** 条件に合うカード（zones のカードから） */
  function candidates(tg, zones, srcK) {
    const s = bt.state, me = bt.net.uid, out = [];
    for (const u of s.order) {
      if (tg.owner === 'opp' && u === me) continue;
      if (tg.owner === 'self' && u !== me) continue;
      // クロスギアが対象：バトルゾーンのクロスギア（クロスされているものも）
      // 聖騎士ウラヌス：相手のウラヌスにクロスしてあるクロスギアは選べない（「すべて」は選ぶ効果ではない）
      const list = (z) => (z === 'battle' && tg.gear ? s.players[u].battle.flatMap((b) => (card(b.id).type === 'クロスギア' ? [b] : (u !== me && !tg.all && card(b.id).text.some((t) => URANUS.test(t))) ? [] : b.gears)) : s.players[u][z]);
      for (const z of zones) for (const c of list(z)) {
        const x = card(c.id);
        if (z === 'battle' && !tg.gear && x.type === 'クロスギア') continue;
        if (z !== 'battle' && tg.gearOnly && x.type !== 'クロスギア') continue; // 「クロスギアを1枚、自分の墓地から」など
        if (tg.other && c.k === srcK) continue;
        if (z === 'battle' && tg.all && tg.forTap && u !== me && noTapByOpp(c)) continue; // 「すべてタップ」でも不屈のウレックスはタップしない（選ぶ効果ではないので、選べないクリーチャーはタップする）
        if (z === 'battle' && !tg.all && R.untargetable(s, c, me, tg.forTap)) continue; // 相手の効果で選べない（ペトローバ・エール・ソニアス・ウレックスなど）。「すべて」は選ぶ効果ではないので除かない
        if (tg.maxPower && R.power(s, c) > +tg.maxPower) continue;
        if (tg.minPower && R.power(s, c) < +tg.minPower) continue;
        if (tg.eqPower && R.power(s, c) !== +tg.eqPower) continue;
        if (tg.vsSrcPower) {
          const pw = srcPower(srcK);
          if (pw == null || (tg.vsSrcPower === 'lt' ? R.power(s, c) >= pw : R.power(s, c) > pw)) continue;
        }
        if (tg.civs && tg.civs.length ? !tg.civs.some((cv) => x.civ.includes(cv)) : tg.civ && !x.civ.includes(tg.civ)) continue;
        if (tg.civNot && x.civ.includes(tg.civNot)) continue; // 「闇ではないクリーチャー」
        if (tg.tapped && !c.tapped) continue;
        if (tg.untapped && c.tapped) continue;
        if (tg.blocker && !R.blocker(s, c)) continue;
        if (tg.nonEvo && x.type.includes('進化')) continue;
        if (tg.evo && !x.type.includes('進化')) continue;
        if (tg.spell && x.type !== '呪文') continue;
        if (tg.creature && z !== 'battle' && !x.type.includes('クリーチャー')) continue;
        const xr = z === 'battle' ? R.races(s, c) : x.races; // バトルゾーンでは、このターン追加された種族も
        if (tg.raceHas && !xr.some((r) => r.includes(tg.raceHas))) continue; // 「種族にドラゴンとある」「ドラゴンをすべて」
        if (tg.races && tg.races.length && !tg.races.some((r) => xr.includes(r))) continue; // 種族の条件（「リビング・デッドを1体」など）
        if (tg.maxCost && x.cost > +tg.maxCost) continue;
        if (tg.minCost && x.cost < +tg.minCost) continue;
        out.push({ k: c.k, id: c.id, uid: u, zone: z, tapped: c.tapped });
      }
    }
    return out;
  }

  // ---------- 「このターン」の一時効果 ----------
  const BUFF_TYPES = new Set(['powerUp', 'powerDown', 'grantKeyword', 'unblockable', 'attackUntapped', 'cannotAttack']);
  /**
   * 「このターン」の効果を読み取る。{ mod: 送る内容, who: 'self'|'pick'|'all', tg: 対象の条件, spec: 追加の条件, desc } 読み取れなければ null
   */
  /** 「クリーチャーを攻撃する時」「パワー6000以上のクリーチャーを攻撃する時」の条件（今の攻撃で満たすか） */
  function buffCondOK(text) {
    const m = String(text).match(/このクリーチャーが(?:パワー([0-9]+)以上の)?クリーチャーを攻撃する(?:時|とき)/);
    if (!m) return true;
    const s = bt.state, pd = s.pending;
    if (!pd || pd.target === 'player') return false;
    const t = DMBattle.find(s, pd.target);
    return !!t && (!m[1] || R.power(s, t.card) >= +m[1]);
  }
  /** 一時効果の対象の候補 */
  function buffCands(b, srcK) {
    const s = bt.state;
    let spec = b.spec.replace(/^バトルゾーンにある、?/, '');
    const tg = { owner: b.owner, other: b.other, tapped: /タップされている/.test(spec), n: b.n };
    spec = spec.replace(/タップされている/, '');
    return candidates(tg, ['battle'], srcK).filter((c) => {
      const x = card(c.id), f = DMBattle.find(s, c.k).card;
      if (!spec) return true;
      let m;
      if ((m = spec.match(/^((?:光|水|闇|火|自然))の$/))) return x.civ.includes(m[1]);
      if (spec === '多色') return x.civ.length > 1;
      if (spec === '「ブロッカー」を持つ') return R.blocker(s, f);
      return R.races(s, f).some((r) => r === spec || r.includes(spec));
    });
  }
  function buffDesc(mod) {
    return [mod.power ? `パワー${mod.power > 0 ? '+' : ''}${mod.power}` : '', mod.atk ? `攻撃中パワー+${mod.atk}` : '', ...(mod.kws || []).map((k) => `「${k}」`),
      mod.ub ? (mod.ub === true ? 'ブロックされない' : `パワー${mod.ub}以下にブロックされない`) : '', mod.ubCreature ? 'クリーチャーを攻撃する時ブロックされない' : '', mod.races ? `種族に${mod.races.join('・')}を追加` : '', mod.toHand ? '破壊される時、かわりに手札へ' : '', mod.dieAfterBattle ? 'バトルしたらバトルの後に墓地へ' : '',
      mod.untapAtk ? 'タップされていないクリーチャーを攻撃できる' : '', mod.attackable ? 'タップされていなくても攻撃できる' : '', mod.anyPlayer ? '相手プレイヤーを攻撃できる' : '', mod.note ? `「${mod.note}」` : ''].filter(Boolean).join('・');
  }
  function buffPlan(text, src) {
    const b = parseBuff(text);
    if (!b) return null;
    const who = b.who === 'self' ? 'このカード' : `${b.owner === 'opp' ? '相手の' : '自分の'}${b.other ? '他の' : ''}${b.spec.replace(/^バトルゾーンにある、?/, '')}クリーチャー${b.who === 'all' ? 'すべて' : `${b.n}体${b.upTo ? 'まで' : ''}`}`;
    return {
      desc: `${b.mod.long ? '次の自分のターンが始まるまで' : 'このターン'}、${who}に ${buffDesc(b.mod)}`,
      get auto() { if (b.who !== 'pick') return true; const n = buffCands(b, src.k).length; return n > 0 && !b.upTo && n <= b.n; },
      run: async () => {
        let ks;
        if (b.who === 'self') {
          const f = src.k && DMBattle.find(bt.state, src.k);
          if (!f || f.zone !== 'battle') { toast('このカードがバトルゾーンにありません'); return false; }
          ks = [src.k];
        } else {
          const cs = buffCands(b, src.k);
          if (!cs.length) { toast('対象になるクリーチャーがいません'); return true; }
          ks = b.who === 'all' || (!b.upTo && cs.length <= b.n) ? cs.map((c) => c.k) : await askPick(`一時効果（${buffDesc(b.mod)}）を与えるクリーチャーを選んでください（${b.upTo ? `${b.n}体まで` : `${b.n}体`}）`, cs, b.upTo ? 0 : Math.min(b.n, cs.length), Math.min(b.n, cs.length));
          if (!ks) return false;
          if (!ks.length) return true;
        }
        const src0 = src.k && DMBattle.find(bt.state, src.k);
        const { long, ...m0 } = b.mod;
        const mod = { ...m0, ...(m0.dieAfterBattle ? { dieAfterBattle: src0 ? card(src0.card.id).name : '効果' } : {}), ...(long ? { until: bt.state.turn + 1 } : {}) };
        send({ t: 'buff', k: ks[0], more: ks.slice(1), src: src0 ? src0.card.id : undefined, ...mod });
        return true;
      },
    };
  }
  /** 手動で一時効果を付ける */
  function buffDialog(c) {
    const kwList = ['W・ブレイカー', 'T・ブレイカー', 'スピードアタッカー', 'スレイヤー', 'ブロッカー'];
    const st = { power: 0, atk: 0, pa: 0, kws: [], ub: false, untapAtk: false, anyPlayer: false };
    const num = (key, label) => h('label', { style: 'display:flex;gap:6px;align-items:center' }, label, h('input.text', { type: 'number', step: 1000, value: 0, style: 'width:7em', onchange: (e) => { st[key] = Math.round(+e.target.value || 0); } }));
    const chk = (label, on) => h('label.check', null, h('input', { type: 'checkbox', onchange: (e) => on(e.target.checked) }), label);
    const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: civStyle(card(c.id)) },
      h('p', { style: 'margin-top:0' }, h('b', null, `「${card(c.id).name}」に一時効果を付ける`), h('br'), h('span.note', null, 'このターンの終わりまで（バトルゾーンを離れると消えます）')),
      h('div', { style: 'display:grid;gap:6px' }, num('power', 'パワー'), num('atk', '攻撃中のパワー'), num('pa', 'パワーアタッカー+'),
        h('div.row', { style: 'flex-wrap:wrap;gap:10px' }, kwList.map((k) => chk(k, (v) => { st.kws = v ? [...st.kws, k] : st.kws.filter((x) => x !== k); }))),
        h('div.row', { style: 'flex-wrap:wrap;gap:10px' }, chk('ブロックされない', (v) => { st.ub = v; }), chk('タップされていないクリーチャーを攻撃できる', (v) => { st.untapAtk = v; }), chk('相手プレイヤーを攻撃できる（攻撃できない効果を無視）', (v) => { st.anyPlayer = v; }))),
      h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' },
        h('button.btn', { onclick: () => closeModal() }, 'やめる'),
        h('button.btn.primary', { onclick: () => {
          const kws = st.pa ? [...st.kws, `パワーアタッカー+${st.pa}`] : st.kws;
          closeModal();
          send({ t: 'buff', k: c.k, power: st.power, atk: st.atk, kws, ub: st.ub, untapAtk: st.untapAtk, anyPlayer: st.anyPlayer ? 1 : 0 });
        } }, '付ける')));
    $('#modal').replaceChildren(box); $('#modal').classList.add('on');
  }
  function tmpText(t) {
    return buffDesc({ ...t, anyPlayer: t.anyPlayer, note: (t.notes || []).join('・') || null });
  }

  // ---------- 予約（「このターンの終わりに〜」） ----------
  /** 予約する部分を送る方法 */
  function delayPlan(dtext, imm, src) {
    const s = bt.state, me = bt.net.uid;
    const f0 = () => src.k && DMBattle.find(bt.state, src.k);
    const srcId = () => (f0() ? f0().card.id : undefined);
    const turn = () => bt.state.turn + (/自分のターンを追加/.test(imm) && /^そのターン|ゲームに負ける/.test(dtext) ? 1 : 0);
    const optional = /てもよい|てよい/.test(dtext);
    const sched = (kind, extra = {}) => send({ t: 'schedule', kind, turn: turn(), optional, src: srcId(), text: dtext.replace(/。$/, ''), ...extra });
    let m;
    if (/ゲームに負ける/.test(dtext)) return { desc: '予約：そのターンの終わりにゲームに負ける', auto: true, run: async () => { sched('lose'); return true; } };
    if (/その種族のクリーチャーをすべてアンタップ/.test(dtext)) return { desc: '種族を選び、ターンの終わりにその種族をすべてアンタップ（予約）', run: async () => {
      const r = await askRace('ターンの終わりにアンタップする種族を選んでください', racesIn(s.order.flatMap((u) => bt.state.players[u].battle))); if (!r) return false;
      sched('untapRace', { race: r }); return true; } };
    if (/そのクリーチャーをアンタップ/.test(dtext)) {
      const tg = parseTarget(imm || dtext), n = tg.n || 1;
      return { desc: `クリーチャーを選び、ターンの終わりにアンタップ（予約）`, run: async () => {
        const cs = candidates(tg, ['battle'], src.k);
        if (!cs.length) { toast('対象になるクリーチャーがいません'); return true; }
        const ks = await askPick(`ターンの終わりにアンタップするクリーチャーを選んでください（${n}体${tg.upTo ? 'まで' : ''}）`, cs, tg.upTo ? 0 : Math.min(n, cs.length), Math.min(n, cs.length)); if (!ks) return false;
        if (ks.length) sched('untap', { ks }); return true; } };
    }
    if ((m = dtext.match(/自分の(?:((?:光|水|闇|火|自然))の)?クリーチャーをすべてアンタップ/))) return { desc: `予約：ターンの終わりに自分の${m[1] ? m[1] + 'の' : ''}クリーチャーをすべてアンタップ`, auto: true, run: async () => { sched('untapOwn', { civ: m[1] || null }); return true; } };
    if (/このクリーチャーを(?:バトルゾーンから)?(?:自分の)?手札に戻す/.test(dtext)) return { desc: '予約：ターンの終わりにこのクリーチャーを手札に戻す', auto: true, run: async () => { sched('toHand', { ks: [src.k] }); return true; } };
    if (/このクリーチャーを破壊/.test(dtext)) return { desc: '予約：ターンの終わりにこのクリーチャーを破壊' + (/各プレイヤー/.test(dtext) ? '（残りは手動）' : ''), auto: true, run: async () => { sched('destroy', { ks: [src.k] }); return true; } };
    if ((m = dtext.match(/その(ドラゴン|クリーチャー)を破壊/))) return { desc: `予約：ターンの終わりに、このターンに出した${m[1]}を破壊`, auto: true, run: async () => { sched('pickDestroyEntered', { race: m[1] === 'ドラゴン' ? 'ドラゴン' : null }); return true; } };
    return { desc: '予約：ターンの終わりに（手動で処理）', auto: true, run: async () => { sched('note'); return true; } };
  }

  // ---------- 相手に選んでもらう効果 ----------
  const ASK_ZONE = { discard: 'hand', destroy: 'battle', toGrave: 'battle', toMana: 'battle', bounce: 'battle', manaToGrave: 'mana', manaToHand: 'mana', shieldToGrave: 'shield', putFromHand: 'hand', keepMana: 'mana',
    battleOrManaToGrave: ['battle', 'mana'], creatureOrShieldToGrave: ['battle', 'shield'] };
  const zoneOfK = (k) => { const f = DMBattle.find(bt.state, k); return f ? f.zone : null; };
  const ASK_DO = { discard: (k) => mv(k, 'grave'), destroy: (k) => mv(k, 'grave', { as: 'destroy' }), toGrave: (k) => mv(k, 'grave'), toMana: (k) => mv(k, 'mana'), bounce: (k) => mv(k, 'hand'), manaToGrave: (k) => mv(k, 'grave', { byOpp: true }), manaToHand: (k) => mv(k, 'hand'), shieldToGrave: (k) => mv(k, 'grave'), putFromHand: (k) => mv(k, 'battle'),
    battleOrManaToGrave: (k) => mv(k, 'grave', zoneOfK(k) === 'mana' ? { byOpp: true } : {}), creatureOrShieldToGrave: (k) => mv(k, 'grave') };
  /** 自分のカードから、条件に合う候補 */
  function askCands(uid, kind, f = {}) {
    const zs = [].concat(ASK_ZONE[kind]);
    return zs.flatMap((z) => bt.state.players[uid][z].filter((c) => {
      const x = card(c.id);
      if (z === 'battle' && x.type === 'クロスギア') return false;
      if (f.untapped && c.tapped) return false;
      if (f.civNot && x.civ.includes(f.civNot)) return false;
      if (f.maxPower && R.power(bt.state, c) > f.maxPower) return false;
      if (kind === 'putFromHand' && !(R.isCreature(x) && !x.type.includes('進化'))) return false;
      return true;
    }).map((c, i) => ({ k: c.k, id: c.id, uid, zone: z, tapped: c.tapped, ...(z === 'shield' ? { label: `シールド ${i + 1}枚目` } : {}) })));
  }
  function askPlan(text, src) {
    const a = parseAsk(text);
    if (!a) return null;
    const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me);
    return { desc: `${a.mine ? '自分も選んで処理し、' : ''}相手に選んでもらう：${a.asks.map((x) => x.text).join('／')}`, auto: !a.mine, run: async () => {
      for (const mine of [].concat(a.mine || [])) {
        const cs = askCands(me, mine.kind, { untapped: mine.untapped, civNot: mine.civNot });
        const n = Math.min(mine.n || 1, cs.length);
        if (n) {
          const ks = cs.length <= n ? cs.map((c) => c.k) : await askPick(`自分の${[].concat(ASK_ZONE[mine.kind]).map((z) => DMBattle.ZONE_NAME[z]).join('か')}から${n}枚選んでください`, cs, n, n);
          if (!ks) return false;
          for (const k of ks) { ASK_DO[mine.kind](k); await sleep(80); }
        }
      }
      const f0 = src.k && DMBattle.find(bt.state, src.k);
      for (const x of a.asks) send({ t: 'ask', to: opp, kind: x.kind, n: x.n, f: x.f, text: x.text, src: f0 ? f0.card.id : undefined });
      return true;
    } };
  }
  /** 相手から頼まれた選択に答える（自分の画面で選ぶ） */
  async function answerAsks() {
    const s = bt.state, me = bt.net.uid;
    if (!s || bt.answering || s.winner) return;
    const done = (bt.askDone ||= new Set()); // 答えた頼み（盤面に反映されるまでの間に、もう一度聞かないように）
    const x = (s.asks || []).find((y) => y.to === me && !y.done && !done.has(y.id));
    if (!x || (s.pending && s.pending.stage === 'trigger')) return;
    bt.answering = true;
    try {
      const who = `相手の${x.src ? `「${card(x.src).name}」の` : ''}効果`;
      // 選ぶもののない頼み：山札をシャッフル／シールドを置き直す
      if (x.kind === 'shuffle') { send({ t: 'shuffle' }); await sleep(60); done.add(x.id); send({ t: 'answerAsk', sid: x.id }); toast(`${who}で山札をシャッフルしました`); return; }
      // 相手のターンの終わりの「このクリーチャーをアンタップしてもよい」（閃光の求道者ラ・ベイル）：使うか選ぶ
      if (x.kind === 'mayUntap') {
        const f = x.f && x.f.srcK && DMBattle.find(s, x.f.srcK);
        const ok = f && f.zone === 'battle' && f.p === me && f.card.tapped;
        const yes = ok && (await askChoice(`ターンの終わり：自分の「${card(f.card.id).name}」の効果\n${x.text}`, [['no', '使わない'], ['yes', '使う', true]])) === 'yes';
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, ...(yes ? { yes: true } : {}) }); return;
      }
      // コーライルなど：自分の進化クリーチャーと進化元を、山札の上に置く順番を選ぶ
      if (x.kind === 'deckTopOrder') {
        const f = x.f && x.f.srcK && DMBattle.find(s, x.f.srcK);
        const order = f && f.zone === 'battle' && f.p === me ? await deckTopOrder(f.card, who) : [];
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, order }); return;
      }
      if (x.kind === 'reshield') { send({ t: 'reshield' }); await sleep(60); done.add(x.id); send({ t: 'answerAsk', sid: x.id }); toast(`${who}でシールドを置き直しました`); return; }
      // 各プレイヤーが同時に引く（ファンキー・ウィザード：引くか選べる／アドラス：必ず引く）
      if (x.kind === 'drawEach') {
        let yes = true;
        if (x.may) yes = (await askChoice(`${who}：カードを${x.n}枚引きますか？（各プレイヤーが同時に引く）`, [['no', '引かない'], ['yes', '引く', true]])) === 'yes';
        else toast(`${who}で、カードを${x.n}枚引きます（各プレイヤーが同時に引く）`);
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, yes }); return;
      }
      // メロッペ：頼んだ人の効果で、自分のシールドを自分で選ぶ
      // 円舞の使徒ラストル：相手が直接捨てさせようとした（盤面が止めている）。かわりにラストルを破壊するか
      if (x.kind === 'rastle') {
        const ra = s.players[me].battle.find((b) => card(b.id).text.some((t) => /^相手のターン中、自分の手札を捨てる時、その手札のかわりにこのクリーチャーを破壊すれば1枚も捨てなくてよい/.test(t)));
        const yes = !!ra && (await askChoice(`${who}：手札を捨てさせられます。かわりに「${card(ra.id).name}」を破壊して、1枚も捨てないようにしますか？`, [['no', '手札を捨てる'], ['yes', `「${card(ra.id).name}」を破壊する`, true]])) === 'yes';
        if (yes) { mv(ra.k, 'grave', { as: 'destroy' }); await sleep(60); }
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, yes }); return;
      }
      if (x.kind === 'pickOwnShield') {
        const sh = s.players[me].shield.map((y, i) => ({ k: y.k, id: y.id, uid: me, zone: 'shield', label: `自分のシールド ${i + 1}枚目` }));
        if (!sh.length) { done.add(x.id); send({ t: 'answerAsk', sid: x.id, none: true }); return; }
        const max = Math.min(x.n, sh.length), min = x.f.upTo ? 0 : max;
        const ks = await askPick(`${who}：メロッペの効果で、自分のシールドを${max}つ${x.f.upTo ? 'まで' : ''}選んでください（${x.text}）`, sh, min, max);
        if (!ks) { setTimeout(() => { bt.answering = false; answerAsks(); }, 1500); return; }
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, n: ks.length, picks: ks }); return;
      }
      // ラッキー・ダーツ：相手（頼んだ人）のシールドを裏向きのまま1つ選ぶ
      if (x.kind === 'pickOppShield') {
        const sh = s.players[x.by].shield.map((y, i) => ({ k: y.k, id: y.id, uid: x.by, zone: 'shield', label: `相手のシールド ${i + 1}枚目` }));
        if (!sh.length) { done.add(x.id); send({ t: 'answerAsk', sid: x.id, none: true }); return; }
        const ks = await askPick(`${who}：相手のシールドを1つ選んでください（相手がそのシールドを見ます）`, sh, 1, 1);
        if (!ks) { setTimeout(() => { bt.answering = false; answerAsks(); }, 1500); return; }
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, n: 1, pick: ks[0] }); return;
      }
      // バトル・コロシアム：自分のクリーチャーを1体選ぶ（それ以外はすべてタップされる）
      if (x.kind === 'keepOne') {
        const cs = s.players[me].battle.filter((b) => R.isCreature(card(b.id))).map((b) => ({ k: b.k, id: b.id, uid: me, zone: 'battle' }));
        const ks = cs.length > 1 ? await askPick(`${who}：タップしないで残す自分のクリーチャーを1体選んでください（ほかはすべてタップされます）`, cs, 1, 1) : cs.map((c) => c.k);
        if (!ks) { setTimeout(() => { bt.answering = false; answerAsks(); }, 1500); return; }
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, ...(ks[0] ? { pick: ks[0] } : {}) }); return;
      }
      // 憎悪と怒りの獄門：残すシールドを n 枚選ぶ（残りは手札に加わり、S・トリガーを使える）
      if (x.kind === 'keepShields') {
        const sh = s.players[me].shield.map((y, i) => ({ k: y.k, id: y.id, uid: me, zone: 'shield', label: `シールド ${i + 1}枚目` }));
        const n = Math.min(x.n, sh.length);
        const keep = n >= sh.length ? sh.map((c) => c.k) : n === 0 ? [] : await askPick(`${who}：残すシールドを${n}枚選んでください（残りは手札に加えます）`, sh, n, n);
        if (!keep) { setTimeout(() => { bt.answering = false; answerAsks(); }, 1500); return; }
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, keep }); return;
      }
      // 英知と追撃の宝剣：相手が選んだ2枚のうち、1枚を手札へ、もう1枚は破壊（マナなら墓地）
      if (x.kind === 'oneOfTwo') {
        const cs = x.ks.map((k) => DMBattle.find(s, k)).filter((f) => f && f.p === me && f.zone === x.zone).map((f) => ({ k: f.card.k, id: f.card.id, uid: me, zone: f.zone }));
        if (!cs.length) { done.add(x.id); send({ t: 'answerAsk', sid: x.id, none: true }); return; }
        const pick = cs.length === 1 ? [cs[0].k] : await askPick(`${who}：手札に${x.zone === 'mana' ? '戻す' : '加える'}1枚を選んでください（もう1枚は${x.rest === 'destroy' ? '破壊' : '墓地へ'}）`, cs, 1, 1);
        if (!pick) { setTimeout(() => { bt.answering = false; answerAsks(); }, 1500); return; }
        mv(pick[0], 'hand'); await sleep(80);
        for (const c of cs.filter((y) => y.k !== pick[0])) { mv(c.k, 'grave', x.rest === 'destroy' ? { as: 'destroy' } : { byOpp: true }); await sleep(80); }
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, n: 1 }); return;
      }
      const cs = askCands(me, x.kind, x.f);
      const n = Math.min(x.n, cs.length);
      if (!n) { done.add(x.id); send({ t: 'answerAsk', sid: x.id, none: true }); return; }
      // マナを n 枚残す：選んだもの以外を墓地へ
      if (x.kind === 'keepMana') {
        const keep = cs.length <= n ? cs.map((c) => c.k) : await askPick(`${who}：${x.text}（残す${n}枚を選ぶ）`, cs, n, n);
        if (!keep) { setTimeout(() => { bt.answering = false; answerAsks(); }, 1500); return; }
        for (const c of cs.filter((y) => !keep.includes(y.k))) { mv(c.k, 'grave', { byOpp: true }); await sleep(50); }
        done.add(x.id); send({ t: 'answerAsk', sid: x.id, n: keep.length }); return;
      }
      // 円舞の使徒ラストル：相手のターン中に手札を捨てる時、かわりにこのクリーチャーを破壊すれば捨てなくてよい
      if (x.kind === 'discard' && s.active !== me) {
        const ra = s.players[me].battle.find((b) => card(b.id).text.some((t) => /^相手のターン中、自分の手札を捨てる時、その手札のかわりにこのクリーチャーを破壊すれば1枚も捨てなくてよい/.test(t)));
        if (ra && await askChoice(`${who}：手札を${n}枚捨てます。かわりに「${card(ra.id).name}」を破壊して、1枚も捨てないようにしますか？`, [['no', '手札を捨てる'], ['yes', `「${card(ra.id).name}」を破壊する`, true]]) === 'yes') {
          mv(ra.k, 'grave', { as: 'destroy' }); await sleep(60);
          done.add(x.id); send({ t: 'answerAsk', sid: x.id, n: 0 }); send({ t: 'chat', text: `「${card(ra.id).name}」を破壊したので、手札を捨てない` }); return;
        }
      }
      const min = x.f.upTo ? 0 : n;
      const ks = !x.f.upTo && cs.length <= n && x.kind !== 'discard' ? cs.map((c) => c.k) : await askPick(`${who}：${x.text}（${x.f.upTo ? `${n}枚まで。選ばなくてもよい` : `${n}枚`}）`, cs, min, n);
      if (!ks) { setTimeout(() => { bt.answering = false; answerAsks(); }, 1500); return; } // やめても、また出す
      for (const k of ks) { ASK_DO[x.kind](k); await sleep(60); }
      done.add(x.id); send({ t: 'answerAsk', sid: x.id, n: ks.length });
    } finally { if (bt.answering === true) bt.answering = false; }
  }

  // ---------- 種族を1つ選ぶ ----------
  /** 種族を選ぶ画面。races：候補（盤面などにあるもの）。選んだ種族、やめたら null */
  function askRace(msg, races) {
    return new Promise((resolve) => {
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const input = h('input.text', { placeholder: '一覧にない種族を入力', style: 'flex:1' });
      const box = h('div.box.wide', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
        h('p', { style: 'margin-top:0' }, msg),
        races.length ? h('div.row', { style: 'flex-wrap:wrap;gap:6px' }, races.map(([r, n]) => h('button.btn', { onclick: () => done(r) }, `${r}（${n}）`))) : h('div.note', null, '候補になるクリーチャーがいません'),
        h('div.row', { style: 'gap:6px;margin-top:10px' }, input, h('button.btn', { onclick: () => { const v = input.value.trim(); if (v) done(v); } }, 'この種族にする')),
        h('div.row', { style: 'justify-content:flex-end;margin-top:12px' }, h('button.btn', { onclick: () => done(null) }, 'やめる')));
      $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      pendingModal = () => resolve(null);
    });
  }
  /** cards（{id}の配列）にいる種族と数。exclude の種族は除く */
  function racesIn(cards, exclude) {
    const m = new Map();
    for (const c of cards) for (const r of (card(c.id) || { races: [] }).races) if (r !== exclude) m.set(r, (m.get(r) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
  }
  const hasRace = (c, r) => R.races(bt.state, c).includes(r);
  /** 「種族を1つ選ぶ」の行をまとめて処理する方法。読み取れなければ null */
  function racePlan(text, src) {
    if (!/種族を1つ選/.test(text)) return null;
    const s = bt.state, me = bt.net.uid;
    const creatures = () => s.order.flatMap((u) => bt.state.players[u].battle).filter((c) => card(c.id).type !== 'クロスギア');
    const srcCard = () => { const f = src.k && DMBattle.find(bt.state, src.k); return f && f.zone === 'battle' ? f.card : null; };
    let m;
    // 光器ペトローバ：選んだ種族をカードに記録（バトルゾーンにある間ずっと+N）
    if ((m = text.match(/(?:(.+?)以外の)?種族を1つ選ぶ。その種族のクリーチャーすべてのパワーを\+([0-9]+)する/))) {
      const ex = m[1] && m[1].replace(/^.*、/, '');
      return { desc: `種族を選ぶ（その種族のクリーチャーすべてのパワー+${m[2]}）`, run: async () => {
        const sc = srcCard(); if (!sc) { toast('このカードがバトルゾーンにありません'); return false; }
        const r = await askRace(`パワーを+${m[2]}する種族を選んでください${ex ? `（${ex}以外）` : ''}`, racesIn(creatures(), ex)); if (!r) return false;
        send({ t: 'chooseRace', k: sc.k, race: r }); return true; } };
    }
    // ゾンビ・カーニバル：墓地から N 体まで手札へ
    if ((m = text.match(/自分の墓地から、その種族のクリーチャーを([0-9]+)体まで選び、自分の手札に加える/))) {
      const n = +m[1];
      return { desc: `種族を選び、墓地からその種族のクリーチャーを${n}体まで手札へ`, run: async () => {
        const grave = bt.state.players[me].grave.filter((c) => card(c.id).type.includes('クリーチャー'));
        const r = await askRace('種族を選んでください（墓地のクリーチャー）', racesIn(grave)); if (!r) return false;
        const cs = grave.filter((c) => hasRace(c, r)).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'grave' }));
        if (!cs.length) { toast('その種族のクリーチャーが墓地にありません'); return true; }
        const ks = await askPick(`手札に加えるクリーチャーを選んでください（${n}体まで）`, cs, 0, Math.min(n, cs.length)); if (!ks) return false;
        for (const k of ks) mv(k, 'hand'); return true; } };
    }
    // 強欲の開拓：手札から好きな枚数をマナへ
    if (/その種族のクリーチャーを自分の手札から好きな枚数選び、自分のマナゾーンに置/.test(text)) {
      return { desc: '種族を選び、手札からその種族のクリーチャーを好きな枚数マナゾーンへ', run: async () => {
        const hand = bt.state.players[me].hand.filter((c) => card(c.id).type.includes('クリーチャー'));
        const r = await askRace('種族を選んでください（手札のクリーチャー）', racesIn(hand)); if (!r) return false;
        const cs = hand.filter((c) => hasRace(c, r)).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'hand' }));
        if (!cs.length) { toast('その種族のクリーチャーが手札にありません'); return true; }
        const ks = await askPick('マナゾーンに置くクリーチャーを選んでください（好きな枚数）', cs, 0, cs.length); if (!ks) return false;
        for (const k of ks) mv(k, 'mana'); return true; } };
    }
    // バトルゾーンのその種族のクリーチャーすべてに一時効果
    const mod = {};
    if (/「スレイヤー」を得る/.test(text)) mod.kws = ['スレイヤー'];
    if ((m = text.match(/「パワーアタッカー\+([0-9]+)」を得る/))) mod.kws = [...(mod.kws || []), `パワーアタッカー+${m[1]}`];
    if (/[｢「]ブロッカー[｣」]を得る/.test(text)) mod.kws = [...(mod.kws || []), 'ブロッカー'];
    if ((m = text.match(/パワー([0-9]+)以下のクリーチャーにブロックされない/))) mod.ub = +m[1];
    else if (/クリーチャーを攻撃する時ブロックされない/.test(text)) mod.ubCreature = true;
    else if (/ブロックされない/.test(text)) mod.ub = true;
    if (/アンタップされているクリーチャーを攻撃することができ/.test(text)) mod.untapAtk = true;
    if (/破壊される時、墓地に置くかわりに自分の手札に戻す/.test(text)) mod.toHand = card((srcCard() || { id: '' }).id) ? card(srcCard().id).name : '種族を選ぶ効果';
    const must = /可能であれば攻撃/.test(text);
    if (!Object.keys(mod).length && !must) return null;
    if (/このターンの終わりに/.test(text)) return null; // アール・ノアール（ターンの終わりにアンタップ）は手動
    const long = /次の自分のターンが始まるまで/.test(text);
    return { desc: `種族を選び、バトルゾーンのその種族のクリーチャーすべてに ${buffDesc(mod)}${must ? '・可能であれば攻撃する' : ''}（${long ? '次の自分のターンが始まるまで' : 'このターン'}）`, run: async () => {
      const r = await askRace('種族を選んでください（バトルゾーンのクリーチャー）', racesIn(creatures())); if (!r) return false;
      const ks = creatures().filter((c) => hasRace(c, r)).map((c) => c.k);
      if (!ks.length) { toast(`バトルゾーンに${r}はいません`); return true; }
      const f0 = src.k && DMBattle.find(bt.state, src.k);
      if (Object.keys(mod).length) send({ t: 'buff', k: ks[0], more: ks.slice(1), src: f0 ? f0.card.id : undefined, ...mod, ...(long ? { until: bt.state.turn + 1 } : {}) });
      if (must) for (const k of ks) send({ t: 'force', k, turn: bt.state.turn, src: f0 ? f0.card.id : undefined });
      return true; } };
  }

  // ---------- 条件付きの能力 ----------
  /** 盤面の置き換え（battle-state の destroyReplace）で自動処理される「墓地に置くかわりに」の行 */
  const AUTO_REPLACE = /^(?:(?:WS|MM|AC)\s*[−\-ー―－])?(?:このクリーチャー|これをクロスしたクリーチャー)が(?:破壊される|バトルゾーンから自分の墓地に置かれる)(?:時|とき)、墓地に置くかわりに(?:自分の)?(?:手札に戻す|マナゾーンに置く|裏向きにして自分のシールドに加える|山札に戻す)/;
  /** 破壊される時に持ち主が選ぶ置き換え（セイバーなど）。盤面側が申し出を出し、画面が使うか聞く（battle-state の replaceOptions と同じ言い回し） */
  const OPT_REPLACE = /^セイバー\s*[:：](?!\s*クロスギア)|^このクリーチャーが破壊される時、墓地に置くかわりに手札に戻してもよい|^このクリーチャーが破壊される時、かわりに自分の手札を1枚墓地に置いてよい。そうしたら、このクリーチャーを手札に戻す|^このクリーチャーが破壊される時、種族に.+?とあるカードを1枚、自分の手札から捨ててもよい。そうした場合、このクリーチャーは墓地に置かれるかわりにバトルゾーンにとどまる|^(?:AC\s*[−\-ー―]\s*)?このクリーチャーが破壊される時、かわりに、このクリーチャーにクロスしてあるクロスギアを1枚墓地に置いてもよい/;
  const isAutoReplace = (t) => OPT_REPLACE.test(t) || (AUTO_REPLACE.test(t) && !/てもよい|てよい|場合|あれば/.test(t));
  /** バトルの処理（battle-state の battleKills）で自動処理される行。誘発の効果として処理しない（黒神龍ジャグラヴィーン） */
  // ブロックした時のアンタップ（風撃の求道者ラ・バイル・開眼者クーカイ・竜巻草）は battle-state の resolve、ボーン・スライムの「攻撃の後、破壊する」は afterAttack、
  // 大昆虫ギガマンティスの「かわりにマナゾーンに置く」は destroyReplace で処理する
  const BATTLE_RULE = /^このクリーチャーがブロックした時、バトルの後でこのクリーチャーを破壊する|^このクリーチャーがブロックした(?:時|とき)、バトルの後(?:で|、)(?:このクリーチャーを)?アンタップする|^このクリーチャーをブロックのためにタップしたときは、バトルのあとでアンタップする|^このクリーチャーが相手プレイヤーを攻撃する時、攻撃の後、破壊する|^このクリーチャーが攻撃する時、攻撃の後、このクリーチャーを破壊する|^このクリーチャーがバトルゾーンにある間に、自分の他の自然のクリーチャーがバトルゾーンから墓地に置かれるとき、その自然のクリーチャーを自分のマナゾーンに置く|^このクリーチャーが攻撃された時、バトルの後、攻撃クリーチャーを持ち主の手札に戻す|^これをクロスしたクリーチャーと同じ種族のクリーチャーが攻撃する時、カードを1枚引いてもよい|^相手のクリーチャーが攻撃した時、そのターンの終わりにこのクリーチャーをアンタップ|^(?:AC\s*[−\-ー―－]\s*)?このクリーチャーがこのターンはじめて攻撃する時、攻撃の後、このクリーチャーをアンタップする|^(?:AC\s*[−\-ー―－]\s*)?このクリーチャーがシールドをブレイクする時、相手はそのシールドを手札ではなく持ち主のマナゾーンに置く/; // バイバイ・アメーバ・緑神龍ダグラドルグラン（盤面がブレイクの時に処理）：盤面がバトルの後に攻撃クリーチャーだけを戻す
  // ---------- 行ごとの処理（決まった言い回しの呪文など） ----------
  /** [言い回し, 説明, 処理(src)]。処理は send するだけ。対象を選ぶものは選択画面。「〜てもよい」の部分は処理の中で聞く（行全体の「使いますか？」は出さない） */
  const SPECIALS = [
    // 凶星王ダーク・ヒドラ：出たクリーチャーと同じ種族を持つクリーチャーを1体、墓地から手札へ
    [/^自分のクリーチャーが出た時、そのクリーチャーと同じ種族を持つクリーチャーを1体、自分の墓地から手札に戻してもよい/, '出たクリーチャーと同じ種族のクリーチャーを1体、墓地から手札に戻す', async () => {
      const e = bt.lastEnter, races = (e && card(e.id).races) || [];
      if (!races.length) { toast('出たクリーチャーの種族が分かりません'); return; }
      const ks = await pickZone('grave', 'mine', `墓地から手札に戻すクリーチャーを選んでください（${races.join('・')}。1体まで）`, 0, 1, (c) => R.isCreature(card(c.id)) && (card(c.id).races || []).some((r) => races.includes(r)));
      for (const k of ks || []) mv(k, 'hand');
    }],
    // 進化設計図：山札の上から6枚を表向きにし、進化クリーチャーをすべて手札へ。残りは好きな順序で山札の下へ
    [/^自分の山札の上から6枚を表向きにする。その中から進化クリーチャーをすべて手札に加え、残りを好きな順序で山札の下に置く/, '山札の上から6枚を表向きにし、進化クリーチャーをすべて手札へ。残りは好きな順で山札の下へ', async () => {
      const me = bt.net.uid, before = bt.state.players[me].reveal.length;
      send({ t: 'revealTop', n: 6 }); await sleep(150);
      const shown = bt.state.players[me].reveal.slice(before), isEvo = (c) => { const i = card(c.id); return R.isCreature(i) && i.type.includes('進化'); };
      for (const c of shown.filter(isEvo)) { mv(c.k, 'hand'); await sleep(60); }
      await toBottomInOrder(shown.filter((c) => !isEvo(c)).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'reveal' })));
    }],
    // ---- DM-14〜16・EX の見直しで直した行 ----
    // 戦技の化身（AC）：山札からクリーチャー1体かクロスギア1枚を0か1枚選び、相手に見せて手札へ。その後シャッフル
    [/^(?:AC\s*[−\-ー―－]\s*)?このクリーチャーが攻撃する時、自分の山札を見る。その中からクリーチャー1体またはクロスギア1枚を選び、相手に見せてから自分の手札に加えてもよい/, '山札からクリーチャーかクロスギアを1枚見せて手札へ。その後シャッフル', async () => {
      const me = bt.net.uid;
      send({ t: 'look' });
      const cs = bt.state.players[me].deck.filter((x) => { const i = card(x.id); return R.isCreature(i) || i.type === 'クロスギア'; }).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      const ks = cs.length ? await askPick('相手に見せて手札に加えるクリーチャーかクロスギアを選んでください（加えなくてもよい）', cs, 0, 1) : [];
      if (!ks) return false;
      if (ks.length) { send({ t: 'chat', text: `山札から見せて手札に加える：「${card(DMBattle.find(bt.state, ks[0]).card.id).name}」` }); mv(ks[0], 'hand'); await sleep(60); }
      send({ t: 'shuffle' }); }],
    // ワープ・ライフル：クロスギアを1枚手札へ。クロスしていたクリーチャーも手札へ
    [/^バトルゾーンにあるクロスギアを1枚選び、持ち主の手札に戻す。そのクロスギアをクロスしていたクリーチャーも持ち主の手札に戻す/, 'クロスギアを1枚と、クロスしていたクリーチャーを持ち主の手札へ', async (src, ctx, text) => {
      const cs = candidates(DMParse.parseTarget(text), ['battle'], src.k);
      if (!cs.length) { toast('選べるクロスギアがありません'); return; }
      const ks = cs.length === 1 ? [cs[0].k] : await askPick('持ち主の手札に戻すクロスギアを選んでください', cs, 1, 1); if (!ks || !ks.length) return false;
      const f = DMBattle.find(bt.state, ks[0]), host = f && f.parent && f.parent.k;
      mv(ks[0], 'hand'); await sleep(120);
      if (host && (DMBattle.find(bt.state, host) || {}).zone === 'battle') mv(host, 'hand'); }],
    // コマンド・デバイス：クロスしたクリーチャーと同じ種族のクリーチャー（どちらのプレイヤーのものも）が攻撃する時、クロスギアの持ち主が1枚引いてもよい
    [new RegExp('^' + CMD_DEVICE_TEXT + '$'), '同じ種族のクリーチャーが攻撃するので、1枚引いてもよい（コマンド・デバイス）', async () => {
      if (await askConfirm('コマンド・デバイス：クロスしたクリーチャーと同じ種族のクリーチャーが攻撃します。カードを1枚引きますか？', '1枚引く', '引かない')) send({ t: 'draw', n: 1 }); }],
    // アドミラル・クイーン：プレイヤーを一人選ぶ。選ばれた人が自分のマナから2枚選んで手札へ
    [/^(?:TT\s*[−\-ー―－]\s*)?プレイヤーを一人選ぶ。そのプレイヤーは、自分自身のマナゾーンから好きなカードを2枚選び、手札に戻す/, 'プレイヤーを一人選び、その人が自分のマナから2枚を手札に戻す', async (src) => {
      const me = bt.net.uid, opp = oppOf();
      const who = await askOption('プレイヤーを一人選んでください（その人が自分のマナゾーンから2枚選んで手札に戻す）', [['自分', me], ['相手', opp]]);
      if (!who) return false;
      if (who === opp) { send({ t: 'ask', to: opp, kind: 'manaToHand', n: 2, f: {}, text: '自分のマナゾーンから2枚選んで手札に戻す（アドミラル・クイーン）', ...srcOf(src) }); return; }
      const cs = bt.state.players[me].mana.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
      const n = Math.min(2, cs.length), ks = cs.length <= n ? cs.map((c) => c.k) : await askPick('手札に戻す自分のマナゾーンのカードを2枚選んでください', cs, n, n);
      if (!ks) return false;
      for (const k of ks) { mv(k, 'hand'); await sleep(40); } }],
    // アクシデント・アイ：クロスギアをクロスしているクリーチャーをすべて破壊（クロスギアではなくクリーチャー）
    [/^クロスギアをクロスしているクリーチャーをすべて破壊する/, 'クロスギアをクロスしているクリーチャーをすべて破壊', async () => {
      for (const c of allCreatures().filter((x) => (x.gears || []).length)) { mv(c.k, 'grave', { as: 'destroy' }); await sleep(60); } }],
    // 電脳奇面アンギラー（WS）：「ウェーブストライカー」を持つクリーチャーだけを墓地から手札へ
    [/^(?:WS\s*[−\-ー―－]\s*)?このクリーチャーをバトルゾーンに出した時、「ウェーブストライカー」を持つクリーチャーを1体、自分の墓地から自分の手札に戻してもよい/, '「ウェーブストライカー」を持つクリーチャーを1体、墓地から手札へ', async () => {
      const ks = await pickZone('grave', 'mine', '手札に戻す「ウェーブストライカー」を持つクリーチャーを選んでください（戻さなくてもよい）', 0, 1, (c) => R.isCreature(card(c.id)) && card(c.id).text.some((t) => /^ウェーブストライカー/.test(t)));
      if (!ks) return false;
      for (const k of ks) mv(k, 'hand'); }],
    // ---- DM-10〜13 の見直しで直した行 ----
    // スピリチュアルスター・ドラゴン：山札から、種族にドラゴンとあるクリーチャーから進化するクリーチャーを1体、見せて手札へ（0か1体）。その後シャッフル
    [/^このクリーチャーをバトルゾーンに出した時、自分の山札を見る。その中から、種族にドラゴンとあるクリーチャーから進化するクリーチャーを1体選び、相手に見せてから自分の手札に加えてもよい/, '山札から、ドラゴンから進化するクリーチャーを1体見せて手札へ。その後シャッフル', async () => {
      const me = bt.net.uid;
      const fromDragon = (x) => { // 進化元の指定の行に「ドラゴン」を含む種族がある
        const l = (x.text || []).find((t) => /^進化V?\s*[−\-ー:：]/.test(t)), m = l && l.match(/^進化V?\s*[−\-ー:：]\s*(?:自分の)?(.+?)(?:を重ねた上|の上)に置く/);
        return !!m && m[1].replace(/1体/g, '').split(/と|または/).some((r) => r.includes('ドラゴン'));
      };
      send({ t: 'look' });
      const cs = bt.state.players[me].deck.filter((x) => { const i = card(x.id); return R.isCreature(i) && i.type.includes('進化') && fromDragon(i); }).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      if (!cs.length) toast('山札に、ドラゴンから進化するクリーチャーがありません');
      const ks = cs.length ? await askPick('相手に見せて手札に加えるクリーチャーを選んでください（ドラゴンから進化するもの。加えなくてもよい）', cs, 0, 1) : [];
      if (!ks) return false;
      if (ks.length) { send({ t: 'chat', text: `山札から見せて手札に加える：「${card(DMBattle.find(bt.state, ks[0]).card.id).name}」` }); mv(ks[0], 'hand'); await sleep(60); }
      send({ t: 'shuffle' }); }],
    // 緊急再誕：自分のクリーチャーを1体破壊してもよい。そうしたら、マナの枚数以下のコストのクリーチャーを1体、手札から出す（進化は進化元がある時だけ）
    [/^自分のクリーチャーを1体破壊してもよい。そうしたら、自分のマナゾーンにあるカードの枚数以下のコストを持つクリーチャーを1体、手札から出す/, '自分のクリーチャーを1体破壊し、マナの枚数以下のコストのクリーチャーを手札から出す', async () => {
      const me = bt.net.uid;
      const ks = await pickCreatures('破壊する自分のクリーチャーを選んでください', (c, u) => u === me, 1, 1); if (!ks) return false; if (!ks.length) return;
      mv(ks[0], 'grave', { as: 'destroy' }); await sleep(250);
      if ((DMBattle.find(bt.state, ks[0]) || {}).zone === 'battle') { toast('破壊されなかったので、手札から出しません'); return; }
      const n = bt.state.players[me].mana.length;
      const cs = bt.state.players[me].hand.filter((x) => R.isCreature(card(x.id)) && card(x.id).cost <= n && canPutBattle(x.id)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) { toast(`手札にコスト${n}以下の出せるクリーチャーがありません`); return; }
      const pick = await askPick(`手札から出すクリーチャーを選んでください（コスト${n}以下）`, cs, 1, 1); if (!pick || !pick.length) return;
      await putBattle(pick[0]); }],
    // 天動の化身：マナをすべて手札に戻し、同時に、手札をすべてマナにタップして置く（入れ替える）
    [/^このクリーチャーをバトルゾーンに出した時、自分のマナゾーンにあるカードをすべて自分の手札に戻し、同時に、自分の手札をすべて自分のマナゾーンにタップして置く/, 'マナと手札を入れ替える（手札はタップしてマナへ）', async () => {
      const me = bt.net.uid, pl = bt.state.players[me], mana = pl.mana.map((x) => x.k), hand = pl.hand.map((x) => x.k);
      for (const k of mana) { mv(k, 'hand'); await sleep(30); }
      for (const k of hand) { mv(k, 'mana', { tapped: true }); await sleep(30); } }],
    // ハリケーン・クロウラー：手札をすべてマナへ。その後、置いた枚数と同じ枚数をマナから手札へ
    [/^このクリーチャーが出た時、自分の手札をすべてマナゾーンに置く。その後、それと同じ枚数のカードを自分のマナゾーンから手札に戻す/, '手札をすべてマナへ。その後、同じ枚数をマナから手札へ', async () => {
      const me = bt.net.uid, hand = bt.state.players[me].hand.map((x) => x.k), n = hand.length;
      for (const k of hand) { mv(k, 'mana'); await sleep(30); }
      if (!n) { toast('手札がなかったので、マナから戻しません'); return; }
      await sleep(200);
      const cs = bt.state.players[me].mana.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
      const m = Math.min(n, cs.length), ks = cs.length <= m ? cs.map((c) => c.k) : await askPick(`手札に戻すマナゾーンのカードを選んでください（${m}枚）`, cs, m, m);
      if (!ks) return false;
      for (const k of ks) { mv(k, 'hand'); await sleep(30); } }],
    // ルナ・ウイング：バトルゾーンか、どちらかのマナゾーンのカードを1枚、持ち主の手札へ
    [/^(?:SS\s*[−\-ー―－]\s*)?バトルゾーンか、どちらかのプレイヤーのマナゾーンからカードを1枚選び、持ち主の手札に戻す/, 'バトルゾーンかマナゾーンのカードを1枚、持ち主の手札へ', async () => {
      const s = bt.state, me = bt.net.uid;
      const cs = s.order.flatMap((u) => [...s.players[u].battle.filter((c) => !R.untargetable(s, c, me)).map((c) => ({ k: c.k, id: c.id, uid: u, zone: 'battle', label: u === me ? '自分のバトルゾーン' : '相手のバトルゾーン' })),
        ...s.players[u].mana.map((c) => ({ k: c.k, id: c.id, uid: u, zone: 'mana', label: u === me ? '自分のマナ' : '相手のマナ' }))]);
      if (!cs.length) { toast('選べるカードがありません'); return; }
      const ks = await askPick('持ち主の手札に戻すカードを選んでください', cs, 1, 1); if (!ks) return false;
      for (const k of ks) mv(k, 'hand'); }],
    // ダブルソード・レッド・ドラゴン：相手のタップされているクリーチャーを2体まで選び、合計パワーがこのクリーチャーより小さければ破壊
    [/^(?:TT\s*[−\-ー―－]\s*)?バトルゾーンにある相手のタップされているクリーチャーを2体まで選ぶ。選んだクリーチャーの合計パワーの方が、このクリーチャーのパワーより小さければ、選んだクリーチャーを破壊する/, '相手のタップされているクリーチャーを2体まで選び、合計パワーがこのクリーチャーより小さければ破壊', async (src) => {
      const s = bt.state, me = bt.net.uid, my = srcPower(src.k);
      const ks = await pickCreatures(`相手のタップされているクリーチャーを2体まで選んでください（合計パワーが${my == null ? 'このクリーチャー' : my}より小さければ破壊）`, (c, u) => u !== me && c.tapped, 0, 2);
      if (!ks) return false; if (!ks.length) return;
      const sum = ks.reduce((n, k) => n + R.power(s, DMBattle.find(s, k).card), 0);
      if (my == null || sum >= my) { toast(`合計パワー${sum}が${my == null ? 'このクリーチャーのパワー' : my}より小さくないので、破壊しません`); return; }
      for (const k of ks) { mv(k, 'grave', { as: 'destroy' }); await sleep(60); } }],
    // 殴神兵ブロンクス：パワーの一番小さいクリーチャーを1体破壊（同じなら選ぶ）
    [/^このクリーチャーをバトルゾーンに出した時、バトルゾーンにあるパワーの一番小さいクリーチャーを1体破壊する/, 'パワーの一番小さいクリーチャーを1体破壊', async () => {
      const s = bt.state, all = allCreatures();
      if (!all.length) return;
      const min = Math.min(...all.map((c) => R.power(s, c)));
      // 「選ぶ」効果ではないので、選べないクリーチャー（光器ペトローバなど）も一番小さければ破壊する（DM Wiki「選ぶ」の《戦力外通告》の裁定からの類推）。同じパワーが複数なら、使った側がどれかを決める
      const me = bt.net.uid, cs = s.order.flatMap((u) => s.players[u].battle.filter((c) => R.isCreature(card(c.id)) && R.power(s, c) === min).map((c) => ({ k: c.k, id: c.id, uid: u, zone: 'battle', label: u === me ? '自分' : '相手' })));
      const ks = cs.length === 1 ? [cs[0].k] : await askPick(`破壊する、パワーの一番小さい（${min}）クリーチャーを決めてください`, cs, 1, 1); if (!ks) return false;
      for (const k of ks) mv(k, 'grave', { as: 'destroy' }); }],
    // ドラゴン・シャウト：6000以下の数字を選び、そのパワーのクリーチャーをすべて破壊
    [/^6000以下の数字をひとつ選ぶ。その数字と同じパワーを持つクリーチャーをすべて破壊する/, '6000以下の数字を選び、同じパワーのクリーチャーをすべて破壊', async () => {
      const s = bt.state, pws = [...new Set(allCreatures().map((c) => R.power(s, c)).filter((p) => p <= 6000))].sort((a, b) => a - b);
      if (!pws.length) { toast('パワー6000以下のクリーチャーがいないので、何も破壊しません'); return; }
      const n = await askOption('数字を選んでください（そのパワーのクリーチャーをすべて破壊）', pws.map((p) => [`${p}（${allCreatures().filter((c) => R.power(s, c) === p).length}体）`, p]));
      if (n == null) return false;
      for (const c of allCreatures().filter((x) => R.power(bt.state, x) === n)) { mv(c.k, 'grave', { as: 'destroy' }); await sleep(60); } }],
    // 放出のゲッチェル：手札を1枚、マナゾーンかシールドゾーンに置いてもよい
    [/^このクリーチャーが攻撃する時、自分の手札を1枚、自分のマナゾーンか自分のシールドゾーンに置いてもよい/, '手札を1枚、マナゾーンかシールドゾーンに置く', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) { toast('手札がありません'); return; }
      const ks = await askPick('マナゾーンかシールドゾーンに置く手札を選んでください（置かなくてもよい）', cs, 0, 1); if (!ks) return false; if (!ks.length) return;
      const to = await askOption('どちらに置きますか？', [['マナゾーン', 'mana'], ['シールドゾーン', 'shield']]); if (!to) return false;
      mv(ks[0], to); }],
    // 雷撃と火炎の城塞：相手のパワー3000以下を1体破壊（強制）。その後、相手のクリーチャーを1体タップしてもよい（パワーは問わない）
    [/^相手のパワー3000以下のクリーチャーを1体破壊する。その後、相手のクリーチャーを1体選び、タップしてもよい/, '相手のパワー3000以下を1体破壊。その後、相手のクリーチャーを1体タップしてもよい', async () => {
      const s = bt.state, me = bt.net.uid;
      const ks = await pickCreatures('破壊する相手のパワー3000以下のクリーチャーを選んでください', (c, u) => u !== me && R.power(s, c) <= 3000, 1, 1); if (!ks) return false;
      for (const k of ks) mv(k, 'grave', { as: 'destroy' });
      await sleep(200);
      const ts = await pickCreatures('タップする相手のクリーチャーを選んでください（しなくてもよい）', (c, u) => u !== me && !c.tapped, 0, 1, true); if (!ts) return;
      for (const k of ts) send({ t: 'tap', k, v: true }); }],
    // ---- 2回目の見直しで直した行（数え方「〜につき」・数・範囲・「その後」） ----
    // エニグマ・カスケード：手札を好きな枚数捨て、同じ枚数引く
    [/^自分の手札を、好きな枚数捨てる。その後、同じ枚数のカードを引く/, '手札を好きな枚数捨て、同じ枚数引く', async () => {
      const ks = await pickZone('hand', 'mine', '捨てる手札を選んでください（好きな枚数。同じ枚数引く）', 0, 99);
      if (!ks) return false;
      for (const k of ks) { mv(k, 'grave'); await sleep(60); }
      if (ks.length) send({ t: 'draw', n: ks.length });
    }],
    // マーシャル・クイーン：手札を3枚までシールド化し、同じ数の自分のシールドをブレイク
    [/^このクリーチャーが出た時、自分の手札を3枚までシールド化する。その後、同じ数の自分のシールドをブレイクする/, '手札を3枚までシールドに加え、同じ数の自分のシールドをブレイク', async (src) => {
      const ks = await pickZone('hand', 'mine', 'シールドに加える手札を選んでください（3枚まで）', 0, 3);
      if (!ks) return false;
      for (const k of ks) { mv(k, 'shield'); await sleep(60); }
      if (!ks.length) return;
      await sleep(80);
      const me = bt.net.uid, sh = bt.state.players[me].shield.map((x, i) => ({ k: x.k, id: x.id, uid: me, zone: 'shield', label: `シールド${i + 1}` }));
      const n = Math.min(ks.length, sh.length);
      const bk = sh.length <= n ? sh.map((c) => c.k) : await askPick(`ブレイクする自分のシールドを選んでください（${n}枚）`, sh, n, n);
      if (bk && bk.length) send({ t: 'breakShield', target: me, ks: bk, src: src.k });
    }],
    // パワーの合計がN以下になるように相手のクリーチャーを好きな数選んで破壊（地獄万力・地獄スクラッパー・インフェルノ・シザース・血風聖霊ザーディア）。
    // ザーディアは、その後に山札の上から1枚をシールドへ
    [/相手のクリーチャーを、?パワーの合計が([0-9]+)以下になるよう(?:に)?好きな数選び、破壊する/, (ctx) => 'パワーの合計が上限以下になるように、相手のクリーチャーを好きな数選んで破壊', async (src, ctx, text) => {
      const lim = +text.match(/パワーの合計が([0-9]+)以下/)[1];
      const s = bt.state, me = bt.net.uid;
      // パワーは選ぶ時点のもの（パワーを上げる効果を含む。パワーアタッカーは攻撃中だけなので含まない）
      const pw = (k) => { const f = DMBattle.find(bt.state, k); return f ? R.power(bt.state, f.card) : 0; };
      const cs = s.order.flatMap((u) => u === me ? [] : s.players[u].battle.filter((c) => R.isCreature(card(c.id)) && !R.untargetable(s, c, me)).map((c) => ({ k: c.k, id: c.id, uid: u, zone: 'battle', label: '相手' })));
      if (!cs.length) { toast('対象になるクリーチャーがいません'); return; }
      const ks = await askPick(`破壊する相手のクリーチャーを選んでください（パワーの合計が${lim}以下になるように・好きな数）`, cs, 0, cs.length,
        { gauge: (sel) => ({ label: 'パワーの合計', now: sel.reduce((n, k) => n + pw(k), 0), max: lim }) });
      if (!ks) return false;
      for (const k of ks) { mv(k, 'grave', { as: 'destroy' }); await sleep(60); }
      if (/その後、自分の山札の上から1枚目を、?裏向きのまま自分のシールドに加える/.test(text)) { await sleep(80); send({ t: 'deckTop', to: 'shield', n: 1 }); }
    }],
    // 悪魔の契約：マナゾーンから好きな枚数を墓地に置き、同じ枚数引く
    [/^好きな枚数のカードを、自分のマナゾーンから墓地に置く。その後、同じ枚数のカードを引く/, 'マナゾーンから好きな枚数を墓地に置き、同じ枚数引く', async () => {
      const ks = await pickZone('mana', 'mine', '墓地に置くマナゾーンのカードを選んでください（好きな枚数。同じ枚数引く）', 0, 99);
      if (!ks) return false;
      for (const k of ks) { mv(k, 'grave'); await sleep(60); }
      if (ks.length) send({ t: 'draw', n: ks.length });
    }],
    // デビル・ドレーン：シールドを好きな数手札に加える（S・トリガーは使えない）
    [/^自分のシールドを好きな数、自分の手札に加える。ただし、その「S・トリガー」は使えない/, 'シールドを好きな数手札に加える（S・トリガーは使えない）', async () => {
      const ks = await pickZone('shield', 'mine', '手札に加えるシールドを選んでください（好きな数。S・トリガーは使えません）', 0, 99);
      if (!ks) return false;
      for (const k of ks) { mv(k, 'hand'); await sleep(60); }
    }],
    // 混沌魚：攻撃する時、自分の他の水のクリーチャーの数まで、好きな枚数引いてよい（1枚ずつ引くか選ぶ）
    [/^このクリーチャーが攻撃するとき、自分の山札から好きな枚数のカードを引いてよい。ただし、その枚数は、バトルゾーンにある自分の他の水のクリーチャーの数までであること/, '自分の他の水のクリーチャーの数まで、好きな枚数引く', async (src) => {
      const n = myCreatures().filter((c) => c.k !== src.k && card(c.id).civ.includes('水')).length;
      if (!n) { toast('自分の他の水のクリーチャーがいないので、引けません'); return; }
      await drawEach(n, '自分の他の水のクリーチャー');
    }],
    // ショック・ハリケーン：自分のクリーチャーを好きな数戻し、同じ数まで相手のクリーチャーを戻す
    [/^バトルゾーンにある自分のクリーチャーを好きな数選び、自分の手札に戻す。その後、バトルゾーンにある相手のクリーチャーを同じ数選び、持ち主の手札に戻してもよい/, '自分のクリーチャーを好きな数戻し、同じ数まで相手のクリーチャーを戻す', async () => {
      const me = bt.net.uid;
      const mine = await pickCreatures('手札に戻す自分のクリーチャーを選んでください（好きな数）', (c, u) => u === me, 0, 99);
      if (!mine) return false;
      for (const k of mine) { mv(k, 'hand'); await sleep(60); }
      if (!mine.length) return;
      const s = bt.state, theirs = await pickCreatures(`手札に戻す相手のクリーチャーを選んでください（${mine.length}体まで）`, (c, u) => u !== me && !R.untargetable(s, c, me), 0, mine.length);
      for (const k of theirs || []) { mv(k, 'hand'); await sleep(60); }
    }],
    // ラリシウス：相手の山札の上から1枚目と手札を見る（見るだけ。1つの確認画面にまとめて出し、閉じれば終わり）
    [/^このクリーチャーが攻撃するとき、相手の山札の上から1枚目と手札を見てもよい/, '相手の山札の上から1枚目と手札を見る', async () => {
      const opp = oppOf(), pl = bt.state.players[opp], top = pl.deck[0];
      const names = (cs) => (cs.length ? cs.map((x, i) => `${i + 1}. 「${card(x.id).name}」`).join('\n') : 'なし');
      if (top) send({ t: 'look', target: opp, n: 1 });
      send({ t: 'peekHand', target: opp });
      await askChoice(`相手の山札の上から1枚目：${top ? `「${card(top.id).name}」` : 'なし'}\n\n相手の手札（${pl.hand.length}枚）：\n${names(pl.hand)}`, [['ok', '閉じる', true]]);
    }],
    // エマージェンシー・タイフーン：2枚まで引き、その後手札を1枚捨てる
    [/^カードを2枚まで引き、その後、自分の手札を1枚捨てる/, 'カードを2枚まで引き、手札を1枚捨てる', async () => {
      const n = await drawEach(2);
      if (n === null) return false;
      if (n) await sleep(120);
      const ks = await pickZone('hand', 'mine', '捨てる手札を1枚選んでください', 1, 1);
      for (const k of ks || []) mv(k, 'grave');
    }],
    // 護法僧リョクドウ：山札の上から2枚をマナへ。その後、マナからクリーチャーを1体手札に戻す
    [/^このクリーチャーをバトルゾーンに出した時、自分の山札の上から2枚を自分のマナゾーンに置く。その後、クリーチャーを1体、自分のマナゾーンから手札に戻す/, '山札の上から2枚をマナへ置き、マナからクリーチャーを1体手札に戻す', async () => {
      send({ t: 'deckTop', to: 'mana', n: 2 }); await sleep(120);
      const ks = await pickZone('mana', 'mine', 'マナゾーンから手札に戻すクリーチャーを選んでください（1体）', 1, 1, (c) => R.isCreature(card(c.id)));
      for (const k of ks || []) mv(k, 'hand');
    }],
    // インビンシブル・フォートレス：相手のシールドを3つまで墓地へ
    [/^相手のシールドを3つまで選び、持ち主の墓地に置く/, '相手のシールドを3つまで選んで墓地に置く', async () => {
      const opp = oppOf(), sh = bt.state.players[opp].shield.map((x, i) => ({ k: x.k, id: x.id, uid: opp, zone: 'shield', label: `シールド${i + 1}` }));
      if (!sh.length) { toast('相手のシールドがありません'); return; }
      const ks = meroppeOn() ? await askOwnShields(Math.min(3, sh.length), 0, '3つまで選び、墓地に置く（インビンシブル・フォートレス）', src) // メロッペ：相手が選ぶ
        : await askPick('墓地に置く相手のシールドを選んでください（3つまで）', sh, 0, Math.min(3, sh.length)); // 「3つまで」：少なく選んでもよい
      if (!ks) return false;
      for (const k of ks) { mv(k, 'grave'); await sleep(60); }
    }],
    // ゲット・レディ：相手の手札が多ければ、同じ枚数になるまで引く
    [/^相手の手札が自分の手札より多ければ、相手の手札と同じ枚数になるまでカードを引く/, '相手の手札と同じ枚数になるまで引く', () => {
      const s = bt.state, n = s.players[oppOf()].hand.length - s.players[bt.net.uid].hand.length;
      if (n > 0) send({ t: 'draw', n }); else toast('相手の手札が自分より多くないので、引きません');
    }],
    // 覚醒のタンザナイト：墓地のクリーチャーを1体選び、同じ名前のクリーチャーをすべて墓地から手札へ
    [/^(?:TT\s*[−\-ー―－]\s*)?自分の墓地からクリーチャーを1体選ぶ。そのクリーチャーと同じ名前のクリーチャーをすべて、自分の墓地から手札に戻す/, '墓地のクリーチャーを1体選び、同じ名前のものをすべて手札に戻す', async () => {
      const ks = await pickZone('grave', 'mine', '自分の墓地からクリーチャーを1体選んでください（同じ名前のものをすべて手札に戻す）', 1, 1, (c) => R.isCreature(card(c.id)));
      if (!ks || !ks.length) return ks ? undefined : false;
      const g = bt.state.players[bt.net.uid].grave, nm = card(g.find((c) => c.k === ks[0]).id).name;
      for (const c of g.filter((x) => R.isCreature(card(x.id)) && card(x.id).name === nm)) { mv(c.k, 'hand'); await sleep(60); }
    }],
    // ストマック・ガーデン：相手のクリーチャー1体と、それにクロスされたクロスギアをすべてマナへ
    [/^バトルゾーンにある相手のクリーチャーを1体選び、そのクリーチャーとそれにクロスされているクロスギアをすべて持ち主のマナゾーンに置く/, '相手のクリーチャー1体と、そのクロスギアをマナゾーンに置く', async () => {
      const me = bt.net.uid, s = bt.state;
      const ks = await pickCreatures('マナゾーンに置く相手のクリーチャーを選んでください（1体）', (c, u) => u !== me && !R.untargetable(s, c, me), 1, 1);
      if (!ks || !ks.length) return ks ? undefined : false;
      const f = DMBattle.find(bt.state, ks[0]);
      for (const g of (f && f.card.gears) || []) { mv(g.k, 'mana'); await sleep(60); }
      mv(ks[0], 'mana');
    }],
    // 偶発と弾幕の要塞：クリーチャーが出るまで表向きにし、それよりパワーの小さいクリーチャーをすべて破壊。表向きにしたカードはすべて墓地へ
    [/^自分の山札の上から、クリーチャーが出るまでカードを表向きにする。そのクリーチャーよりパワーの小さいクリーチャーをすべて破壊する。表向きにしたカードをすべて自分の墓地に置く/, 'クリーチャーが出るまで表向きにし、それよりパワーの小さいクリーチャーをすべて破壊。表向きのカードは墓地へ', async () => {
      const me = bt.net.uid;
      send({ t: 'revealUntil', stop: 'creature' }); await sleep(150);
      const rv = bt.state.players[me].reveal, cr = [...rv].reverse().find((c) => R.isCreature(card(c.id)));
      if (cr) {
        const pw = parseInt(card(cr.id).power || '0', 10) || 0; // 「1000+」（パワーアタッカーなど）も数として読む
        for (const c of allCreatures().filter((x) => R.power(bt.state, x) < pw)) { mv(c.k, 'grave', { as: 'destroy' }); await sleep(60); }
      } else toast('クリーチャーが出ませんでした');
      await sleep(80);
      if (bt.state.players[me].reveal.length) send({ t: 'moveAll', from: 'reveal', to: 'grave' });
    }],
    // フェアリー・キャンドル・ストーク・クロウラー・サブマリン・プロジェクト：上から4枚を見て1枚を手札、残りを好きな順で山札の下へ
    // 見たカードは自分にだけ表向きで出す（open）。相手のログには枚数だけが出る
    [/^(?:このクリーチャーがブロックした(?:とき|時)、)?自分の山札の上から4枚を見る。その中から1枚選んで自分の手札に加え、他の3枚を好きな順で自分の山札の一番下に戻す/, '山札の上から4枚を見て1枚を手札へ、残りを好きな順で山札の下へ', async () => {
      const me = bt.net.uid, top = bt.state.players[me].deck.slice(0, 4).map((c, i) => ({ k: c.k, id: c.id, uid: me, zone: 'deck', label: `上から${i + 1}枚目`, open: true }));
      if (!top.length) { toast('山札がありません'); return; }
      send({ t: 'look', n: top.length });
      const ks = await askPick('手札に加えるカードを1枚選んでください', top, 1, 1);
      if (!ks) return false;
      mv(ks[0], 'hand'); await sleep(80);
      await toBottomInOrder(top.filter((c) => c.k !== ks[0]));
    }],
    // アクアン・エリアス：上からN枚を表向きにし、指定の文明（光と闇）のカードをすべて手札へ、それ以外を墓地へ
    [/^このクリーチャー(?:が|を)(?:バトルゾーンに)?出(?:た|した)時、自分の山札の上から([0-9]+)枚を表向きにしてもよい。その中から(光|水|闇|火|自然)のカードと(光|水|闇|火|自然)のカードをすべて(?:自分の)?手札に加え、(?:残り|それ以外)を(?:自分の)?墓地に置く/, '山札の上から表向きにし、指定の文明のカードを手札へ・残りを墓地へ', async (src, ctx, text) => {
      const m = text.match(/上から([0-9]+)枚を表向き.*その中から(光|水|闇|火|自然)のカードと(光|水|闇|火|自然)のカード/);
      const n = +m[1], civs = [m[2], m[3]], me = bt.net.uid, before = bt.state.players[me].reveal.length;
      // 「表向きにしてもよい」
      if (!(await askOption(`山札の上から${n}枚を表向きにしますか？（${civs.join('と')}のカードは手札へ、それ以外は墓地へ）`, [['表向きにする', 1], ['しない', 0]]))) return 'none';
      send({ t: 'revealTop', n }); await sleep(150);
      const shown = bt.state.players[me].reveal.slice(before);
      for (const c of shown.filter((c) => card(c.id).civ.some((v) => civs.includes(v)))) { mv(c.k, 'hand'); await sleep(60); }
      for (const c of shown.filter((c) => !card(c.id).civ.some((v) => civs.includes(v)))) { mv(c.k, 'grave'); await sleep(60); }
    }],
    // 守護と偶然の象徴：上から4枚を表向きにし、ブロッカーを手札へ、残りを好きな順で山札の下へ
    [/^自分の山札の上から4枚を表向きにする。その中から「ブロッカー」を持つカードを自分の手札に加え、他の3枚を好きな順番で自分の山札の一番下に戻す/, '山札の上から4枚を表向きにし、ブロッカーを手札へ、残りを好きな順で山札の下へ', async () => {
      const me = bt.net.uid, before = bt.state.players[me].reveal.length;
      send({ t: 'revealTop', n: 4 }); await sleep(150);
      const shown = bt.state.players[me].reveal.slice(before), isBlocker = (c) => card(c.id).text.some((t) => /^(?:(?:光|水|闇|火|自然|ドラゴン)・?)*ブロッカー(?=$|[（(])/.test(t));
      // 手札に加える「ブロッカー」を持つカードは1枚（「他の3枚」。dmwiki《守護と偶然の象徴》）。2枚以上なら選ぶ
      const bl = shown.filter(isBlocker);
      const pick = bl.length <= 1 ? bl.map((c) => c.k) : await askPick('手札に加える「ブロッカー」を持つカードを1枚選んでください', bl.map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'reveal', label: '表向き', open: true })), 1, 1);
      const take = (pick && pick.length ? pick : bl.slice(0, 1).map((c) => c.k));
      for (const k of take) { mv(k, 'hand'); await sleep(60); }
      await toBottomInOrder(shown.filter((c) => !take.includes(c.k)).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'reveal' })));
    }],
    // 凶骨の邪将クエイクス：自分の他の闇のクリーチャー1体につき、相手の手札を見ないで1枚捨てさせる
    [/^このクリーチャーをバトルゾーンに出した時、バトルゾーンにある自分の他の闇のクリーチャー1体につき相手の手札を1枚見ないで選び、捨てさせる/, '自分の他の闇のクリーチャーの数だけ、相手の手札を見ないで捨てさせる', (src) => {
      const n = myCreatures().filter((c) => c.k !== src.k && card(c.id).civ.includes('闇')).length;
      if (n) send({ t: 'randomDiscard', target: oppOf(), n }); else toast('自分の他の闇のクリーチャーがいません');
    }],
    // ハイドロ・ハリケーン（光）：自分の光のクリーチャー1体につき、相手のマナを1枚手札に戻す
    [/^バトルゾーンにある自分の光のクリーチャー1体につきカードを1枚、相手のマナゾーンから選び、持ち主の手札に戻してもよい/, '自分の光のクリーチャーの数まで、相手のマナを手札に戻す', async () => {
      const n = countMine((c) => card(c.id).civ.includes('光'));
      if (!n) { toast('自分の光のクリーチャーがいません'); return; }
      const ks = await pickZone('mana', 'opp', `手札に戻す相手のマナを選んでください（${n}枚まで）`, 0, n);
      for (const k of ks || []) { mv(k, 'hand'); await sleep(60); }
    }],
    // ハイドロ・ハリケーン（闇）：自分の闇のクリーチャー1体につき、相手のクリーチャーを1体手札に戻す
    [/^バトルゾーンにある自分の闇のクリーチャー1体につき、バトルゾーンにある相手のクリーチャーを1体選び、持ち主の手札に戻してもよい/, '自分の闇のクリーチャーの数まで、相手のクリーチャーを手札に戻す', async () => {
      const n = countMine((c) => card(c.id).civ.includes('闇'));
      if (!n) { toast('自分の闇のクリーチャーがいません'); return; }
      const ks = await pickOppCreatures(`手札に戻す相手のクリーチャーを選んでください（${n}体まで）`, n);
      for (const k of ks || []) { mv(k, 'hand'); await sleep(60); }
    }],
    // 竜脈噴火：自分の自然のクリーチャー1体につき、相手のマナを1枚墓地へ
    [/^バトルゾーンにある自分の自然のクリーチャー1体につき、相手のマナゾーンから1枚選び、持ち主の墓地に置いてもよい/, '自分の自然のクリーチャーの数まで、相手のマナを墓地に置く', async () => {
      const n = countMine((c) => card(c.id).civ.includes('自然'));
      if (!n) { toast('自分の自然のクリーチャーがいません'); return; }
      const ks = await pickZone('mana', 'opp', `墓地に置く相手のマナを選んでください（${n}枚まで）`, 0, n);
      for (const k of ks || []) { mv(k, 'grave'); await sleep(60); }
    }],
    // サンダー・ネット：自分の水のクリーチャー1体につき、相手のクリーチャーを1体タップ
    [/^バトルゾーンにある自分の水のクリーチャー1体につき、バトルゾーンにある相手のクリーチャーを1体選び、タップしてもよい/, '自分の水のクリーチャーの数まで、相手のクリーチャーをタップ', async () => {
      const n = countMine((c) => card(c.id).civ.includes('水'));
      if (!n) { toast('自分の水のクリーチャーがいません'); return; }
      const ks = await pickOppCreatures(`タップする相手のクリーチャーを選んでください（${n}体まで）`, n, true);
      for (const k of ks || []) { send({ t: 'tap', k, v: true }); await sleep(40); }
    }],
    // 彗星の精霊リムエル：自分のマナのタップされていない光のカード1枚につき、相手のクリーチャーを1体タップ
    [/^このクリーチャーがバトルゾーンに出たとき、自分のマナゾーンにあるタップされていない光のカード1枚につき、バトルゾーンにある相手のクリーチャーを1体選んでタップしてもよい/, 'マナのタップされていない光のカードの数まで、相手のクリーチャーをタップ', async () => {
      const n = bt.state.players[bt.net.uid].mana.filter((c) => !c.tapped && card(c.id).civ.includes('光')).length;
      if (!n) { toast('マナゾーンにタップされていない光のカードがありません'); return; }
      const ks = await pickOppCreatures(`タップする相手のクリーチャーを選んでください（${n}体まで）`, n, true);
      for (const k of ks || []) { send({ t: 'tap', k, v: true }); await sleep(40); }
    }],
    // アクア・グラップラー：自分の他のタップされたクリーチャー1体につき1枚引く
    [/^このクリーチャーが攻撃するとき、バトルゾーンにある自分の他のタップされたクリーチャー1体につき1枚、カードを引いてもよい/, '自分の他のタップされたクリーチャーの数まで引く', async (src) => {
      const n = countMine((c) => c.k !== src.k && c.tapped);
      if (!n) { toast('自分の他のタップされたクリーチャーがいません'); return; }
      if ((await drawEach(n)) === null) return false;
    }],
    // 剛撃戦攻ドルゲーザ：アースイーター1体につき1枚、その後ジャイアント1体につき1枚引く
    [/^このクリーチャーが出た時、自分のアースイーター・クリーチャー1体につき、カードを1枚引いてもよい。その後、自分のジャイアント・クリーチャー1体につき、カードを1枚引いてもよい/, 'アースイーターの数まで引き、その後ジャイアントの数まで引く', async () => {
      const race = (r) => countMine((c) => R.races(bt.state, c).some((x) => x.includes(r)));
      const a = race('アースイーター');
      if (a) { const d = await drawEach(a, 'アースイーター'); if (d === null) return false; if (d) await sleep(120); }
      const g = race('ジャイアント');
      if (g) await drawEach(g, 'ジャイアント');
    }],
    // スピリチュアル・ウォーター：相手のタップされているクリーチャー1体につき1枚引く
    [/^バトルゾーンにある相手のタップされているクリーチャー1体につき、カードを1枚引いてもよい/, '相手のタップされているクリーチャーの数まで引く', async () => {
      const opp = oppOf(), n = bt.state.players[opp].battle.filter((c) => R.isCreature(card(c.id)) && c.tapped).length;
      if (!n) { toast('相手のタップされているクリーチャーがいません'); return; }
      if ((await drawEach(n)) === null) return false;
    }],
    // クール・リアクション：文明を選び、相手のその文明のクリーチャー1体につき1枚引く
    [/^文明をひとつ選ぶ。バトルゾーンにある相手の、選んだ文明と同じ文明のクリーチャー1体につき1枚、カードを引く/, '文明を選び、相手のその文明のクリーチャーの数だけ引く', async () => {
      const opp = oppOf(), civ = await askOption('文明を選んでください', ['光', '水', '闇', '火', '自然'].map((c) => [`${c}（${bt.state.players[opp].battle.filter((x) => R.isCreature(card(x.id)) && card(x.id).civ.includes(c)).length}体）`, c]));
      if (!civ) return false;
      const n = bt.state.players[opp].battle.filter((x) => R.isCreature(card(x.id)) && card(x.id).civ.includes(civ)).length;
      if (n) send({ t: 'draw', n }); else toast(`相手の${civ}のクリーチャーがいないので、引きません`);
    }],
    // 炎槍と水剣の裁：パワー3000以下をすべて破壊し、破壊した数まで引く
    [/^パワー3000以下のクリーチャーをすべて破壊する。その後、こうして破壊したクリーチャー1体につき、カードを1枚引いてもよい/, 'パワー3000以下のクリーチャーをすべて破壊し、破壊した数まで引く', async () => {
      const ks = allCreatures().filter((c) => R.power(bt.state, c) <= 3000).map((c) => c.k);
      for (const k of ks) { mv(k, 'grave', { as: 'destroy' }); await sleep(60); }
      await sleep(120);
      const n = ks.filter((k) => { const f = DMBattle.find(bt.state, k); return !f || f.zone !== 'battle'; }).length;
      if (n) await drawEach(n);
    }],
    // 邪魂転生：自分のクリーチャーを好きな数破壊し、破壊した1体につき2枚引く
    [/^自分のクリーチャーを好きな数破壊する。その後、こうして破壊したクリーチャー1体につき、カードを2枚引く/, '自分のクリーチャーを好きな数破壊し、1体につき2枚引く', async () => {
      const me = bt.net.uid, ks = await pickCreatures('破壊する自分のクリーチャーを選んでください（好きな数。1体につき2枚引く）', (c, u) => u === me, 0, 99);
      if (!ks) return false;
      for (const k of ks) { mv(k, 'grave', { as: 'destroy' }); await sleep(60); }
      await sleep(120);
      const n = ks.filter((k) => { const f = DMBattle.find(bt.state, k); return !f || f.zone !== 'battle'; }).length;
      if (n) send({ t: 'draw', n: n * 2 });
    }],
    // クローン・ライトニング／スパイラル／クラッシュ／バイス：1つ選び、その後すべての墓地にある同じ名前の呪文1枚につき、他を1つ選んでもよい
    [/^(?:バトルゾーンにある(?:相手の(?:パワー3000以下の)?)?クリーチャーを1体選ぶ|相手の手札を1枚見ないで選ぶ)。その後、すべての墓地にある《(クローン・[^》]+)》1枚につき/, (ctx) => 'クローン呪文：1つ選び、墓地の同じ名前の呪文の数だけ追加で選ぶ', async (src) => {
      const s = bt.state, me = bt.net.uid, opp = oppOf();
      const f0 = src.k && DMBattle.find(s, src.k), nm = f0 ? card(f0.card.id).name : '';
      const extra = s.order.reduce((a, u) => a + s.players[u].grave.filter((c) => c.k !== src.k && card(c.id).name === nm).length, 0);
      const n = 1 + extra, note = `（1つ＋墓地の《${nm}》${extra}枚分。${n}つまで）`;
      if (nm === 'クローン・バイス') { const h0 = s.players[opp].hand.length; if (!h0) { toast('相手の手札がありません'); return; } const m = Math.min(n, h0); const d = m > 1 ? await askOption(`相手の手札を何枚捨てさせますか？${note}`, Array.from({ length: m }, (_, i) => [`${i + 1}枚`, i + 1])) : 1; if (!d) return false; send({ t: 'randomDiscard', target: opp, n: d }); return; }
      const oppOnly = nm !== 'クローン・スパイラル', p3 = nm === 'クローン・クラッシュ';
      const ks = await pickCreatures(`${{ 'クローン・ライトニング': 'タップする', 'クローン・スパイラル': '手札に戻す', 'クローン・クラッシュ': '破壊する' }[nm]}クリーチャーを選んでください${note}`, (c, u) => (!oppOnly || u !== me) && (!p3 || R.power(s, c) <= 3000), 1, n, nm === 'クローン・ライトニング');
      if (!ks) return false;
      for (const k of ks) { if (nm === 'クローン・ライトニング') send({ t: 'tap', k, v: true }); else if (nm === 'クローン・スパイラル') mv(k, 'hand'); else mv(k, 'grave', { as: 'destroy' }); await sleep(60); }
    }],
    // パルタン：自分の手札を2枚まで捨ててもよい。捨てた1枚につき、クリーチャーを1体バトルゾーンから手札に戻す
    [/^自分のサイバー・ウイルスをバトルゾーンに出した時、自分の手札を2枚まで捨ててもよい。捨てたカード1枚につきクリーチャーを1体バトルゾーンから選び、持ち主の手札に戻す/, '手札を2枚まで捨て、捨てた枚数だけクリーチャーを手札に戻す', async (src) => {
      const me = bt.net.uid, hand = bt.state.players[me].hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand' }));
      const ds = hand.length ? await askPick('捨てる手札を選んでください（2枚まで。捨てた枚数だけクリーチャーを手札に戻す）', hand, 0, Math.min(2, hand.length)) : [];
      if (!ds) return false;
      for (const k of ds) { mv(k, 'grave'); await sleep(60); }
      if (!ds.length) return;
      const ks = await pickCreatures(`手札に戻すクリーチャーを選んでください（${ds.length}体）`, () => true, Math.min(ds.length, allCreatures().length), ds.length);
      for (const k of ks || []) { mv(k, 'hand'); await sleep(60); }
    }],
    // 黒神龍ザルバ：相手がカードを1枚引く（相手の画面で引く）
    [/^このクリーチャーが出た時、相手はカードを1枚引く/, '相手がカードを1枚引く', (src) => {
      const opp = bt.state.order.find((u) => u !== bt.net.uid);
      send({ t: 'ask', to: opp, kind: 'drawEach', n: 1, selfN: 0, may: false, text: 'カードを1枚引く', ...srcOf(src) });
    }],
    // 憔悴の影ブロークン・ヘッド：各プレイヤーは相手の手札を1枚見ないで選び、捨てさせる
    [/^(?:TT\s*[−\-ー―－]\s*)?各プレイヤーは、相手の手札を1枚見ないで選び、捨てさせる/, '各プレイヤーが、相手の手札を見ないで1枚捨てさせる', async () => {
      const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me);
      if (bt.state.players[opp].hand.length) { send({ t: 'randomDiscard', target: opp, n: 1 }); await sleep(80); }
      if (bt.state.players[me].hand.length) send({ t: 'randomDiscard', target: me, n: 1 });
    }],
    // 魔天降臨：各プレイヤーはマナと手札を入れ替え、マナをすべてタップ
    [/^各プレイヤーは、自身のマナゾーンのカードと手札をまるごと入れ替え、その後、マナゾーンのカードをすべてタップする/, '各プレイヤーはマナと手札を入れ替え、マナをすべてタップ', () => send({ t: 'swapManaHand' })],
    // バトル・コロシアム：各プレイヤーが自分のクリーチャーを1体ずつ選び、その他をすべてタップ
    [/^各プレイヤーは、バトルゾーンにある自分自身のクリーチャーを1体ずつ選ぶ。その後、バトルゾーンにあるその他のクリーチャーをすべてタップする/, '各プレイヤーが1体ずつ選び、その他のクリーチャーをすべてタップ', async (src) => {
      const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me);
      const mine = myCreatures();
      const ks = mine.length > 1 ? await pickCreatures('タップしないで残す自分のクリーチャーを1体選んでください', (c, u) => u === me, 1, 1) : mine.map((c) => c.k);
      if (!ks) return false;
      send({ t: 'ask', to: opp, kind: 'keepOne', n: 1, ...(ks[0] ? { selfK: ks[0] } : {}), text: 'タップしないで残すクリーチャーを1体選ぶ', ...srcOf(src) });
    }],
    // 英知と追撃の宝剣：相手のクリーチャー2体／マナ2枚を選び、どちらを手札にするかは相手が選ぶ
    [/^相手のクリーチャーを2体選ぶ。相手はその中から1体選んで自身の手札に加え、もう1体を破壊する。その後、自分は相手のマナゾーンからカードを2枚選ぶ。相手はその中から1枚選んで自身の手札に戻し、もう1枚を墓地に置く/, '相手のクリーチャー2体・マナ2枚を選び、どちらを手札にするかは相手が選ぶ', async (src) => {
      const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me), s = bt.state;
      const oc = s.players[opp].battle.filter((c) => R.isCreature(card(c.id)) && !R.untargetable(s, c, me)).map((c) => ({ k: c.k, id: c.id, uid: opp, zone: 'battle' }));
      const ck = oc.length <= 2 ? oc.map((c) => c.k) : await askPick('相手のクリーチャーを2体選んでください', oc, 2, 2);
      if (!ck) return false;
      if (ck.length) {
        const before = new Set((bt.state.asks || []).map((x) => x.id));
        send({ t: 'ask', to: opp, kind: 'oneOfTwo', n: 1, ks: ck, rest: 'destroy', zone: 'battle', text: '選ばれたクリーチャーのうち1体を手札に加え、もう1体を破壊する', ...srcOf(src) });
        // 「その後」：相手が選び終わってから、マナを選ぶ（最大3分待つ）
        let x = null;
        for (let i = 0; i < 600 && !(x && x.done); i++) { await sleep(300); x = (bt.state.asks || []).find((y) => !before.has(y.id) && y.by === me && y.kind === 'oneOfTwo'); }
        if (!x || !x.done) toast('相手がまだ選んでいませんが、マナを選びます');
      }
      const om = bt.state.players[opp].mana.map((c) => ({ k: c.k, id: c.id, uid: opp, zone: 'mana' }));
      const mk = om.length <= 2 ? om.map((c) => c.k) : await askPick('相手のマナゾーンのカードを2枚選んでください', om, 2, 2);
      if (!mk) return false;
      if (mk.length) send({ t: 'ask', to: opp, kind: 'oneOfTwo', n: 1, ks: mk, rest: 'grave', zone: 'mana', text: '選ばれたマナのうち1枚を手札に戻し、もう1枚を墓地に置く', ...srcOf(src) });
    }],
    // 憎悪と怒りの獄門：自分のシールドと同じ数を相手が残し、残りを手札へ（S・トリガーは使える）
    [/^自分のシールドと同じ数のシールドを、相手は自身のシールドゾーンから選ぶ。相手は残りのシールドを手札に加える/, '相手は自分のシールドと同じ数だけシールドを残し、残りを手札に加える', (src) => {
      const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me);
      send({ t: 'ask', to: opp, kind: 'keepShields', n: bt.state.players[me].shield.length, text: `シールドを${bt.state.players[me].shield.length}枚残し、残りを手札に加える`, ...srcOf(src) });
    }],
    // 根絶のデクロワゾー：パワー3000以下のクリーチャーをすべて破壊し、相手は手札のパワー3000以下のクリーチャーをすべて捨てる
    [/^(?:TT\s*[−\-ー―－]\s*)?パワー3000以下のクリーチャーをすべて破壊する。その後、相手の手札を見る。相手は自分自身の手札からパワー3000以下のクリーチャーをすべて捨てる/, 'パワー3000以下のクリーチャーをすべて破壊し、相手は手札のパワー3000以下のクリーチャーをすべて捨てる', async () => {
      const opp = bt.state.order.find((u) => u !== bt.net.uid);
      for (const c of allCreatures().filter((c) => R.power(bt.state, c) <= 3000)) { mv(c.k, 'grave', { as: 'destroy' }); await sleep(60); }
      // その後、相手の手札を見る（手札すべてと、捨てるカードを見せる）。相手は手札のパワー3000以下のクリーチャーをすべて捨てる
      await sleep(150);
      const pl = bt.state.players[opp];
      send({ t: 'peekHand', target: opp });
      const hit = pl.hand.filter((x) => R.isCreature(card(x.id)) && (parseInt(card(x.id).power, 10) || 0) <= 3000);
      await askChoice(`${handLines(pl)}\n\n${hit.length ? `相手が捨てるカード（パワー3000以下のクリーチャー）：${hit.map((x) => `「${card(x.id).name}」`).join('')}` : 'パワー3000以下のクリーチャーがないので、捨てるカードはありません'}`,
        [['ok', hit.length ? `捨てさせる（${hit.length}枚）` : '閉じる', true]]);
      send({ t: 'discardWhere', target: opp, maxPower: 3000 });
    }],
    // 崩壊と灼熱の牙：このターン、相手のクリーチャーが破壊された時、相手はマナとシールドを1枚ずつ選んで墓地に置く（盤面の処理で聞く）
    [/^このターン、相手のクリーチャーが破壊された時、相手は自分自身のマナゾーンからカードを1枚選び、持ち主の墓地に置く。その後、相手は自分自身のシールドを1枚選び、持ち主の墓地に置く/, 'このターン、相手のクリーチャーが破壊されるたびに、相手はマナとシールドを1枚ずつ墓地に置く', (src) => {
      const opp = bt.state.order.find((u) => u !== bt.net.uid);
      send({ t: 'playerFx', kind: 'collapse', target: opp, until: bt.state.turn, ...srcOf(src) });
    }],
    // ファンキー・ウィザード：各プレイヤーは1枚引いてもよい（自分は先に選び、相手には相手の画面で聞く。2人同時に引く）
    [/^このクリーチャーをバトルゾーンに出した時、各プレイヤーはカードを1枚引いてもよい/, '各プレイヤーはカードを1枚引いてもよい（同時に引く）', async (src) => {
      const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me);
      const v = await askChoice('「ファンキー・ウィザード」：自分もカードを1枚引きますか？（相手にも引くか聞きます）', [['no', '引かない'], ['yes', '引く', true]]);
      if (v === null) return false;
      send({ t: 'ask', to: opp, kind: 'drawEach', n: 1, selfN: v === 'yes' ? 1 : 0, may: true, text: 'カードを1枚引いてもよい（各プレイヤー）', ...srcOf(src) });
    }],
    // アドラス：各プレイヤーは自分のウェーブストライカー1体につき1枚引く（2人同時に引く）
    [/^(?:WS\s*[−\-ー―－]\s*)?このクリーチャーをバトルゾーンに出した時、各プレイヤーは、バトルゾーンにある自分自身の「ウェーブストライカー」を持つクリーチャー1体につき1枚カードを引く/, '各プレイヤーは自分のウェーブストライカーの数だけ引く（同時に引く）', async (src) => {
      const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me);
      const ws = (u) => bt.state.players[u].battle.filter((b) => card(b.id).text.some((t) => /^ウェーブストライカー/.test(t))).length;
      const a = ws(me), b = ws(opp);
      if (!b) { if (a) send({ t: 'draw', n: a }); return; }
      send({ t: 'ask', to: opp, kind: 'drawEach', n: b, selfN: a, may: false, text: `ウェーブストライカー1体につき1枚引く（各プレイヤー）`, ...srcOf(src) });
    }],
    // ジャスティス・ジャミング：闇か火を選び、その文明のクリーチャーをすべてタップ
    [/^バトルゾーンにあるすべての闇のクリーチャーか、すべての火のクリーチャーどちらかをタップする/, '闇か火を選び、その文明のクリーチャーをすべてタップ', async () => {
      const cnt = (cv) => allCreatures().filter((c) => !c.tapped && card(c.id).civ.includes(cv)).length;
      const civ = await askOption('どちらの文明のクリーチャーをすべてタップしますか？', ['闇', '火'].map((cv) => [`${cv}（${cnt(cv)}体）`, cv]));
      if (!civ) return;
      await tapAllWhere((c) => card(c.id).civ.includes(civ));
    }],
    [/^バトルゾーンにある、光以外のクリーチャーをすべてタップする/, '光以外のクリーチャーをすべてタップ', () => tapAllWhere((c) => !card(c.id).civ.includes('光'))],
    [/^バトルゾーンにある、「ブロッカー」以外のクリーチャーをすべてタップする/, '「ブロッカー」以外のクリーチャーをすべてタップ', () => tapAllWhere((c) => !R.blocker(bt.state, c))],
    [/^このターン、バトルゾーンにある自分の光のクリーチャー1体につき、バトルゾーンにある自分のクリーチャーすべてのパワーはそれぞれ\+1000される/, '自分の光のクリーチャー1体につき、自分のクリーチャーすべてのパワー+1000（このターン）', (src) => {
      const mine = myCreatures(), n = mine.filter((c) => card(c.id).civ.includes('光')).length;
      if (n && mine.length) send({ t: 'buff', k: mine[0].k, more: mine.slice(1).map((c) => c.k), power: 1000 * n, ...srcOf(src) }); }],
    [/^このターンの攻撃中、バトルゾーンにある自分のクリーチャーすべてのパワーは、自分のマナゾーンにある闇のカード1枚につき\+1000される/, '自分のマナゾーンの闇のカード1枚につき、攻撃中の自分のクリーチャーすべてのパワー+1000（このターン）', (src) => {
      const mine = myCreatures(), n = bt.state.players[bt.net.uid].mana.filter((m) => card(m.id).civ.includes('闇')).length;
      if (n && mine.length) send({ t: 'buff', k: mine[0].k, more: mine.slice(1).map((c) => c.k), atk: 1000 * n, ...srcOf(src) }); }],
    [/^自分の山札の上から3枚まで、シールド化する/, '山札の上から3枚までをシールドに加える', async () => {
      const n = await askOption('山札の上から何枚シールドに加えますか？', [['3枚', 3], ['2枚', 2], ['1枚', 1], ['加えない', 0]]);
      if (n === null) return false;
      if (n > 0) send({ t: 'deckTop', to: 'shield', n });
    }],
    [/^クリーチャーが6体以上あれば、それらをすべて破壊する/, 'クリーチャーが6体以上あれば、すべて破壊', async () => {
      const all = allCreatures();
      if (all.length < 6) { toast(`クリーチャーは${all.length}体なので、何も起こりません`); return; }
      for (const c of all) { mv(c.k, 'grave', { as: 'destroy' }); await sleep(60); }
    }],
    [/^バトルゾーンに同じ名前のクリーチャーが2体以上あれば、それらをすべて破壊する/, '同じ名前のクリーチャーが2体以上あれば、それらをすべて破壊', async () => {
      for (const c of sameName(allCreatures())) { mv(c.k, 'grave', { as: 'destroy' }); await sleep(60); }
    }],
    [/^マナゾーンに同じ名前のカードが2枚以上あれば、それらをすべて持ち主の墓地に置く/, 'マナゾーンに同じ名前のカードが2枚以上あれば、それらをすべて墓地へ', async () => {
      // 同じ名前は両方のプレイヤーのマナゾーンを合わせて数える（公式Q&A、dmwiki《天使と悪魔の墳墓》）
      for (const c of sameName(bt.state.order.flatMap((u) => bt.state.players[u].mana))) { mv(c.k, 'grave'); await sleep(60); }
    }],
    [/^このターン、自分のクリーチャーが破壊される時、墓地に置くかわりに自分のマナゾーンに置く/, 'このターン、自分のクリーチャーが破壊される時、墓地のかわりにマナゾーンへ', (src) => {
      send({ t: 'playerFx', kind: 'destroyToMana', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    [/^このターン、自分のクリーチャーがバトルゾーンから自分の墓地に置かれるとき、墓地に置くかわりに自分のマナゾーンに置く/, 'このターン、自分のクリーチャーがバトルゾーンから墓地に置かれる時、かわりにマナゾーンへ', (src) => {
      send({ t: 'playerFx', kind: 'graveToMana', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    [/^この呪文を唱えた後、墓地に置くかわりにタップして自分のマナゾーンに置く/, 'この呪文をタップしてマナゾーンへ', (src) => {
      const f = src.k && DMBattle.find(bt.state, src.k);
      if (f && f.zone === 'grave') mv(src.k, 'mana', { tapped: true }); }],
    // ライト・ブーメラン：唱えた呪文自身を墓地ではなくマナゾーンへ。その後、マナゾーンから1枚手札へ（いま置いたこの呪文も選べる）
    [/^この呪文を、自分の墓地ではなく自分のマナゾーンに置く。その後、自分のマナゾーンからカードを1枚選び、自分の手札に戻す/, 'この呪文をマナゾーンへ。その後、マナゾーンのカードを1枚手札に戻す', async (src) => {
      const f = src.k && DMBattle.find(bt.state, src.k);
      if (f && f.zone === 'grave') { mv(src.k, 'mana'); await sleep(250); }
      const me = bt.net.uid, cs = bt.state.players[me].mana.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
      if (!cs.length) { toast('マナゾーンにカードがありません'); return; }
      const ks = cs.length === 1 ? [cs[0].k] : await askPick('手札に戻すマナゾーンのカードを1枚選んでください', cs, 1, 1); if (!ks) return false;
      mv(ks[0], 'hand'); }],
    // エメラル：手札を1枚シールドに加えてもよい。そうしたら、シールドを1枚手札に戻す（必ず。S・トリガーは使えない）
    [/^このクリーチャーがバトルゾーンに出た時、自分の手札を1枚裏向きにして、新しいシールドとしてシールドゾーンに置いてもよい。そうしたら、自分のシールドをひとつ、手札に戻す/, '手札を1枚シールドに加えてもよい。そうしたら、シールドを1枚手札に戻す（S・トリガーは使えない）', (src) => handShieldSwap(src, 1)],
    // ---- メタモーフ（MM）：元の効果のかわりに ----
    [/^(?:MM\s*[−\-ー―－]\s*)?自分の山札の上から、1枚のかわりに、3枚をマナゾーンに置く/, '山札の上から3枚をマナゾーンへ（MM）', () => { send({ t: 'deckTop', to: 'mana', n: 3 }); }],
    [/^(?:MM\s*[−\-ー―－]\s*)?バトルゾーンにある相手のクリーチャーを、1体のかわりにすべてタップする/, '相手のクリーチャーをすべてタップ（MM）', () => tapAllWhere((c) => DMBattle.find(bt.state, c.k).p !== bt.net.uid)],
    [/^(?:MM\s*[−\-ー―－]\s*)?パワー2000以下のクリーチャーのかわりに、相手のパワー6000以下のクリーチャーを1体破壊する/, '相手のパワー6000以下のクリーチャーを1体破壊（MM）', async () => {
      const ks = await pickCreatures('破壊する相手のパワー6000以下のクリーチャーを選んでください', (c, u) => u !== bt.net.uid && R.power(bt.state, c) <= 6000, 1, 1);
      if (!ks) return false; for (const k of ks) mv(k, 'grave', { as: 'destroy' }); }],
    [/^(?:MM\s*[−\-ー―－]\s*)?バトルゾーンにある相手のクロスギアを、1枚のかわりに2枚まで選び、持ち主の墓地に置く/, '相手のクロスギアを2枚まで墓地へ（MM）', async () => {
      const cs = oppGears();
      if (!cs.length) { toast('相手のクロスギアがありません'); return; }
      const ks = await askPick('墓地に置く相手のクロスギアを選んでください（2枚まで）', cs, 0, 2); if (!ks) return false;
      for (const k of ks) { mv(k, 'grave'); await sleep(60); } }],
    // ---- 相手の手札を見る（手札すべてを見て、条件に合うカードを選ぶ） ----
    // 策略の手・邪凶の影ゲイザー・アイズ・解体人形ジェニー：相手の手札を見て1枚選び、捨てさせる
    [/^(?:SS\s*[−\-ー―－]\s*)?(?:このクリーチャーが出た時、)?相手の手札を見て(?:その中から)?1枚選び、捨てさせる/, '相手の手札を見て1枚選び、捨てさせる', async () => {
      const ks = await peekHandPick({ what: '捨てさせる' }); if (!ks) return false;
      for (const k of ks) send({ t: 'discard', k }); }],
    // テレスコープ・ホルン：相手の手札を見て、自然または光のクリーチャーを1体選び、捨てさせる
    [/^このクリーチャーをバトルゾーンに出した時、相手の手札を見て、その中から自然または光のクリーチャーを1体選び、捨てさせる/, '相手の手札を見て、自然または光のクリーチャーを1体選び、捨てさせる', async () => {
      const ks = await peekHandPick({ what: '捨てさせる', cond: '自然または光のクリーチャー', pred: (c) => R.isCreature(c) && (c.civ.includes('自然') || c.civ.includes('光')) }); if (!ks) return false;
      for (const k of ks) send({ t: 'discard', k }); }],
    // レイン・アロー（闇の呪文）・巡霊者キャバルト（闇と火の呪文）：相手の手札を見て、その中から条件の呪文をすべて捨てさせる（選ぶ手順なし）
    [/^(?:このクリーチャーをバトルゾーンに出した時、)?相手の手札を見(?:る。|て、)その中から((?:闇|火|光|水|自然)(?:と(?:闇|火|光|水|自然))*)の呪文をすべて捨てさせる/, (ctx, text) => `相手の手札を見て、${((text || '').match(/その中から(.+?)の呪文/) || [])[1] || ''}の呪文をすべて捨てさせる`, async (src, ctx, text) => {
      const civs = text.match(/その中から(.+?)の呪文/)[1].split('と');
      const opp = oppOf(), pl = bt.state.players[opp];
      send({ t: 'peekHand', target: opp });
      const hit = pl.hand.filter((x) => card(x.id).type === '呪文' && card(x.id).civ.some((c) => civs.includes(c)));
      const what = `${civs.join('と')}の呪文`;
      if (!hit.length) { await askChoice(`${handLines(pl)}\n\n${what}がないので、捨てさせるカードはありません`, [['ok', '閉じる', true]]); return; }
      await askChoice(`${handLines(pl)}\n\n捨てさせるカード（${what}）：${hit.map((x) => `「${card(x.id).name}」`).join('')}`, [['ok', `捨てさせる（${hit.length}枚）`, true]]);
      for (const x of hit) { send({ t: 'discard', k: x.k }); await sleep(60); } }],
    // パクリオ：相手の手札を見て、1枚選び、シールド化してもよい（持ち主のシールドに加える）
    [/^このクリーチャーが出た時、相手の手札を見る。その中から1枚選び、シールド化してもよい/, '相手の手札を見て、1枚選んでシールド化する（しなくてもよい）', async () => {
      const ks = await peekHandPick({ what: 'シールド化する', min: 0 }); if (!ks) return false;
      for (const k of ks) mv(k, 'shield', { fx: true }); }],
    // グレープ・ジェリー：相手の手札を見る（見るだけ）
    [/^このクリーチャーがバトルゾーンに出たとき、相手の手札を見る。?$/, '相手の手札を見る', async () => {
      const opp = oppOf(); send({ t: 'peekHand', target: opp });
      await askChoice(handLines(bt.state.players[opp]), [['ok', '閉じる', true]]); }],
    [/^(?:MM\s*[−\-ー―－]\s*)?相手の手札を相手自身が選んで捨てるかわりに、自分が相手の手札を見て1枚選び、捨てさせる/, '相手の手札を見て1枚選び、捨てさせる（MM）', async () => {
      const ks = await peekHandPick({ what: '捨てさせる' }); if (!ks) return false;
      for (const k of ks) send({ t: 'discard', k }); }],
    // ---- 「それが〜であれば」 ----
    [/^バトルゾーンにある相手のクリーチャーを1体選び、タップする。それがドラゴンであれば、自分の山札の上から1枚目を裏向きのまま自分のシールドに加える/, '相手のクリーチャーを1体タップ。ドラゴンなら山札の上から1枚をシールドへ', async () => {
      const ks = await pickCreatures('タップする相手のクリーチャーを選んでください', (c, u) => u !== bt.net.uid, 1, 1, true);
      if (!ks) return false; if (!ks.length) return;
      const f = DMBattle.find(bt.state, ks[0]); send({ t: 'tap', k: ks[0], v: true });
      if (isDragon(f.card)) { await sleep(60); send({ t: 'deckTop', to: 'shield', n: 1 }); } }],
    [/^バトルゾーンにあるクリーチャーを1体選び、持ち主の手札に戻す。それがドラゴンであれば、カードを1枚引いてもよい/, 'クリーチャーを1体手札に戻す。ドラゴンなら1枚引いてもよい', async () => {
      const ks = await pickCreatures('手札に戻すクリーチャーを選んでください', () => true, 1, 1);
      if (!ks) return false; if (!ks.length) return;
      const f = DMBattle.find(bt.state, ks[0]), dragon = isDragon(f.card); mv(ks[0], 'hand');
      if (dragon && await askConfirm('ドラゴンを手札に戻しました。カードを1枚引きますか？', '引く', '引かない')) send({ t: 'draw', n: 1 }); }],
    [/^バトルゾーンにある相手のクロスギアを1枚選び、持ち主の墓地に置く。その後、選んだクロスギアをクロスしていたクリーチャーのパワーが2000以下なら、そのクリーチャーも破壊する/, '相手のクロスギアを1枚墓地へ。クロスしていたクリーチャーのパワーが2000以下なら破壊', async () => {
      const cs = oppGears();
      if (!cs.length) { toast('相手のクロスギアがありません'); return; }
      const ks = cs.length === 1 ? [cs[0].k] : await askPick('墓地に置く相手のクロスギアを選んでください', cs, 1, 1); if (!ks) return false;
      const f = DMBattle.find(bt.state, ks[0]), host = f.parent && f.parent.k ? DMBattle.find(bt.state, f.parent.k) : null;
      mv(ks[0], 'grave'); await sleep(150);
      // クロスギアを墓地に置いた「後の」パワーで判定する（dmwiki《ドリル・ボウガン》）
      const h2 = host && DMBattle.find(bt.state, host.card.k);
      if (h2 && h2.zone === 'battle' && R.power(bt.state, h2.card) <= 2000) { mv(h2.card.k, 'grave', { as: 'destroy' }); } }],
    [/^自分の山札の上から1枚目を自分の墓地に置く。そのカードがクリーチャーであれば、パワーがそのクリーチャーより小さい相手のクリーチャーを1体破壊する。そのカードがクロスギアであれば、それをバトルゾーンに出してもよい/, '山札の上から1枚を墓地へ。クリーチャーならそれより小さいパワーの相手を1体破壊、クロスギアなら出してもよい', async () => {
      const me = bt.net.uid, top = bt.state.players[me].deck[0];
      if (!top) { toast('山札がありません'); return; }
      const info = card(top.id); send({ t: 'deckTop', to: 'grave', n: 1 }); await sleep(120);
      if (info.type.includes('クリーチャー')) {
        const pw = parseInt(info.power || '0', 10) || 0;
        const ks = await pickCreatures(`破壊する、パワーが${pw}より小さい相手のクリーチャーを選んでください（「${info.name}」）`, (c, u) => u !== me && R.power(bt.state, c) < pw, 1, 1);
        if (ks) for (const k of ks) mv(k, 'grave', { as: 'destroy' });
      } else if (info.type === 'クロスギア' && await askConfirm(`「${info.name}」をバトルゾーンに出しますか？`, '出す', '出さない')) mv(top.k, 'battle');
    }],
    // ---- そのほか ----
    [/^自分の山札を見る。その中から自然以外のカードを1枚選び、自分のマナゾーンに置いてもよい。その後、山札をシャッフルする/, '山札から自然以外のカードを1枚マナゾーンへ（その後シャッフル）', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].deck.filter((x) => !card(x.id).civ.includes('自然')).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      const ks = cs.length ? await askPick('マナゾーンに置く自然以外のカードを選んでください（置かなくてもよい）', cs, 0, 1) : [];
      if (!ks) return false; for (const k of ks) mv(k, 'mana');
      await sleep(80); send({ t: 'shuffle' }); }],
    [/^光の「ブロッカー」を持つ進化ではないクリーチャーを2体まで、自分の手札から出す/, '手札から光の「ブロッカー」を持つ進化ではないクリーチャーを2体まで出す', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].hand.filter((x) => { const i = card(x.id); return R.isCreature(i) && !i.type.includes('進化') && i.civ.includes('光') && i.text.some((t) => /^ブロッカー/.test(t)); }).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) { toast('手札に出せるクリーチャーがありません'); return; }
      const ks = await askPick('バトルゾーンに出すクリーチャーを選んでください（2体まで）', cs, 0, 2); if (!ks) return false;
      for (const k of ks) { mv(k, 'battle'); await sleep(80); } }],
    [/^自分の闇のクリーチャーを1体破壊しなければ、この呪文を唱えることはできない/, '（唱えるためのコスト）自分の闇のクリーチャーを1体破壊', async () => {
      const ks = await pickCreatures('破壊する自分の闇のクリーチャーを選んでください（この呪文のコスト）', (c, u) => u === bt.net.uid && card(c.id).civ.includes('闇'), 1, 1);
      if (!ks) return false; for (const k of ks) mv(k, 'grave', { as: 'destroy' }); }],
    [/^自分の手札から好きな枚数を選び、自分の墓地に置く。その後、その枚数と同じ数の自分のクリーチャーをバトルゾーンから選ぶ。このターン、選ばれたクリーチャーは「W・ブレイカー」を得る/, '手札を好きな枚数墓地へ。同じ数の自分のクリーチャーがW・ブレイカーを得る（このターン）', async (src) => {
      const me = bt.net.uid, mine = myCreatures(), hand = bt.state.players[me].hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      const max = Math.min(hand.length, mine.length);
      if (!max) { toast('手札かクリーチャーがありません'); return; }
      const ds = await askPick(`墓地に置く手札を選んでください（${max}枚まで。同じ数のクリーチャーがW・ブレイカーを得ます）`, hand, 0, max); if (!ds) return false;
      if (!ds.length) return;
      for (const k of ds) { mv(k, 'grave'); await sleep(50); }
      const cs = mine.map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'battle', label: 'バトルゾーン' }));
      const ks = cs.length <= ds.length ? cs.map((c) => c.k) : await askPick(`「W・ブレイカー」を得るクリーチャーを${ds.length}体選んでください`, cs, ds.length, ds.length);
      if (ks && ks.length) send({ t: 'buff', k: ks[0], more: ks.slice(1), kws: ['W・ブレイカー'], ...srcOf(src) }); }],
    // ---- バトルゾーンに出た時 ----
    [/^このクリーチャーがバトルゾーンに出たとき、バトルゾーンにある自分の他のクリーチャー2体を自分の墓地に置く。そうしなければ、このクリーチャーを自分の墓地に置く/, '自分の他のクリーチャー2体を墓地へ（2体いなければこのクリーチャーを墓地へ）', async (src) => {
      const me = bt.net.uid, cs = myCreatures().filter((c) => c.k !== src.k).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'battle', label: '自分' }));
      // 他のクリーチャーが2体以上いれば、2体を置くのは強制（dmwiki《ギガベロス》）。いなければこのクリーチャーを墓地へ
      const ks = cs.length > 2 ? await askPick('墓地に置く自分の他のクリーチャーを2体選んでください', cs, 2, 2) : cs.length === 2 ? cs.map((c) => c.k) : [];
      if (ks === null) return false;
      if (ks.length === 2) { for (const k of ks) { mv(k, 'grave'); await sleep(60); } } else { toast('2体を置けないので、このクリーチャーを墓地に置きます'); mv(src.k, 'grave'); } }],
    [/^このクリーチャーがバトルゾーンに出たとき、相手のシールドをすべて見る。その後、そのシールドを元の場所に戻す/, '相手のシールドをすべて見る', () => showShields(oppOf())],
    // リキッド・スコープ：相手の手札とシールドを（すべて）見る。見るのは唱えた人だけ。シールドは元の場所に戻す
    [/^相手の手札とシールドを見る/, '相手の手札とシールドを見る', async () => {
      const opp = oppOf(), pl = bt.state.players[opp];
      const names = (cs) => (cs.length ? cs.map((x, i) => `${i + 1}. 「${card(x.id).name}」`).join('\n') : 'なし');
      send({ t: 'peekHand', target: opp });
      if (pl.shield.length) send({ t: 'chat', text: '相手のシールドを見た' });
      await askChoice(`相手の手札（${pl.hand.length}枚）：\n${names(pl.hand)}\n\n相手のシールド（${pl.shield.length}枚）：\n${names(pl.shield)}`, [['ok', '閉じる（シールドは元の場所に戻す）', true]]);
    }],
    [/^このクリーチャーがバトルゾーンに出たとき、自分のシールドをすべて見てもよい。その後、それを元に戻す/, '自分のシールドをすべて見る（見なくてもよい）', async () => {
      if (await askConfirm('自分のシールドをすべて見ますか？', '見る', '見ない')) await showShields(bt.net.uid); }],
    [/^(?:MM\s*[−\-ー―－]\s*)?このクリーチャーをバトルゾーンに出した時、プレイヤー1人のシールドをすべて見てもよい。その後、そのシールドを元に戻す/, 'プレイヤー1人のシールドをすべて見る（見なくてもよい）', async () => {
      const who = await askOption('どちらのシールドを見ますか？', [['相手', oppOf()], ['自分', bt.net.uid], ['見ない', 'none']]);
      if (who && who !== 'none') await showShields(who); }],
    [/^このクリーチャーをバトルゾーンに出した時、相手の手札を見る。その中から1枚選び、持ち主のマナゾーンに置いてもよい。そうした場合、相手のマナゾーンからカードを1枚選び、持ち主の手札に戻す/, '相手の手札を見て1枚をマナゾーンへ（してもよい）。そうしたら相手のマナを1枚手札へ', async () => {
      const opp = oppOf(), pl = bt.state.players[opp];
      const ks = await peekHandPick({ what: 'マナゾーンに置く', min: 0 });
      if (!ks) return false; if (!ks.length) return;
      mv(ks[0], 'mana', { fx: true }); await sleep(150);
      const mana = bt.state.players[opp].mana.map((x) => ({ k: x.k, id: x.id, uid: opp, zone: 'mana', label: '相手のマナ' }));
      const back = await askPick('相手のマナゾーンから手札に戻すカードを1枚選んでください', mana, 1, 1);
      if (back && back.length) mv(back[0], 'hand'); }],
    [/^このクリーチャーをバトルゾーンに出した時、自分のマナゾーンでタップされているカードをすべて自分の手札に戻す/, '自分のマナゾーンのタップされているカードをすべて手札へ', async () => {
      for (const m of bt.state.players[bt.net.uid].mana.filter((x) => x.tapped)) { mv(m.k, 'hand'); await sleep(50); } }],
    [/^このクリーチャーをバトルゾーンに出した時、カード名を1つ選んで言う。自分の山札の上から1枚目を表向きにする。それが選んだカードであれば、自分の手札に加える。それ以外のカードであれば、自分のマナゾーンに置く/, 'カード名を言い、山札の上を表向きに。当たれば手札、外れればマナゾーンへ', async () => {
      if (!bt.state.players[bt.net.uid].deck.length) { toast('山札がありません'); return; }
      const nm = await askDeclare();
      if (nm === null) return false;
      send({ t: 'declareReveal', name: nm }); }],
    [/^このクリーチャーをバトルゾーンに出した時、バトルゾーンにある自分の、ミステリー・トーテム以外の種族1種類につき1枚、カードを引いてもよい/, '自分のクリーチャーの種族（ミステリー・トーテム以外）1種類につき1枚引く（引かなくてもよい）', async () => {
      const races = new Set(myCreatures().flatMap((c) => R.races(bt.state, c)).filter((r) => r !== 'ミステリー・トーテム'));
      const n = races.size;
      if (!n) { toast('数える種族がありません'); return; }
      if ((await drawEach(n, `種族（${n}種類）`)) === null) return false; }],
    [/^このクリーチャーが出た時、自分の手札をすべて捨てる/, '自分の手札をすべて捨てる', async () => {
      for (const x of bt.state.players[bt.net.uid].hand.slice()) { mv(x.k, 'grave'); await sleep(40); } }],
    [/^このクリーチャーが出た時、進化ではないドラゴン・クリーチャーを1体、自分のマナゾーンから出してもよい/, 'マナゾーンから進化ではないドラゴンを1体出す（出さなくてもよい）', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].mana.filter((x) => { const i = card(x.id); return R.isCreature(i) && !i.type.includes('進化') && i.races.some((r) => r.includes('ドラゴン')); }).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
      if (!cs.length) { toast('マナゾーンに出せるドラゴンがありません'); return; }
      const ks = await askPick('マナゾーンから出すドラゴンを選んでください（出さなくてもよい）', cs, 0, 1); if (!ks) return false;
      for (const k of ks) mv(k, 'battle'); }],
    [/^このクリーチャーをバトルゾーンに出した時、クロスギアを1枚、自分のマナゾーンまたは墓地からバトルゾーンに出してもよい。そのクロスギアをこのクリーチャーに、コストを支払わずにクロスする/, 'マナゾーンか墓地のクロスギアを1枚出して、このクリーチャーにクロス（しなくてもよい）', async (src) => {
      const me = bt.net.uid, pl = bt.state.players[me];
      const cs = [...pl.mana.map((x) => [x, 'mana', 'マナ']), ...pl.grave.map((x) => [x, 'grave', '墓地'])].filter(([x]) => card(x.id).type === 'クロスギア').map(([x, z, l]) => ({ k: x.k, id: x.id, uid: me, zone: z, label: l }));
      if (!cs.length) { toast('マナゾーンと墓地にクロスギアがありません'); return; }
      const ks = await askPick('出してクロスするクロスギアを選んでください（しなくてもよい）', cs, 0, 1); if (!ks) return false; if (!ks.length) return;
      mv(ks[0], 'battle'); await sleep(150);
      if (src.k) send({ t: 'cross', k: ks[0], onto: src.k }); }],
    [/^種族にドラゴンとあるクリーチャーを1体、自分のマナゾーンから手札に戻す$/, 'マナゾーンのドラゴンのクリーチャーを1体、手札に戻す', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].mana.filter((x) => R.isCreature(card(x.id)) && card(x.id).races.some((r) => r.includes('ドラゴン'))).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
      if (!cs.length) { toast('マナゾーンにドラゴンのクリーチャーがいません'); return; }
      const ks = await askPick('手札に戻すドラゴンのクリーチャーを1体選んでください', cs, 1, 1); if (!ks) return false;
      mv(ks[0], 'hand'); }],
    [/^このターン、このカード以外のカードが自分の墓地に置かれる時、そのカードを墓地に置くかわりにタップして自分のマナゾーンに置く/, 'このターン、このカード以外で自分の墓地に置かれるカードは、かわりにタップしてマナゾーンへ', (src) => {
      send({ t: 'playerFx', kind: 'anyGraveToMana', target: bt.net.uid, until: bt.state.turn, ...srcOf(src), ...(src.k ? { srcK: src.k } : {}) }); }],
    [LURE_LINE, '相手のブロッカーを1体選んでもよい（そのクリーチャーだけがブロックでき、可能であればブロックする）', (src) => pickLure(src, false)],
    [/^このターン、自分のクリーチャーがシールドをブレイクするたびに、カードを2枚引いてもよい/, 'このターン、自分のクリーチャーがシールドをブレイクするたびに、2枚引くか選ぶ（唱えた時には引かない）', (src) => { send({ t: 'playerFx', kind: 'breakDraw', target: bt.net.uid, until: bt.state.turn, n: 2, ...srcOf(src) }); }],
    // インスペクト・シード（SS）：このターン、自分のクリーチャーが攻撃する時、1枚引いてもよい（使った時は引かない）
    [/^(?:SS\s*[−\-ー―－]\s*)?このターン、自分のクリーチャーが攻撃する時、カードを1枚引いてもよい/, 'このターン、自分のクリーチャーが攻撃する時、1枚引いてもよい', async (src) => {
      send({ t: 'playerFx', kind: 'attackDraw', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    [new RegExp('^' + INSPECT_TEXT + '$'), '攻撃するので、カードを1枚引いてもよい（インスペクト・シード）', async () => {
      if (await askConfirm('インスペクト・シードの効果：クリーチャーが攻撃します。カードを1枚引きますか？', '1枚引く', '引かない')) send({ t: 'draw', n: 1 }); }],
    [new RegExp('^' + MIRACLE_TEXT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), 'シールドをブレイクしたので、カードを2枚引いてもよい（ミラクル・サーチャー）', async () => {
      const yes = await askConfirm('ミラクル・サーチャーの効果：シールドをブレイクしました。カードを2枚引きますか？（引かないか2枚）', '2枚引く', '引かない');
      if (yes) send({ t: 'draw', n: 2 }); }],
    [new RegExp('^' + MC_TEXT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), '相手のアンタップのブロッカーを1体選んでもよい（マインド・キャプチャー）', (src) => pickLure(src, true)],
    [/^このターン、自分のクリーチャーが攻撃する時、相手のアンタップされている「ブロッカー」を持つクリーチャーを1体選んでもよい/, 'このターン、攻撃する時に相手のブロッカーを1体選んでブロックさせられる', (src) => {
      send({ t: 'playerFx', kind: 'lure', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    [/^このターン、自分のクリーチャーをブロックした相手クリーチャーはすべて、バトルに勝っても持ち主の墓地に置かれる/, 'このターン、自分のクリーチャーをブロックした相手クリーチャーは、バトルの後で墓地へ', (src) => {
      send({ t: 'playerFx', kind: 'blockerDies', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    // ---- 残っていた個別の効果 ----
    [/^このクリーチャーがバトルゾーンにある間、自分のドラゴンまたはドラゴノイドがバトルゾーンに出たとき、バトルゾーンにあるパワーの一番小さなクリーチャーを1体選び、持ち主の墓地に置く/, 'パワーの一番小さなクリーチャーを1体、持ち主の墓地へ', async () => {
      const st = bt.state, all = st.order.flatMap((u) => st.players[u].battle.filter((c) => R.isCreature(card(c.id))).map((c) => [c, u]));
      if (!all.length) return;
      const min = Math.min(...all.map(([c]) => R.power(st, c))), cs = all.filter(([c]) => R.power(st, c) === min).map(([c, u]) => ({ k: c.k, id: c.id, uid: u, zone: 'battle', label: u === bt.net.uid ? '自分' : '相手' }));
      const ks = cs.length === 1 ? [cs[0].k] : await askPick(`パワーが一番小さい（${min}）クリーチャーから1体選んでください`, cs, 1, 1); if (!ks) return false;
      mv(ks[0], 'grave'); }],
    [/^自分の他のクリーチャーをバトルゾーンに出した時、そのターンの終わりまで、バトルゾーンにあるビーストフォークのパワーは\+2000され、「W・ブレイカー」を得る/, 'ビーストフォークすべてのパワー+2000・W・ブレイカー（このターン）', (src) => {
      const st = bt.state, bf = st.order.flatMap((u) => st.players[u].battle).filter((c) => R.isCreature(card(c.id)) && R.races(st, c).includes('ビーストフォーク'));
      if (bf.length) send({ t: 'buff', k: bf[0].k, more: bf.slice(1).map((c) => c.k), power: 2000, kws: ['W・ブレイカー'], ...srcOf(src) }); }],
    [/^自分のクリーチャーが攻撃された時、自分の手札を1枚捨ててもよい。そうした場合、そのターンの終わりまで、そのクリーチャーのパワーは\+3000される/, '手札を1枚捨てて、攻撃されたクリーチャーのパワー+3000（してもよい）', async (src, ctx) => {
      const me = bt.net.uid, t = ctx && ctx.target && DMBattle.find(bt.state, ctx.target);
      if (!t || t.zone !== 'battle') return;
      const cs = bt.state.players[me].hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) return;
      const ks = await askPick(`「${card(t.card.id).name}」が攻撃されました。手札を1枚捨ててパワー+3000しますか？（捨てなくてもよい）`, cs, 0, 1); if (!ks) return false;
      if (ks.length) { mv(ks[0], 'grave'); await sleep(60); send({ t: 'buff', k: ctx.target, power: 3000, ...srcOf(src) }); } }],
    [/^このクリーチャーがバトルゾーンにあり、自分の他の闇のクリーチャーがバトルゾーンから墓地に置かれたとき、その闇のクリーチャーを自分の手札に戻してよい/, '墓地に置かれた闇のクリーチャーを手札に戻してもよい', async (src, ctx) => {
      const f = ctx && ctx.left && DMBattle.find(bt.state, ctx.left);
      if (!f || f.zone !== 'grave') return;
      if (await askChoice(`「${card(f.card.id).name}」が墓地に置かれました。手札に戻しますか？`, [['no', '戻さない'], ['yes', '手札に戻す', true]]) === 'yes') mv(f.card.k, 'hand'); }],
    // ---- 一部だけ自動だったもの・シールドを選ぶ ----
    [/^このターンの終わりに、自分の山札を見る。その中から、このターンに自分のクリーチャーがブレイクした相手のシールド1枚につきクリーチャー1体を選び/, 'このターンの終わりに、ブレイクしたシールドの数だけ山札からクリーチャーを手札へ（予約）', (src) => {
      send({ t: 'schedule', kind: 'beastCharge', turn: bt.state.turn, optional: false, ...srcOf(src), text: 'ブレイクしたシールド1枚につき、山札からクリーチャーを1体見せて手札へ。その後シャッフル' }); }],
    [/^このターン、自分のクリーチャーを召喚した時、自分の山札を見る。その中から、召喚したクリーチャーと同じ名前のクリーチャーを1体選び/, 'このターン、召喚するたびに山札から同じ名前のクリーチャーを出してもよい', (src) => {
      send({ t: 'playerFx', kind: 'sekihi', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    [new RegExp('^' + SEKIHI_TEXT + '$'), '山札から同じ名前のクリーチャーを1体出してもよい（神秘と創造の石碑）', async (src) => {
      const f = src.k && DMBattle.find(bt.state, src.k), nm = f ? card(f.card.id).name : null;
      if (nm) await deckToBattle((x) => card(x.id).name === nm, `「${nm}」`);
      send({ t: 'shuffle' }); }],
    [/^(?:TT\s*[−\-ー―－]\s*)?自分の山札を見る。その中からドラゴン・クリーチャーを1体出してもよい。その後、自分の山札をシャッフルする。そのドラゴンに「スピードアタッカー」を与える。このターンの終わりに、そのドラゴンを破壊する/, '山札からドラゴンを1体出し、スピードアタッカーを与える。ターンの終わりに破壊（予約）', async (src) => {
      const k = await deckToBattle((x) => card(x.id).races.some((r) => r.includes('ドラゴン')), 'ドラゴン・クリーチャー');
      send({ t: 'shuffle' }); await sleep(80);
      if (k) { send({ t: 'buff', k, kws: ['スピードアタッカー'], ...srcOf(src) }); await sleep(60); send({ t: 'schedule', kind: 'destroy', ks: [k], turn: bt.state.turn, optional: false, ...srcOf(src), text: '出したドラゴンを破壊' }); } }],
    [/^(?:TT\s*[−\-ー―－]\s*)?自分の山札を見る。その中から、これをクロスしたクリーチャーと同じ名前の、進化クリーチャーではないクリーチャーを1体選び、バトルゾーンに出してもよい/, '山札から、クロスしたクリーチャーと同じ名前のクリーチャーを1体出してもよい', async (src) => {
      const host = bt.state.players[bt.net.uid].battle.find((c) => c.gears.some((g) => g.k === src.k));
      if (!host) { toast('クロスしていないので使えません'); return; }
      const nm = card(host.id).name;
      await deckToBattle((x) => card(x.id).name === nm && !card(x.id).type.includes('進化'), `「${nm}」`);
      send({ t: 'shuffle' }); }],
    [/^このクリーチャーがシールドをブレイクした時、そのターンの終わりにこのクリーチャーを破壊し、各プレイヤーは自分自身のマナゾーンからカードを1枚選んで持ち主の墓地に置く/, 'このターンの終わりに、このクリーチャーを破壊し、各プレイヤーはマナを1枚墓地へ（予約）', (src) => {
      if (!src.k) return;
      send({ t: 'schedule', kind: 'destroy', ks: [src.k], turn: bt.state.turn, optional: false, ...srcOf(src), text: 'このクリーチャーを破壊' });
      send({ t: 'schedule', kind: 'manaEach', turn: bt.state.turn, optional: false, ...srcOf(src), text: '各プレイヤーはマナゾーンからカードを1枚墓地へ' }); }],
    [/^自分のシールドを1つ相手に選ばせ、見る。その中から、呪文を好きな数、コストを支払わずに唱えてもよい/, '自分のシールドを1つ相手に選んでもらって見て、呪文なら唱えてもよい', async (src) => {
      const me = bt.net.uid, opp = oppOf();
      if (!bt.state.players[me].shield.length) { toast('シールドがありません'); return; }
      let pickK = null;
      if (meroppeOn()) { // メロッペ：自分のシールドを相手が選ぶかわりに、自分が選ぶ
        const own = bt.state.players[me].shield.map((y, i) => ({ k: y.k, id: y.id, uid: me, zone: 'shield', label: `シールド ${i + 1}枚目` }));
        const ks = await askPick('メロッペの効果：見るシールドを自分で1つ選んでください', own, 1, 1); if (!ks || !ks.length) return false;
        pickK = ks[0];
      } else {
        const before = new Set((bt.state.asks || []).map((x) => x.id));
        send({ t: 'ask', to: opp, kind: 'pickOppShield', n: 1, f: {}, text: 'シールドを1つ選ぶ（ラッキー・ダーツ）', ...srcOf(src) });
        // 相手が選ぶのを待つ（最大3分）
        let x = null;
        for (let i = 0; i < 600 && !(x && x.done); i++) { await sleep(300); x = (bt.state.asks || []).find((y) => !before.has(y.id) && y.by === me && y.kind === 'pickOppShield'); }
        if (!x || !x.done) { toast('相手がシールドを選ばなかったので、ラッキー・ダーツの効果を終えます'); return; }
        pickK = x.pick;
      }
      const f = pickK && DMBattle.find(bt.state, pickK);
      if (!f || f.zone !== 'shield') { toast('選ばれたシールドがありません'); return; }
      const c = card(f.card.id); showCard(c);
      send({ t: 'chat', text: '選ばれたシールドを見た' });
      if (c.type === '呪文' && await askChoice(`相手が選んだシールドは「${c.name}」でした。コストを支払わずに唱えますか？`, [['no', '唱えない'], ['yes', '唱える', true]]) === 'yes') mv(f.card.k, 'grave', { as: 'cast' });
      else if (c.type !== '呪文') toast(`相手が選んだシールドは「${c.name}」でした（呪文ではないのでそのまま）`); }],
    // ---- 進化・クロスギア・破壊された時など ----
    [/^このクリーチャーがバトルゾーンにある間、相手が「S・トリガー」を使うとき、カードを2枚まで引く/, 'カードを2枚まで引く', async () => {
      const n = await askNumber('相手がS・トリガーを使いました。何枚引きますか？（2枚まで）', 2, 2); if (n) send({ t: 'draw', n }); }],
    [/^このクリーチャーがバトルゾーンに出たとき、バトルゾーンにある相手の進化クリーチャーを1体選び、そのクリーチャーの一番上のカードを持ち主の墓地に置/, '相手の進化クリーチャーを1体選び、一番上のカードを墓地へ（してもよい）', async () => {
      const ks = await pickCreatures('一番上のカードを墓地に置く相手の進化クリーチャーを選んでください（しなくてもよい）', (c, u) => u !== bt.net.uid && c.under.length > 0, 0, 1); if (!ks) return false;
      if (ks.length) send({ t: 'peelTop', k: ks[0], to: 'grave' }); }],
    [/^これをクロスしたクリーチャーが破壊された時、自分のクリーチャー1体に、コストを支払わずにこれをクロスしてもよい/, 'このクロスギアを自分のクリーチャー1体にクロスしてもよい', async (src) => {
      const f = src.k && DMBattle.find(bt.state, src.k); if (!f || f.zone !== 'battle') return;
      const ks = await pickCreatures(`「${card(f.card.id).name}」をクロスするクリーチャーを選んでください（しなくてもよい）`, (c, u) => u === bt.net.uid && c.k !== src.k, 0, 1); if (!ks) return false;
      if (ks.length) send({ t: 'cross', k: src.k, onto: ks[0] }); }],
    [/^このクリーチャーが破壊された時、このクリーチャーにクロスしてあったクロスギアをすべて、自分の他のクリーチャー1体に、コストを支払わずにクロスしてもよい/, 'クロスしてあったクロスギアをすべて、自分の他のクリーチャー1体にクロスしてもよい', async (src, ctx) => {
      const gks = ((ctx && ctx.gks) || []).filter((k) => { const f = DMBattle.find(bt.state, k); return f && f.zone === 'battle'; });
      if (!gks.length) return;
      const ks = await pickCreatures('クロスギアをクロスするクリーチャーを選んでください（しなくてもよい）', (c, u) => u === bt.net.uid && !gks.includes(c.k), 0, 1); if (!ks) return false;
      if (ks.length) for (const g of gks) { send({ t: 'cross', k: g, onto: ks[0] }); await sleep(60); } }],
    [/^(?:TT\s*[−\-ー―－]\s*)?バトルゾーンにある自分のクロスギアを1枚、コストを支払わずに自分のクリーチャー1体にクロスする/, '自分のクロスギアを1枚、自分のクリーチャー1体にクロス', async () => {
      const me = bt.net.uid, gs = bt.state.players[me].battle.flatMap((c) => (card(c.id).type === 'クロスギア' ? [c] : c.gears)).map((g) => ({ k: g.k, id: g.id, uid: me, zone: 'battle', label: 'クロスギア' }));
      if (!gs.length) { toast('自分のクロスギアがありません'); return; }
      const gk = await askPick('クロスするクロスギアを選んでください', gs, 1, 1); if (!gk) return false;
      const ks = await pickCreatures('クロスする先のクリーチャーを選んでください', (c, u) => u === me, 1, 1); if (!ks) return false;
      if (ks.length) send({ t: 'cross', k: gk[0], onto: ks[0] }); }],
    [/^このクリーチャーが破壊された時、《(.+?)》を1体、自分のマナゾーンからバトルゾーンに置いてもよい/, '同じ名前のクリーチャーを1体、マナゾーンからバトルゾーンへ（してもよい）', async (src) => {
      const f = src.k && DMBattle.find(bt.state, src.k), nm = f ? card(f.card.id).name : null;
      if (!nm) return;
      return manaToBattle((x) => card(x.id).name === nm, `「${nm}」`); }],
    [/^このクリーチャーが破壊された時、ドラゴン・クリーチャーを1体、自分の手札から出してもよい/, '手札のドラゴン・クリーチャーを1体出してもよい', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].hand.filter((x) => R.isCreature(card(x.id)) && card(x.id).races.some((r) => r.includes('ドラゴン')) && canPutBattle(x.id)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) { toast('手札に出せるドラゴン・クリーチャーがありません'); return; }
      const ks = await askPick('出すドラゴン・クリーチャーを選んでください（出さなくてもよい）', cs, 0, 1); if (!ks) return false;
      if (ks.length) await putBattle(ks[0]); }],
    [/^(?:SS\s*[−\-ー―－]\s*)?自分のマナゾーンからドラゴンを1体、バトルゾーンに出す/, 'マナゾーンからドラゴンを1体バトルゾーンへ', () => manaToBattle((x) => card(x.id).races.some((r) => r.includes('ドラゴン')), 'ドラゴン', 1)],
    // ---- シールドを表向きにする・手札と入れ替える ----
    [/^自分の手札を1枚(?:選び)?、裏向きにして自分のシールドに加える/, '自分の手札を1枚、裏向きにしてシールドに加える', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) { toast('手札がありません'); return; }
      const ks = await askPick('シールドに加える手札を1枚選んでください', cs, 1, 1); if (!ks) return false;
      mv(ks[0], 'shield'); }],
    [/^このクリーチャーをバトルゾーンに出した時、自分の手札を2枚まで、裏向きにして自分のシールドに加える。その後、同じ枚数の自分のシールドを選び、自分の手札に加える/, '手札を2枚までシールドに加え、同じ枚数のシールドを手札に加える（S・トリガーは使えない）', (src) => handShieldSwap(src, 2)],
    [/^(?:SS\s*[−\-ー―－]\s*)?自分の手札を1枚選び、裏向きにして自分のシールドに加えてもよい。そうした場合、自分のシールドを1枚選び、自分の手札に加える/, '手札を1枚シールドに加えてもよい。そうしたら、シールドを1枚手札に加える（S・トリガーは使えない）', (src) => handShieldSwap(src, 1)],
    // 妖舞皇女ユリア：自分のシールドを1枚選んで手札に加える（強制）。その「S・トリガー」を使ってもよい（盤面の shieldToHand がトリガーの段階にする）
    [/^このクリーチャーをバトルゾーンに出した時、自分のシールドを1枚選び、自分の手札に加える。（その「S・トリガー」を使ってもよい）/, '自分のシールドを1枚手札に加える（S・トリガーを使ってもよい）', async (src) => {
      const me = bt.net.uid, cs = bt.state.players[me].shield.map((x, i) => ({ k: x.k, id: x.id, uid: me, zone: 'shield', label: `シールド ${i + 1}枚目` }));
      if (!cs.length) { toast('シールドがありません'); return; }
      const ks = cs.length === 1 ? [cs[0].k] : await askPick('手札に加えるシールドを選んでください', cs, 1, 1); if (!ks || !ks.length) return false;
      send({ t: 'shieldToHand', k: ks[0], ...srcOf(src) }); }],
    [/^(?:TT\s*[−\-ー―－]\s*)?バトルゾーンにある自分のクリーチャーを1体選び、裏向きにして自分のシールドに加える/, '自分のクリーチャーを1体、裏向きにしてシールドに加える', async () => {
      const ks = await pickCreatures('シールドに加える自分のクリーチャーを選んでください', (c, u) => u === bt.net.uid, 1, 1); if (!ks) return false;
      if (ks.length) mv(ks[0], 'shield'); }],
    [/^このクリーチャーがバトルゾーンに出た時、バトルゾーンにある自分のクリーチャー1体につきシールドを1つ選び、表向きにしてもよい/, '自分のクリーチャー1体につきシールドを1つ表向きにしてもよい', async (src) => {
      const me = bt.net.uid, st = bt.state, n = st.players[me].battle.filter((c) => R.isCreature(card(c.id))).length;
      // 選べるのは自分のシールドに限らない（相手のシールドも選べる）
      const cs = st.order.flatMap((u) => st.players[u].shield.map((x, i) => ({ x, i })).filter(({ x }) => !x.up)
        .map(({ x, i }) => ({ k: x.k, id: x.id, uid: u, zone: 'shield', label: `${u === me ? '自分' : '相手'}のシールド ${i + 1}枚目` })));
      if (!cs.length || !n) return;
      const oppCs = cs.filter((c) => c.uid !== me);
      if (meroppeOn() && oppCs.length) {
        // メロッペ：相手のシールドは相手が選ぶ。何枚を相手のシールドにするかは自分が決め、自分のシールドは自分で選ぶ
        const maxOpp = Math.min(n, oppCs.length);
        const m = await askOption('メロッペの効果で、相手のシールドは相手が選びます。相手のシールドを何枚表向きにしますか？', Array.from({ length: maxOpp + 1 }, (_, i) => [`${i}枚`, i]));
        if (m == null) return false;
        const myCs = cs.filter((c) => c.uid === me), rest = Math.min(n - m, myCs.length);
        const mine = rest > 0 ? await askPick(`表向きにする自分のシールドを選んでください（${rest}つまで。しなくてもよい）`, myCs, 0, rest) : [];
        if (!mine) return false;
        for (const k of mine) { send({ t: 'shieldUp', k }); await sleep(60); }
        if (m > 0) { const ks = await askOwnShields(m, m, `${m}つ選び、表向きにする（処罰の精霊ウラルス）`, src); for (const k of ks || []) { send({ t: 'shieldUp', k }); await sleep(60); } }
        return;
      }
      const ks = await askPick(`表向きにするシールドを選んでください（${Math.min(n, cs.length)}つまで。しなくてもよい）`, cs, 0, Math.min(n, cs.length)); if (!ks) return false;
      for (const k of ks) { send({ t: 'shieldUp', k }); await sleep(60); } }],
    [/^(?:TT\s*[−\-ー―－]\s*)?このターン、バトルゾーンにある自分の自然のクリーチャーが相手を攻撃してブロックされたとき、相手のシールドが1枚でもあれば、そのうち1枚をブレイクする/, 'このターン、自分の自然のクリーチャーがブロックされたら相手のシールドを1枚ブレイク', (src) => {
      send({ t: 'playerFx', kind: 'blockedBreak', target: bt.net.uid, until: bt.state.turn, civ: '自然', ...srcOf(src) }); }],
    [/^このターンの終わりまで、バトルゾーンにある自分のクリーチャーすべてのパワーは\+4000され、「このクリーチャーが相手プレイヤーを攻撃してブロックされた時、相手のシールドを1枚ブレイクする」を得る/, '自分のクリーチャーすべてのパワー+4000。相手プレイヤーを攻撃してブロックされたら、相手のシールドを1枚ブレイク', (src) => {
      const mine = bt.state.players[bt.net.uid].battle.filter((c) => R.isCreature(card(c.id)));
      if (mine.length) send({ t: 'buff', k: mine[0].k, more: mine.slice(1).map((c) => c.k), power: 4000, ...srcOf(src) });
      // 与える能力も、唱えた時にいるクリーチャーだけ（ks）
      if (mine.length) send({ t: 'playerFx', kind: 'blockedBreak', target: bt.net.uid, until: bt.state.turn, n: 1, ks: mine.map((c) => c.k), ...srcOf(src) }); }],
    [/^S・トリガーX$/, 'S・トリガーX：自分のクリーチャー1体にクロス', async (src) => {
      const me = bt.net.uid, f = src.k && DMBattle.find(bt.state, src.k);
      if (!f || f.zone !== 'battle' || f.parent) return;
      if (!bt.state.players[me].battle.some((c) => R.isCreature(card(c.id)))) { toast('自分のクリーチャーがいないので、ジェネレートだけで終わります'); return; }
      const ks = await pickCreatures(`「${card(f.card.id).name}」をクロスするクリーチャーを選んでください（S・トリガーX）`, (c, u) => u === me, 1, 1);
      if (!ks) return false;
      if (ks.length) send({ t: 'cross', k: src.k, onto: ks[0] }); }],
    // ---- 一部だけ自動だったもの ----
    [/^このクリーチャーがバトルゾーンに出たとき、自分の手札を山札に戻してシャッフルし、その枚数と同じ枚数のカードを引く/, '手札を山札に戻してシャッフルし、同じ枚数引く', async () => {
      const hand = bt.state.players[bt.net.uid].hand.slice();
      for (const x of hand) { mv(x.k, 'deck'); await sleep(40); }
      send({ t: 'shuffle' }); await sleep(60);
      if (hand.length) send({ t: 'draw', n: hand.length }); }],
    // シールドを選んで見る効果（見るのは使った人だけ。見たシールドは元の場所に戻す）
    // スティンガー・ボール・予言者ウィン・キュリアス・アイ・乱撃の使徒ミガロ：攻撃する時（プレイヤーへの攻撃でもクリーチャーへの攻撃でも）、相手のシールドを見る。
    //   ブレイクするシールドは本来ブレイクする時に選ぶので、プレイヤーへの攻撃では、見た後にブレイクするシールドを選び直せる
    [/^(?:TR\s*[−\-ー―－]\s*)?このクリーチャーが攻撃する(?:時|とき)、相手のシールドを([0-9]+)枚(?:選んで)?見て(?:も)?よい。(?:その後|そのあと)、?(?:そのシールド|それ)を元(?:の場所)?に戻す/,
      (ctx, text) => `相手のシールドを${(text || '').match(/シールドを([0-9]+)枚/)?.[1] || 1}枚選んで見る`, async (src, ctx, text) => {
        await peekShields({ n: +((text.match(/シールドを([0-9]+)枚/) || [])[1] || 1), owners: [oppOf()], attack: true, sel: /選んで見/.test(text) }); }],
    // マインド・サーチ：相手のシールドを3枚まで見る
    [/^相手のシールドを3枚まで見る。その後、そのシールドを元の場所に戻す/, '相手のシールドを3枚まで選んで見る', async () => { await peekShields({ n: 3, owners: [oppOf()] }); }],
    // 予言者アドミス：シールド（自分のものでも相手のものでも）を1枚選んで見る
    [/^(?:TT\s*[−\-ー―－]\s*)?シールドを1枚選んで見る。その後、それを元に戻す/, 'シールドを1枚選んで見る（自分のものでも相手のものでも）', async () => { await peekShields({ n: 1, owners: [oppOf(), bt.net.uid], sel: true }); }],
    // 腐敗電脳アクアポインター：相手のシールドを1枚見て戻し、相手の手札を見ないで1枚捨てさせる
    [/^このクリーチャーをバトルゾーンに出した時、相手のシールドを1枚見てそれを元の場所に戻し、相手の手札を1枚見ないで選び、捨てさせる/, '相手のシールドを1枚選んで見て、相手の手札を見ないで1枚捨てさせる', async () => {
      await peekShields({ n: 1, owners: [oppOf()], must: true });
      if (bt.state.players[oppOf()].hand.length) send({ t: 'randomDiscard', target: oppOf(), n: 1 }); }],
    [/^このクリーチャーをバトルゾーンに出した時、自分の山札の上から1枚目を裏向きのまま自分のシールドに加え、相手のシールドを1枚見てから元の場所に戻す/, '山札の上から1枚をシールドへ。相手のシールドを1枚見る', async () => {
      send({ t: 'deckTop', to: 'shield', n: 1 }); await sleep(80);
      const opp = oppOf(), sh = bt.state.players[opp].shield;
      if (!sh.length) return;
      const ks = await askPick('見る相手のシールドを1枚選んでください', sh.map((x, i) => ({ k: x.k, id: x.id, uid: opp, zone: 'shield', label: `シールド${i + 1}` })), 1, 1);
      if (ks && ks.length) { const x = sh.find((y) => y.k === ks[0]); await askChoice(`相手のシールド：「${card(x.id).name}」`, [['ok', '元の場所に戻す', true]]); } }],
    [/^このクリーチャーがバトルゾーンに出た時、自分の山札の上から1枚目をマナゾーンに置き、その後さらにもう1枚を裏向きのまま、新しいシールドとしてシールドゾーンに置く/, '山札の上から1枚をマナゾーン、もう1枚をシールドへ', async () => {
      send({ t: 'deckTop', to: 'mana', n: 1 }); await sleep(80); send({ t: 'deckTop', to: 'shield', n: 1 }); }],
    [/^このクリーチャーが出た時、闇ではないクリーチャーをすべて破壊する。その後、各プレイヤーは闇ではないカードをすべて、自身のマナゾーンから墓地に置く/, '闇ではないクリーチャーをすべて破壊。その後、各プレイヤーは闇ではないマナをすべて墓地へ', async () => {
      for (const c of allCreatures().filter((x) => !card(x.id).civ.includes('闇'))) { mv(c.k, 'grave', { as: 'destroy' }); await sleep(60); }
      for (const u of bt.state.order) for (const m of bt.state.players[u].mana.filter((x) => !card(x.id).civ.includes('闇'))) { mv(m.k, 'grave'); await sleep(40); } }],
    // ---- 攻撃する時 ----
    [/^このクリーチャーが攻撃するとき、自分のマナゾーンからクリーチャーを2体選び、自分の手札に戻す/, 'マナゾーンからクリーチャーを2体手札に戻す', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].mana.filter((x) => R.isCreature(card(x.id))).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
      if (!cs.length) { toast('マナゾーンにクリーチャーがありません'); return; }
      const ks = cs.length <= 2 ? cs.map((c) => c.k) : await askPick('手札に戻すマナゾーンのクリーチャーを2体選んでください', cs, 2, 2); if (!ks) return false;
      for (const k of ks) { mv(k, 'hand'); await sleep(50); } }],
    [/^このクリーチャーが攻撃した時またはバトルゾーンを離れた時、自分の山札の上から1枚目を裏向きのまま、新しいシールドとして自分のシールドゾーンに加える/, '山札の上から1枚をシールドへ', () => { send({ t: 'deckTop', to: 'shield', n: 1 }); }],
    // エンペラー・マロル：ブロックされた時、バトルは行われない（battleKills）。戻すのはブロックしたクリーチャーだけ
    [/^このクリーチャーがブロックされたとき、バトルは行われない。ブロックしたクリーチャーを持ち主の手札に戻す/, 'ブロックしたクリーチャーを持ち主の手札に戻す（バトルは行われない）', () => {
      const pd = bt.state.pending, f = pd && pd.blocker && DMBattle.find(bt.state, pd.blocker);
      if (!f || f.zone !== 'battle') { toast('ブロックしたクリーチャーがバトルゾーンにいません'); return; }
      mv(pd.blocker, 'hand'); }],
    // ダイヤモンド・カッター：ルールを変える効果なので、唱えた後に出たクリーチャーにも効く（dmwiki）。クリーチャーごとの一時効果ではなくプレイヤーにかける
    [/^このターン、相手プレイヤーを攻撃することができない効果をすべて無視する/, 'このターン、自分のクリーチャーは相手プレイヤーを攻撃できない効果（召喚酔いも）をすべて無視する', (src) => { send({ t: 'playerFx', kind: 'anyPlayer', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    [/^このクリーチャーが攻撃する時、そのターン中、誰も[「｢]S・トリガー[」｣]を使えない/, 'このターン、誰もS・トリガーを使えない', (src) => { send({ t: 'playerFx', kind: 'noSTrigger', target: bt.net.uid, until: bt.state.turn, ...srcOf(src) }); }],
    [/^このクリーチャーが攻撃する時、カードを1枚、自分のマナゾーンまたはシールドゾーンから自分の手札に戻してもよい/, 'マナゾーンかシールドから1枚を手札に戻す（戻さなくてもよい）', async () => {
      const me = bt.net.uid, pl = bt.state.players[me];
      const cs = [...pl.mana.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' })), ...pl.shield.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'shield', label: 'シールド' }))];
      const ks = cs.length ? await askPick('手札に戻すカードを選んでください（戻さなくてもよい）', cs, 0, 1) : []; if (!ks) return false;
      for (const k of ks) mv(k, 'hand'); }],
    [/^このクリーチャーが攻撃する時、種族にドラゴンとあるクリーチャーを1体、自分の手札から捨ててもよい。そうした場合、そのクリーチャーとパワーが同じかそれ以下の相手のクリーチャーを1体、破壊する/, '手札のドラゴンを捨ててもよい。そうしたら、そのパワー以下の相手のクリーチャーを1体破壊', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].hand.filter((x) => R.isCreature(card(x.id)) && isDragon(x)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) { toast('手札にドラゴンがありません'); return; }
      const ks = await askPick('捨てるドラゴンを選んでください（捨てなくてもよい）', cs, 0, 1); if (!ks) return false; if (!ks.length) return;
      const pw = parseInt(card(DMBattle.find(bt.state, ks[0]).card.id).power || '0', 10) || 0;
      mv(ks[0], 'grave'); await sleep(80);
      const kk = await pickCreatures(`破壊する、パワー${pw}以下の相手のクリーチャーを選んでください`, (c, u) => u !== me && R.power(bt.state, c) <= pw, 1, 1);
      if (kk) for (const k of kk) mv(k, 'grave', { as: 'destroy' }); }],
    [/^(?:AC\s*[−\-ー―－]\s*)?このクリーチャーが攻撃する時、自分の山札を見る。その中から「S・トリガー」付き呪文を1枚選び、山札をシャッフルした後、その呪文をコストを支払わずに唱えてもよい/, '山札からS・トリガー付きの呪文を1枚選び、シャッフルした後に唱えてもよい', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].deck.filter((x) => card(x.id).type === '呪文' && card(x.id).text.some((t) => /^S・トリガー/.test(t))).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      const ks = cs.length ? await askPick('唱えるS・トリガー付きの呪文を選んでください（唱えなくてもよい）', cs, 0, 1) : []; if (!ks) return false;
      if (ks.length) { mv(ks[0], 'reveal'); await sleep(80); }
      send({ t: 'shuffle' }); await sleep(80);
      if (ks.length) mv(ks[0], 'grave', { as: 'cast' }); }],
    [/^これをクロスしたクリーチャーが攻撃する時、自分の山札の上から4枚を見てもよい。そうした場合、その中から1枚を自分の手札に加え、他の3枚を好きな順番で自分の山札の一番下に戻す/, '山札の上から4枚を見て1枚を手札へ、残りを山札の下へ（見なくてもよい）', async () => {
      const me = bt.net.uid, top = bt.state.players[me].deck.slice(0, 4);
      if (!top.length || !(await askConfirm('山札の上から4枚を見ますか？', '見る', '見ない'))) return;
      const cs = top.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      const ks = await askPick('手札に加えるカードを1枚選んでください（残りは選んだ順に山札の下へ）', cs, 1, 1); if (!ks) return false;
      mv(ks[0], 'hand'); await sleep(60);
      for (const x of top.filter((y) => y.k !== ks[0])) { mv(x.k, 'deck', { pos: 'bottom' }); await sleep(50); } }],
    // ---- バトルに勝った時 ----
    // 無限掌：選んだクリーチャーに「このターン、バトルに勝った時アンタップ」の一時効果を付ける（アンタップは盤面がバトルの後に行う）
    [/^バトルゾーンにある自分のクリーチャーを1体選ぶ。このターン、そのクリーチャーがバトルに勝った時、アンタップする/, '自分のクリーチャーを1体選び、このターン、バトルに勝った時アンタップするようにする', async (src) => {
      const me = bt.net.uid, ks = await pickCreatures('このターン、バトルに勝った時にアンタップするクリーチャーを選んでください', (c, u) => u === me, 1, 1);
      if (!ks) return false;
      if (!ks.length) return;
      send({ t: 'buff', k: ks[0], winUntap: '無限掌', ...srcOf(src) }); }],
    [/^このクリーチャーがバトルに勝った時、このクリーチャーをアンタップしてもよい/, 'バトルに勝ったので、アンタップしてもよい', async (src) => {
      const f = DMBattle.find(bt.state, src.k); if (!f || f.zone !== 'battle') { toast('バトルゾーンにいないので、アンタップできません'); return; } // スレイヤーで破壊されたなど
      if (await askConfirm('バトルに勝ちました。このクリーチャーをアンタップしますか？', 'アンタップする', 'しない')) send({ t: 'tap', k: src.k, v: false }); }],
    [/^このクリーチャーがバトルに勝った時、相手のマナゾーンからカードを1枚選び、持ち主の墓地に置く/, 'バトルに勝ったので、相手のマナを1枚墓地へ', async () => {
      const opp = oppOf(), cs = bt.state.players[opp].mana.map((x) => ({ k: x.k, id: x.id, uid: opp, zone: 'mana', label: '相手のマナ' }));
      if (!cs.length) return; const ks = await askPick('墓地に置く相手のマナを選んでください', cs, 1, 1); if (!ks) return false; mv(ks[0], 'grave'); }],
    [/^これをクロスしたクリーチャーがバトルに勝った時、そのクリーチャーを破壊する/, 'バトルに勝ったので、クロスしたクリーチャーを破壊', (src, c) => { if (c.winner) mv(c.winner, 'grave', { as: 'destroy' }); }],
    [/^このクリーチャーがブロックしてバトルに勝った時、そのバトルで破壊されたクリーチャーと同じ種族のクリーチャーをすべて破壊する/, 'ブロックしてバトルに勝ったので、破壊したクリーチャーと同じ種族のクリーチャーをすべて破壊', async (src, c) => {
      const races = c.lostId ? card(c.lostId).races : [];
      for (const x of allCreatures().filter((y) => R.races(bt.state, y).some((r) => races.includes(r)))) { mv(x.k, 'grave', { as: 'destroy' }); await sleep(60); } }],
    // ---- バトルゾーンを離れた時 ----
    [/^このクリーチャーがバトルゾーンを離れた時、クリーチャーをすべて破壊する/, 'バトルゾーンを離れたので、クリーチャーをすべて破壊', async () => {
      for (const x of allCreatures()) { mv(x.k, 'grave', { as: 'destroy' }); await sleep(60); } }],
    [/^このクリーチャーが離れた時、相手は自身の手札をすべて捨てる/, '離れたので、相手は手札をすべて捨てる', () => { if (bt.state.players[oppOf()].hand.length) send({ t: 'discardAll', target: oppOf() }); }],
    [/^このクリーチャーがバトルゾーンを離れた時、進化クリーチャーではない火のクリーチャーをすべて自分の墓地から自分の手札に戻す/, '離れたので、墓地の進化ではない火のクリーチャーをすべて手札へ', async () => {
      for (const x of bt.state.players[bt.net.uid].grave.filter((y) => { const i = card(y.id); return R.isCreature(i) && !i.type.includes('進化') && i.civ.includes('火'); })) { mv(x.k, 'hand'); await sleep(50); } }],
    // ---- ブロックされなかった時 ----
    [/^(?:TR\s*[−\-ー―－]\s*)?このクリーチャーが相手プレイヤーを攻撃してブロックされなかったとき、バトルゾーンにある、日向草以外の自分のクリーチャーをすべてアンタップする/, '日向草以外の自分のクリーチャーをすべてアンタップ', async (src) => {
      for (const x of myCreatures().filter((y) => y.k !== src.k && y.tapped)) { send({ t: 'tap', k: x.k, v: false }); await sleep(40); } }],
    // ---- 手順の多い呪文 ----
    [/^クリーチャーを1体選び、破壊する。そうした場合、そのクリーチャーの持ち主は、自身の山札の上から進化ではないクリーチャーが出るまで/, 'クリーチャーを1体破壊。その持ち主は山札の上から進化ではないクリーチャーが出るまでめくり、出す（残りは墓地）', async () => {
      const ks = await pickCreatures('破壊するクリーチャーを選んでください', () => true, 1, 1); if (!ks) return false; if (!ks.length) return;
      const owner = DMBattle.find(bt.state, ks[0]).p;
      mv(ks[0], 'grave', { as: 'destroy' }); await sleep(250);
      const f = DMBattle.find(bt.state, ks[0]);
      if (f && f.zone === 'battle') { toast('破壊されなかったので、山札はめくりません'); return; }
      send({ t: 'revealUntilCreature', target: owner }); }],
    [/^バトルゾーンにあるクリーチャーを1体選び、持ち主のマナゾーンに置いてもよい。そうした場合、そのマナゾーンにあるカードの枚数とコストが同じかそれ以下の、進化クリーチャーではないクリーチャーを1体、そのマナゾーンから選ぶ/, 'クリーチャーを1体持ち主のマナへ（しなくてもよい）。そのマナから、枚数以下のコストの進化ではないクリーチャーを1体出す', async () => {
      const ks = await pickCreatures('持ち主のマナゾーンに置くクリーチャーを選んでください（置かなくてもよい）', () => true, 0, 1); if (!ks) return false; if (!ks.length) return;
      const owner = DMBattle.find(bt.state, ks[0]).p;
      mv(ks[0], 'mana'); await sleep(250);
      const mana = bt.state.players[owner].mana, n = mana.length;
      const cs = mana.filter((x) => { const i = card(x.id); return R.isCreature(i) && !i.type.includes('進化') && i.cost <= n; }).map((x) => ({ k: x.k, id: x.id, uid: owner, zone: 'mana', label: owner === bt.net.uid ? '自分のマナ' : '相手のマナ' }));
      if (!cs.length) { toast(`マナ（${n}枚）に出せるクリーチャーがありません`); return; }
      const pick = await askPick(`バトルゾーンに出すクリーチャーを選んでください（コスト${n}以下・進化ではない）`, cs, 1, 1);
      if (pick && pick.length) mv(pick[0], 'battle'); }],
    [/^数字をひとつ選ぶ。自分の手札を相手に見せ、その中から選んだ数字と同じコストのカードをすべて捨てる。その後、相手は自分自身の手札を見せ、その中から選んだ数字と同じコストのカードをすべて捨てる/, '数字を選び、自分 → 相手の順に手札を見せて、同じコストのカードをすべて捨てる', async () => {
      // 文の順に1人ずつ：①数字を選ぶ ②自分の手札を相手に見せる ③同じコストのカードをすべて捨てる ④相手は手札を見せる ⑤同じコストのカードをすべて捨てる
      // 見せた手札は、相手の画面にも出す（showReveal）
      const n = await askNumber('数字（コスト）をひとつ選んでください', 3, 20, ''); if (!n) return false;
      const me = bt.net.uid, opp = oppOf();
      const list = (pl) => (pl.hand.length ? pl.hand.map((x, i) => `${i + 1}. 「${card(x.id).name}」`).join('\n') : 'なし');
      const hitOf = (pl) => pl.hand.filter((x) => card(x.id).cost === n);
      const outLine = (hit) => (hit.length ? `コスト${n}のカード：${hit.map((x) => `「${card(x.id).name}」`).join('')}をすべて捨てる` : `コスト${n}のカードはないので、捨てるカードはありません`);
      const mine = bt.state.players[me], mh = hitOf(mine);
      await askChoice(`数字「${n}」\n\n自分の手札を相手に見せます（相手の画面にも出ます）\n自分の手札（${mine.hand.length}枚）：\n${list(mine)}\n\n${outLine(mh)}`, [['ok', mh.length ? `捨てる（${mh.length}枚）` : '次へ', true]]);
      send({ t: 'roulette', n, only: me }); await sleep(300);
      const theirs = bt.state.players[opp], oh = hitOf(theirs);
      await askChoice(`数字「${n}」\n\n相手が手札を見せました\n相手の手札（${theirs.hand.length}枚）：\n${list(theirs)}\n\n${outLine(oh).replace('をすべて捨てる', 'を相手がすべて捨てる').replace('捨てるカードはありません', '相手が捨てるカードはありません')}`, [['ok', oh.length ? `捨てさせる（${oh.length}枚）` : '閉じる', true]]);
      send({ t: 'roulette', n, only: opp }); }],
    [/^各プレイヤーは自分自身の手札を数え、それぞれの山札に戻してシャッフルし、戻した手札と同じ枚数のカードを引く/, '各プレイヤーは手札を山札に戻してシャッフルし、同じ枚数を引く', () => { send({ t: 'handCycle' }); }],
    [/^相手の山札を見る。その中から3枚選び、持ち主の墓地に置いてもよい。その後、相手は自分自身の山札をシャッフルする/, '相手の山札を見て3枚まで墓地へ（置かなくてもよい）。その後、相手がシャッフル', (src) => oppDeckToGrave(src, 3)],
    [/^相手の山札を見る。その中から2枚まで選び、墓地に置かせる。その後、相手は自分自身の山札をシャッフルする/, '相手の山札を見て2枚まで墓地へ。その後、相手がシャッフル', (src) => oppDeckToGrave(src, 2)],
    [/^自分または相手の山札を見る。その中からカードを1枚選び、持ち主の墓地に置いてもよい。その後、そのカードの持ち主は山札をシャッフルする/, '自分か相手の山札を見て1枚を墓地へ（置かなくてもよい）。その後、持ち主がシャッフル', async (src) => {
      const who = await askOption('どちらの山札を見ますか？', [['相手', oppOf()], ['自分', bt.net.uid]]); if (!who) return false;
      if (who !== bt.net.uid) return oppDeckToGrave(src, 1);
      const me = bt.net.uid, cs = bt.state.players[me].deck.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      const ks = cs.length ? await askPick('墓地に置くカードを選んでください（置かなくてもよい）', cs, 0, 1) : []; if (!ks) return false;
      for (const k of ks) mv(k, 'grave'); await sleep(60); send({ t: 'shuffle' }); }],
    [/^パワー5000以下の相手のクリーチャーを1体破壊する。相手がそのクリーチャーを墓地に置いた時、自分の山札を見る。その中から、墓地に置かれた相手のクリーチャーとコストが同じクリーチャーを1体選び、バトルゾーンに出してもよい。その後、山札をシャッフルする/, '相手のパワー5000以下を1体破壊。墓地に置かれたら、同じコストのクリーチャーを山札から出してもよい（その後シャッフル）', async () => {
      const me = bt.net.uid;
      const ks = await pickCreatures('破壊する相手のパワー5000以下のクリーチャーを選んでください', (c, u) => u !== me && R.power(bt.state, c) <= 5000, 1, 1); if (!ks) return false; if (!ks.length) return;
      const cost = card(DMBattle.find(bt.state, ks[0]).card.id).cost;
      mv(ks[0], 'grave', { as: 'destroy' }); await sleep(250);
      const f = DMBattle.find(bt.state, ks[0]);
      if (!f || f.zone !== 'grave') { toast('墓地に置かれなかったので、山札は見ません'); return; }
      const cs = bt.state.players[me].deck.filter((x) => R.isCreature(card(x.id)) && card(x.id).cost === cost && canPutBattle(x.id)).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      const pick = cs.length ? await askPick(`山札から出すコスト${cost}のクリーチャーを選んでください（出さなくてもよい。進化は進化元がある時だけ）`, cs, 0, 1) : [];
      if (pick && pick.length) { await putBattle(pick[0]); await sleep(80); }
      send({ t: 'shuffle' }); }],
    [/^このクリーチャーをバトルゾーンに出した時、自分の山札の上から5枚まで見て、好きな順序で山札に戻す/, '山札の上から5枚まで見て、好きな順に戻す', async () => {
      const me = bt.state.players[bt.net.uid], max = Math.min(5, me.deck.length);
      if (!max) return;
      const n = await askOption('山札の上から何枚見ますか？', [...Array.from({ length: max }, (_, i) => [`${max - i}枚`, max - i]), ['見ない', 0]]);
      if (!n) return n === 0 ? undefined : false;
      send({ t: 'look', n }); bt.modal = { kind: 'deckTop', topOnly: true, ks: me.deck.slice(0, n).map((c) => c.k) }; render(); }],
    // ---- 相手が選ぶ ----
    [/^このクリーチャーをバトルゾーンに出した時、相手は自分自身の手札からクリーチャーを1体選び、バトルゾーンに置いてもよい/, '相手は手札からクリーチャーを1体出してもよい（相手が選ぶ）', (src) => {
      send({ t: 'ask', to: oppOf(), kind: 'putFromHand', n: 1, f: { upTo: true }, text: '手札からクリーチャーを1体選び、バトルゾーンに出してもよい', ...srcOf(src) }); }],
    [/^このクリーチャーがバトルゾーンに出たとき、相手は自分自身の手札からクリーチャーを2体まで選び、バトルゾーンに出してもよい/, '相手は手札からクリーチャーを2体まで出してもよい（相手が選ぶ）', (src) => {
      send({ t: 'ask', to: oppOf(), kind: 'putFromHand', n: 2, f: { upTo: true }, text: '手札からクリーチャーを2体まで選び、バトルゾーンに出してもよい', ...srcOf(src) }); }],
    [/^このクリーチャーをバトルゾーンに出した時、相手はバトルゾーンにある自分自身のクリーチャーを1体選び、持ち主の手札に戻してもよい。そうした場合、このクリーチャーを自分の手札に戻す/, '相手は自分のクリーチャーを1体手札に戻してもよい。戻したら、このクリーチャーも手札へ', (src) => {
      send({ t: 'ask', to: oppOf(), kind: 'bounce', n: 1, f: { upTo: true, then: 'bounceSrc', srcK: src.k }, text: '自分のクリーチャーを1体選び、手札に戻してもよい（戻すと相手のクリーチャーも手札に戻る）', ...srcOf(src) }); }],
    [/^バトルゾーンにある相手の光のクリーチャー1体につき、相手は自分自身の手札から1枚選んで持ち主の墓地に置く/, '相手の光のクリーチャー1体につき、相手は手札を1枚選んで捨てる（相手が選ぶ）', (src) => {
      const opp = oppOf(), n = bt.state.players[opp].battle.filter((c) => R.isCreature(card(c.id)) && card(c.id).civ.includes('光')).length;
      if (!n) { toast('相手の光のクリーチャーがいません'); return; }
      send({ t: 'ask', to: opp, kind: 'discard', n: Math.min(9, n), f: {}, text: `手札を${n}枚選んで捨てる（手札がそれ以下ならすべて）`, ...srcOf(src) }); }],
    [/^このクリーチャーが出た時、自分のマナゾーンにあるカードを3枚選び、残りを墓地に置く。その後、相手は自身のマナゾーンにあるカードを3枚選び、残りを墓地に置く/, '自分のマナを3枚残して残りを墓地へ。その後、相手も同じ（相手が選ぶ）', async (src) => {
      const me = bt.net.uid, mana = bt.state.players[me].mana.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' }));
      if (mana.length > 3) {
        const keep = await askPick('残す自分のマナを3枚選んでください（残りは墓地へ）', mana, 3, 3); if (!keep) return false;
        for (const c of mana.filter((y) => !keep.includes(y.k))) { mv(c.k, 'grave'); await sleep(40); }
      }
      send({ t: 'ask', to: oppOf(), kind: 'keepMana', n: 3, f: {}, text: 'マナゾーンのカードを3枚選び、残りを墓地に置く', ...srcOf(src) }); }],
    [/^(?:AC\s*[−\-ー―－]\s*)?このクリーチャーが相手プレイヤーを攻撃してブロックされなかった時、相手の山札を見る。その中から1枚選び、持ち主の墓地に置いてもよい。その後、相手は山札をシャッフルする/, '相手の山札を見て1枚を墓地へ（置かなくてもよい）。その後、相手は山札をシャッフル', async (src) => {
      const opp = oppOf(), cs = bt.state.players[opp].deck.map((x) => ({ k: x.k, id: x.id, uid: opp, zone: 'deck', label: '相手の山札', open: true }));
      const ks = cs.length ? await askPick('墓地に置く相手の山札のカードを選んでください（置かなくてもよい）', cs, 0, 1) : []; if (!ks) return false;
      send({ t: 'chat', text: '相手の山札を見た' });
      for (const k of ks) send({ t: 'discard', k });
      await sleep(60); send({ t: 'ask', to: opp, kind: 'shuffle', n: 1, f: {}, text: '山札をシャッフルする', ...srcOf(src) }); }],
    [/^このクリーチャーをバトルゾーンに出した時、プレイヤーをひとり選ぶ。そのプレイヤーは自分自身のシールドの枚数を数え、それを山札に入れてシャッフルし、その後、山札の上から同じ枚数のカードを裏向きのまま自分自身のシールドゾーンに置く/, 'プレイヤーをひとり選び、そのシールドを山札に入れてシャッフルし、同じ枚数を置き直す', async (src) => {
      const who = await askOption('どちらのプレイヤーのシールドを置き直しますか？', [['相手', oppOf()], ['自分', bt.net.uid]]); if (!who) return false;
      if (who === bt.net.uid) send({ t: 'reshield' });
      else send({ t: 'ask', to: who, kind: 'reshield', n: 1, f: {}, text: 'シールドを山札に入れてシャッフルし、同じ枚数をシールドに置き直す', ...srcOf(src) }); }],
    // ---- 出来事に反応する能力（ctx：出来事の中身） ----
    [/^（相手の「崩壊の影デス・タギア」）呪文を唱えたので、手札を1枚捨て、マナを1枚墓地に置く/, '（相手のデス・タギア）手札を1枚捨て、マナを1枚墓地へ', async () => {
      const me = bt.net.uid, pl = bt.state.players[me];
      if (pl.hand.length) { const ks = await askPick('相手の「崩壊の影デス・タギア」：捨てる手札を1枚選んでください', pl.hand.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' })), 1, 1); if (!ks) return false; mv(ks[0], 'grave'); await sleep(80); }
      const mana = bt.state.players[me].mana;
      if (mana.length) { const ks = await askPick('相手の「崩壊の影デス・タギア」：墓地に置くマナを1枚選んでください', mana.map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'mana', label: 'マナ' })), 1, 1); if (ks) mv(ks[0], 'grave'); } }],
    [/^相手のターン中、自分の手札を捨てた時、捨てた枚数と同じ数のカードを引く/, (c) => `手札を${c.n || 1}枚捨てたので、${c.n || 1}枚引く`, (src, c) => { send({ t: 'draw', n: c.n || 1 }); }],
    [/^相手が自分自身の手札を捨てた時、その捨てられたカードと同じ枚数のカードを引いてもよい/, (c) => `相手が手札を${c.n || 1}枚捨てたので、${c.n || 1}枚引いてもよい`, async (src, c) => {
      if (await askConfirm(`相手が手札を${c.n || 1}枚捨てました。カードを${c.n || 1}枚引きますか？`, '引く', '引かない')) send({ t: 'draw', n: c.n || 1 }); }],
    [/^ターンのはじめにカードを引く時以外に、相手がカードを引いた時、同じ枚数のカードを引く/, (c) => `相手がカードを${c.n || 1}枚引いたので、${c.n || 1}枚引く`, (src, c) => { send({ t: 'draw', n: c.n || 1, src: 'echo' }); }],
    [/^相手が光または水の呪文を唱えた時、相手の光または水の、パワー5000以下のクリーチャーを1体破壊する/, '相手の光か水の、パワー5000以下のクリーチャーを1体破壊', async () => {
      const ks = await pickCreatures('破壊する相手の光か水の、パワー5000以下のクリーチャーを選んでください', (x, u) => u !== bt.net.uid && card(x.id).civ.some((v) => v === '光' || v === '水') && R.power(bt.state, x) <= 5000, 1, 1);
      if (!ks) return false; for (const k of ks) mv(k, 'grave', { as: 'destroy' }); }],
    [/^相手が火または自然の呪文を唱えた時、相手のマナゾーンからカードを2枚まで選び、持ち主の手札に戻す/, '相手のマナゾーンからカードを2枚まで手札に戻す', async () => {
      const opp = oppOf(), cs = bt.state.players[opp].mana.map((x) => ({ k: x.k, id: x.id, uid: opp, zone: 'mana', label: '相手のマナ' }));
      if (!cs.length) { toast('相手のマナがありません'); return; }
      const ks = await askPick('手札に戻す相手のマナを選んでください（2枚まで）', cs, 0, 2); if (!ks) return false;
      for (const k of ks) { mv(k, 'hand'); await sleep(50); } }],
    [/^相手が「S・トリガー」を使った時、自分の山札の上から1枚目を裏向きのまま自分のシールドに加えてもよい/, '相手がS・トリガーを使ったので、山札の上から1枚をシールドに加えてもよい', async () => {
      if (await askConfirm('相手がS・トリガーを使いました。山札の上から1枚をシールドに加えますか？', '加える', '加えない')) send({ t: 'deckTop', to: 'shield', n: 1 }); }],
    [/^相手が自分自身のシールドの「S・トリガー」を使った時、自分の山札を見る。その中からクリーチャーを1体選び、相手に見せてから自分の手札に加えてもよい。その後、山札をシャッフルする/, '相手がS・トリガーを使ったので、山札からクリーチャーを1体手札に加えてもよい（その後シャッフル）', async () => {
      const me = bt.net.uid, cs = bt.state.players[me].deck.filter((x) => R.isCreature(card(x.id))).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'deck', label: '山札', open: true }));
      const ks = cs.length ? await askPick('手札に加えるクリーチャーを選んでください（加えなくてもよい）', cs, 0, 1) : [];
      if (!ks) return false;
      for (const k of ks) { send({ t: 'chat', text: `山札から「${card(DMBattle.find(bt.state, k).card.id).name}」を見せて手札に加えた` }); mv(k, 'hand'); }
      await sleep(80); send({ t: 'shuffle' }); }],
    [/^自分のクロスギアをジェネレートした時、カードを1枚引いてもよい/, 'クロスギアをジェネレートしたので、1枚引いてもよい', async () => {
      if (await askConfirm('クロスギアをジェネレートしました。カードを1枚引きますか？', '引く', '引かない')) send({ t: 'draw', n: 1 }); }],
    [/^このクリーチャーがブロックする時、カードを1枚引いてもよい/, 'ブロックしたので、1枚引いてもよい', async () => {
      if (await askConfirm('ブロックしました。カードを1枚引きますか？', '引く', '引かない')) send({ t: 'draw', n: 1 }); }],
    // 唱える条件（満たしていなければ、唱える時に止める）
    [/^相手のシールドが自分のより多ければ、この呪文を唱えることができる/, '（唱える条件：相手のシールドが自分より多い）', () => {}],
  ];
  /** 手札・マナ・墓地から選ぶ（who：'mine'｜'opp'）。選んだ k の配列、やめたら null */
  async function pickZone(zone, who, msg, min, max, pred = () => true) {
    const s = bt.state, u = who === 'opp' ? oppOf() : bt.net.uid;
    const cs = s.players[u][zone].filter(pred).map((c) => ({ k: c.k, id: c.id, uid: u, zone, label: who === 'opp' ? '相手' : '自分' }));
    if (!cs.length) { toast('対象になるカードがありません'); return []; }
    return askPick(msg, cs, Math.min(min, cs.length), Math.min(max, cs.length));
  }
  /** 相手のクリーチャーを max 体まで選ぶ（相手の効果で選べないものは除く） */
  const pickOppCreatures = (msg, max, forTap) => { const s = bt.state, me = bt.net.uid; return pickCreatures(msg, (c, u) => u !== me && !R.untargetable(s, c, me, forTap), 0, max); };
  const countMine = (pred) => myCreatures().filter(pred).length;
  /** 「n枚まで引いてもよい」：引く枚数（0 も選べる）。やめたら null */
  /**
   * 「〜1体につき1枚、カードを引いてもよい」「N枚まで引く」：1枚ずつ、引くかどうかを選ぶ（引いたカードを見てから次を決められる）。
   * 引いた枚数を返す（最初の確認を閉じた時は null）
   */
  async function drawEach(n, what) {
    let got = 0;
    for (let i = 0; i < n; i++) {
      const v = await askOption(`カードを1枚引きますか？（${what ? what + 'の数で' : ''}${n}枚まで・${got}枚引いた）`, [['1枚引く', 1], [got ? 'ここでやめる' : '引かない', 0]]);
      if (v === null) return got ? got : null;
      if (!v) break;
      send({ t: 'draw', n: 1 }); got++; await sleep(200);
    }
    return got;
  }
  /** 選んだ順に山札の一番下へ置く（山札・公開ゾーンのカード） */
  /** 進化クリーチャーと進化元を山札の上に置く順番を、持ち主が選ぶ（toBottomInOrder と同じ「順に選ぶ」画面）。一番上から順のキー */
  async function deckTopOrder(c, who) {
    const me = bt.net.uid, cs = [c, ...c.under].map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'battle', label: x === c ? '進化クリーチャー' : '進化元' }));
    return (await askPick(`${who ? who + '：' : ''}山札の上に置く順に選んでください（先に選んだものが一番上）`, cs, cs.length, cs.length)) || cs.map((x) => x.k);
  }
  async function toBottomInOrder(cs) {
    if (!cs.length) return;
    const ks = cs.length === 1 ? [cs[0].k] : (await askPick('山札の下に置く順に選んでください（先に選んだものが上）', cs, cs.length, cs.length)) || cs.map((c) => c.k);
    if (cs[0].zone === 'deck') { send({ t: 'arrange', ks, pos: 'bottom' }); return; }
    for (const k of ks) { mv(k, 'deck', { pos: 'bottom' }); await sleep(60); }
  }
  const specialOf = (text) => SPECIALS.find(([re]) => re.test(text));
  function specialPlan(text, src, ctx) {
    const sp = specialOf(text);
    if (!sp) return null;
    // 巡霊者メスタポ（誰も山札を見ることはできない）：山札を見る専用の処理も止める（山札を見る部分は何もしない。シャッフルはする）
    const lock = DECK_LOOK.test(text) && lookLock();
    if (lock) return { desc: `${lock}（山札を見る効果は何もしない。シャッフルはする）`, auto: true, run: async () => { toast(lock); await lockedShuffle(text, src); return true; } };
    return { desc: typeof sp[1] === 'function' ? sp[1](ctx || {}, text) : sp[1], auto: true, run: async () => (await sp[2](src, ctx || {}, text)) !== false };
  }
  /** 山札を見る文（巡霊者メスタポで止める）。山札を表向きにするのも「見る」に入る。シールドを見るは含まない */
  const DECK_LOOK = /山札を見る|山札の上から[0-9]+枚(?:まで)?(?:を)?見|山札の上から[0-9]+枚目を見|山札の上から[0-9]+枚(?:目)?を(?:すべてのプレイヤーに見せ|表向き)/;
  /** 巡霊者メスタポ：山札を見られないなら、その理由 */
  const lookLock = () => R.playLock(bt.state, { type: '', civ: [], text: [] }, bt.net.uid, 'look');
  /** メスタポで山札を見る部分が止まった時も、「シャッフルする」は行う（シャッフルは見る効果ではない）。だれがシャッフルするかは文のとおり */
  async function lockedShuffle(text, src) {
    if (/相手は自分自身の山札をシャッフル/.test(text)) { send({ t: 'ask', to: oppOf(), kind: 'shuffle', n: 1, f: {}, text: '山札をシャッフルする', ...(src ? srcOf(src) : {}) }); return; } // ヘル・スラッシュ
    if (/そのカードの持ち主は山札をシャッフル/.test(text)) return; // 選んだカードがないので、シャッフルする人もいない
    if (/山札をシャッフルする/.test(text)) send({ t: 'shuffle' });
  }
  const oppOf = () => bt.state.order.find((u) => u !== bt.net.uid);
  /** シールドをすべて見る（自分だけに見える。元の場所に戻す） */
  async function showShields(uid) {
    const sh = bt.state.players[uid].shield;
    if (!sh.length) { toast('シールドがありません'); return; }
    send({ t: 'chat', text: `${uid === bt.net.uid ? '自分' : '相手'}のシールドを見た` });
    await askChoice(`${uid === bt.net.uid ? '自分' : '相手'}のシールド：\n${sh.map((x, i) => `${i + 1}. 「${card(x.id).name}」`).join('\n')}`, [['ok', '元に戻す', true]]);
  }
  /** 相手の手札を見る効果：手札すべてを文で並べ（カード名にマウスを乗せると詳細）、その下で条件に合うカードを選ぶ。
   *  pred：選べるカード、min/max：枚数、what：何をするか（「捨てさせる」など）。選んだカードのキー、選べるものがなければ []、やめたら null */
  const handLines = (pl) => `相手の手札（${pl.hand.length}枚）：\n${pl.hand.length ? pl.hand.map((x, i) => `${i + 1}. 「${card(x.id).name}」`).join('\n') : 'なし'}`;
  async function peekHandPick({ pred = () => true, min = 1, max = 1, what, cond = '' }) {
    const opp = oppOf(), pl = bt.state.players[opp];
    send({ t: 'peekHand', target: opp });
    const cs = pl.hand.filter((x) => pred(card(x.id)));
    if (!cs.length) { await askChoice(`${handLines(pl)}\n\n${cond ? cond + 'が' : '選べるカードが'}ないので、${what}カードはありません`, [['ok', '閉じる', true]]); return []; }
    const n = Math.min(max, cs.length);
    return askPick(`${handLines(pl)}\n\n${what}カードを${n}枚${min ? '' : 'まで'}選んでください${cond ? `（${cond}）` : ''}${min ? '' : '（しなくてもよい）'}`,
      cs.map((x) => ({ k: x.k, id: x.id, uid: opp, zone: 'hand', label: '相手の手札', open: true })), Math.min(min, n), n);
  }
  /** 相手が手札を見せた（滅亡ルーレット）：見せた手札を自分の画面に出す。ほかの確認画面が出ていれば、閉じてから出す */
  function showReveal(a, ev) {
    const s = bt.state, who = s.players[ev.uid], mine = ev.uid === bt.net.uid;
    const names = (ids) => ids.map((id) => `「${card(id).name}」`).join('');
    const msg = mine
      ? `滅亡ルーレット（数字「${ev.n}」）\n\nあなたの手札を相手に見せ、コスト${ev.n}のカードを${ev.out.length ? `すべて捨てました：${names(ev.out)}` : '捨てませんでした（ありません）'}`
      : `滅亡ルーレット（数字「${ev.n}」）\n\n${who ? who.name : '相手'}が手札を見せました\n${who ? who.name : '相手'}の手札（${ev.ids.length}枚）：\n${ev.ids.length ? ev.ids.map((id, i) => `${i + 1}. 「${card(id).name}」`).join('\n') : 'なし'}\n\n${ev.out.length ? `コスト${ev.n}のカード：${names(ev.out)}をすべて捨てました` : `コスト${ev.n}のカードはないので、捨てませんでした`}`;
    const show = () => { if ($('#modal').classList.contains('on')) { setTimeout(show, 400); return; } askChoice0(msg, [['ok', '閉じる', true]]); };
    setTimeout(show, 300);
  }
  /** シールドを n 枚まで選んで見る（見るのは自分だけ。元の場所に戻す）。owners：選べるシールドの持ち主。
   *  attack：攻撃する時の効果。プレイヤーへの攻撃なら、見た後にブレイクするシールドを選び直せる。must：やめられない */
  /** メロッペ（どちらかのバトルゾーン）：「選ぶ」と書いてある効果で相手のシールドを選ぶ時は、そのシールドの持ち主が選ぶ（ブレイクは盤面の defenderPicks） */
  const meroppeOn = () => bt.state.order.some((u) => bt.state.players[u].battle.some((b) => (card(b.id).text || []).some((t) => /^自分のシールドを相手が選ぶ時、相手が選ぶかわりに自分が選ぶ|^相手のシールドを自分が選ぶ時、自分が選ぶかわりに相手自身が選ぶ/.test(t))));
  /** 相手に、相手自身のシールドを n 枚（min 枚以上）選んでもらう（メロッペ）。選んだシールドのキー。答えがなければ null */
  async function askOwnShields(n, min, text, src) {
    const me = bt.net.uid, opp = oppOf(), before = new Set((bt.state.asks || []).map((x) => x.id));
    if (!bt.state.players[opp].shield.length) return [];
    toast('メロッペの効果で、相手が自分のシールドを選びます');
    send({ t: 'ask', to: opp, kind: 'pickOwnShield', n, f: { upTo: min < n }, text: String(text).slice(0, 100), ...(src ? srcOf(src) : {}) });
    let x = null;
    for (let i = 0; i < 600 && !(x && x.done); i++) { await sleep(300); x = (bt.state.asks || []).find((y) => !before.has(y.id) && y.by === me && y.kind === 'pickOwnShield'); }
    if (!x || !x.done) { toast('相手がシールドを選ばなかったので、効果を終えます'); return null; }
    return (x.picks || []).filter((k) => bt.state.players[opp].shield.some((y) => y.k === k));
  }
  async function peekShields({ n, owners, attack = false, must = false, sel = false }) {
    const s = bt.state, me = bt.net.uid, opp = oppOf(), pd = s.pending;
    // メロッペ：「選んで見る」（予言者ウィン・予言者アドミス）で相手のシールドを見るなら、相手がそのシールドを選ぶ
    if (sel && meroppeOn() && owners.includes(opp) && s.players[opp].shield.length) {
      const whose = owners.length > 1 && s.players[me].shield.length ? await askOption('どちらのシールドを見ますか？', [['相手のシールド（相手が選ぶ）', 'opp'], ['自分のシールド', 'me']]) : 'opp';
      if (!whose) return;
      if (whose === 'opp') {
        const ks = await askOwnShields(Math.min(n, s.players[opp].shield.length), must ? 1 : 0, `${n}枚選んで見せる`);
        if (!ks || !ks.length) return;
        for (const k of ks) send({ t: 'peekShield', k });
        await askChoice(ks.map((k) => { const i = bt.state.players[opp].shield.findIndex((y) => y.k === k); return `相手のシールド${i + 1}：「${card(bt.state.players[opp].shield[i].id).name}」`; }).join('\n'), [['ok', '元の場所に戻す', true]]);
        return;
      }
      owners = [me];
    }
    const who = (u) => (u === me ? '自分' : '相手');
    const all = owners.flatMap((u) => s.players[u].shield.map((x, i) => ({ x, u, i })));
    if (!all.length) { toast('見られるシールドがありません'); return; }
    const sh = s.players[opp].shield;
    const cur = attack && pd && pd.stage === 'attackFx' && pd.target === 'player' ? (pd.breaks || []).filter((k) => sh.some((x) => x.k === k)) : [];
    const lab = ({ u, i }) => `${owners.length > 1 ? who(u) + 'の' : ''}シールド${i + 1}`;
    const items = all.map((y) => ({ k: y.x.k, id: y.x.id, uid: y.u, zone: 'shield', label: `${lab(y)}${cur.includes(y.x.k) ? '（ブレイクする予定）' : ''}` }));
    const N = Math.min(n, all.length);
    const msg = `見る${owners.length > 1 ? '' : who(owners[0]) + 'の'}シールドを${N > 1 ? N + '枚まで' : '1枚'}選んでください${must ? '' : '（見ない場合は「やめる」）'}`;
    let ks = await askPick(msg, items, must ? N : 1, N);
    while (must && (!ks || !ks.length)) ks = await askPick(msg, items, N, N);
    if (!ks || !ks.length) return;
    const seen = all.filter((y) => ks.includes(y.x.k));
    for (const y of seen) send({ t: 'peekShield', k: y.x.k });
    const list = seen.map((y) => `${who(y.u)}のシールド${y.i + 1}：「${card(y.x.id).name}」`).join('\n');
    if (!cur.length) { await askChoice(list, [['ok', '元の場所に戻す', true]]); return; }
    const plan = cur.map((y) => `シールド${sh.findIndex((z) => z.k === y) + 1}`).join('・');
    const v = await askOption(`${list}\n（元の場所に戻します）\n\nいまブレイクする予定のシールド：${plan}`, [['ブレイクするシールドを選び直す', 're'], [`このまま（${plan}をブレイク）`, 'keep']]);
    if (v !== 're') return;
    const pick = await askPick(`ブレイクするシールドを選んでください（${cur.length}枚）`, sh.map((y, i) => ({ k: y.k, id: y.id, uid: opp, zone: 'shield', label: `シールド${i + 1}${ks.includes(y.k) ? '（見たシールド）' : ''}` })), cur.length, cur.length);
    if (!pick || pick.length !== cur.length) return;
    bt.attackBreaks = { k: pd.k, breaks: pick };
  }
  const isDragon = (c) => R.races(bt.state, c).some((r) => r.includes('ドラゴン'));
  /** バトルゾーンのクリーチャーから選ぶ（pred(c, 持ち主)）。候補がなければ []、やめたら null */
  /** バトルゾーンのクリーチャーを選ぶ。相手の「選べない」クリーチャー（聖皇エール・ソニアスなど）は出さない。forTap：タップする効果（不屈のウレックスも出さない） */
  async function pickCreatures(msg, pred, min, max, forTap) {
    const s = bt.state, cs = s.order.flatMap((u) => s.players[u].battle.filter((c) => R.isCreature(card(c.id)) && pred(c, u) && !R.untargetable(s, c, bt.net.uid, !!forTap)).map((c) => ({ k: c.k, id: c.id, uid: u, zone: 'battle', label: u === bt.net.uid ? '自分' : '相手' })));
    if (!cs.length) { toast('対象になるクリーチャーがいません'); return []; }
    return askPick(msg, cs, Math.min(min, cs.length), Math.min(max, cs.length));
  }
  /** 相手のクロスギア（クロスされているものも、されていないものも） */
  // 聖騎士ウラヌス：相手は、このクリーチャーにクロスしてあるクロスギアを選べない
  const URANUS = /^相手がバトルゾーンにあるクロスギアを1枚選ぶ時、このクリーチャーにクロスしてあるクロスギアを選ぶことはできない/;
  const oppGears = () => { const s = bt.state, opp = s.order.find((u) => u !== bt.net.uid); return s.players[opp].battle.flatMap((b) => [...(card(b.id).type === 'クロスギア' ? [b] : []), ...(card(b.id).text.some((t) => URANUS.test(t)) ? [] : b.gears || [])]).map((g) => ({ k: g.k, id: g.id, uid: opp, zone: 'battle', label: 'クロスギア' })); };
  const srcOf = (src) => { const f = src && src.k && DMBattle.find(bt.state, src.k); return f ? { src: f.card.id } : {}; };
  const myCreatures = () => bt.state.players[bt.net.uid].battle.filter((c) => R.isCreature(card(c.id)));
  const allCreatures = () => bt.state.order.flatMap((u) => bt.state.players[u].battle.filter((c) => R.isCreature(card(c.id))));
  /** 同じ名前のものが2つ以上あるカード */
  const sameName = (list) => { const n = {}; for (const c of list) n[card(c.id).name] = (n[card(c.id).name] || 0) + 1; return list.filter((c) => n[card(c.id).name] >= 2); };
  /** 不屈のウレックス：相手はこのクリーチャーをタップできない */
  const noTapByOpp = (c) => (card(c.id).text || []).some((t) => /^相手はこのクリーチャーをタップできない/.test(t));
  async function tapAllWhere(pred) {
    const me = bt.net.uid;
    for (const c of allCreatures()) if (!c.tapped && pred(c) && !(DMBattle.find(bt.state, c.k).p !== me && noTapByOpp(c))) { send({ t: 'tap', k: c.k, v: true }); await sleep(40); }
  }

  /**
   * 選ぶ画面の見出し（pickAnd の label から）。「破壊」「タップ」は「〜する」、動詞で終わるものはそのまま、
   * 「手札を捨てる」は「捨てる手札を」、「マナゾーンに置く（手札から）」は「手札からマナゾーンに置く」にする
   */
  function pickTitle(label, zones, tg = {}) {
    const fm = label.match(/^(.+?)（(.+?)から）$/);
    let v = fm ? `${fm[2]}から${fm[1]}` : label, what = zones.length === 1 && zones[0] === 'battle' && !tg.gear ? 'クリーチャー' : 'カード';
    const om = v.match(/^(手札|シールド)を(.+)$/);
    if (om) { v = om[2]; what = om[1]; }
    if (!/[うくすつぬぶむるぐ]$/.test(v)) v += 'する';
    return `${v}${what}を選んでください`;
  }
  /** 「〜てもよい。そうした場合、〜」のコストになる効果。手札を捨てる・マナを墓地へ・自分のクリーチャーを墓地へ */
  const COST_TYPES = ['selfDiscard', 'manaToGrave', 'toGrave'];
  /** コストの行は、コスト（「そうした」より前）の効果を最初の手順にする */
  function costFirst(l, c) {
    if (!isCostLine(l.text)) return l;
    const head = l.text.split(/そうした/)[0];
    const ce = DMEffects.classifyLine(head, c).effects.find((e) => COST_TYPES.includes(e.type));
    if (!ce || (l.effects[0] || {}).type === ce.type) return l;
    return { ...l, effects: [ce, ...l.effects.filter((e) => e.type !== ce.type)] };
  }
  function kindMatch(spec, x) {
    return spec.split(/と|または/).some((q) => {
      let m;
      if ((m = q.match(/^(光|水|闇|火|自然)のカード$/))) return x.civ.includes(m[1]);
      if (q === '呪文') return x.type === '呪文';
      if (q === 'クリーチャー') return x.type.includes('クリーチャー');
      if (q === '進化クリーチャー以外のクリーチャー') return x.type.includes('クリーチャー') && !x.type.includes('進化');
      if (q === 'クロスギア') return x.type === 'クロスギア';
      return x.races.some((r) => r.includes(q));
    });
  }
  const waitFor = async (fn, ms = 1500) => { for (let t = 0; t < ms; t += 50) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
  function revealPlan(text) {
    const rv = parseReveal(text);
    if (!rv) return null;
    const ZN = { hand: '手札', battle: 'バトルゾーン', grave: '墓地', mana: 'マナゾーン' };
    return {
      desc: `山札の上から${rv.n}枚を表向きにして、${rv.spec}は${ZN[rv.yes]}、それ以外は${ZN[rv.no]}へ`,
      auto: true,
      run: async () => {
        const me = bt.net.uid, before = bt.state.players[me].reveal.length;
        { const lock = lookLock(); if (lock) { toast(`${lock}（山札を表向きにする効果は何もしない）`); return true; } } // 巡霊者メスタポ：表向きにするのも「見る」
        if (!bt.state.players[me].deck.length) { toast('山札がありません'); return true; }
        send({ t: 'revealTop', n: rv.n });
        await waitFor(() => bt.state.players[me].reveal.length > before);
        const got = bt.state.players[me].reveal.slice(before);
        const res = [];
        for (const c of got) {
          const yes = kindMatch(rv.spec, card(c.id)), to = yes ? rv.yes : rv.no;
          // バトルゾーンに出すのは、進化クリーチャーなら進化元を選んで重ねる。進化元がなければ出せず、「そうでなければ」の行き先（墓地）へ（紅神龍バルガゲイザー）
          if (to === 'battle') {
            if (await putBattle(c.k)) res.push(`「${card(c.id).name}」→バトルゾーン`);
            else { mv(c.k, rv.no); res.push(`「${card(c.id).name}」→出せないので${ZN[rv.no]}`); } // 「そうでなければ、墓地に置く」
            await new Promise((r) => setTimeout(r, 60)); continue;
          }
          mv(c.k, to); res.push(`「${card(c.id).name}」→${ZN[to]}`);
          await new Promise((r) => setTimeout(r, 60));
        }
        toast(res.join('、'));
        return true;
      },
    };
  }

  /**
   * 効果1つを実行する方法。{ desc: 説明, run: async () => 実行したか }
   * 対象を選ぶものは選択画面を出す。読み取れないものは null（手動で処理）
   */
  /** 選ぶものがなく、そのまま実行できる効果の種類 */
  const NO_CHOICE = new Set(['deckToMana', 'deckToShield', 'deckToGrave', 'randomDiscard', 'oppDiscardAll', 'revealTop', 'shuffle']);
  function effectPlan(e, text, src) {
    const plan = effectPlan0(e, text, src);
    if (plan && !('auto' in plan)) plan.auto = NO_CHOICE.has(e.type) || (e.type === 'draw' && !/まで/.test(text)) || /^このカード|^（/.test(plan.desc);
    return plan;
  }
  function effectPlan0(e, text, src) {
    if (e.type === 'special') return specialPlan(text, src, e.ctx);
    if (e.type === 'schedule') return delayPlan(e.text, text, src);
    // 相手が選ぶ効果は、行の中でまとめて処理する
    if (e.type === 'ask') return askPlan(text, src);
    if (parseAsk(text) && e.type !== 'schedule') return { desc: '（上の「相手に選んでもらう」に含む）', run: async () => true };
    if (e.type === 'playerFx') {
      const f0 = src.k && DMBattle.find(bt.state, src.k), srcId = f0 ? f0.card.id : undefined;
      const me = bt.net.uid, opp = bt.state.order.find((u) => u !== me);
      if (/文明を1つ選ぶ。次の自分のターンのはじめまで、自分はその文明を持つクリーチャーに攻撃されない/.test(text)) return { desc: '文明を選び、次の自分のターンのはじめまで、その文明のクリーチャーに攻撃されない', run: async () => {
        const civ = await askOption('攻撃されないようにする文明を選んでください', ['光', '水', '闇', '火', '自然'].map((c) => [c, c])); if (!civ) return false;
        send({ t: 'playerFx', kind: 'protect', target: me, civ, until: bt.state.turn + 1, src: srcId }); return true; } };
      const fg = text.match(/このターン、次に召喚する自分のクリーチャー1体のコストを([0-9]+)少なくする/);
      if (fg) return { desc: `このターン、次に召喚するクリーチャー1体のコストを${fg[1]}少なくする`, auto: true, run: async () => {
        send({ t: 'playerFx', kind: 'discount', target: me, n: +fg[1], until: bt.state.turn, src: srcId }); return true; } };
      if (/次の自分のターンのはじめまで、相手は自身の手札をマナゾーンに置けない/.test(text)) return { desc: '次の自分のターンのはじめまで、相手は手札をマナゾーンに置けない', auto: true, run: async () => {
        send({ t: 'playerFx', kind: 'noCharge', target: opp, until: bt.state.turn + 1, src: srcId }); return true; } };
      return null;
    }
    if (e.type === 'noUntap') {
      // 驚愕の化身：相手のタップされているクリーチャー1体は、次の相手のターンのはじめにアンタップできない
      const tg = { owner: 'opp', tapped: true, n: 1 };
      return { desc: '相手のタップされているクリーチャーを1体選び、次のターンのはじめにアンタップできなくする', get auto() { return candidates(tg, ['battle'], src.k).length === 1; }, run: async () => {
        const cs = candidates(tg, ['battle'], src.k);
        if (!cs.length) { toast('相手のタップされているクリーチャーがいません'); return true; }
        const ks = cs.length === 1 ? [cs[0].k] : await askPick('次のターンのはじめにアンタップできなくするクリーチャーを選んでください', cs, 1, 1); if (!ks) return false;
        const f0 = src.k && DMBattle.find(bt.state, src.k);
        for (const k of ks) send({ t: 'noUntap', k, turn: bt.state.turn + 1, src: f0 ? f0.card.id : undefined });
        return true; } };
    }
    if (e.type === 'extraTurn') return { desc: '（追加ターンは「EXターン開始」ボタンで始める）', run: async () => true };
    const s = bt.state, me = bt.net.uid, opp = s.order.find((u) => u !== me);
    // 「種族を1つ選ぶ」は、行の中の最初の効果でまとめて処理する
    if (/種族を1つ選/.test(text)) {
      const rp = racePlan(text, src);
      if (!rp) return null;
      return e.type === 'chooseRace' ? rp : { desc: '（上の種族の効果に含む）', run: async () => true };
    }
    // 「「このクリーチャーは可能であれば攻撃する」を得る」（魂縛・強制突撃）は、攻撃させる効果（mustAttack）でまとめて処理する
    if (e.type === 'grantKeyword' && /「このクリーチャーは可能であれば攻撃する」を得る/.test(text) && !/「(?!このクリーチャーは可能であれば攻撃する)[^」]+」を得/.test(text)) return { desc: '（攻撃させる効果に含む）', run: async () => true };
    // 「このターン」の一時効果は、行の中の最初の該当する効果でまとめて処理する
    if (BUFF_TYPES.has(e.type) && parseBuff(text)) {
      const first = DMEffects.classifyLine(text).effects.find((x) => BUFF_TYPES.has(x.type));
      return !first || first.type === e.type ? buffPlan(text, src) : { desc: '（上の一時効果に含む）', run: async () => true };
    }
    // 表向きにして振り分ける効果は、表向きにする手順でまとめて処理する
    if (parseReveal(text) && ['revealTop', 'deckToGrave', 'deckToMana', 'summon', 'toGrave', 'draw'].includes(e.type)) return e.type === 'revealTop' ? revealPlan(text) : { desc: '（上の振り分けに含む）', run: async () => true };
    const tg = parseTarget(text);
    // 「このクリーチャーが破壊された時、（このクリーチャーを）手札に戻す／マナに置く／シールドに加える」は、墓地にあるこのカードを動かす
    const srcInGrave = () => { const f = src.k && DMBattle.find(s, src.k); return f && f.zone === 'grave' && /このクリーチャー/.test(text) && !/選び|選んで|相手の/.test(text); };
    const selfMove = (to, label) => ({ desc: `このカードを${label}`, run: async () => { mv(src.k, to); return true; } });
    // 「このクリーチャーを（アン）タップする／手札に戻す」は、選ばずにこのカードに実行する
    const selfOnly = /このクリーチャーを(?:[^。、]*?)(アンタップ|タップ|手札に戻|マナゾーンに置|墓地に置)/.exec(text);
    // 対象が書かれていない（アン）タップは、このカードに実行する（例：「ブロックした時、バトルの後でアンタップする」）
    if ((e.type === 'untap' || e.type === 'tap') && !/クリーチャーを|カードを|すべて|選/.test(text) && src.k && DMBattle.find(s, src.k)) {
      const v = e.type === 'tap';
      return { desc: `このカードを${v ? 'タップ' : 'アンタップ'}${/バトルの(?:後|あと)/.test(text) ? '（バトルの後）' : ''}`, run: async () => { send({ t: 'tap', k: src.k, v }); return true; } };
    }
    if (selfOnly && !/選/.test(text) && src.k && DMBattle.find(s, src.k)) {
      if (e.type === 'untap' && selfOnly[1] === 'アンタップ') return { desc: 'このカードをアンタップ', run: async () => { send({ t: 'tap', k: src.k, v: false }); return true; } };
      if (e.type === 'tap' && selfOnly[1] === 'タップ') return { desc: 'このカードをタップ', run: async () => { send({ t: 'tap', k: src.k, v: true }); return true; } };
      if (e.type === 'bounce' && selfOnly[1] === '手札に戻') return selfMove('hand', '手札に戻す');
      if (e.type === 'toMana' && selfOnly[1] === 'マナゾーンに置') return selfMove('mana', 'マナゾーンに置く');
      if (e.type === 'toGrave' && selfOnly[1] === '墓地に置') return selfMove('grave', '墓地に置く');
    }
    // 墓地に置かれたこのカード自身を動かす（「破壊された時、マナゾーンに置く」など）。手札など、ほかのカードを置く文は除く（スナフ・マッシュルーム）
    const otherObj = /自分の手札を|手札から|山札|シールドを|相手の/.test(text.replace(/^[^。]*?(?:時|とき)、/, ''));
    if (srcInGrave() && !otherObj) {
      if (e.type === 'bounce') return selfMove('hand', '手札に戻す');
      if (e.type === 'toMana') return selfMove('mana', 'マナゾーンに置く');
      if (e.type === 'toShieldNew') return selfMove('shield', 'シールドに加える');
    }
    // 「好きな枚数（数）」は、0枚から候補すべてまで選べる（スナフ・マッシュルーム）
    // （パワーの合計・「同じ枚数」「につき」など、ほかの数と結びつくものは除く）
    const anyNum = /好きな(?:枚数|数)/.test(text) && !/合計|同じ枚数|同じ数|につき|ただし/.test(text);
    const N = e.n || tg.n || 1;
    const NP = anyNum ? 99 : N, upTo = tg.upTo || anyNum;
    const pickAnd = (zones, label, act) => ({
      desc: `${label}：${anyNum ? describeTarget({ ...tg, n: '', upTo: false }).replace(/枚$/, '') + 'を好きな枚数' : describeTarget(tg)}`,
      // 選ぶものがない：「すべて」か、必ず選ぶ効果で候補が枚数以下か、候補が0枚
      // 対象が1枚もない時も選ぶものがないので、そのまま終わる（処理待ちに残さない）
      get auto() { const n = candidates(tg, zones, src.k).length; return n === 0 || tg.all || (!upTo && n <= NP); },
      run: async () => {
        const cs = candidates(tg, zones, src.k);
        if (!cs.length) { toast('対象になるカードがないので、この効果は何もしません'); return 'none'; }
        // メロッペ：相手のシールドを選ぶ効果（コアクラッシュ・リザード・冥府の覇者ガジラビュートなど）は、相手が選ぶ
        if (zones.length === 1 && zones[0] === 'shield' && /選/.test(text) && cs.every((c) => c.uid !== bt.net.uid) && meroppeOn()) {
          const ks = await askOwnShields(Math.min(NP, cs.length), upTo ? 0 : Math.min(NP, cs.length), text, src);
          if (!ks) return false;
          for (const k of ks) await act(k);
          return ks.length ? true : 'none';
        }
        const ks = tg.all || (!upTo && cs.length <= NP) ? cs.map((c) => c.k) : await askPick(`${pickTitle(label, zones, tg)}（${anyNum ? '好きな枚数' : upTo ? `${NP}枚まで` : `${NP}枚`}）`, cs, upTo ? 0 : Math.min(NP, cs.length), Math.min(NP, cs.length));
        if (!ks) return false;
        for (const k of ks) await act(k);
        return ks.length ? true : 'none';
      },
    });
    switch (e.type) {
      case 'draw': {
        // 「バトルゾーンにある相手のクリーチャーの数と同じ枚数のカードを引く」（プラズマ・チェイサー・ディープ・オペレーション）
        // 「バトルゾーンにあるサバイバーの数と同じ枚数」（ゼータ・トゥレイト）：処理する時点の数を数える
        const cm = text.match(/バトルゾーンにある(相手の|自分の)?(サバイバー|クリーチャー)の数と同じ枚数のカードを引/);
        if (cm) {
          const count = () => { const st = bt.state, who = cm[1] === '相手の' ? [opp] : cm[1] === '自分の' ? [me] : st.order;
            return who.reduce((n, u) => n + st.players[u].battle.filter((c) => R.isCreature(card(c.id)) && (cm[2] !== 'サバイバー' || R.races(st, c).some((r) => r.includes('サバイバー')))).length, 0); };
          const what = `${cm[1] || ''}${cm[2]}の数`;
          return { desc: `${what}と同じ枚数のカードを引く`, run: async () => {
            const n = count();
            if (!n) { toast(`${what}が0なので、カードは引きません`); return 'none'; }
            send({ t: 'draw', n }); return true;
          } };
        }
      }
      // falls through
      // 「N枚まで引く」は途中で止められる。「N枚引いてもよい」は引かないかN枚（公式Q&A 34998。キング・ポセイドンなど）
      case 'draw0': return { desc: /まで/.test(text) ? `カードを${N}枚まで引く` : tg.upTo && N > 1 ? `カードを${N}枚引く（引かないか${N}枚）` : `カードを${N}枚引く`, run: async () => { let n = N; if (/まで/.test(text)) { const d = await drawEach(N); return d === null ? false : d ? true : 'none'; } send({ t: 'draw', n }); return true; } };
      case 'deckToMana': {
        const tapped = /マナゾーンにタップして/.test(text);
        // 「自分のマナゾーンにあるカードと同じ枚数」（クリスタル・フュージョン）は、処理する時のマナの枚数
        const sameAsMana = /自分のマナゾーンにあるカードと同じ枚数/.test(text);
        const n = sameAsMana ? null : +((text.match(/上から([0-9]+)枚/) || [])[1] || 1);
        return { desc: `山札の上から${sameAsMana ? 'マナゾーンのカードと同じ枚数' : n + '枚'}をマナゾーンへ${tapped ? '（タップして置く）' : ''}`, run: async () => {
          const k = sameAsMana ? bt.state.players[bt.net.uid].mana.length : n;
          if (!k) return true;
          send(tapped ? { t: 'deckTop', to: 'mana', n: k, tapped: true } : { t: 'deckTop', to: 'mana', n: k }); return true;
        } };
      }
      case 'deckToShield': { const n = (text.match(/上から([0-9]+)枚/) || [])[1] || 1; return { desc: `山札の上から${n}枚をシールドへ`, run: async () => { send({ t: 'deckTop', to: 'shield', n: +n }); return true; } }; }
      case 'deckToGrave': { const n = (text.match(/上から([0-9]+)枚/) || [])[1] || 1; return { desc: `山札の上から${n}枚を墓地へ`, run: async () => { send({ t: 'deckTop', to: 'grave', n: +n }); return true; } }; }
      case 'randomDiscard': return { desc: `相手の手札を見ないで${N}枚捨てさせる`, run: async () => { send({ t: 'randomDiscard', target: opp, n: N }); return true; } };
      case 'oppDiscardAll': return { desc: '相手の手札をすべて捨てさせる', run: async () => { send({ t: 'discardAll', target: opp }); return true; } };
      case 'peekDiscard': {
        // 「相手の手札を見る。」だけの行（グレープ・ジェリー）は見るだけ。捨てさせる操作は出さない
        const look = !/捨て|選/.test(text);
        return { desc: look ? '相手の手札を見る' : '相手の手札を見て選ぶ（一覧から「捨てさせる」）', run: async () => { send({ t: 'peekHand', target: opp }); bt.modal = look ? { kind: 'oppHand', uid: opp, look: true } : { kind: 'oppHand', uid: opp }; render(); return true; } };
      }
      case 'search': if (R.playLock(s, { type: '', civ: [], text: [] }, me, 'look')) return { desc: R.playLock(s, { type: '', civ: [], text: [] }, me, 'look'), run: async () => { toast(R.playLock(bt.state, { type: '', civ: [], text: [] }, me, 'look')); return true; } };
        { // 「自分の山札を見る。その中から〇〇を1枚選び、手札に加える（マナゾーンに置く）」：山札の一覧から選んで、そのまま行き先へ動かす
          const sp = searchSpec(text);
          if (sp) {
            const { n, any, what, dest, may, show } = sp;
            const cntTxt = any ? '好きな枚数' : `${n}枚${may ? 'まで' : ''}`;
            const ftg = parseTarget(what + 'を' + n + '枚');
            const nameM = what.match(/《(.+?)》/);
            const notCiv = (what.match(/(光|水|闇|火|自然)以外/) || [])[1]; // 神秘の宝箱「自然以外のカード」
            const ok = (c) => { const x = card(c.id); return (!nameM || x.name === nameM[1]) && (!notCiv || !x.civ.includes(notCiv)) && (!/多色/.test(what) || x.civ.length > 1) && (!/クロスギア/.test(what) || x.type === 'クロスギア') && (!/クリーチャー/.test(what) || x.type.includes('クリーチャー')) && (!/呪文/.test(what) || x.type === '呪文') && (!/進化/.test(what) || x.type.includes('進化')) && (!ftg.civ || x.civ.includes(ftg.civ)) && (!ftg.races || !ftg.races.length || ftg.races.some((r) => x.races.includes(r))) && (!ftg.maxCost || x.cost <= +ftg.maxCost); };
            return { desc: `自分の山札から${what}を${cntTxt}選んで${dest[1]}`, run: async () => {
              const cs = bt.state.players[me].deck.filter(ok).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'deck', label: '山札', open: true }));
              send({ t: 'look' });
              if (!cs.length) { toast(`山札に${what}がありません`); return 'none'; }
              const ks = await askPick(`山札から${dest[1].replace(/^(.+)$/, '$1')}${what}を選んでください（${cntTxt}）`, cs, may ? 0 : Math.min(n, cs.length), Math.min(n, cs.length));
              if (!ks) return false;
              if (show && ks.length) send({ t: 'chat', text: `山札から見せて${dest[1]}：${ks.map((k) => '「' + card(DMBattle.find(bt.state, k).card.id).name + '」').join('')}` });
              for (const k of ks) { mv(k, dest[0]); await sleep(60); }
              return ks.length ? true : 'none';
            } };
          }
        }
        return { desc: '自分の山札を見て選ぶ（一覧からカードを移動）', run: async () => { send({ t: 'look' }); bt.modal = { kind: 'deck' }; render(); return true; } };
      case 'topLook': if (R.playLock(s, { type: '', civ: [], text: [] }, me, 'look')) return { desc: R.playLock(s, { type: '', civ: [], text: [] }, me, 'look'), run: async () => true };
        { // 「その後、これを好きな順番で元に戻す」（ガラティアヌス）：並べ替えて山札の上に戻すだけ（下や他のゾーンには動かせない）
          const topOnly = /好きな順(?:番|序)で(?:元に|山札に)戻す/.test(text);
          return { desc: `山札の上から${N}枚を見る${topOnly ? '（好きな順番で元に戻す）' : ''}`, run: async () => { send({ t: 'look', n: N }); bt.modal = { kind: 'deckTop', topOnly, ks: s.players[me].deck.slice(0, N).map((c) => c.k) }; render(); return true; } };
        }
      case 'revealTop': if (lookLock()) return { desc: lookLock(), run: async () => { toast(`${lookLock()}（山札を表向きにする効果は何もしない）`); return true; } }; // 巡霊者メスタポ
        return { desc: `山札の上から${N}枚を表向きにする`, run: async () => { send({ t: 'revealTop', n: N }); return true; } };
      case 'oppDeck': {
        if (lookLock()) return { desc: lookLock(), run: async () => { toast(`${lookLock()}（山札を見る効果は何もしない）`); return true; } }; // 巡霊者メスタポ
        // 「相手の山札の上から1枚目を見る。その後、それを元に戻す」（タイム・スカウト）：上からN枚だけを見る（並べ替え・シャッフルはしない）
        const tm = text.match(/相手の山札の上から([0-9]+)枚(?:目)?を見/);
        if (tm) { const n = +tm[1]; return { desc: `相手の山札の上から${n}枚を見る`, run: async () => { send({ t: 'look', target: opp, n }); bt.modal = { kind: 'oppDeck', uid: opp, n }; render(); return true; } }; }
        return { desc: '相手の山札を見る', run: async () => { send({ t: 'look', target: opp }); bt.modal = { kind: 'oppDeck', uid: opp }; render(); return true; } };
      }
      case 'shuffle': return /相手/.test(text) && !/自分の山札/.test(text) ? null : { desc: '自分の山札をシャッフル', run: async () => { send({ t: 'shuffle' }); return true; } };
      case 'destroy': return pickAnd(['battle'], '破壊', (k) => mv(k, 'grave', { as: 'destroy' }));
      case 'breakShield': {
        // 攻撃以外のブレイク：「このクリーチャーは自分のシールドを1つ（すべて）ブレイクする」「相手のシールドを2枚ブレイクする」
        if (/攻撃してブロックされた|このターン|1枚でもあれば|「/.test(text)) return null;
        const self = /自分のシールド/.test(text), who = self ? me : opp;
        const all = /シールドをすべてブレイク/.test(text), n = all ? 99 : +((text.match(/シールドを([0-9]+)枚ブレイク/) || [])[1] || 1);
        const srcK = src.k;
        return { desc: `${self ? '自分' : '相手'}のシールドを${all ? 'すべて' : n + '枚'}ブレイクする`, get auto() { return all || bt.state.players[who].shield.length <= n; }, run: async () => {
          const sh = bt.state.players[who].shield;
          if (!sh.length) { toast('シールドがありません'); return true; }
          if (bt.state.pending && bt.state.pending.stage === 'trigger') { toast('S・トリガーの処理が終わってから実行してください'); return false; }
          const cs = sh.map((x, i) => ({ k: x.k, id: x.id, uid: who, zone: 'shield', label: `シールド${i + 1}` }));
          const ks = all || cs.length <= n ? cs.map((c) => c.k) : await askPick(`ブレイクするシールドを選んでください（${n}枚）`, cs, n, n);
          if (!ks) return false;
          send({ t: 'breakShield', target: who, ks, src: srcK });
          return true;
        } };
      }
      case 'toGrave': {
        // 墓地に置く（破壊ではない）：バトルゾーンのクリーチャー・クロスギア、シールド。相手が選ぶもの・「一番小さな」・「そうしなければ」などは手動
        if (/相手は、?(?:バトルゾーンにある)?自分自身のクリーチャーを1体選|一番|そうしなければ|残りを墓地|同じ名前|かわりに|好きな枚数|につき|手札を1枚/.test(text)) return null;
        if (/各プレイヤーは自身の手札をすべて/.test(text)) return { desc: '各プレイヤーは手札をすべて墓地に置く', auto: true, run: async () => { for (const u of s.order) send({ t: 'discardAll', target: u }); return true; } };
        if (/手札|マナゾーン|山札/.test(text)) return null;
        if (/シールド|裏向きのまま/.test(text)) return pickAnd(['shield'], 'シールドを墓地に置く', (k) => mv(k, 'grave'));
        return pickAnd(['battle'], '墓地に置く', (k) => mv(k, 'grave'));
      }
      case 'bounce': return /自分の墓地|墓地から|マナゾーン/.test(text) ? null : pickAnd(['battle'], '手札に戻す', (k) => mv(k, 'hand'));
      case 'tap': tg.forTap = true; return pickAnd(['battle'], 'タップ', (k) => send({ t: 'tap', k, v: true }));
      // 「マナゾーンのカード」と書いていなければ、バトルゾーンのクリーチャーだけ（マナゾーンのクリーチャーのカードは含めない：巡霊者ソラリオ）
      case 'untap': return pickAnd(/マナゾーンのカード/.test(text) ? ['mana'] : ['battle'], 'アンタップ', (k) => send({ t: 'tap', k, v: false }));
      case 'selfDiscard': {
        if (/相手/.test(text)) return null;
        // 「カードを2枚まで引き、その後、自分の手札を1枚捨てる」：捨てる枚数は、捨てる文から読む
        const cl = text.split(/。|その後、/).find((x) => /手札を[^。]*捨て/.test(x));
        if (cl && cl.trim() !== text.trim() && /[0-9]+枚/.test(cl)) return effectPlan(e, cl, src);
        return pickAnd(['hand'], '手札を捨てる', (k) => mv(k, 'grave'));
      }
      // 進化クリーチャー（進化元が重なっている）は、重なったカードを山札の上に置く順番を持ち主が選ぶ（総合ルール 401.4。相手のカードなら相手の画面で選ぶ）
      case 'toDeckTop': return pickAnd(['battle'], '山札の上に置く', async (k) => {
        const f = DMBattle.find(bt.state, k), c = f && f.card;
        if (!c || f.parent || !c.under.length) { mv(k, 'deck', { pos: 'top' }); return; }
        if (f.p !== me) { send({ t: 'ask', to: f.p, kind: 'deckTopOrder', n: 1, f: { srcK: k }, text: `「${card(c.id).name}」と進化元を山札の上に置く順番を選ぶ`, ...srcOf(src) }); return; }
        mv(k, 'deck', { pos: 'top', order: await deckTopOrder(c) });
      });
      // バトルゾーンから山札の下に送るのは、文にバトルゾーン（クリーチャー）を選ぶとある時だけ（進化設計図のように表向きのカードを山札の下に置く文で、自分のクリーチャーを動かさない）
      case 'returnToDeck': return /山札の(?:一番)?下/.test(text) && /バトルゾーン|クリーチャーを[0-9]+体/.test(text) && !/山札の上から/.test(text) ? pickAnd(['battle'], '山札の下に置く', (k) => mv(k, 'deck', { pos: 'bottom' })) : null;
      case 'toMana': {
        const zone = /手札/.test(text) ? 'hand' : /墓地/.test(text) ? 'grave' : /自分のシールドを/.test(text) ? 'shield' : 'battle';
        // 大自然の意志：「一番上のカードを持ち主のマナゾーンに置く」は一番上だけ（進化元はバトルゾーンに残る）
        const top = zone === 'battle' && /一番上のカードを/.test(text);
        return pickAnd([zone], `マナゾーンに置く（${{ hand: '手札', grave: '墓地', shield: 'シールド', battle: 'バトルゾーン' }[zone]}から）`, (k) => mv(k, 'mana', top ? { top: true } : {}));
      }
      case 'graveToHand': return pickAnd(['grave'], '墓地から手札に戻す', (k) => mv(k, 'hand'));
      case 'manaToHand': return /墓地とマナゾーンから/.test(text) ? pickAnd(['grave', 'mana'], '墓地とマナゾーンから手札に戻す', (k) => mv(k, 'hand')) : pickAnd(['mana'], 'マナゾーンから手札に戻す', (k) => mv(k, 'hand'));
      case 'manaToGrave':
        if (/各プレイヤー/.test(text)) return null;
        if (/そのクリーチャーの持ち主は自分自身のマナゾーンから/.test(text)) tg.owner = 'self'; // 死皇帝ベルセバ：自分のクリーチャーなら自分のマナだけ（相手のは相手に頼む）
        return pickAnd(['mana'], 'マナゾーンから墓地に置く', (k) => mv(k, 'grave'));
      case 'shieldToGrave': return pickAnd(['shield'], 'シールドを墓地に置く', (k) => mv(k, 'grave'));
      case 'shieldToHand': return pickAnd(['shield'], 'シールドを手札に加える', (k) => mv(k, 'hand'));
      case 'toShieldNew':
        // 魂と記憶の盾：「進化ではないクリーチャーを1体選び、シールド化する」：バトルゾーンから選んで持ち主のシールドへ
        if (/クリーチャーを[0-9]+体選び、(?:シールド化|裏向きにして)/.test(text) && !/手札|山札|マナゾーン/.test(text)) return pickAnd(['battle'], 'シールドに加える', (k) => mv(k, 'shield'));
        return /マナゾーンのカード/.test(text) ? pickAnd(['mana'], 'マナゾーンからシールドに加える', (k) => mv(k, 'shield'))  : /手札/.test(text) ? pickAnd(['hand'], '手札をシールドに加える', (k) => mv(k, 'shield')) : /山札/.test(text) || !/このクリーチャー|このカード|この呪文/.test(text) ? null : { desc: 'このカードをシールドに加える', run: async () => { mv(src.k, 'shield'); return true; } };
      case 'mustAttack': {
        // 強制突撃・ファントム・ベール（相手のクリーチャーすべて）、魂縛（相手のクリーチャー1体）
        // 「自分の次のターンのはじめまで」：自分のターンに唱えたら相手の次のターン、相手のターンに（S・トリガーで）唱えたらその相手のターン
        const turn = s.active === me ? s.turn + 1 : s.turn;
        const srcId = (() => { const f = src.k && DMBattle.find(s, src.k); return f ? f.card.id : undefined; })();
        if (/種族|このターン|このクリーチャー(?:は|の攻撃)/.test(text.replace(/[｢「]このクリーチャーは可能であれば攻撃する[｣」]/, ''))) return null;
        if (/相手のクリーチャーを1体選/.test(text)) return { ...pickAnd(['battle'], '可能であれば攻撃させる', (k) => send({ t: 'force', k, turn, src: srcId })), desc: '相手のクリーチャー1体を、自分の次のターンのはじめまで「可能であれば攻撃する」にする' };
        if (/相手のクリーチャー(?:はすべて|は)/.test(text)) return { desc: '相手のクリーチャーすべて（いまいるもの）を、自分の次のターンのはじめまで「可能であれば攻撃する」にする', auto: true, run: async () => { send({ t: 'force', target: opp, turn, src: srcId }); return true; } };
        return null;
      }
      case 'shieldPeek': return { desc: 'シールドを見る（相手のシールドを押して「見る」）', run: async () => true };
      default: return null;
    }
  }
  function describeTarget(tg) {
    return [tg.owner === 'opp' ? '相手の' : tg.owner === 'self' ? '自分の' : '', tg.civs && tg.civs.length ? tg.civs.join('または') + 'の' : tg.civ ? tg.civ + 'の' : tg.civNot ? tg.civNot + 'ではない' : '',
      tg.minCost ? `コスト${tg.minCost}以上の` : '', tg.maxCost ? `コスト${tg.maxCost}以下の` : '', tg.races && tg.races.length ? tg.races.join('・') + 'の' : '', tg.raceHas ? `種族に${tg.raceHas}とある` : '', tg.maxPower ? `パワー${tg.maxPower}以下の` : '', tg.vsSrcPower === 'lt' ? 'パワーがこのクリーチャーより小さい' : tg.vsSrcPower === 'le' ? 'パワーがクロスしたクリーチャー以下の' : '', tg.tapped ? 'タップされている' : '', tg.untapped ? 'タップされていない' : '',
      tg.blocker ? 'ブロッカーの' : '', tg.nonEvo ? '進化ではない' : '', tg.spell ? '呪文' : 'カード', tg.all ? 'すべて' : `${tg.n}${tg.upTo ? '枚まで' : '枚'}`].join('');
  }

  /** 候補の一覧からカードを選ぶ。選んだ k の配列、やめたら null */
  function askPick(...args) { return trackAsk(askPick0(...args)); }
  /**
   * opts.gauge(sel) → { label, now, max }：選んでいる間の合計を「now/max」で出す（収まっていれば緑、超えたら赤で決定できない）。
   * パワーの合計がN以下になるように選ぶ（地獄万力など）
   */
  function askPick0(msg, cands, min, max, opts = {}) {
    return new Promise((resolve) => {
      let sel = [];
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const draw = () => {
        const gauge = opts.gauge ? opts.gauge(sel) : null;
        const box = h('div.box.wide', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
          h('p', { style: 'margin-top:0;white-space:pre-wrap' }, msgNodes(msg)),
          h('div.pay-list', null, cands.map((c) => {
            const x = card(c.id), on = sel.includes(c.k), pl = bt.state.players[c.uid];
            // 裏向きのカード（シールド・山札・相手の手札）は中身を見せない
            // open：効果で見てよいカード（「相手の手札を見る」「山札を見る」）は表向きで出す
            const hidden = !c.open && (c.zone === 'shield' || c.zone === 'deck' || (c.zone === 'hand' && c.uid !== bt.net.uid));
            if (hidden) {
              const i = pl[c.zone].findIndex((y) => y.k === c.k) + 1;
              return h('label.pay-item', { class: on ? 'on' : '' },
                h('input', { type: 'checkbox', checked: on, onchange: () => { sel = on ? sel.filter((k) => k !== c.k) : [...sel, c.k]; if (sel.length > max) sel.shift(); draw(); } }),
                `${c.uid === bt.net.uid ? '自分' : pl.name}の${DMBattle.ZONE_NAME[c.zone]} ${i}枚目`);
            }
            return h('label.pay-item', { class: on ? 'on' : '', style: civStyle(x), 'data-cid': x.id },
              h('input', { type: 'checkbox', checked: on, onchange: () => { sel = on ? sel.filter((k) => k !== c.k) : [...sel, c.k]; if (sel.length > max) sel.shift(); draw(); } }),
              h('span.cost', null, x.cost), x.name, h('span.note', null, `${c.uid === bt.net.uid ? '自分' : pl.name}の${DMBattle.ZONE_NAME[c.zone]}${c.zone === 'battle' ? '・パワー' + R.power(bt.state, DMBattle.find(bt.state, c.k).card) : ''}${c.tapped ? '・タップ中' : ''}`));
          })),
          gauge ? h('p.pick-gauge', { style: `margin:10px 0 0;font-weight:bold;font-size:1.1em;color:${gauge.now <= gauge.max ? 'var(--ok, #3fb950)' : 'var(--danger, #f85149)'}` },
            `${gauge.label}：${gauge.now}/${gauge.max}`) : null,
          h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' },
            h('button.btn', { onclick: () => done(null) }, 'やめる'),
            h('button.btn.primary', { disabled: sel.length < min || sel.length > max || (gauge && gauge.now > gauge.max), onclick: () => done(sel) }, `決定（${sel.length}枚）`)));
        $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      };
      draw();
      pendingModal = () => resolve(null);
    });
  }

  /** 処理待ちに積む（自分のカードのときだけ）。自動化しやすい行は自動処理、それ以外の行は案内へ */
  function enqueueEffects(cardId, timing, owner, srcK) {
    if (owner !== bt.net.uid) return [];
    const c = card(cardId);
    if (!c) return [];
    // WS・MM・AC・TR の能力は、条件を満たしているときだけ
    const srcCard = srcK && DMBattle.find(bt.state, srcK);
    const active = (l) => {
      if (!['WS', 'MM', 'AC', 'TR'].includes(l.prefix)) return true;
      // 呪文のメタモーフ：唱えた人のマナゾーンに7枚以上
      if (c.type === '呪文') return l.prefix === 'MM' && !!owner && bt.state.players[owner].mana.length >= 7;
      if (srcCard && srcCard.zone === 'battle') return R.prefixActive(bt.state, l.prefix, srcCard.card);
      // バトルゾーンを離れた後（破壊された時など）：離れる直前の状態で判定する
      return !!(srcK && bt.leftAct && (bt.leftAct[srcK] || []).includes(l.prefix));
    };
    const notes = [];
    // サバイバー：ほかのサバイバーの SV 能力も、このクリーチャーの能力として持つ（ダーク・ティアラγ・ツインヘッド・タートルβなど）
    const lines = [...DMEffects.classifyCard(c).lines, ...svSharedLines(c, srcK, owner)].map((l) => {
      if (l.kind === 'ability' && BATTLE_RULE.test(l.text)) return null; // バトルの処理で自動
      if (l.kind !== 'ability' || !l.conditional) return l;
      if (isAutoReplace(l.text)) return null; // 盤面の処理で自動的に置き換わる
      if (specialOf(l.text)) return l; // 条件も含めて専用の処理で扱う
      const sc = splitCond(l.text);
      if (!sc) return l;
      const v = R.cond(bt.state, sc.cond, owner, srcCard && srcCard.zone === 'battle' ? srcCard.card : null);
      if (v === null) return l;
      if (!v) { notes.push({ l, text: `（条件「${sc.cond}」を満たしていないので効果なし）${l.text}` }); return { ...l, unmet: true }; }
      return { ...DMEffects.classifyLine(sc.body, c), text: sc.body, orig: l.text, timing: l.timing, prefix: l.prefix };
    }).map((l) => {
      // 「このターンの終わりに〜」：その場の部分と、予約する部分に分ける（カード自身の毎ターンの「自分のターンの終わりに」は除く）
      if (!l || l.kind !== 'ability' || l.timing === 'turnEnd') return l;
      if (specialOf(l.text)) return l; // 行全体を専用の処理で扱う（予約も専用の処理の中で行う）
      const d = splitDelayed(l.text);
      if (!d) return l;
      return { ...DMEffects.classifyLine(d.imm, c), text: d.imm, orig: l.orig || l.text, timing: l.timing, prefix: l.prefix, delayed: d.delayed };
    }).map((l) => (l && l.kind === 'ability' ? (specialOf(l.text) ? { ...l, effects: [{ type: 'special' }], optional: false } : costFirst(l, c)) : l)).map((l, i, all) => {
      // 呪文の「MM−〜のかわりに〜」：MMの条件を満たしていれば、元の行（直前の効果の行）のかわりにMMの行だけを処理する
      if (!l || l.kind !== 'ability' || c.type !== '呪文' || l.prefix) return l;
      const mm = all.slice(i + 1).find((x) => x && x.kind === 'ability' && x.prefix === 'MM' && /かわりに/.test(x.text));
      const between = mm && all.slice(i + 1, all.indexOf(mm)).some((x) => x && x.kind === 'ability' && !/^メタモーフ/.test(x.text) && x.effects.length);
      return mm && !between && active(mm) && specialOf(mm.text) ? null : l;
    }).filter((l) => l && l.kind === 'ability' && active(l) && (!parseBuff(l.text) || buffCondOK(l.text)) && (timing === 'spell' ? l.timing === 'spell' || !l.timing : timing === 'silentSkill' ? l.prefix === 'SS' || l.timing === 'silentSkill' : l.timing === timing));
    // 一時効果の行：条件がなく、ほかの効果も自動処理できるもの
    const plannable = (l) => l.effects.every((e) => effectPlan(e, l.text, { k: srcK }));
    // コストは「手札を捨てる」「マナを墓地に置く」、効果はこのクリーチャーの一時効果（フレムトロプス、アトミック・ギガント）
    const costLine = (l) => l.optional && isCostLine(l.text) && COST_TYPES.includes((l.effects[0] || {}).type) && l.effects.slice(1).every((e) => BUFF_TYPES.has(e.type)) && plannable(l) && (parseBuff(l.text) || {}).who === 'self';
    const revealLine = (l) => !!parseReveal(l.text) && plannable(l);
    const raceLine = (l) => /種族を1つ選/.test(l.text) && !!racePlan(l.text, { k: srcK });
    const askLine = (l) => !!parseAsk(l.text);
    const fxLine = (l) => /自分はその文明を持つクリーチャーに攻撃されない|相手は自身の手札をマナゾーンに置けない|次に召喚する自分のクリーチャー1体のコストを/.test(l.text);
    const noUntapLine = (l) => /相手は次の自分自身のターンのはじめに、そのクリーチャーをアンタップできない/.test(l.text);
    const forceLine = (l) => l.effects.length > 0 && l.effects.some((e) => e.type === 'mustAttack') && l.effects.every((e) => e.type === 'mustAttack' || (e.type === 'grantKeyword' && /「このクリーチャーは可能であれば攻撃する」を得る/.test(l.text))) && plannable(l);
    const buffLine = (l) => !l.conditional && parseBuff(l.text) && buffCondOK(l.text) && l.effects.every((e) => BUFF_TYPES.has(e.type) || (DMEffects.SIMPLE.has(e.type) && effectPlan(e, l.text, { k: srcK })));
    const auto = autoOn() && AUTO_TIMINGS.has(timing) ? lines.filter((l) => !l.unmet && (noUntapLine(l) || !!specialOf(l.text) || !/(?:この|その)ターンの終わりに|ターンのはじめに/.test(l.text)) && ((l.delayed && !l.effects.length && !/選/.test(l.text)) || (DMEffects.automation(l) === 'simple' && l.effects.some((e) => effectPlan(e, l.text, { k: srcK }))) || buffLine(l) || costLine(l) || revealLine(l) || forceLine(l) || raceLine(l) || noUntapLine(l) || fxLine(l) || askLine(l) || !!specialOf(l.text))) : [];
    const batch = Math.random().toString(36).slice(2); // 同じカード・同じ誘発の効果のまとまり（文の順に処理する）
    for (const l0 of auto) {
      // 効果の種類が読み取れていない一時効果の行（例：｢スピードアタッカー｣）は、一時効果の手順を足す
      let l = askLine(l0) ? { ...l0, effects: [{ type: 'ask' }] }
        : fxLine(l0) ? { ...l0, effects: [{ type: 'playerFx' }] }
        : noUntapLine(l0) ? { ...l0, effects: [{ type: 'noUntap' }] }
        : raceLine(l0) ? { ...l0, effects: [{ type: 'chooseRace' }, ...l0.effects] }
        : buffLine(l0) && !l0.effects.some((e) => BUFF_TYPES.has(e.type)) ? { ...l0, effects: [{ type: 'grantKeyword' }, ...l0.effects] } : l0;
      if (l.delayed) l = { ...l, effects: [...l.effects, { type: 'schedule', text: l.delayed }] };
      bt.effQueue.push({ id: Math.random().toString(36).slice(2), cardId, srcK, timing, line: l, step: 0, asked: false, batch });
    }
    // その場の部分が手動でも、予約する部分は登録する（カチュアなど）。自動処理がオフでも予約だけはする
    for (const l of autoOn() ? lines : []) {
      if (!l.delayed || auto.includes(l) || l.unmet) continue;
      const only = { ...l, text: l.text || '', effects: [{ type: 'schedule', text: l.delayed }], optional: false };
      bt.effQueue.push({ id: Math.random().toString(36).slice(2), cardId, srcK, timing, line: only, step: 0, asked: false, batch });
    }
    // 予約だけの行（その場で行う効果がない）は案内に出さない
    return lines.filter((l) => !auto.includes(l) && !(autoOn() && l.delayed && !l.effects.length)).map((l) => (l.unmet ? notes.find((n) => n.l.text === l.text).text : l.orig || l.text));
  }

  /** 処理待ちの先頭の効果を1つ進める */
  /**
   * 山札から探す効果の形（「自分の山札を見る。その中から〇〇を1枚選び、手札に加えてもよい」「自分の山札から〇〇を1枚さがして〜」）。
   * 読めなければ null。may：選ぶ部分が任意（0枚を選べる）。山札を見ることとシャッフルは任意ではない
   */
  function searchSpec(text) {
    // 「その中から好きな枚数を選び」（インビンシブル・テクノロジー）：0枚以上いくらでも
    const any = text.match(/その中から(?:(.+?)を)?好きな枚数を?選/);
    const sm = any ? [any[0], any[1], '99'] : text.match(/その中から(?:(.+?)を)?([0-9]+)(?:枚|体)(?:まで)?(?:選|表向き)/) || (!/その中から/.test(text) && text.match(/自分の山札から(.+?)を([0-9]+)(?:枚|体)(?:まで)?さが(?:し|す)/));
    const dest = /手札に加え/.test(text) ? ['hand', '手札に加える'] : /マナゾーンに置/.test(text) ? ['mana', 'マナゾーンに置く'] : null;
    if (!sm || !dest || /相手の山札|自分または相手/.test(text) || /から進化する/.test(sm[1] || '')) return null;
    return { n: +sm[2], any: !!any, what: sm[1] || 'カード', dest, may: !!any || /てもよい|てよい/.test(text), show: /相手に見せ|表向き/.test(text) };
  }
  /** 「〜てもよい」が山札から探す部分（選ぶ枚数）だけにかかる行：行全体には「使う／使わない」を聞かず、山札は必ず見てシャッフルする */
  const optionalInsideSearch = (l) => (l.effects[0] || {}).type === 'search' && !!(searchSpec(l.text) || {}).may;
  /** 「〜てもよい」が行の後半だけにかかる行（前半は強制）：行全体には「使う／使わない」を聞かない（雷撃と火炎の城塞） */
  const PARTIAL_MAY = /^相手のパワー3000以下のクリーチャーを1体破壊する。その後、相手のクリーチャーを1体選び、タップしてもよい|^(?:SS\s*[−\-ー―－]\s*)?このターン、自分のクリーチャーが攻撃する時、カードを1枚引いてもよい|^このクリーチャーをバトルゾーンに出した時、自分の山札を見る。その中から、種族にドラゴンとあるクリーチャーから進化するクリーチャーを1体選び|^(?:AC\s*[−\-ー―－]\s*)?このクリーチャーが攻撃する時、自分の山札を見る。その中からクリーチャー1体またはクロスギア1枚を選び/; // インスペクト・シード：引くかは攻撃の時に聞く。スピリチュアルスター：山札は必ず見て、選ぶ時に0枚にできる
  async function runStep(item, skip) {
    if (bt.effBusy) return;
    bt.effBusy = true;
    try {
      const l = item.line;
      if (!skip && l.optional && !item.asked && !optionalInsideSearch(l) && !PARTIAL_MAY.test(l.text)) {
        const yes = await askConfirm(`「${card(item.cardId).name}」の効果を使いますか？\n${l.text}`, '使う', '使わない');
        item.asked = true;
        if (!yes) { finishItem(item); return; }
      }
      const effs = l.effects;
      while (item.step < effs.length) {
        const plan = effectPlan(effs[item.step], l.text, { k: item.srcK });
        item.step++;
        if (!plan || skip) continue;
        bt.curFx = { id: item.cardId, r: item.id };
        let ok;
        try { ok = await plan.run(); } finally { bt.curFx = null; }
        if (!ok) { item.step--; return; } // やめた：同じ効果から再開できるように戻す
        // 「〜てもよい。そうした場合」：最初の手順（コスト）で何も選ばなかったら、残りは行わない
        if (ok === 'none' && isCostLine(l.orig || l.text) && item.step === 1) { toast('コストを払わなかったので、残りの効果は行いません'); break; }
        await new Promise((r) => setTimeout(r, 60));
        // 「（上の〜に含む）」だけの手順は、押さなくても進める
        while (item.step < effs.length) { const nx = effectPlan(effs[item.step], l.text, { k: item.srcK }); if (!nx || !/^（上の/.test(nx.desc)) break; item.step++; }
        if (item.step < effs.length) { render(); return; } // 次の効果は「実行」を押して進める
      }
      finishItem(item);
    } finally { bt.effBusy = false; render(); setTimeout(() => { maybeAttackGo(); maybeAutoResolve(); maybeDefDone(); }, 0); }
  }
  /** 選ぶもののない効果か（「〜てもよい」でなく、手順がすべて選ぶものなしで実行できる） */
  function isImmediate(item) {
    const l = item.line;
    if (l.optional || item.step > 0) return false;
    // 相手が選ぶ・数を決める・「〜につき」などは確認してから
    if (!(parseAsk(l.text) && !parseAsk(l.text).mine) && /相手は|相手が.*選|好きな数|につき|自分自身/.test(l.text)) return false;
    const plans = l.effects.map((e) => effectPlan(e, l.text, { k: item.srcK }));
    return plans.length > 0 && plans.every((p) => p && p.auto);
  }
  const immediateOn = () => localStorage.getItem('dm-auto-immediate') !== 'off';
  /** 効果の処理のしかた（一人ひとりの設定。対戦中もいつでも切り替えられる）：auto 自動（選ぶ場面だけ止まる）／confirm 毎回確認／off 案内だけ */
  const effMode = () => (!autoOn() ? 'off' : immediateOn() ? 'auto' : 'confirm');
  const EFF_MODES = [['auto', '自動'], ['confirm', '毎回確認'], ['off', '案内だけ']];
  function setEffMode(m) {
    localStorage.setItem('dm-auto-effects', m === 'off' ? 'off' : 'on');
    localStorage.setItem('dm-auto-immediate', m === 'confirm' ? 'off' : 'on');
    if (m === 'off') { for (const x of bt.effQueue) bt.hints.unshift({ id: x.id, cardId: x.cardId, timing: x.timing, lines: [x.line.orig || x.line.text] }); bt.effQueue = []; }
    render();
    toast({ auto: '効果の処理：自動（選ぶ場面だけ止まります）', confirm: '効果の処理：毎回確認（「実行」を押すまで待ちます）', off: '効果の処理：案内だけ（自動では処理しません）' }[m]);
    if (m === 'auto') runImmediate();
  }

  /** 処理待ちがすべて選ぶもののない効果なら、積んだ順（同じカードはテキスト順）にそのまま処理する。1つでも選ぶものがあれば、順番を選べるように残す */
  async function runImmediate() {
    if (!immediateOn() || !autoOn() || bt.effBusy || bt.immediateBusy) return;
    const q = bt.effQueue || [];
    if (!q.length || !q.every(isImmediate)) return;
    const item = q[0], c = card(item.cardId);
    bt.immediateBusy = true;
    try {
      for (let i = 0; i <= item.line.effects.length && bt.effQueue.includes(item); i++) {
        await runStep(item);
        await new Promise((r) => setTimeout(r, 80));
      }
      if (!bt.effQueue.includes(item)) toast(`「${c.name}」の効果を処理しました`);
    } finally { bt.immediateBusy = false; }
    setTimeout(runImmediate, 50);
  }
  // 効果の処理が終わったら、止めていた攻撃・バトルの確定・置き換えの確認を進める（盤面の更新を待たない。マインド・キャプチャーで止まっていた）
  function finishItem(item) { bt.effQueue = bt.effQueue.filter((x) => x !== item); setTimeout(() => { maybeAttackGo(); maybeAutoResolve(); maybeOffer(); maybeDefDone(); }, 0); }

  /** サイレントスキル：ターン開始時、タップされたままのSS持ちクリーチャーごとに「使う／アンタップ」を選ぶ */
  function silentSkillPanel() {
    const s = bt.state, sp = s.ssPending;
    if (!sp || s.winner) return null;
    if (sp.uid !== bt.net.uid) return h('div.ss-panel', null, `${s.players[sp.uid].name} がサイレントスキルを使うか選んでいます…`);
    return h('div.ss-panel', null,
      h('b', null, '🌙 サイレントスキル'),
      h('div.note', null, 'タップされているサイレントスキル持ちのクリーチャーは、アンタップするかわりにSS能力を使えます。'),
      sp.ks.map((k) => {
        const f = DMBattle.find(s, k); if (!f) return null;
        const c = card(f.card.id);
        return h('div.hint', { style: civStyle(c) },
          h('b', { 'data-cid': c.id }, `「${c.name}」`),
          linesAt(c, 'silentSkill').map((t) => h('div.hint-line', null, t)),
          h('div.row', { style: 'gap:6px;margin-top:6px' },
            h('button.btn.primary', { onclick: () => send({ t: 'silentSkill', k, use: true }) }, 'SS能力を使う（タップのまま）'),
            h('button.btn', { onclick: () => send({ t: 'silentSkill', k, use: false }) }, 'アンタップする')));
      }));
  }

  function effectPanel() {
    const q = bt.effQueue || [];
    if (!q.length) return null;
    const item = q[0], c = card(item.cardId), l = item.line;
    const plans = l.effects.map((e) => effectPlan(e, l.text, { k: item.srcK }));
    const next = plans.slice(item.step).find(Boolean);
    return h('div.effect-panel', null,
      h('div.row', { style: 'justify-content:space-between' },
        h('b', null, '⚙ 効果の処理', q.length > 1 ? h('span.note', null, `（あと${q.length - 1}件）`) : null),
        null),
      h('div.hint', { style: civStyle(c) },
        h('div', null, h('b', { 'data-cid': c.id }, `「${c.name}」`), h('span.chip', { style: 'margin-left:6px' }, DMEffects.TIMING_LABEL[item.timing] || '')),
        h('div.hint-line', null, l.orig || l.text),
        h('ol.eff-steps', null, plans.map((p, i) => h('li', { class: i < item.step ? 'done' : i === item.step ? 'cur' : '' }, p ? p.desc : '（この部分は手動で処理）')))),
      h('div.row', { style: 'gap:6px;margin-top:6px;flex-wrap:wrap' },
        h('button.btn.primary', { disabled: !!bt.effBusy, onclick: () => runStep(item) }, next ? `実行：${next.desc}` : '完了にする'),
        h('button.btn', { onclick: () => { finishItem(item); bt.hints.unshift({ id: item.id, cardId: item.cardId, timing: item.timing, lines: [l.orig || l.text] }); render(); } }, '手動で処理する'),
        h('button.btn', { onclick: () => { finishItem(item); render(); } }, 'この効果を使わない'),
        // 1枚のカードの中の効果は文の順に処理する（いけにえの鎖・ハイドロ・ハリケーン）。前に入れ替えられるのは、別のカード（別の誘発）の先頭の効果だけ
        ...(() => { const firsts = q.slice(1).filter((x, i, arr) => !(x.batch && (x.batch === item.batch || arr.slice(0, i).some((y) => y.batch === x.batch)))); return [
          firsts.length ? h('span.note', null, '同時に出た効果：') : null,
          firsts.map((x) => h('button.btn.mini-btn', { 'data-cid': x.cardId, onclick: () => { bt.effQueue = [x, ...bt.effQueue.filter((y) => y !== x)]; render(); }, title: 'こちらを先に処理する' }, `先に「${card(x.cardId).name}」`))]; })()));
  }

  function menuHand(e, c) {
    const s = bt.state, me = s.players[bt.net.uid], myTurn = s.active === bt.net.uid, x = card(c.id);
    const evo = x.type.includes('進化'), spell = x.type === '呪文', gear = x.type === 'クロスギア';
    // ステップ：攻撃を始めたら召喚・呪文などは使えない。マナチャージはマナチャージステップだけ（理由は書かず、グレーアウトだけ）
    const step = R.stepOf(s, bt.net.uid), late = !!s.active && (!myTurn || step === 'attack');
    const M = (o) => ({ ...o, main: true });
    openMenu(e, x.name, [
      spell ? ['呪文を唱える（墓地へ）' + (R.playLock(s, x, bt.net.uid, 'cast') ? `（${R.playLock(s, x, bt.net.uid, 'cast')}）` : ''), () => payThen(c.k, '唱える', (pay) => mv(c.k, 'grave', withPay(M({ as: 'cast' }), pay))), !!R.playLock(s, x, bt.net.uid, 'cast') || late] : null,
      gear ? ['ジェネレートする（バトルゾーンへ）', () => payThen(c.k, 'ジェネレートする', (pay) => mv(c.k, 'battle', withPay(M({ as: 'generate' }), pay))), late] : null,
      evo ? ['進化する（進化元を選ぶ）', () => startPick('evolve', c.k), !me.battle.some((b) => R.evoOk(s, c.id, b, bt.net.uid)) || late] : null,
      // G・ゼロ：条件を満たしていれば、コストを支払わずに召喚できる
      !spell && !gear && R.gZero(s, x, bt.net.uid) === true && !R.playLock(s, x, bt.net.uid, 'summon') ? ['G・ゼロで召喚する（コストを支払わずに）', () => mv(c.k, 'battle', M({ as: 'summon' })), late] : null,
      // 進化クリーチャーを進化元なしで出すのは手動の操作（手動モードのときだけ）
      !spell && !gear && (!evo || manualOn()) ? [(evo ? 'バトルゾーンに出す（進化元なし）' : '召喚する（バトルゾーンへ）') + (R.playLock(s, x, bt.net.uid, 'summon') ? `（${R.playLock(s, x, bt.net.uid, 'summon')}）` : ''), evo ? () => mv(c.k, 'battle', M({})) : () => payThen(c.k, '召喚する', (pay) => mv(c.k, 'battle', withPay(M({ as: 'summon' }), pay))), (!evo && !!R.playLock(s, x, bt.net.uid, 'summon')) || late] : null,
      ['マナチャージ' + (R.playerFxOf(s, bt.net.uid, 'noCharge').length ? '（効果で置けない）' : ''), () => send({ t: 'charge', k: c.k }), !myTurn || me.charged || step !== 'charge' || R.playerFxOf(s, bt.net.uid, 'noCharge').length > 0],
      '-',
      MAN(['相手に見せる', () => send({ t: 'reveal', k: c.k })]),
      MAN(['マナゾーンに置く（タップして）', () => mv(c.k, 'mana', { tapped: true })]),
      MAN(['マナゾーンに置く', () => mv(c.k, 'mana')]),
      MAN(['シールドに加える', () => mv(c.k, 'shield')]),
      MAN(['墓地に捨てる', () => mv(c.k, 'grave')]),
      MAN(['山札の上に戻す', () => mv(c.k, 'deck', { pos: 'top' })]),
      MAN(['山札の下に戻す', () => mv(c.k, 'deck', { pos: 'bottom' })]),
    ]);
  }
  function menuBattle(e, c, mine) {
    const s = bt.state, myTurn = s.active === bt.net.uid, x = card(c.id), gear = x.type === 'クロスギア';
    openMenu(e, (mine ? '' : '相手の') + x.name, [
      mine && !gear ? (() => { const why = cantAttackReason(c); return [why ? `攻撃する（${why}）` : '攻撃する', () => startPick('attack', c.k), !!why]; })() : null,
      mine && gear ? ['クロスする（クリーチャーを選ぶ）', () => startPick('cross', c.k), !s.players[bt.net.uid].battle.some((b) => b.k !== c.k && card(b.id).type !== 'クロスギア')] : null,
      MAN([c.tapped ? 'アンタップ' : 'タップ', () => send({ t: 'tap', k: c.k, v: !c.tapped })]),
      c.under.length ? ['進化元を見る', () => { bt.modal = { kind: 'under', k: c.k }; render(); }] : null,
      !gear ? MAN(['一時効果を付ける…（このターン）', () => buffDialog(c)]) : null,
      R.tmp(s, c) ? MAN(['一時効果を外す', () => send({ t: 'buff', k: c.k, clear: true })]) : null,
      ...(mine ? R.grantedTT(s, c).map(({ src }) => { const why = R.playLock(s, x, bt.net.uid, 'tt') || cantAttackReason(c); const ok = !why; /* 攻撃できないクリーチャーは TT能力も使えない（公式Q&A 31896） */ return [`TT能力を使う（「${card(src.id).name}」の能力）${ok ? '' : `（${why}）`}`, () => send({ t: 'tap', k: c.k, v: true, as: 'tt', via: src.k }), !ok]; }) : []),
      mine && !gear && linesAt(x, 'tapAbility').length ? (() => { const why = R.playLock(s, x, bt.net.uid, 'tt') || cantAttackReason(c); return [why ? `TT能力を使う（${why}）` : 'TT能力を使う（攻撃するかわりにタップ）', () => send({ t: 'tap', k: c.k, v: true, as: 'tt' }), !!why]; })() : null,
      '-',
      MAN(['破壊する（墓地へ）', () => mv(c.k, 'grave', { as: 'destroy' })]),
      MAN(['手札に戻す', () => mv(c.k, 'hand')]),
      MAN(['マナゾーンに送る', () => mv(c.k, 'mana')]),
      MAN(['シールドに加える', () => mv(c.k, 'shield')]),
      MAN(['山札の上に置く', () => mv(c.k, 'deck', { pos: 'top' })]),
      MAN(['山札の下に置く', () => mv(c.k, 'deck', { pos: 'bottom' })]),
    ]);
  }
  function menuGear(e, g) {
    if (!manualOn()) return openMenu(e, '', []); // 手動操作だけのメニュー
    openMenu(e, card(g.id).name + '（クロス中）', [
      ['クロスを外す', () => send({ t: 'uncross', k: g.k })],
      [g.tapped ? 'アンタップ' : 'タップ', () => send({ t: 'tap', k: g.k, v: !g.tapped })],
      ['墓地へ', () => mv(g.k, 'grave')], ['手札に戻す', () => mv(g.k, 'hand')],
    ]);
  }
  function menuMana(e, c, mine) {
    if (!manualOn()) return openMenu(e, '', []); // 手動操作だけのメニュー
    openMenu(e, (mine ? '' : '相手の') + card(c.id).name + '（マナ）', [
      [c.tapped ? 'アンタップ' : 'タップ', () => send({ t: 'tap', k: c.k, v: !c.tapped })],
      '-',
      ['手札に戻す', () => mv(c.k, 'hand')], ['墓地へ', () => mv(c.k, 'grave')],
      mine ? ['バトルゾーンへ', () => mv(c.k, 'battle')] : null,
      ['シールドに加える', () => mv(c.k, 'shield')],
    ]);
  }
  function menuShield(e, c, mine) {
    if (!manualOn()) return openMenu(e, '', []); // 手動操作だけのメニュー
    openMenu(e, mine ? '自分のシールド' : '相手のシールド', [
      [mine ? '手札に加える（ブレイク）' : 'ブレイクする（相手の手札へ）', () => mv(c.k, 'hand')],
      !mine ? ['見る（元に戻す）', () => { send({ t: 'peekShield', k: c.k }); showCard(card(c.id)); }] : null,
      ['墓地へ', () => mv(c.k, 'grave')],
      mine ? ['山札の上に置く', () => mv(c.k, 'deck', { pos: 'top' })] : null,
    ]);
  }
  /** 枚数を聞く（1〜max）。やめたら null */
  function askNumber(...args) { return trackAsk(askNumber0(...args)); }
  /** 数を選ぶ。unit：入力欄の横に出す単位（「枚」など。'' なら単位なし） */
  function askNumber0(msg, value = 1, max = 10, unit = '枚') {
    return new Promise((resolve) => {
      const done = (v) => { pendingModal = null; closeModal(); resolve(v); };
      const input = h('input.text', { type: 'number', min: 1, max, value, style: 'width:8em' });
      const ok = () => { const v = Math.floor(+input.value); if (v >= 1 && v <= max) done(v); else input.focus(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
      const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
        h('p', { style: 'margin-top:0' }, msg), h('div.row', null, input, h('span.note', null, `${unit}（1〜${max}）`)),
        h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' }, h('button.btn', { onclick: () => done(null) }, 'やめる'), h('button.btn.primary', { onclick: ok }, '決定')));
      $('#modal').replaceChildren(box); $('#modal').classList.add('on');
      pendingModal = () => resolve(null);
      setTimeout(() => { input.focus(); input.select(); });
    });
  }
  const ZONE_CHOICES = [['hand', '手札'], ['mana', 'マナゾーン'], ['grave', '墓地'], ['shield', 'シールド'], ['battle', 'バトルゾーン']];

  function menuDeck(e) {
    if (!manualOn()) return openMenu(e, '', []); // 手動操作だけのメニュー
    const me = bt.state.players[bt.net.uid], empty = !me.deck.length, max = Math.min(10, me.deck.length || 1);
    openMenu(e, `自分の山札（${me.deck.length}枚）`, [
      ['1枚ドロー', () => send({ t: 'draw', n: 1 }), empty],
      ['枚数を指定してドロー', async () => { const n = await askNumber('何枚引きますか？', 2, max); if (n) send({ t: 'draw', n }); }, empty],
      '-',
      (() => { const lock = R.playLock(bt.state, { type: '', civ: [], text: [] }, bt.net.uid, 'look'); return ['山札をすべて見る（選んで移動）' + (lock ? `（${lock}）` : ''), () => { send({ t: 'look' }); bt.modal = { kind: 'deck' }; render(); }, empty || !!lock]; })(),
      ['上から枚数を指定して見る（選ぶ・並べ替える）', async () => {
        const n = await askNumber('山札の上から何枚見ますか？', 3, max); if (!n) return;
        send({ t: 'look', n }); bt.modal = { kind: 'deckTop', ks: me.deck.slice(0, n).map((c) => c.k) }; render();
      }, empty],
      ['シャッフル', () => send({ t: 'shuffle' })],
      '-',
      ['上から1枚を表向きにする', () => send({ t: 'revealTop', n: 1 }), empty],
      ['上から枚数を指定して表向きにする', async () => { const n = await askNumber('山札の上から何枚表向きにしますか？', 3, max); if (n) send({ t: 'revealTop', n }); }, empty],
      '-',
      ['上から1枚をシールドへ', () => send({ t: 'deckTop', to: 'shield', n: 1 }), empty],
      ['上から1枚をマナゾーンへ', () => send({ t: 'deckTop', to: 'mana', n: 1 }), empty],
      ['上から1枚を墓地へ', () => send({ t: 'deckTop', to: 'grave', n: 1 }), empty],
      ['上から枚数を指定して移動', async () => {
        const n = await askNumber('山札の上から何枚移動しますか？', 2, max); if (!n) return;
        const to = await askChoice(`山札の上から${n}枚をどこへ置きますか？`, [['', 'やめる'], ...ZONE_CHOICES.filter(([z]) => z !== 'battle' && z !== 'hand').map(([z, t]) => [z, t]), ['mana-t', 'マナゾーン（タップして）']]);
        if (to) send({ t: 'deckTop', to: to === 'mana-t' ? 'mana' : to, n, tapped: to === 'mana-t' });
      }, empty],
    ]);
  }
  function menuOppDeck(e, uid) {
    if (!manualOn()) return openMenu(e, '', []); // 手動操作だけのメニュー
    const p = bt.state.players[uid], empty = !p.deck.length;
    openMenu(e, `${p.name}の山札（${p.deck.length}枚）`, [
      ['山札を見る（選んで墓地に置かせる）', () => { send({ t: 'look', target: uid }); bt.modal = { kind: 'oppDeck', uid }; render(); }, empty],
      ['上から1枚を見る', () => { send({ t: 'look', target: uid, n: 1 }); bt.modal = { kind: 'oppDeck', uid, n: 1 }; render(); }, empty],
      ['シャッフルする', () => send({ t: 'shuffle', target: uid })],
    ]);
  }
  function menuOppHand(e, uid) {
    if (!manualOn()) return openMenu(e, '', []); // 手動操作だけのメニュー
    const p = bt.state.players[uid], empty = !p.hand.length;
    openMenu(e, `${p.name}の手札（${p.hand.length}枚）`, [
      ['見ないで1枚選び、捨てさせる', () => send({ t: 'randomDiscard', target: uid, n: 1 }), empty],
      ['見ないで枚数を指定して捨てさせる', async () => { const n = await askNumber('何枚捨てさせますか？（見ないで選ぶ）', 2, Math.min(10, p.hand.length || 1)); if (n) send({ t: 'randomDiscard', target: uid, n }); }, empty],
      ['手札を見る（選んで捨てさせる）', () => { send({ t: 'peekHand', target: uid }); bt.modal = { kind: 'oppHand', uid }; render(); }, empty],
      ['手札をすべて捨てさせる', async () => { if (await askConfirm(`${p.name}の手札${p.hand.length}枚をすべて捨てさせます。`, '捨てさせる')) send({ t: 'discardAll', target: uid }); }, empty],
    ]);
  }
  function menuMyHandAll(e) {
    if (!manualOn()) return openMenu(e, '', []); // 手動操作だけのメニュー
    const p = bt.state.players[bt.net.uid], empty = !p.hand.length;
    openMenu(e, `自分の手札（${p.hand.length}枚）`, [
      ['手札をすべて相手に見せる', () => send({ t: 'revealHand' }), empty],
      ['手札をすべて捨てる', async () => { if (await askConfirm(`手札${p.hand.length}枚をすべて捨てます。`, '捨てる')) send({ t: 'discardAll', target: bt.net.uid }); }, empty],
      ['手札をすべて山札に戻してシャッフル', async () => { if (await askConfirm(`手札${p.hand.length}枚をすべて山札に戻してシャッフルします。`, '戻す')) send({ t: 'handToDeck' }); }, empty],
    ]);
  }
  function menuReveal(e, c) {
    openMenu(e, card(c.id).name + '（公開中）', [
      ...ZONE_CHOICES.map(([z, t]) => [t + 'へ', () => mv(c.k, z)]),
      ['山札の上へ', () => mv(c.k, 'deck', { pos: 'top' })],
      ['山札の下へ', () => mv(c.k, 'deck', { pos: 'bottom' })],
    ]);
  }
  function menuRevealAll(e) {
    const n = bt.state.players[bt.net.uid].reveal.length;
    openMenu(e, `公開ゾーンの${n}枚をすべて`, [
      ['墓地へ', () => send({ t: 'moveAll', from: 'reveal', to: 'grave' })],
      ['手札へ', () => send({ t: 'moveAll', from: 'reveal', to: 'hand' })],
      ['マナゾーンへ', () => send({ t: 'moveAll', from: 'reveal', to: 'mana' })],
      ['山札の下へ', () => send({ t: 'moveAll', from: 'reveal', to: 'deck', pos: 'bottom' })],
      ['山札の上へ', () => send({ t: 'moveAll', from: 'reveal', to: 'deck', pos: 'top' })],
    ]);
  }

  /** ブロックする（粛清者アイザク：バトルの後でアンタップする自分のクリーチャーを1体選んでもよい） */
  async function blockWith(b) {
    const a = { t: 'block', k: b.k };
    // デジロン：手札の進化ではないブロッカーをタップして置き、かわりにバトルさせてもよい
    if (card(b.id).text.some((t) => /^このクリーチャーがブロックした時、進化クリーチャーではない、「ブロッカー」を持つクリーチャーを1体、自分の手札からバトルゾーンにタップして置いてもよい/.test(t))) {
      const me = bt.net.uid, cs = bt.state.players[me].hand.filter((x) => R.isCreature(card(x.id)) && !card(x.id).type.includes('進化') && card(x.id).text.some((t) => /^(?:(?:光|水|闇|火|自然|ドラゴン)・?)*ブロッカー/.test(t))).map((x) => ({ k: x.k, id: x.id, uid: me, zone: 'hand', label: '手札' }));
      if (cs.length) { const ks = await askPick(`「${card(b.id).name}」：かわりにバトルさせる手札のブロッカーを選んでください（選ばなくてもよい）`, cs, 0, 1); if (ks && ks.length) a.swap = ks[0]; }
    }
    if (card(b.id).text.some((t) => /^このクリーチャーがブロックする時、バトルゾーンにある自分のクリーチャーを1体選んでもよい。このクリーチャーのバトルの後、選んだクリーチャーをアンタップする/.test(t))) {
      const me = bt.net.uid, cs = bt.state.players[me].battle.filter((c) => R.isCreature(card(c.id))).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'battle', label: '自分' }));
      const ks = await askPick(`「${card(b.id).name}」：バトルの後でアンタップするクリーチャーを選んでください（選ばなくてもよい）`, cs, 0, 1);
      if (ks && ks.length) a.untapAfter = ks[0];
    }
    send(a);
  }
  /**
   * 攻撃のコスト（憤怒の猛将ダイダロス：自分の他のクリーチャーを1体墓地へ／金剛の超人：手札を1枚捨てる）。払えなければ false
   */
  async function attackCost(k) {
    const s = bt.state, me = bt.net.uid, f = DMBattle.find(s, k);
    if (!f) return true;
    const txt = card(f.card.id).text;
    if (txt.some((t) => /^バトルゾーンにある、自分の他のクリーチャー1体を自分の墓地に置かなければ、このクリーチャーは攻撃することができない/.test(t))) {
      const cs = s.players[me].battle.filter((c) => c.k !== k && R.isCreature(card(c.id))).map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'battle', label: '自分' }));
      if (!cs.length) { toast('墓地に置く自分の他のクリーチャーがいないので、攻撃できません'); return false; }
      const ks = await askPick(`「${card(f.card.id).name}」で攻撃するには、自分の他のクリーチャーを1体墓地に置きます`, cs, 1, 1);
      if (!ks || !ks.length) return false;
      mv(ks[0], 'grave'); await sleep(80);
    }
    if (txt.some((t) => /^攻撃のたびに手札を1枚捨てなければ、このクリーチャーは攻撃することができない/.test(t))) {
      const cs = s.players[me].hand.map((c) => ({ k: c.k, id: c.id, uid: me, zone: 'hand', label: '手札' }));
      if (!cs.length) { toast('捨てる手札がないので、攻撃できません'); return false; }
      const ks = await askPick(`「${card(f.card.id).name}」で攻撃するには、手札を1枚捨てます`, cs, 1, 1);
      if (!ks || !ks.length) return false;
      mv(ks[0], 'grave'); await sleep(80);
    }
    return true;
  }
  /** 対象を選ぶモード中にカードを押したとき */
  function pickTarget(target) {
    if (effLock()) { toast('効果の処理が終わるまで待ってください'); return; }
    const p = bt.pick; bt.pick = null;
    if (p.kind === 'attack') {
        const a = { t: 'attack', k: p.k, target };
        if (target === 'player' && p.shields) a.breaks = p.shields;
        if (attackHasFx(p.k, target)) a.hold = true; // 攻撃する時の効果を、ブロックの前に処理する
        attackCost(p.k).then((ok) => { if (ok) send(a); });
      }
    else if (p.kind === 'evolve') {
      const f = DMBattle.find(bt.state, p.k);
      // 進化V：1体目を選んだら、もう1体を選ぶ
      if (f && R.isEvoV(bt.state, f.card.id) && !p.first) { bt.pick = { ...p, first: target }; render(); return; }
      const a = p.first ? { t: 'evolve', k: p.k, onto: p.first, onto2: target, main: true } : { t: 'evolve', k: p.k, onto: target, main: true };
      payThen(p.k, '進化させる', (pay) => send(withPay(a, pay)));
    }
    else if (p.kind === 'cross') {
      const tf = DMBattle.find(bt.state, target);
      // ボルベルグ・クロス・ドラゴン：自分のクロスギアを、コストを支払わずにこのクリーチャーにクロスしてもよい
      if (tf && card(tf.card.id).text.some((t) => /^自分のクロスギアを、コストを支払わずにこのクリーチャーにクロスしてもよい/.test(t))) send({ t: 'cross', k: p.k, onto: target });
      else payThen(p.k, 'クロスする', (pay) => send(withPay({ t: 'cross', k: p.k, onto: target, main: true }, pay)), target);
    }
    render();
  }

  /** デッキを作ったときの並び順（カードのキー「座席:連番」の連番は、着席時のデッキの順番） */
  const byDeckOrder = (list) => list.slice().sort((a, b) => +a.k.split(':')[1] - +b.k.split(':')[1]);
  // 山札・墓地・進化元・相手の手札などの一覧（モーダル）。盤面が変わるたびに作り直す
  // カードを押すと、そのカードへの操作のメニューが出る
  function battleModal() {
    const s = bt.state, me = bt.net.uid, m = bt.modal;
    if (!m) return null;
    if (m.kind === 'pay') return payModal();
    const finish = (after) => { if (after) after(); bt.modal = null; pendingModal = null; closeModal(); render(); };
    const toTop = (c) => ['山札の上へ', () => mv(c.k, 'deck', { pos: 'top' })], toBottom = (c) => ['山札の下へ', () => mv(c.k, 'deck', { pos: 'bottom' })];
    const zoneOps = (c) => [['手札へ', () => mv(c.k, 'hand')], ['バトルへ', () => mv(c.k, 'battle')], ['マナへ', () => mv(c.k, 'mana')], ['墓地へ', () => mv(c.k, 'grave')], ['シールドへ', () => mv(c.k, 'shield')]];
    let title, list, ops, note = null, footer = [], numbered = false, arrangeable = false;
    if (m.kind === 'deck') {
      // 山札の順番（次に引くカード）が分からないように、デッキを作ったときの並び順で見せる
      const deck = s.players[me].deck;
      title = `自分の山札（${deck.length}枚・デッキの並び順で表示）`; list = byDeckOrder(deck);
      ops = (c) => [...zoneOps(c), toTop(c), toBottom(c)];
      footer = [['シャッフルして閉じる', () => finish(() => send({ t: 'shuffle' }))], ['閉じる', () => finish(), true]];
    } else if (m.kind === 'deckTop') {
      // 上からN枚：選んで移動したり、並べ替えて上か下に戻したりする
      const deck = s.players[me].deck;
      m.ks = m.ks.filter((k) => deck.some((c) => c.k === k));
      list = m.ks.map((k) => deck.find((c) => c.k === k)); numbered = true; arrangeable = true;
      title = `自分の山札の上から見たカード（${list.length}枚）`;
      if (m.topOnly) { // 「好きな順番で元に戻す」：並べ替えて上に戻すだけ
        note = '↑↓で並べ替えてから、山札の上に戻してください。';
        ops = () => [];
        footer = [['この順で山札の上に戻す', () => finish(() => list.length && send({ t: 'arrange', ks: m.ks, pos: 'top' })), true]];
      } else {
      note = '↑↓で並べ替えてから、下のボタンで山札の上か下に戻せます。カードごとに手札などへ移すこともできます。';
      ops = (c) => zoneOps(c);
      footer = [
        ['この順で山札の下に置く', () => finish(() => list.length && send({ t: 'arrange', ks: m.ks, pos: 'bottom' }))],
        ['そのまま閉じる', () => finish()],
        ['この順で山札の上に戻す', () => finish(() => list.length && send({ t: 'arrange', ks: m.ks, pos: 'top' })), true],
      ];
      }
    } else if (m.kind === 'grave') {
      const pl = s.players[m.uid], mine = m.uid === me;
      title = `${mine ? '自分' : pl.name}の墓地（${pl.grave.length}枚）`; list = pl.grave.slice().reverse();
      ops = (c) => [['手札へ', () => mv(c.k, 'hand')], ['バトルへ', () => mv(c.k, 'battle')], ['マナへ', () => mv(c.k, 'mana')], ['シールドへ', () => mv(c.k, 'shield')], mine ? toTop(c) : null, mine ? toBottom(c) : null].filter(Boolean);
      footer = [['閉じる', () => finish(), true]];
    } else if (m.kind === 'mana') {
      const pl = s.players[m.uid], mine = m.uid === me;
      title = `${mine ? '自分' : pl.name}のマナゾーン（${pl.mana.length}枚・使用可 ${pl.mana.filter((c) => !c.tapped).length}）`; list = pl.mana;
      ops = (c) => [[c.tapped ? 'アンタップ' : 'タップ', () => send({ t: 'tap', k: c.k, v: !c.tapped })], ['手札に戻す', () => mv(c.k, 'hand')], ['墓地へ', () => mv(c.k, 'grave')],
        mine ? ['バトルゾーンへ', () => mv(c.k, 'battle')] : null, ['シールドに加える', () => mv(c.k, 'shield')]].filter(Boolean);
      footer = [['閉じる', () => finish(), true]];
    } else if (m.kind === 'oppDeck') {
      const pl = s.players[m.uid];
      list = m.n ? pl.deck.slice(0, m.n) : byDeckOrder(pl.deck);
      title = m.n ? (m.n === 1 ? `${pl.name}の山札の一番上` : `${pl.name}の山札の上から${m.n}枚`) : `${pl.name}の山札（${pl.deck.length}枚・デッキの並び順で表示）`;
      note = 'この一覧はあなたの画面にだけ表示されています。';
      ops = (c) => (m.n ? [] : [['墓地に置かせる', () => send({ t: 'discard', k: c.k })]]);
      footer = m.n ? [['閉じる', () => finish(), true]] : [['シャッフルして閉じる', () => finish(() => send({ t: 'shuffle', target: m.uid })), true], ['閉じる', () => finish()]];
    } else if (m.kind === 'oppHand') {
      const pl = s.players[m.uid];
      title = `${pl.name}の手札（${pl.hand.length}枚）`; list = pl.hand;
      note = 'この一覧はあなたの画面にだけ表示されています。';
      ops = (c) => (m.look ? [] : [['捨てさせる', () => send({ t: 'discard', k: c.k })]]);
      footer = [['閉じる', () => finish(), true]];
    } else {
      const f = DMBattle.find(s, m.k);
      if (!f) { bt.modal = null; return null; }
      title = `「${card(f.card.id).name}」の進化元`; list = f.card.under;
      ops = (c) => [['墓地へ', () => mv(c.k, 'grave')], ['手札へ', () => mv(c.k, 'hand')], ['マナへ', () => mv(c.k, 'mana')]];
      footer = [['閉じる', () => finish(), true]];
    }
    const swap = (i, j) => { if (j < 0 || j >= m.ks.length) return; [m.ks[i], m.ks[j]] = [m.ks[j], m.ks[i]]; render(); };
    const box = h('div.box.wide', { onclick: (e) => { e.stopPropagation(); closeMenu(); }, style: '--civ:var(--accent)' },
      h('h2', { style: 'margin-top:0' }, title),
      note ? h('p.note', { style: 'margin-top:-6px' }, note) : null,
      list.length && !m.topOnly ? h('p.note', { style: 'margin:-4px 0 6px' }, 'カードを押すと操作を選べます') : null,
      list.length ? h('div.pile-list', null, list.map((c, i) => {
        const x = card(c.id), o = ops(c);
        return h('div.deck-row', { style: civStyle(x), 'data-cid': x.id, class: o.length ? 'clickable' : '', onclick: o.length ? (e) => openMenu(e, x.name, o) : null },
          numbered ? h('span.note', { style: 'width:22px' }, i + 1) : null,
          arrangeable ? [h('button.mini', { onclick: (e) => { e.stopPropagation(); swap(i, i - 1); }, disabled: i === 0, title: '上へ' }, '↑'), h('button.mini', { onclick: (e) => { e.stopPropagation(); swap(i, i + 1); }, disabled: i === list.length - 1, title: '下へ' }, '↓')] : null,
          h('span.cost', null, x.cost), h('span', { style: 'flex:1' }, x.name, m.kind === 'mana' ? h('span.note', null, '　' + x.type) : null),
          m.kind === 'mana' ? h('span.chip', { class: c.tapped ? '' : 'ok' }, c.tapped ? 'タップ' : '使用可') : null,
          o.length ? h('span.note', null, '▸') : null);
      })) : h('p.note', null, 'カードがありません'),
      h('div.row', { style: 'justify-content:flex-end;margin-top:12px;gap:8px' },
        footer.map(([t, f, primary]) => h(primary ? 'button.btn.primary' : 'button.btn', { onclick: f }, t))));
    $('#modal').replaceChildren(box); $('#modal').classList.add('on');
    pendingModal = () => { bt.modal = null; };
    return null;
  }

  function sideView(uid) {
    const s = bt.state, me = bt.net.uid, mine = uid === me, p = s.players[uid], pick = bt.pick;
    // 観戦者：操作のメニューは出さない。下側に1人目を置く。伏せられた手札・シールドはマウスを乗せると見える（決着後はプレイヤーも）
    const spect = !s.order.includes(me), near = mine || (spect && uid === s.order[0]), peek = spect || !!s.winner;
    const online = bt.players[uid] && bt.players[uid].online;
    const pickable = (c) => {
      if (!pick) return false;
      if (pick.kind === 'attack') {
        // 攻撃できるのは相手のタップされているクリーチャー
        const a = DMBattle.find(s, pick.k);
        if (mine || card(c.id).type === 'クロスギア' || !a || R.cantAttackCreature(card(a.card.id))) return false;
        // 「攻撃できない」や召喚酔いを一時効果で無視しているときは、相手プレイヤーだけ
        if (R.cantAttack(s, a.card) || R.sick(s, a.card)) return false;
        const forced = R.forcedTargets(s, a.card);
        if (forced.length) return forced.includes(c.k); // 攻撃しなければならないクリーチャーがいる
        return R.canAttackCreature(s, a.card, c);
      }
      if (pick.kind === 'evolve') {
        const f = DMBattle.find(s, pick.k), first = pick.first && DMBattle.find(s, pick.first);
        if (!mine || c.k === pick.k || card(c.id).type === 'クロスギア' || !f) return false;
        return first ? c.k !== pick.first && R.evoOk(s, f.card.id, first.card, me, c) : R.evoOk(s, f.card.id, c, me);
      }
      if (pick.kind === 'cross') return mine && c.k !== pick.k && card(c.id).type !== 'クロスギア';
      return false;
    };
    const duel = !!bt.duelView, myTurn = s.active === me && !s.winner;
    const isCr = (c) => R.isCreature(card(c.id));
    const sickNow = (c) => isCr(c) && !c.tapped && s.active === uid && R.sick(s, c) && R.anyPlayer(s, c) < 2;
    const battleCard = (c) => bcard(c, {
      power: card(c.id).type !== 'クロスギア' ? R.power(s, c) : null,
      active: ['WS', 'MM', 'AC', 'TR'].filter((p) => card(c.id).text.some((t) => t.startsWith(p)) && R.prefixActive(s, p, c)),
      tmp: R.tmp(s, c),
      must: card(c.id).type !== 'クロスギア' && R.mustAttack(s, c),
      blocker: duel && isCr(c) && R.blocker(s, c),
      canAtk: duel && mine && myTurn && !pick && isCr(c) && !cantAttackReason(c),
      sick: duel && sickNow(c),
      noGears: duel,
      cls: pickable(c) ? 'target' : (pick && pick.k === c.k ? 'picking' : '') + (s.pending && s.pending.k === c.k ? ' attacking' : '') + (s.pending && (s.pending.target === c.k || s.pending.blocker === c.k) ? ' attacked' : ''),
      onclick: spect ? null : (e) => (pickable(c) ? pickTarget(c.k) : pick ? null : menuBattle(e, c, mine)),
      onGear: spect ? null : (e, g) => menuGear(e, g),
    });
    // 対戦中：クロスしたクリーチャーとクロスギアは、枠で囲んで線でつなぐ
    const battleItem = (c) => (duel && c.gears && c.gears.length
      ? h('div.xgroup', { title: `クロス中：${card(c.id).name} ＋ ${c.gears.map((g) => card(g.id).name).join('・')}` }, h('span.xg-tag', null, 'クロス'), battleCard(c),
        c.gears.map((g) => [h('span.xg-link', { 'aria-hidden': 'true' }, h('i', null, '✕')), bcard(g, { onclick: spect ? null : (e) => (pick ? null : menuGear(e, g)) })]))
      : battleCard(c));
    const fzB = fxZoneAttr(uid, 'battle');
    const battle = h('div.zone.battle-zone', { 'data-z': uid + ':battle', class: fzB.cls, style: fzB.style }, h('div.zone-label', null, 'バトルゾーン'),
      h('div.zone-cards', null, (() => { const row = mvShieldRow(uid, p.battle, 'battle'); return row.length ? row.map(({ c, slot, w, h: hh }) => (slot ? h('div.mv-slot', { 'aria-hidden': 'true', style: `width:${w}px;height:${hh}px` }) : battleItem(c, p.battle.indexOf(c)))) : h('span.zone-empty', null, '—'); })()));
    const fzS = fxZoneAttr(uid, 'shield');
    const shields = h('div.zone.shield-zone', { 'data-z': uid + ':shield', class: (duel ? 'fit ' : '') + fzS.cls, style: fzS.style }, duel ? null : h('div.zone-label', null, `シールド ${p.shield.length}`),
      h('div.zone-cards', null, mvShieldRow(uid, p.shield).map(({ c, slot }, i) => {
        if (slot) return h('div.shield-slot', { 'aria-hidden': 'true' });
        i = p.shield.indexOf(c);
        const ai = !mine && pick && pick.kind === 'attack' ? attackInfo() : null;
        const selectable = ai && ai.canPlayer;
        if (c.up) return bcard(c, { cls: 'shield-up' + (selectable ? (pick.shields.includes(c.k) ? ' target chosen' : ' target') : ''), onclick: spect ? null : (e) => (selectable ? toggleShield(c.k) : pick ? null : menuShield(e, c, mine)) }); // 表向きのシールド
        return bcard(c, { back: true, label: i + 1, added: duel, peek,
          cls: selectable ? (pick.shields.includes(c.k) ? 'target chosen' : 'target') : '',
          onclick: spect ? null : (e) => (selectable ? toggleShield(c.k) : pick ? null : menuShield(e, c, mine)) });
      })));
    const usable = p.mana.filter((c) => !c.tapped).length;
    const civCount = {};
    for (const c of p.mana) for (const cv of card(c.id).civ) civCount[cv] = (civCount[cv] || 0) + 1;
    const civSummary = ['光', '水', '闇', '火', '自然'].filter((cv) => civCount[cv]).map((cv) => cv + civCount[cv]).join('・');
    // 対戦中のマナ：文明の色の小さな札。押すとマナの一覧を開く
    const mana = duel
      ? h('div.zone.mana-zone.compact.clickable', { 'data-z': uid + ':mana', class: fxZoneAttr(uid, 'mana').cls, style: fxZoneAttr(uid, 'mana').style, onclick: () => { if (pick) return; bt.modal = { kind: 'mana', uid }; render(); }, title: '押すとマナゾーンの一覧を開きます' },
        h('div.zone-label', null, `マナ ${p.mana.length}（使用可 ${usable}）`, civSummary ? h('span.civ-sum', null, civSummary) : null, h('span.list-hint', null, '一覧 ▸')),
        h('div.mana-tiles', null, p.mana.map((c) => { const x = card(c.id); return h('span.mana-tile', { class: [c.tapped ? 'tapped' : '', x.civ.length > 1 ? 'multi' : '', mvWaitCls(c)].join(' '), style: civStyle(x), 'data-cid': x.id, 'data-k': c.k }, x.civ.length > 1 ? '多' : CIV_CHAR[x.civ[0]]); })))
      : h('div.zone.mana-zone', { 'data-z': uid + ':mana' },
        h('div.zone-label', null, `マナ ${p.mana.length}（使用可 ${usable}）`),
        h('div.zone-cards.small', null, p.mana.map((c) => bcard(c, { onclick: (e) => (pick ? null : menuMana(e, c, mine)) }))));
    const piles = h('div.piles', { class: mine && bt.pileControls ? 'with-controls' : '' },
      h('div.pile', { 'data-z': uid + ':deck', class: fxZoneAttr(uid, 'deck').cls + (spect ? '' : ' clickable'), style: fxZoneAttr(uid, 'deck').style, onclick: spect ? null : (e) => (pick ? null : mine ? menuDeck(e) : menuOppDeck(e, uid)) }, h('b', null, p.deck.length), h('span', null, '山札')),
      h('div.pile.clickable', { 'data-z': uid + ':grave', class: fxZoneAttr(uid, 'grave').cls, style: fxZoneAttr(uid, 'grave').style, onclick: () => { bt.modal = { kind: 'grave', uid }; render(); } }, h('b', null, p.grave.length), h('span', null, '墓地'),
        p.grave.length ? h('small', { 'data-cid': p.grave[p.grave.length - 1].id }, card(p.grave[p.grave.length - 1].id).name) : null),
      mine ? bt.pileControls : null);
    // 手札：いまのマナで使えるカードの縁を光らせる（自分のターン中だけ）。使えないカードは通常表示
    const freeMana = p.mana.filter((c) => !c.tapped), freeCivs = freeMana.map((c) => manaCivOf(c, me));
    const playable = (c) => {
      if (!duel || !mine || !myTurn || s.pending) return null;
      const x = card(c.id), as = R.isCreature(x) ? 'summon' : x.type === '呪文' ? 'cast' : 'generate';
      // 多色のマナ1枚は1文明分：文明ごとに別のマナを割り当てられるか
      return R.payCost(s, x, me) <= freeMana.length && Object.keys(R.civMatch(freeCivs, x.civ)).length === new Set(x.civ).size && !R.playLock(s, x, me, as);
    };
    const hand = mine
      ? h('div.zone.hand-zone', { 'data-z': uid + ':hand', class: (duel ? 'fit ' : '') + fxZoneAttr(uid, 'hand').cls, style: fxZoneAttr(uid, 'hand').style }, h('div.zone-label', null, `手札 ${p.hand.length}`, h('button.mini', { style: 'margin-left:8px', onclick: (e) => menuMyHandAll(e) }, '手札全体の操作')),
        h('div.zone-cards', null, p.hand.map((c) => bcard(c, { playable: playable(c), onclick: (e) => (pick ? null : menuHand(e, c)) }))))
      : h('div.zone.hand-zone.opp', { 'data-z': uid + ':hand', class: (duel ? 'fit ' : '') + (spect ? '' : 'clickable ') + fxZoneAttr(uid, 'hand').cls, style: fxZoneAttr(uid, 'hand').style, onclick: spect ? null : (e) => (pick ? null : menuOppHand(e, uid)), title: spect ? 'マウスを乗せると中身が見えます（観戦中）' : peek ? 'マウスを乗せると中身が見えます（決着後）' : '押すと相手の手札への操作（捨てさせる・見る）' }, h('div.zone-label', null, `手札 ${p.hand.length}`),
        h('div.zone-cards.small', null, p.hand.map((c) => bcard(peek ? c : null, { back: true, peek }))));
    const reveal = p.reveal.length ? h('div.zone.reveal-zone', { 'data-z': uid + ':reveal' },
      h('div.zone-label', null, `公開中 ${p.reveal.length}枚（表向き）`, mine ? h('button.mini', { style: 'margin-left:8px', onclick: (e) => menuRevealAll(e) }, 'すべてまとめて移動') : null),
      h('div.zone-cards', null, p.reveal.map((c) => bcard(c, { onclick: mine ? (e) => (pick ? null : menuReveal(e, c)) : null })))) : null;
    const chips = [p.unowned ? h('span.chip.warn', null, '未所持カードを含む') : null,
      s.active === uid && !s.winner ? h('span.chip', null, 'ターン中') : null,
      ...R.playerFxOf(s, uid, 'protect').map((x) => h('span.chip', { title: '次のターンのはじめまで' + (x.src ? `（「${card(x.src).name}」）` : '') }, `🛡 ${x.civ}のクリーチャーに攻撃されない`)),
      R.playerFxOf(s, uid, 'noCharge').length ? h('span.chip.warn', { title: '次のターンのはじめまで' }, '手札をマナに置けない') : null];
    if (duel) {
      // 左の列：プレイヤー情報（隠すと細い帯になり、その分プレイエリアが広がる）
      const toggle = () => { bt.infoHidden = !bt.infoHidden; localStorage.setItem('dm-duel-info', bt.infoHidden ? 'hidden' : 'shown'); render(); };
      const info = bt.infoHidden
        ? h('div.side-info.folded', null, h('button.fold-btn', { onclick: toggle, title: 'プレイヤー情報を表示', 'aria-label': 'プレイヤー情報を表示' }, '▶'),
          h('i.dot', { class: online ? 'on' : '' }), h('span.v-name', { class: s.active === uid && !s.winner ? 'active' : '' }, p.name))
        : h('div.side-info', { class: s.active === uid && !s.winner ? 'active' : '' },
          h('div.info-name', null, h('b', null, h('i.dot', { class: online ? 'on' : '' }), p.name, mine ? '（あなた）' : ''),
            h('button.fold-btn', { onclick: toggle, title: 'プレイヤー情報を隠す', 'aria-label': 'プレイヤー情報を隠す' }, '◀')),
          h('div.note', null, `「${p.deckName}」`), h('div.info-chips', null, chips),
          h('div.info-count', null, `手札 ${p.hand.length}・シールド ${p.shield.length}・マナ ${p.mana.length}`));
      const main = h('div.side-main', null, near ? [reveal, battle, shields, mana, hand] : [hand, mana, shields, battle, reveal]);
      return h('div.side.duel-side', { class: [near ? 'me' : 'opp', bt.infoHidden ? 'info-folded' : ''].join(' ') }, info, main, piles);
    }
    const head = h('div.side-head', { class: s.active === uid && !s.winner ? 'active' : '' },
      h('b', null, h('i.dot', { class: online ? 'on' : '' }), p.name, mine ? '（あなた）' : ''),
      h('span.note', null, `「${p.deckName}」`), ...chips);
    const main = h('div.side-main', null,
      mine ? [reveal, battle, h('div.zone-pair', null, shields, mana), hand] : [hand, h('div.zone-pair', null, shields, mana), battle, reveal]);
    return h('div.side', { class: mine ? 'me' : 'opp' }, mine ? null : head, h('div.side-body', null, main, piles), mine ? head : null);
  }

  /** いまのステップ（ターン表示の隣に出す） */
  function stepLabel(s) {
    const pd = s.pending;
    if (pd) return '攻撃ステップ' + ({ attackFx: ' › 攻撃する時の効果', block: ' › ブロッククリーチャー指定', resolve: ' › バトル・ブレイク', trigger: ' › S・トリガー', break: ' › ブレイク' }[pd.stage] || '');
    if (bt.endingTurn && s.active === bt.net.uid) return 'ターン終了ステップ';
    const p = s.players[s.active];
    if (!p) return '';
    const st = R.stepOf(s, s.active);
    if (st === 'attack') return '攻撃ステップ';
    if (st === 'main' || p.charged) return 'メインステップ';
    return 'マナチャージステップ';
  }
  /** 相手が何をしているか（待っている理由） */
  function oppStatus() {
    const s = bt.state, me = bt.net.uid, pd = s.pending;
    if (s.winner) return null;
    let t = null;
    if (pd && pd.stage === 'attackFx' && pd.by !== me) t = `${s.players[pd.by].name} が攻撃する時の効果を処理しています…`;
    else if (pd && pd.stage === 'block' && pd.def !== me) t = `${s.players[pd.def].name} がブロックするか選んでいます…`;
    else if (pd && pd.stage === 'defPick' && pd.def !== me) t = `${s.players[pd.def].name} がブレイクされるシールドを選んでいます…`;
    else if (pd && pd.stage === 'guard' && pd.def !== me) t = `${s.players[pd.def].name} がシールドを守るか選んでいます…`;
    else if (pd && pd.stage === 'trigger' && pd.def !== me) t = `${s.players[pd.def].name} が S・トリガーを使うか選んでいます…`;
    else if (pd && (pd.stage === 'aqua' || pd.stage === 'bbPick') && (pd.aquaDef ? pd.def : pd.by) !== me) t = `${s.players[pd.aquaDef ? pd.def : pd.by].name} がシールドを選んでいます…`;
    else if (pd && pd.stage === 'resolve' && pd.by !== me) t = `${s.players[pd.by].name} がブレイクするシールドを選んでいます…`;
    else if (s.ssPending && s.ssPending.uid && s.ssPending.uid !== me) t = '相手がサイレントスキルを使うか選んでいます…';
    return t ? h('span.opp-status', null, t) : null;
  }
  /** 直前の発動（新しい順）。ログの「発動」の行と、そのあとに続く結果の行 */
  function historyList(s) {
    const L = s.log, out = [];
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      if (!l.ev || l.game !== s.game) continue;
      const res = [];
      for (let j = i + 1; j < L.length && res.length < 4; j++) {
        const m = L[j];
        if (m.ev || m.turn !== l.turn) break;
        if (m.chat || m.sep || m.undo || m.warn) continue;
        res.push(m.text);
      }
      out.push({ i, cid: l.ev.cid, kind: l.ev.kind, trig: l.ev.trig, by: l.by, turn: l.turn, text: l.text, res });
    }
    return out.reverse();
  }
  /** 発動の種類ごとに、その時に使う能力の文章（2行まで） */
  function evEffect(x, kind) {
    const t = x.text || [];
    const lines = kind === 'TT' ? t.filter((l) => /^TT/.test(l))
      : x.type === '呪文' ? t.filter((l) => !/^S・トリガー/.test(l))
      : R.isCreature(x) ? t.filter((l) => /出た時|召喚した時|バトルゾーンに出/.test(l))
      : t.filter((l) => !/^S・トリガー/.test(l));
    return lines.slice(0, 2);
  }
  /** カードがいまどこにあるか（右の欄の詳細に出す） */
  function whereText(k) {
    const s = bt.state, f = k != null ? DMBattle.find(s, isNaN(+k) ? k : +k) || DMBattle.find(s, k) : null;
    if (!f) return '';
    const who = s.players[f.p] ? s.players[f.p].name : '';
    const zone = { battle: 'バトルゾーン', mana: 'マナゾーン', hand: '手札', grave: '墓地', shield: 'シールド', deck: '山札', reveal: '公開中' }[f.zone] || '';
    const parts = [`${who} の${zone}`];
    if (f.parent) parts.push('クロスギア（クロス中）');
    if (f.zone === 'battle' || f.zone === 'mana') parts.push(f.card.tapped ? 'タップされている' : 'タップされていない');
    if (f.zone === 'battle' && R.isCreature(card(f.card.id))) parts.push(`いまのパワー ${R.power(s, f.card)}`);
    if (f.card.gears && f.card.gears.length) parts.push('クロス中：' + f.card.gears.map((g) => card(g.id).name).join('・'));
    return parts.join('・');
  }
  // ---------- キーワード能力の説明（右の欄のカード詳細で、キーワードを押すと出す） ----------
  const KW_CIVS = '(?:(?:光|水|闇|火|自然)・?)';
  const KW_HELP = [
    [/^S・トリガーX$/, 'S・トリガーX', 'クロスギアの能力。シールドからブレイクされて手札に加わる時、コストを支払わずにすぐジェネレートし、自分のクリーチャー1体にクロスできる（自分のクリーチャーがいればクロスまで行う）。'],
    [/^S・トリガー$/, 'S・トリガー', 'このカードがシールドからブレイクされて手札に加わる時、コストを支払わずにすぐ使える（クリーチャーなら召喚、呪文なら唱える）。'],
    [/^W・ブレイカー$/, 'W・ブレイカー', 'シールドを攻撃した時、シールドを2枚ブレイクする。'],
    [/^T・ブレイカー$/, 'T・ブレイカー', 'シールドを攻撃した時、シールドを3枚ブレイクする。'],
    [/^クルー・ブレイカー$/, 'クルー・ブレイカー', 'シールドを攻撃した時、「：」の後に書かれたもの（種族など）が自分のバトルゾーンに他にいる数だけ、ブレイクするシールドが増える。'],
    [new RegExp('^' + KW_CIVS + '+ブロッカー$|^ドラゴン・ブロッカー$'), '文明・種族つきのブロッカー', '書かれた文明（または種族）のクリーチャーの攻撃だけをブロックできるブロッカー。'],
    [/^ブロッカー$/, 'ブロッカー', '相手のクリーチャーが攻撃してきた時、このクリーチャーをタップして、かわりに攻撃を受けられる（ブロック）。ブロックすると、攻撃してきたクリーチャーとバトルする。'],
    [/^スピードアタッカー$/, 'スピードアタッカー', 'バトルゾーンに出たターンでも攻撃できる（召喚酔いしない）。'],
    [/^パワーアタッカー/, 'パワーアタッカー', '攻撃している間だけ、パワーが「+」の後の数だけ大きくなる。'],
    [new RegExp('^' + KW_CIVS + '+スレイヤー$'), '文明つきのスレイヤー', '書かれた文明のクリーチャーとバトルした時、バトルの後で相手のクリーチャーを破壊する。'],
    [/^スレイヤー$/, 'スレイヤー', 'このクリーチャーがバトルした時、勝ち負けに関係なく、バトルの後で相手のクリーチャーを破壊する。'],
    [/^(?:光|水|闇|火|自然)ステルス$/, 'ステルス', '相手のマナゾーンに書かれた文明のカードが1枚でもあれば、このクリーチャーはブロックされない。'],
    [/^セイバー$/, 'セイバー', '「：」の後に書かれたもの（種族など）を持つ自分のクリーチャーが破壊される時、かわりにこのクリーチャーを破壊してもよい。'],
    [/^G・ゼロ$/, 'G・ゼロ', '書かれた条件を満たしていれば、コストを支払わずに召喚できる。'],
    [/^シンパシー$/, 'シンパシー', '「：」の後に書かれたもの（種族など）が自分のバトルゾーンにいる数だけ、このクリーチャーを召喚するコストが少なくなる。ただし、コストは1より少なくはならない。'],
    [/^チャージャー$/, 'チャージャー', 'この呪文を唱えた後、墓地に置くかわりにマナゾーンに置く。'],
    [/^(?:サイレントスキル|SS)$/, 'サイレントスキル（SS）', '自分のターンのはじめに、タップされているこのクリーチャーをアンタップしないことにすると、かわりに「SS−」の能力を使える（タップしたまま）。'],
    [/^TT$/, 'タップ・トリガー（TT）', '攻撃するかわりに、このクリーチャーをタップして「TT−」の能力を使える。召喚酔いの間や、攻撃できないクリーチャーは使えない。'],
    [/^(?:サバイバー|SV)$/, 'サバイバー（SV）', 'サバイバーは、自分のバトルゾーンにいる他のサバイバーの「SV−」の能力もすべて持つ。'],
    [/^(?:ウェーブストライカー|WS)$/, 'ウェーブストライカー（WS）', '自分のバトルゾーンにウェーブストライカーが3体以上（このクリーチャーも数える）いる時、「WS−」の能力が働く。'],
    [/^(?:メタモーフ|MM)$/, 'メタモーフ（MM）', '自分のマナゾーンにカードが7枚以上ある時、「MM−」の能力が働く。'],
    [/^(?:アクセル|AC)$/, 'アクセル（AC）', 'このクリーチャーにクロスギアがクロスされている時、「AC−」の能力が働く。'],
    [/^(?:ターボラッシュ|TR)$/, 'ターボラッシュ（TR）', 'このターンに自分の他のクリーチャーがシールドをブレイクしていれば、このターンの間「TR−」の能力が働く。'],
    [/^進化V?$/, '進化', '「進化−」に書かれたクリーチャーの上に重ねて出す（下のカードは進化元になる）。進化クリーチャーは出たターンでも攻撃できる。'],
  ];
  /** ヘルプの項目 → キーワード能力の絞り込みのキー（DMEffects.KEYWORDS の key） */
  const KW_HELP_KEY = { 'S・トリガーX': 'striggerx', 'S・トリガー': 'strigger', 'W・ブレイカー': 'wbreaker', 'T・ブレイカー': 'tbreaker', 'クルー・ブレイカー': 'crewbreaker',
    '文明・種族つきのブロッカー': 'blocker', 'ブロッカー': 'blocker', 'スピードアタッカー': 'speed', 'パワーアタッカー': 'power', '文明つきのスレイヤー': 'slayer', 'スレイヤー': 'slayer',
    'ステルス': 'stealth', 'セイバー': 'saver', 'G・ゼロ': 'gzero', 'シンパシー': 'sympathy', 'チャージャー': 'charger', 'サイレントスキル（SS）': 'ss', 'タップ・トリガー（TT）': 'tt',
    'サバイバー（SV）': 'sv', 'ウェーブストライカー（WS）': 'ws', 'メタモーフ（MM）': 'mm', 'アクセル（AC）': 'ac', 'ターボラッシュ（TR）': 'tr', '進化': 'evolution' };
  /** デッキ作成画面の「？ 説明」：キーワード能力の一覧から選んで説明を見る窓。onFilter(key) で一覧を絞り込む（「遊び方」からは絞り込みなし） */
  function showKwHelp(i, onFilter) {
    const it = KW_HELP[i], key = KW_HELP_KEY[it[1]];
    const ex = key ? ORIGINALS.filter((c) => kwOf(c).includes(key)).slice(0, 3) : [];
    const groups = [['基本のキーワード', (x) => !/（/.test(x[1])], ['「○○−」がつく能力', (x) => /（/.test(x[1])]];
    const box = h('div.box.kwbox', { onclick: (e) => e.stopPropagation() },
      h('div.kw-hd', null, h('b', null, 'キーワード能力の説明'), h('span.note', null, '左から選ぶと説明が出ます'), h('button.btn.kw-x', { onclick: closeModal }, '閉じる')),
      h('div.kw-list', null, groups.map(([g, f]) => [h('div.kw-grp', null, g),
        KW_HELP.map((x, j) => f(x) ? h('button', { class: j === i ? 'on' : '', onclick: () => showKwHelp(j, onFilter) }, x[1]) : null)])),
      h('div.kw-body', null, h('h3', null, it[1]), h('div.kw-help', null, it[2]),
        ex.length ? [h('div.note', { style: 'margin-top:14px' }, 'この能力を持つカードの例'),
          h('div.kw-exs', null, ex.map((c) => h('span.kw-ex', { style: civStyle(c), 'data-cid': c.id }, c.name)))] : null,
        key && onFilter ? h('button.btn.primary', { style: 'margin-top:4px', onclick: () => { closeModal(); onFilter(key); } }, 'この能力で一覧を絞り込む') : null));
    $('#modal').replaceChildren(box); $('#modal').classList.add('on');
  }
  const KW_SCAN = new RegExp('(S・トリガーX|S・トリガー|W・ブレイカー|T・ブレイカー|クルー・ブレイカー|' + KW_CIVS + '*(?:ドラゴン・)?ブロッカー|スピードアタッカー|パワーアタッカー(?:\\+\\d+)?|' + KW_CIVS + '*スレイヤー|(?:光|水|闇|火|自然)ステルス|セイバー|G・ゼロ|シンパシー|チャージャー|サイレントスキル|ウェーブストライカー|メタモーフ|アクセル|ターボラッシュ|サバイバー|^(?:SS|TT|SV|WS|MM|AC|TR)(?=[−－―-])|^進化V?(?=[−－―：:-]))', 'g');
  const kwHelpOf = (w) => KW_HELP.find(([re]) => re.test(w));
  /** 能力の文の中のキーワード能力を、押すと説明が出るボタンにする（《カード名》の中は対象外） */
  function kwText(t, cid, sel = bt.kwHelp, pick = (v) => { bt.kwHelp = v; render(); }) {
    const out = [];
    for (const seg of t.split(/(《[^》]*》)/)) {
      if (/^《/.test(seg)) { out.push(seg); continue; }
      let last = 0;
      for (const m of seg.matchAll(KW_SCAN)) {
        const hp = kwHelpOf(m[0]); if (!hp) continue;
        out.push(seg.slice(last, m.index));
        const on = sel && sel.cid === cid && sel.w === m[0];
        out.push(h('button.kw-link', { class: on ? 'on' : '', title: 'キーワード能力の説明を表示', onclick: (e) => { e.stopPropagation(); pick(on ? null : { cid, w: m[0] }); } }, m[0]));
        last = m.index + m[0].length;
      }
      out.push(seg.slice(last));
    }
    return out;
  }
  function cardDetail(x, where) {
    const open = bt.kwHelp && bt.kwHelp.cid === x.id ? kwHelpOf(bt.kwHelp.w) : null;
    return h('div.cd', { style: civStyle(x) },
      h('div.cd-head', null, h('span.cost', null, x.cost), h('div', null, h('b', null, x.name), x.ruby ? h('div.cd-ruby', null, x.ruby) : null)),
      h('div.cd-chips', null, [x.civ.join('/'), x.type, ...(x.races || []), x.power ? 'パワー ' + x.power : null].filter(Boolean).map((t) => h('span.chip', null, t))),
      h('div.cd-text', null, x.text.length ? x.text.map((t) => h('p', null, kwText(t, x.id))) : h('p.note', null, '（能力なし）')),
      open ? h('div.kw-help', null, h('b', null, open[1]), h('div', null, open[2])) : null,
      where ? h('div.note.cd-where', null, where) : null);
  }
  /** 対戦中の右の欄：上＝カード詳細／直前の発動のタブ、下＝ログとチャット */
  function duelSidePanel(head, chatIn) {
    const s = bt.state, me = bt.net.uid;
    const hist = historyList(s);
    if (bt.sideTab === 'h') bt.histSeen = hist.length;
    const unseen = bt.sideTab === 'h' ? 0 : Math.max(0, hist.length - bt.histSeen);
    const tab = (k, label) => h('button.side-tab', { class: bt.sideTab === k ? 'on' : '', role: 'tab', onclick: () => { bt.sideTab = k; if (k === 'h') bt.histSel = null; render(); } }, label);
    let body;
    if (bt.sideTab === 'd') {
      body = bt.detail && card(bt.detail.cid)
        ? cardDetail(card(bt.detail.cid), whereText(bt.detail.k))
        : h('p.note', { style: 'margin:0' }, '盤面のカードをクリックすると、ここに詳細が出ます。');
    } else if (bt.histSel != null && hist.find((e) => e.i === bt.histSel)) {
      const e = hist.find((x) => x.i === bt.histSel), x = card(e.cid);
      body = [h('button.link-btn', { onclick: () => { bt.histSel = null; render(); } }, '← 発動の一覧に戻る'), cardDetail(x, ''),
        h('div.ev-table', null,
          h('span.k', null, '使った人'), h('span', null, `${(s.players[e.by] || {}).name || '?'}・T${e.turn}`),
          h('span.k', null, 'きっかけ'), h('span', null, e.trig || e.kind),
          e.res.length ? [h('span.k', null, '結果'), h('span', null, e.res.map((t) => h('div', null, t)))] : [h('span.k', null, '結果'), h('span.note', null, '（このあとの処理はありません）')])];
    } else {
      body = hist.length ? hist.slice(0, 12).map((e, n) => {
        const x = card(e.cid), mine = e.by === me;
        return h('button.ev-item', { class: n === 0 ? 'latest' : '', style: civStyle(x), onclick: () => { bt.histSel = e.i; render(); } },
          h('span.ev-top', null, h('span.ev-kind', null, e.kind), h('b', null, x.name), h('span', { style: 'flex:1' }), h('span.ev-who', null, `${(s.players[e.by] || {}).name || '?'}・T${e.turn}`)),
          evEffect(x, e.kind).map((t) => h('span.ev-eff', null, t)),
          e.res.length ? h('span.ev-res', { class: mine ? 'mine' : 'theirs' }, '→ ' + e.res[e.res.length - 1]) : null);
      }) : h('p.note', { style: 'margin:0' }, 'まだ発動したカードはありません。');
    }
    return h('div.panel.log-panel.duel-side-panel', null, head,
      h('div.side-detail', null,
        h('div.side-tabs', { role: 'tablist' }, tab('d', 'カード詳細'), tab('h', ['直前の発動', unseen ? h('span.badge-n', null, unseen) : null])),
        h('div.side-body2', null, body)),
      h('div.log-title', null, 'ログ'),
      h('div.battle-log', null, renderLog(s, me)), chatIn);
  }
  /** 戦績「A 2 - 1 B」（終わった対戦。includeCurrent で今決着した対戦も含める） */
  function scoreText(s, includeCurrent) {
    const res = s.results.slice();
    if (includeCurrent && s.winner && s.players[s.winner]) res.push({ winner: s.players[s.winner].name });
    if (includeCurrent && s.winner === 'draw') res.push({ winner: '引き分け' });
    if (!res.length) return '';
    const draws = res.filter((r) => r.winner === '引き分け').length;
    const names = [...new Set([...s.order.map((u) => s.players[u].name), ...res.map((r) => r.winner).filter((n) => n !== '引き分け')])];
    const win = (n) => res.filter((r) => r.winner === n).length;
    return (names.length === 2 ? `${names[0]} ${win(names[0])} - ${win(names[1])} ${names[1]}` : names.map((n) => `${n} ${win(n)}勝`).join('・')) + (draws ? `（引き分け${draws}）` : '');
  }
  /** ログ（新しい順）。ターンが変わるところに区切り、自分と相手で色分け */
  function renderLog(s, me) {
    const out = [];
    let key = null;
    for (const l of s.log.slice().reverse()) {
      const k = l.game + '/' + l.turn;
      if (k !== key) {
        if (l.turn > 0) out.push(h('div.log-turn', null, `ターン${l.turn}${l.turnOf ? '（' + l.turnOf + '）' : ''}${s.game > 1 ? `・第${l.game}戦` : ''}`));
        key = k;
      }
      const side = l.by ? (l.by === me ? 'mine' : 'theirs') : 'sys';
      out.push(h('div', { class: [side, l.warn ? 'warn-text' : l.chat ? 'chat' : l.attack ? 'attack' : l.undo ? 'undo' : l.ex ? 'ex' : l.sep ? 'sep' : '', /勝ち|ダイレクトアタック/.test(l.text) ? 'win' : ''].join(' ') }, l.text));
    }
    return out;
  }

  /** 参加者の一覧。対戦が始まったら、プレイヤーと観戦者に分ける */
  function memberText(s) {
    const nm = ([u, p]) => p.name + (u === s.host ? '（部屋主）' : '') + (p.online ? '' : '（離席）');
    const all = Object.entries(bt.players);
    if (s.order.length < 2) return '参加者：' + (all.map(nm).join('、') || '—');
    const watch = all.filter(([u]) => !s.order.includes(u));
    return 'プレイヤー：' + s.order.map((u) => nm([u, bt.players[u] || { name: s.players[u].name, online: false }])).join('、') + (watch.length ? '　観戦：' + watch.map(nm).join('、') : '');
  }
  function renderTable() {
    const s = bt.state, me = bt.net.uid, seated = s.order.includes(me);
    const decks = data.decks.filter((d) => deckTotal(d) === DECK_SIZE);
    const usable = (d) => !deckIssues(d).length && !(s.mode === 'owned' && deckLack(d));
    if (bt.deckId && !decks.some((d) => d.id === bt.deckId && usable(d))) bt.deckId = '';
    if (!bt.deckId) { const d0 = decks.find(usable); bt.deckId = d0 ? d0.id : ''; }
    const sit = () => {
      const d = data.decks.find((x) => x.id === bt.deckId);
      if (!d) return toast('デッキを選んでください');
      bt.room.send({ t: 'sit', name: (bt.players[me] && bt.players[me].name) || myName() || 'プレイヤー', deckName: d.name, cards: deckCardList(d), unowned: deckLack(d) > 0 });
    };
    const chatIn = h('input.text', { placeholder: 'メッセージ（Enterで送信）', 'data-keep': 'chat',
      onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing && chatIn.value.trim()) { bt.room.send({ t: 'chat', text: chatIn.value.trim(), name: (bt.players[me] && bt.players[me].name) || myName() || 'プレイヤー' }); chatIn.value = ''; } } });
    const invite = location.origin + location.pathname + '?room=' + bt.room.code;
    // 使えるデッキのルール：部屋主は対戦が始まる前なら切り替えられる（着席していた人は着席が解除される）
    const isHost = s.host === me, canRule = isHost && s.order.length < 2;
    const changeRule = async (m) => {
      if (m === s.mode) return;
      if (s.order.length && !(await askConfirm(`使えるデッキを「${MODE_LABEL[m]}」に変更します。\n着席している人（${s.order.map((u) => s.players[u].name).join('・')}）は着席が解除されるので、デッキを選んで着席し直してください。`, '変更する'))) { render(); return; }
      bt.room.send({ t: 'setMode', mode: m, name: (bt.players[me] && bt.players[me].name) || myName() || 'プレイヤー' });
    };
    const ruleView = h('div.rule-box', null, h('div.label', null, '使えるデッキのルール'),
      canRule
        ? h('select.rule-select', { 'aria-label': '使えるデッキのルール', onchange: (e) => changeRule(e.target.value) }, Object.entries(MODE_LABEL).map(([k, t]) => h('option', { value: k, selected: s.mode === k }, t)))
        : h('b', null, MODE_LABEL[s.mode]),
      h('div.note', { style: 'font-size:11px' }, canRule ? '部屋主（あなた）が変更できます' : isHost ? '対戦中は変更できません' : '部屋主が変更できます'));
    const header = h('div.panel.room-head', null,
      h('div.row', { style: 'justify-content:space-between' },
        h('div.row', { style: 'gap:18px' },
          h('div', null, h('div.label', null, '部屋コード'), h('div.room-code', null, bt.room.code)),
          ruleView,
          h('div', null, h('div.label', null, '対戦'), h('b', null, `第${s.game}戦`), scoreText(s) ? h('span.note', null, '　' + scoreText(s)) : null),
          s.turn ? h('div', null, h('div.label', null, 'ターン'), h('b', null, s.turn)) : null),
        h('div.row', { style: 'gap:6px' },
          h('button.btn', { onclick: () => { navigator.clipboard && navigator.clipboard.writeText(invite); toast('招待URLをコピーしました'); } }, '招待URLをコピー'),
          h('button.btn', { onclick: leaveRoom }, '退出'))),
      h('div.note', { style: 'margin-top:6px' }, memberText(s),
        '　同期チェック：', h('b', { 'data-digest': '' }, DMBattle.digest(s))));
    // 着席したら、デッキの選択は触れない状態で残し、「席を離れる」で選び直せる（対戦が始まる前だけ）
    const myDeck = seated && s.players[me].deckName;
    const seatPanel = s.order.length < 2 ? h('div.panel', null,
      h('div.label', null, seated ? '着席中（このデッキで対戦します）' : 'デッキを選んで着席'),
      seated ? h('div.row', null,
        h('select.seat-locked', { disabled: true, title: '席を離れるとデッキを選び直せます' }, h('option', null, myDeck)),
        h('button.btn', { onclick: () => bt.room.send({ t: 'stand' }) }, '席を離れる'))
      : decks.length ? h('div.row', null,
        h('select', { onchange: (e) => { bt.deckId = e.target.value; } }, decks.map((d) => h('option', { value: d.id, selected: d.id === bt.deckId, disabled: !usable(d) }, d.name + (deckIssues(d).length ? '（制限違反）' : deckLack(d) ? '（未所持カードあり）' : '')))),
        h('button.btn.primary', { onclick: sit, disabled: !bt.deckId }, '着席する'))
        : h('p.note', { style: 'margin:0' }, '40枚のデッキがありません。「デッキ」タブで作ってください'),
      decks.some((d) => deckIssues(d).length) ? h('p.note', null, 'クラシック05の制限（制限カード・お助けカード）に違反しているデッキは選べません') : null,
      s.mode === 'owned' && decks.some((d) => deckLack(d) && !deckIssues(d).length) ? h('p.note', null, 'この部屋は「所持カードのみ」なので、未所持カードを含むデッキは選べません') : null) : null;
    const started = s.order.length === 2;
    const myTurn = s.active === me && !s.winner;
    const duel = started; // 対戦中：盤面だけを画面いっぱいに出す（観戦者も同じ形）
    // 操作ボタン：対戦中は自分の山札・墓地の列に縦に並べる
    const controls = started && seated ? h('div.controls', null,
      (s.exReady && s.exReady.uid === me && myTurn) ? null : h('button.btn.primary', { disabled: !myTurn || effLock() || !!s.pending || s.asks.some((x) => x.by === me && !x.done), onclick: () => endTurnFlow('end', confirmEndTurn), title: '相手のターンになり、相手のカードのアンタップと1枚ドローが自動で行われます' }, 'ターン終了'),
      s.exReady && s.exReady.uid === me && myTurn ? h('button.btn.ex', {
        disabled: effLock(),
        onclick: () => endTurnFlow('extraTurn', () => askConfirm(`このターンを終えて、EXターン（追加ターン）を始めます。\n自分のカードをすべてアンタップして1枚ドローします（「${s.exReady.name}」）。`, 'EXターン開始')),
        title: `「${s.exReady.name}」の効果で、このターンの後に自分のターンを追加します`,
      }, 'EXターン開始') : null,
      // 手動モードの切り替え・全アンタップ・1手戻すは、押し間違えないよう「手動操作」の欄にしまう（投了は ☰ メニュー）
      h('div.manual-box', null,
        h('button.manual-toggle', { onclick: () => { bt.manualOpen = !bt.manualOpen; render(); }, 'aria-expanded': bt.manualOpen ? 'true' : 'false' }, (bt.manualOpen ? '▾' : '▸') + ' 手動操作' + (manualOn() ? '（手動モード）' : '') + (effMode() !== 'auto' ? `（効果：${EFF_MODES.find(([k]) => k === effMode())[1]}）` : '')),
        bt.manualOpen ? [
          h('label.manual-switch', { title: '手動モード：カードのメニューに、カードを好きな場所へ動かす・タップ／アンタップ・一時効果・山札や手札の操作などを出します。\n効果は自動で処理されるので、普段はオフのままで大丈夫です。効果がうまく動かないなど、困った時に使ってください（この端末だけの設定）' },
            h('input', { type: 'checkbox', checked: manualOn(), onchange: (ev) => { localStorage.setItem('dm-manual-ops', ev.target.checked ? 'on' : 'off'); toast(ev.target.checked ? '手動モード：カードのメニューに手動操作を出します' : '手動モードをオフにしました'); render(); } }),
            ' 手動モード'),
          h('div.eff-mode', { title: '効果の処理のしかた。自分のカードの効果を、自分の画面でどう進めるかの設定です（相手には影響しません）' },
            h('div.label', null, '効果の処理'),
            h('div.seg', null, EFF_MODES.map(([k, t]) => h('button', { class: effMode() === k ? 'on' : '', onclick: () => setEffMode(k) }, t)))),
          h('button.btn', { onclick: () => send({ t: 'untapAll' }), disabled: !!s.winner }, '全アンタップ'),
          h('button.btn', { onclick: () => send({ t: 'undo' }), disabled: s.undoable !== me, title: '自分の直前の操作を取り消します（相手が操作した後は取り消せません）' }, '↩ 1手戻す'),
        ] : null)) : null;
    bt.pileControls = duel ? controls : null;
    bt.duelView = duel;
    // 部屋の情報・設定（対戦中は ☰ のメニューから）
    const roomMenu = (e) => openMenu(e, `部屋 ${bt.room.code}・${MODE_LABEL[s.mode]}・第${s.game}戦${scoreText(s) ? '・' + scoreText(s) : ''}`, [
      ['招待URLをコピー', () => { navigator.clipboard && navigator.clipboard.writeText(invite); toast('招待URLをコピーしました'); }],
      [`${localStorage.getItem('dm-endturn-confirm') === 'off' ? '☐' : '☑'} ターン終了の前に確認する（攻撃できるクリーチャー）`, () => { localStorage.setItem('dm-endturn-confirm', localStorage.getItem('dm-endturn-confirm') === 'off' ? 'on' : 'off'); }],
      [memberText(s), () => {}, true],
      [`同期チェック：${DMBattle.digest(s)}`, () => {}, true],
      ['不具合報告用のログを書き出す', exportBugLog],
      '-',
      seated && started ? ['投了', async () => { if (await askConfirm('投了します。', '投了する')) send({ t: 'surrender' }); }, !!s.winner] : null,
      ['退出', leaveRoom],
    ]);
    const ai = attackInfo();
    const resultPanel = s.winner ? h('div.panel.result-panel', null,
      h('div.result-title', null, s.winner === 'draw' ? '引き分け' : s.winner === me ? '🏆 あなたの勝ち！' : seated ? '敗北…' : `勝者：${s.players[s.winner].name}`),
      h('div.note', null, s.winner === 'draw' ? `第${s.game}戦　引き分け（2人の山札が同時に0枚）` : `第${s.game}戦　勝者：${s.players[s.winner].name}`, scoreText(s) ? `　戦績 ${scoreText(s, true)}` : ''),
      h('div.note', null, '感想戦：相手の手札・シールドにマウスを乗せると中身が見えます'),
      seated ? h('div.row', { style: 'gap:8px;margin-top:8px' },
        s.rematch.includes(me)
          ? h('span.note', null, '再戦を希望しました。相手の返事を待っています…')
          : h('button.btn.primary', { onclick: () => send({ t: 'rematch' }) }, s.rematch.length ? '再戦する（相手も希望しています）' : '再戦する'),
        h('button.btn', { onclick: leaveRoom }, '退出')) : null) : null;
    const pickBar = bt.pick ? h('div.pick-bar', null,
      h('span', null, bt.pick.kind === 'attack'
        ? (ai && ai.forced.length ? `可能であれば攻撃しなければならないクリーチャーがいます：${ai.forced.map((k) => '「' + card(DMBattle.find(s, k).card.id).name + '」').join('・')}を押してください`
          : ai && ai.canPlayer
          ? (ai.need ? `攻撃先を選んでください：ブレイクするシールドを${ai.need}枚選ぶ（${ai.breakers >= 2 ? ['', '', 'W・ブレイカー', 'T・ブレイカー'][ai.breakers] || ai.breakers + '枚ブレイク' : '1枚ブレイク'}）か、相手のタップされているクリーチャーを押す` : '相手のシールドはありません：ダイレクトアタックするか、相手のタップされているクリーチャーを押す')
          : ai && ai.protect ? `${ai.protect}：相手のタップされているクリーチャーを押してください` : 'このクリーチャーはプレイヤーを攻撃できません：相手のタップされているクリーチャーを押してください')
        : { evolve: bt.pick.first ? `進化元の2体目を選んでください（1体目：「${(DMBattle.find(bt.state, bt.pick.first) || {}).card ? card(DMBattle.find(bt.state, bt.pick.first).card.id).name : ''}」）` : DMBattle.find(bt.state, bt.pick.k) && R.isEvoV(bt.state, DMBattle.find(bt.state, bt.pick.k).card.id) ? '進化元の1体目を選んでください（進化V：2体を重ねる）' : '進化元にするクリーチャーを選んでください', cross: 'クロスするクリーチャーを選んでください' }[bt.pick.kind]),
      h('div.row', { style: 'gap:8px' },
        ai && ai.canPlayer ? h('button.btn.primary', { disabled: ai.need > 0 && bt.pick.shields.length !== ai.need, onclick: () => pickTarget('player') },
          ai.need ? `シールドを攻撃（${bt.pick.shields.length}/${ai.need}枚）` : 'ダイレクトアタック') : null,
        h('button.btn', { onclick: cancelPick }, 'キャンセル（Esc）'))) : null;
    const others = s.order.filter((u) => u !== me), mineFirst = seated ? [me] : [];
    const board = started ? h('div.board', null,
      (seated ? others : s.order.slice(1)).map(sideView),
      // 対戦中に攻撃先などを選んでいる間は、ターン表示の場所に選び方の案内を出す
      duel && pickBar ? pickBar : h('div.board-mid', { class: s.winner ? 'win' : s.active === me ? 'mine' : 'theirs' },
        h('span', null, s.winner ? (s.winner === 'draw' ? '引き分け' : `勝者：${s.players[s.winner].name}`)
          : s.active === me ? `▶ あなたのターン（ターン${s.turn}）`
            : `${s.players[s.active].name} のターン（ターン${s.turn}）`),
        duel && !s.winner ? h('span.step-chip', null, stepLabel(s)) : null,
        duel && !seated ? h('span.step-chip.spect-chip', { title: '手札・シールドはマウスを乗せると中身が見えます' }, '👁 観戦中') : null,
        duel ? oppStatus() : null,
        duel ? turnEndReminder() : null, duel ? asksNote() : null),
      (seated ? mineFirst : s.order.slice(0, 1)).map(sideView))
      : h('div.panel.note', null, '2人が着席すると対戦が始まります');
    const logPanel = duel ? duelSidePanel(h('div.log-head', null, h('b', null, `部屋 ${bt.room.code}`), h('span.note', null, `第${s.game}戦`), h('span', { 'data-digest': '', hidden: true }, DMBattle.digest(s)), h('span', { style: 'flex:1' }), h('button.btn.mini-btn', { onclick: roomMenu, title: '招待URL・設定・投了・退出' }, '☰ メニュー')), chatIn) : h('div.panel.log-panel', null,
      duel ? h('div.log-head', null, h('b', null, `部屋 ${bt.room.code}`), h('span.note', null, `第${s.game}戦`), h('span', { 'data-digest': '', hidden: true }, DMBattle.digest(s)), h('span', { style: 'flex:1' }), h('button.btn.mini-btn', { onclick: roomMenu, title: '招待URL・設定・退出' }, '☰ メニュー')) : null,
      chatIn, h('div.battle-log', null, renderLog(s, me)));
    if (bt.modal) battleModal();
    if (duel) {
      document.body.classList.add('duel');
      return [h('div.table-wrap.duel-wrap', null, board, logPanel), resultPanel ? h('div.result-float', null, resultPanel) : null, processDock(), fxBannerView()];
    }
    const immediateBox = controls ? h('label.check', { title: '召喚・呪文・S・トリガーなどで、対象を選ぶ必要がない効果（例：青銅の鎧）は「実行」を押さずにすぐ処理します' },
      h('input', { type: 'checkbox', checked: immediateOn(), onchange: (e) => { localStorage.setItem('dm-auto-immediate', e.target.checked ? 'on' : 'off'); render(); if (e.target.checked) runImmediate(); } }), ' 選ぶもののない効果はすぐ処理') : null;
    return [header, resultPanel, seatPanel, pickBar, controls ? h('div.controls-row', null, controls, immediateBox) : null, turnEndReminder(), asksNote(), h('div.table-wrap', null, board, logPanel), processDock()];
  }

  // ---------- 描画 ----------
  /** 画面の中のボタンからタブを移る（長いページの途中から移るので、上に戻す） */
  function goTab(tab) { ui.tab = tab; render(); window.scrollTo(0, 0); }
  const guide = DMGuide.create({
    h, go: goTab, goGuide: (page) => { ui.guide = page; goTab('guide'); }, showCard, showKeywords: () => showKwHelp(1),
    kwHelp: KW_HELP, regulation: REGULATION, cardById: card, cardByName: (n) => ORIGINALS.find((c) => c.name === n), civs: CIVS, civVar: CIV_VAR,
    starters: STARTER, sets: SETS.sets, extraKinds: EXTRA_CARDS.length, extraCount: EXTRA_COUNT, historyMax: DMStorage.HISTORY_MAX, deckSize: DECK_SIZE, maxCopies: MAX_COPIES, looseMax: LOOSE_MAX,
  });
  const renderHome = () => guide.home({ packs: data.stats.packs, kinds: ORIGINALS.filter((c) => groupCount(c)).length, decks: data.decks.length, local: store.kind === 'local' });
  const renderGuide = () => guide.guide(ui.guide);
  const TABS = [['home', 'ホーム'], ['guide', '遊び方'], ['open', '開封'], ['collection', '所持リスト'], ['deck', 'デッキ'], ['battle', '対戦'], ['history', '履歴'], ['stats', '集計・データ']];
  function render() {
    $('#tabs').replaceChildren(...TABS.map(([k, t]) => h('button', { class: ui.tab === k ? 'on' : '', onclick: () => { ui.tab = k; render(); } }, t)));
    // 再描画で入力中の欄（data-keep を付けたもの）のフォーカスとカーソル位置を保つ
    const ae = document.activeElement, keep = ae && ae.dataset && ae.dataset.keep;
    const sel = keep && 'selectionStart' in ae ? [ae.selectionStart, ae.selectionEnd] : null;
    document.body.classList.remove('duel'); // 対戦中の画面（renderBattle が付け直す）
    if (ui.tab === 'battle') try { syncBusy(); } catch (e) { /* 盤面の記録に失敗しても描画は続ける */ }
    const view = { home: renderHome, guide: renderGuide, open: renderOpen, collection: renderCollection, deck: renderDeck, battle: renderBattle, history: renderHistory, stats: renderStats }[ui.tab]();
    $('#view').replaceChildren(...view.flat().filter((x) => x != null && x !== false));
    if (keep) { const el = $(`[data-keep="${keep}"]`); if (el) { el.focus(); if (sel) try { el.setSelectionRange(...sel); } catch { /* 範囲指定できない欄 */ } } }
  }
  $('#modal').addEventListener('click', closeModal);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  render();
})();
