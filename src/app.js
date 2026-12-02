/* DM Pack Simulator - 画面（DOM）。ロジックは engine.js、保存は storage.js */
(async function () {
  'use strict';
  const CARDS = JSON.parse(document.getElementById('data-cards').textContent);
  const SETS = JSON.parse(document.getElementById('data-sets').textContent);
  const engine = DMEngine.createEngine(CARDS, SETS);
  const RAR_ORDER = ['SR', 'VR', 'R', 'UC', 'C']; // パックの封入レアリティ
  const CARD_RAR_ORDER = [...RAR_ORDER, 'P'];   // 表示・並べ替え用（P = プロモ）
  /** パック以外（プロモ・構築済みデッキ・特別なパック）は最初から各4枚所持している扱い */
  const EXTRA_SET = 'EXTRA', EXTRA_COUNT = 4;
  const ORIGIN_NAME = { promo: 'プロモ', deck: '構築済みデッキ', special: '特別なパック' };
  const RAR_NAME = { SR: 'スーパーレア', VR: 'ベリーレア', R: 'レア', UC: 'アンコモン', C: 'コモン', P: 'プロモ' };
  const CIVS = ['光', '水', '闇', '火', '自然'];
  const MODE_NAME = { single: '1パック', loose: 'バラパック', random: 'ランダムバラパック', box: 'ボックス' };
  /** 開封の見出し（ランダムは弾をまたぐので弾IDを付けない） */
  const openingTitle = (o) => (o.mode === 'random' ? '' : o.set + ' ') + MODE_NAME[o.mode];
  const $ = (s, r = document) => r.querySelector(s);
  const CIV_VAR = { '光': '--light', '水': '--water', '闇': '--dark', '火': '--fire', '自然': '--nature' };
  /** 文明の色（多色なら2色目を --civ2 に） */
  const civStyle = (c) => `--civ:var(${CIV_VAR[c.civ[0]]});--civ2:var(${CIV_VAR[c.civ[c.civ.length - 1]]})`;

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
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return el;
  }

  // ---------- 状態 ----------
  let store = DMStorage.localStore();
  let data = await store.load();
  const ui = {
    tab: 'open', set: SETS.sets[0].id, mode: 'single', looseN: 5,
    current: null, revealed: 0, // 開封中の結果
    filter: { set: '', civ: '', rarity: '', type: '', cost: '', q: '', owned: 'owned', sort: 'no' },
    deck: null, // 編集中のデッキ（保存するまで data.decks には反映しない）
    deckFilter: { civ: '', cost: '', type: '', q: '', owned: '' },
  };
  if (new URLSearchParams(location.search).get('room')) ui.tab = 'battle';
  function setSaveState(t) { $('#save-state').textContent = t; }
  setSaveState('保存先: このブラウザ');
  DMStorage.openStore().then(async (s) => {
    if (s.kind !== 'cloud') return;
    const cloud = await s.load();
    // 初回だけ: クラウドが空でブラウザに記録があれば引き継ぐ
    if (!cloud.stats.cards && data.stats.cards) { await s.save(data); } else data = cloud;
    store = s; setSaveState('保存先: アカウント（どの端末でも同じ所持リスト）'); render();
  });
  async function persist() {
    try { await store.save(data); } catch (e) { toast('保存に失敗しました'); console.error(e); }
  }

  // ---------- 共通部品 ----------
  function cardTile(c, opts = {}) {
    const owned = groupCount(c);
    return h('button.card', {
      class: (c.civ.length > 1 ? 'multi' : '') + (opts.dim && !owned ? ' unowned' : '') + (opts.hit && (c.rarity === 'SR' || c.rarity === 'VR') ? ` hit-${c.rarity}` : '') + (opts.anim ? ' reveal' : ''),
      style: civStyle(c) + (opts.delay != null ? `;animation-delay:${opts.delay}ms` : ''),
      onclick: opts.onclick || (() => showCard(c)), type: 'button', title: c.name,
    },
      opts.isNew ? h('span.badge-new', null, 'NEW') : null,
      opts.deckN ? h('span.badge-deck', null, 'デッキ×' + opts.deckN) : null,
      opts.onclick ? h('span.info', { title: 'カードの詳細', onclick: (e) => { e.stopPropagation(); showCard(c); } }, '詳細') : null,
      h('div.top', null, h('span.cost', null, c.cost), h('span.rar', { class: c.rarity }, c.rarity), h('span.meta', null, c.id)),
      h('div.name', null, c.name),
      h('div.meta', null, c.type + (c.races.length ? '・' + c.races.join(' / ') : '')),
      printsOf(c).length > 1 ? h('div.prints', null, printsOf(c).map((p) => h(p.id === c.id ? 'span.cur' : 'span', null, p.set))) : null,
      h('div.pow', null, h('b', null, c.power ? c.power : ''), opts.count != null ? h('span.count', null, '×' + opts.count) : null),
    );
  }
  function showCard(c) {
    const m = $('#modal');
    const box = h('div.box', { style: civStyle(c), onclick: (e) => e.stopPropagation() },
      h('div.row', null, h('span.rar', { class: c.rarity }, RAR_NAME[c.rarity]), h('span.note', null, c.id + '　' + setLabel(c))),
      h('h2', null, c.name),
      h('dl', null,
        h('dt', null, '文明'), h('dd', null, c.civ.join(' / ') + (c.civ.length > 1 ? '（多色）' : '')),
        h('dt', null, 'コスト'), h('dd', null, c.cost),
        h('dt', null, 'タイプ'), h('dd', null, c.type),
        c.races.length ? [h('dt', null, '種族'), h('dd', null, c.races.join(' / '))] : null,
        c.power ? [h('dt', null, 'パワー'), h('dd', null, c.power)] : null,
        isExtra(c) ? [h('dt', null, '入手'), h('dd', null, c.source)] : null,
        printsOf(c).length > 1 ? [h('dt', null, '収録'), h('dd', null, h('ul.prints-list', null, printsOf(c).map((p) =>
          h(p.id === c.id ? 'li.cur' : 'li', null, h('b', null, p.set), ` ${setById(p.set).name}`, h('span.note', null, `　${p.id}・${p.id === rootOf(p) ? '初収録' : '再録'}・所持${ownedCount(p)}枚`)))))] : null,
        h('dt', null, '所持'), h('dd', null, groupCount(c) + '枚' + (isExtra(c) ? '（最初から所持）' : printsOf(c).length > 1 ? '（全収録弾の合計）' : '')),
      ),
      h('div.label', null, '効果'),
      h('div.text', null, c.text.length ? c.text.map((t) => h('p', null, t)) : h('p.note', null, '（能力なし）')),
      h('div.row', { style: 'margin-top:14px;justify-content:flex-end' }, h('button.btn', { onclick: closeModal }, '閉じる')),
    );
    m.replaceChildren(box); m.classList.add('on');
  }
  function askConfirm(msg, okLabel, cancelLabel = 'やめる') {
    return new Promise((resolve) => {
      const done = (v) => { closeModal(); resolve(v); };
      const box = h('div.box', { onclick: (e) => e.stopPropagation(), style: '--civ:var(--accent)' },
        h('p', { style: 'margin-top:0' }, msg),
        h('div.row', { style: 'justify-content:flex-end' }, h('button.btn', { onclick: () => done(false) }, cancelLabel), h('button.btn.primary', { onclick: () => done(true) }, okLabel)));
      $('#modal').replaceChildren(box); $('#modal').classList.add('on');
    });
  }
  function closeModal() { $('#modal').classList.remove('on'); }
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
          h('input', { type: 'number', min: 1, max: 240, value: ui.looseN, style: 'width:90px',
            onchange: (e) => { ui.looseN = Math.max(1, Math.min(240, parseInt(e.target.value, 10) || 1)); e.target.value = ui.looseN; } })) : null,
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
      if (ui.revealed === opening.packs.length) res.append(summaryStats(opening.packs, newIds), setBreakdown(opening), h('div', { style: 'height:14px' }));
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

  // ---------- 所持リスト ----------
  function renderCollection() {
    const f = ui.filter;
    const sel = (key, label, opts) => h('div', null, h('div.label', null, label),
      h('select', { onchange: (e) => { f[key] = e.target.value; render(); } }, opts.map(([v, t]) => h('option', { value: v, selected: f[key] === v }, t))));
    const filters = h('div.panel', null, h('div.filters', null,
      sel('set', '弾', [['', 'すべて'], ...SETS.sets.map((s) => [s.id, s.id]), [EXTRA_SET, `パック以外（${EXTRA_CARDS.length}種）`], ...Object.entries(ORIGIN_NAME).map(([k, v]) => [EXTRA_SET + ':' + k, '　' + v])]),
      sel('civ', '文明', [['', 'すべて'], ...CIVS.map((c) => [c, c + '（多色含む）']), ['mono', '単色のみ'], ['multi', '多色のみ']]),
      sel('rarity', 'レアリティ', [['', 'すべて'], ...CARD_RAR_ORDER.map((r) => [r, r])]),
      sel('type', 'タイプ', [['', 'すべて'], ...[...new Set(CARDS.cards.map((c) => c.type))].map((t) => [t, t])]),
      sel('cost', 'コスト', [['', 'すべて'], ...[1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), String(n)]), ['8+', '8以上']]),
      sel('owned', '表示', [['owned', '所持カードのみ'], ['all', '未所持も表示'], ['missing', '未所持のみ'], ['dupes', '2枚以上']]),
      sel('sort', '並び順', [['no', 'カード番号'], ['cost', 'コスト'], ['power', 'パワー'], ['rarity', 'レアリティ'], ['count', '所持数'], ['name', '名前']]),
      h('div', null, h('div.label', null, '検索（名前・種族・効果）'),
        h('input', { type: 'search', value: f.q, placeholder: '例: ブロッカー', oninput: (e) => { f.q = e.target.value; clearTimeout(renderCollection.t); renderCollection.t = setTimeout(() => { render(); const i = $('input[type=search]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); } })),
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
      if (f.cost && (f.cost === '8+' ? c.cost < 8 : c.cost !== +f.cost)) return false;
      if (q && !(c.name + c.races.join() + c.text.join()).includes(q)) return false;
      return true;
    });
    const pw = (c) => parseInt(c.power || '-1', 10);
    const cmp = {
      no: () => 0, cost: (a, b) => a.cost - b.cost, power: (a, b) => pw(b) - pw(a),
      rarity: (a, b) => CARD_RAR_ORDER.indexOf(a.rarity) - CARD_RAR_ORDER.indexOf(b.rarity),
      count: (a, b) => groupCount(b) - groupCount(a), name: (a, b) => a.name.localeCompare(b.name, 'ja'),
    }[f.sort];
    list = list.slice().sort((a, b) => cmp(a, b) || (a.id < b.id ? -1 : 1));
    const ownedKinds = ORIGINALS.filter((c) => groupCount(c)).length;
    const ownedTotal = CARDS.cards.reduce((a, c) => a + ownedCount(c), 0);
    return [filters, h('div.panel', null,
      h('div.row', { style: 'justify-content:space-between;margin-bottom:12px' },
        h('span', null, `${list.length}件表示`), h('span.note', null, `所持 ${ownedKinds}/${ORIGINALS.length}種・合計${ownedTotal}枚（再録は1種として数えます）`)),
      list.length ? h('div.cards', null, list.map((c) => cardTile(c, { dim: true, count: groupCount(c) })))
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
        h('button.btn.danger', { onclick: resetAll }, 'すべてリセット')));
    return [overview, table, rate, manage];
  }
  async function exportFile() {
    const json = JSON.stringify(data, null, 1);
    const filename = `dm-pack-sim-${new Date().toISOString().slice(0, 10)}.json`;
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
      if (!(await askConfirm('今の所持リストと履歴を、読み込んだファイルの内容で置き換えます。', '置き換える'))) return;
      data = DMStorage.normalize(d); persist(); render(); toast('読み込みました');
    }).catch(() => toast('このファイルは読み込めません')).finally(() => { e.target.value = ''; });
  }
  async function resetAll() {
    if (!(await askConfirm('所持リスト・履歴・集計をすべて消します。元に戻せません。', 'すべて消す'))) return;
    data = DMStorage.emptyData(); ui.current = null; persist(); render(); toast('リセットしました');
  }

  // ---------- デッキ ----------
  const DECK_SIZE = DMBattle.DECK_SIZE, MAX_COPIES = DMBattle.MAX_COPIES;
  const deckTotal = (d) => Object.values(d.cards).reduce((a, n) => a + n, 0);
  /** デッキの中身（初収録カードと枚数）。コスト→番号順 */
  const deckEntries = (d) => Object.entries(d.cards).filter(([id, n]) => n > 0 && card(id))
    .map(([id, n]) => ({ c: card(id), n })).sort((a, b) => a.c.cost - b.c.cost || (a.c.id < b.c.id ? -1 : 1));
  /** 所持枚数が足りないカード。所持は初収録・再録の合計で数える */
  const deckShortage = (d) => deckEntries(d).filter(({ c, n }) => n > groupCount(c)).map(({ c, n }) => ({ c, n, own: groupCount(c), lack: n - groupCount(c) }));
  const deckLack = (d) => deckShortage(d).reduce((a, x) => a + x.lack, 0);
  /** 対戦に使う40枚のカードId */
  const deckCardList = (d) => deckEntries(d).flatMap(({ c, n }) => Array(n).fill(c.id));
  const newDeckId = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function unownedBadge(d) {
    const lack = deckLack(d);
    return lack ? h('span.chip.warn', { title: '所持枚数が足りないカードがあります' }, `未所持カードあり（${lack}枚）`) : h('span.chip.ok', null, '所持カードのみ');
  }

  function renderDeck() { return ui.deck ? renderDeckEditor() : renderDeckList(); }

  function renderDeckList() {
    const startNew = () => { ui.deck = { id: null, name: '', cards: {} }; render(); };
    const edit = (d) => { ui.deck = { id: d.id, name: d.name, cards: { ...d.cards } }; render(); };
    const copy = (d) => { ui.deck = { id: null, name: d.name + ' のコピー', cards: { ...d.cards } }; render(); };
    const del = async (d) => {
      if (!(await askConfirm(`デッキ「${d.name}」を削除します。元に戻せません。`, '削除する'))) return;
      data.decks = data.decks.filter((x) => x.id !== d.id); persist(); render(); toast('削除しました');
    };
    return [h('div.panel', null,
      h('div.row', { style: 'justify-content:space-between;margin-bottom:12px' },
        h('span', null, `デッキ ${data.decks.length}個`), h('button.btn.primary', { onclick: startNew }, '新しいデッキを作る')),
      data.decks.length ? h('div.deck-list', null, data.decks.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((d) => {
        const total = deckTotal(d), es = deckEntries(d);
        const civs = CIVS.filter((cv) => es.some(({ c }) => c.civ.includes(cv)));
        return h('div.deck-item', null,
          h('div', null,
            h('b', null, d.name || '（名前なし）'),
            h('div.row', { style: 'gap:6px;margin-top:4px' },
              h('span.chip' + (total === DECK_SIZE ? '' : '.warn'), null, `${total}/${DECK_SIZE}枚` + (total === DECK_SIZE ? '' : '（対戦には40枚が必要）')),
              unownedBadge(d),
              civs.map((cv) => h('span.chip', { style: `--civ:var(${CIV_VAR[cv]})` }, h('i.civdot'), cv)))),
          h('div.row', { style: 'gap:6px' },
            h('button.btn', { onclick: () => edit(d) }, '編集'), h('button.btn', { onclick: () => copy(d) }, '複製'), h('button.btn.danger', { onclick: () => del(d) }, '削除')));
      })) : h('div.empty', null, 'まだデッキがありません。「新しいデッキを作る」から始めましょう'))];
  }

  function renderDeckEditor() {
    const d = ui.deck, f = ui.deckFilter, total = deckTotal(d);
    const sameName = (c) => Object.entries(d.cards).filter(([id]) => card(id).name === c.name).reduce((a, [, n]) => a + n, 0);
    const add = (c) => {
      if (total >= DECK_SIZE) return toast(`デッキは${DECK_SIZE}枚までです`);
      if (sameName(c) >= MAX_COPIES) return toast(`同じカードは${MAX_COPIES}枚までです`);
      d.cards[c.id] = (d.cards[c.id] || 0) + 1; render();
    };
    const sub = (c) => { if (!d.cards[c.id]) return; if (--d.cards[c.id] <= 0) delete d.cards[c.id]; render(); };
    const save = async () => {
      const name = d.name.trim();
      if (!name) return toast('デッキ名を入れてください');
      const short = deckShortage(d);
      if (short.length) {
        const list = short.slice(0, 8).map((x) => `${x.c.name}（デッキ${x.n}枚・所持${x.own}枚）`).join('、') + (short.length > 8 ? ` ほか${short.length - 8}種` : '');
        const ok = await askConfirm(`所持していないカードが含まれています：${list}。\nこのまま保存すると、「所持カードのみ」の部屋では使えません。`, 'このまま保存', '作り直す');
        if (!ok) return;
      }
      const now = Date.now();
      if (d.id) { const x = data.decks.find((y) => y.id === d.id); Object.assign(x, { name, cards: { ...d.cards }, updatedAt: now }); }
      else data.decks.push({ id: newDeckId(), name, cards: { ...d.cards }, createdAt: now, updatedAt: now });
      persist(); ui.deck = null; render(); toast(total === DECK_SIZE ? '保存しました' : `保存しました（${total}/${DECK_SIZE}枚）`);
    };
    const cancel = async () => {
      const orig = d.id ? data.decks.find((y) => y.id === d.id) : { name: '', cards: {} };
      const changed = orig.name !== d.name || JSON.stringify(orig.cards) !== JSON.stringify(Object.fromEntries(Object.entries(d.cards).filter(([, n]) => n)));
      if (changed && !(await askConfirm('変更を保存せずに戻ります。', '保存せずに戻る'))) return;
      ui.deck = null; render();
    };
    // 候補のカード一覧
    const sel = (key, label, opts) => h('div', null, h('div.label', null, label),
      h('select', { onchange: (e) => { f[key] = e.target.value; render(); } }, opts.map(([v, t]) => h('option', { value: v, selected: f[key] === v }, t))));
    const q = f.q.trim();
    const list = ORIGINALS.filter((c) => {
      if (f.owned === 'owned' && !groupCount(c)) return false;
      if (f.owned === 'missing' && groupCount(c)) return false;
      if (f.civ === 'multi' ? c.civ.length < 2 : f.civ && !c.civ.includes(f.civ)) return false;
      if (f.type && c.type !== f.type) return false;
      if (f.cost && (f.cost === '8+' ? c.cost < 8 : c.cost !== +f.cost)) return false;
      if (q && !(c.name + c.races.join() + c.text.join()).includes(q)) return false;
      return true;
    }).sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1));
    const SHOW = 240;
    const short = deckShortage(d), lackOf = Object.fromEntries(short.map((x) => [x.c.id, x]));
    const curve = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => deckEntries(d).filter(({ c }) => (n === 8 ? c.cost >= 8 : c.cost === n)).reduce((a, x) => a + x.n, 0));
    const curveMax = Math.max(1, ...curve);
    const side = h('div.panel.deck-side', null,
      h('div.label', null, 'デッキ名'),
      h('input.text', { value: d.name, maxlength: 40, placeholder: '例：光水ブロッカー', 'data-keep': 'deckname', oninput: (e) => { d.name = e.target.value; } }),
      h('div.row', { style: 'justify-content:space-between;margin:10px 0 6px' },
        h('b', { class: total === DECK_SIZE ? 'ok-text' : 'warn-text' }, `${total} / ${DECK_SIZE}枚`), unownedBadge(d)),
      h('div.curve', null, curve.map((n, i) => h('div', null, h('i', { style: `height:${Math.round(n / curveMax * 36)}px` }), h('span', null, n), h('small', null, i === 7 ? '8+' : i + 1)))),
      h('div.deck-rows', null, deckEntries(d).length ? deckEntries(d).map(({ c, n }) => h('div.deck-row', { class: lackOf[c.id] ? 'lack' : '', style: civStyle(c) },
        h('span.cost', null, c.cost),
        h('button.link', { onclick: () => showCard(c), title: 'カードの詳細' }, c.name),
        lackOf[c.id] ? h('span.lack-note', { title: '所持枚数が足りません' }, `未所持${lackOf[c.id].lack}`) : null,
        h('span.n', null, '×' + n),
        h('button.mini', { onclick: () => sub(c), title: '1枚減らす' }, '−'),
        h('button.mini', { onclick: () => add(c), title: '1枚増やす' }, '+'))) : h('p.note', null, '右の一覧のカードを押すとデッキに入ります')),
      h('div.row', { style: 'margin-top:12px;gap:8px' },
        h('button.btn.primary', { onclick: save }, '保存'),
        h('button.btn', { onclick: cancel }, '戻る'),
        h('button.btn.danger', { onclick: async () => { if (total && (await askConfirm('デッキのカードをすべて外します。', '外す'))) { d.cards = {}; render(); } } }, '全部外す')));
    const filters = h('div.filters', { style: 'margin-bottom:12px' },
      sel('owned', '表示', [['', 'すべて'], ['owned', '所持カードのみ'], ['missing', '未所持のみ']]),
      sel('civ', '文明', [['', 'すべて'], ...CIVS.map((c) => [c, c + '（多色含む）']), ['multi', '多色のみ']]),
      sel('type', 'タイプ', [['', 'すべて'], ...[...new Set(CARDS.cards.map((c) => c.type))].map((t) => [t, t])]),
      sel('cost', 'コスト', [['', 'すべて'], ...[1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), String(n)]), ['8+', '8以上']]),
      h('div', null, h('div.label', null, '検索（名前・種族・効果）'),
        h('input', { type: 'search', value: f.q, placeholder: '例: ブロッカー', 'data-keep': 'decksearch', oninput: (e) => { f.q = e.target.value; clearTimeout(renderDeckEditor.t); renderDeckEditor.t = setTimeout(render, 250); } })));
    const pool = h('div.panel', null, filters,
      h('div.note', { style: 'margin-bottom:8px' }, `${list.length}件` + (list.length > SHOW ? `（先頭${SHOW}件を表示。絞り込むと続きが出ます）` : '') + '　カードを押すと1枚追加。薄いカードは未所持です'),
      h('div.cards', null, list.slice(0, SHOW).map((c) => cardTile(c, { dim: true, count: groupCount(c), deckN: d.cards[c.id] || 0, onclick: () => add(c) }))));
    return [h('div.deck-edit', null, side, pool)];
  }

  // ---------- 対戦 ----------
  const MODE_LABEL = { owned: '所持カードのみ', free: '自由（未所持カードも可）' };
  const bt = { net: null, connecting: false, room: null, state: null, players: {}, error: '', mode: 'owned', deckId: '', tried: false };
  const myName = () => localStorage.getItem('dm-name') || '';
  const nameOf = (id) => (card(id) ? card(id).name : null);

  async function connectNet() {
    if (bt.net || bt.connecting) return;
    bt.connecting = true; bt.error = ''; render();
    try {
      const kind = new URLSearchParams(location.search).get('net') === 'local' ? 'local' : 'firebase';
      const mod = await import('./src/net.js');
      bt.net = await mod.createNet(kind);
      const code = new URLSearchParams(location.search).get('room');
      if (code && myName()) await joinRoom(code);
    } catch (e) {
      console.error(e);
      bt.error = location.protocol === 'file:' || !/^https?:/.test(location.protocol) ? 'このページでは対戦を使えません。公開版（GitHub Pages）で開いてください' : '接続できませんでした：' + (e.message || e);
    }
    bt.connecting = false; render();
  }
  function enterRoom(r) {
    bt.room = r; bt.state = DMBattle.initialState(r.meta, nameOf); bt.players = {};
    const qs = new URLSearchParams(location.search); qs.set('room', r.code);
    history.replaceState(null, '', '?' + qs);
    r.onPlayers((p) => { bt.players = p; if (ui.tab === 'battle') render(); });
    r.onAction((a) => { DMBattle.apply(bt.state, a); if (ui.tab === 'battle') render(); });
  }
  async function createRoom(name) {
    try { localStorage.setItem('dm-name', name); enterRoom(await bt.net.createRoom(name, { mode: bt.mode })); } catch (e) { bt.error = e.message || String(e); }
    render();
  }
  async function joinRoom(code, name = myName()) {
    try { localStorage.setItem('dm-name', name); enterRoom(await bt.net.joinRoom(code, name)); } catch (e) { bt.error = e.message || String(e); }
    render();
  }
  async function leaveRoom() {
    if (!(await askConfirm('部屋から退出します。', '退出する'))) return;
    try { await bt.room.leave(); } catch (e) { console.warn(e); }
    bt.room = null; bt.state = null;
    const qs = new URLSearchParams(location.search); qs.delete('room');
    history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : ''));
    render();
  }

  function renderBattle() {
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
      h('div.label', { style: 'margin-top:16px' }, '部屋を作る（使えるデッキを選ぶ）'),
      h('div.seg', null, Object.entries(MODE_LABEL).map(([k, t]) => h('button', { class: bt.mode === k ? 'on' : '', onclick: () => { bt.mode = k; render(); } }, t))),
      h('p.note', null, bt.mode === 'owned' ? 'パック開封で手に入れたカード（とパック以外の47種）だけで組んだデッキで対戦します。' : '未所持のカードを含むデッキも使えます。'),
      h('button.btn.primary', { onclick: () => createRoom(nm()) }, '部屋を作る'),
      h('div.label', { style: 'margin-top:20px' }, '部屋に参加する'),
      h('div.row', null, codeIn, h('button.btn', { onclick: () => joinRoom(codeIn.value, nm()) }, '参加する')),
      bt.error ? h('p.err', null, bt.error) : null)];
  }

  function handChip(id, opts = {}) {
    const c = card(id);
    return h('span.hand-card', { style: civStyle(c), class: c.civ.length > 1 ? 'multi' : '' },
      h('span.cost', null, c.cost),
      h('button.link', { onclick: () => showCard(c), title: 'カードの詳細' }, c.name),
      opts.onCharge ? h('button.mini', { onclick: opts.onCharge, title: 'このカードをマナゾーンに置く' }, 'マナへ') : null);
  }

  function seatView(uid) {
    const s = bt.state, p = s.players[uid], mine = uid === bt.net.uid, act = s.active === uid && !s.winner;
    const online = bt.players[uid] && bt.players[uid].online;
    return h('div.panel.seat', { class: act ? 'active' : '' },
      h('div.row', { style: 'justify-content:space-between' },
        h('b', null, h('i.dot', { class: online ? 'on' : '' }), p.name, mine ? '（あなた）' : ''),
        act ? h('span.chip', null, 'ターン中') : null),
      h('div.note', null, `デッキ「${p.deckName}」`, p.unowned ? h('span.chip.warn', { style: 'margin-left:6px' }, '未所持カードを含む') : null),
      h('div.zones', null,
        h('span', null, '山札 ', h('b', null, p.deck.length)), h('span', null, 'シールド ', h('b', null, p.shields.length)),
        h('span', null, '手札 ', h('b', null, p.hand.length)), h('span', null, 'マナ ', h('b', null, p.mana.length))),
      mine ? [
        h('div.label', { style: 'margin-top:8px' }, '手札'),
        h('div.hand', null, p.hand.map((id, i) => handChip(id, { onCharge: act && !p.charged ? () => bt.room.send({ t: 'charge', idx: i }) : null }))),
        h('div.row', { style: 'margin-top:10px;gap:8px' },
          h('button.btn', { disabled: !act, onclick: () => bt.room.send({ t: 'draw' }) }, 'ドロー'),
          h('button.btn.primary', { disabled: !act, onclick: () => bt.room.send({ t: 'end' }) }, 'ターン終了')),
      ] : null,
      h('div.label', { style: 'margin-top:8px' }, 'マナゾーン'),
      p.mana.length ? h('div.hand', null, p.mana.map((id) => handChip(id))) : h('div.note', null, 'なし'));
  }

  function renderTable() {
    const s = bt.state, me = bt.net.uid, seated = s.order.includes(me);
    const decks = data.decks.filter((d) => deckTotal(d) === DECK_SIZE);
    const usable = (d) => !(s.mode === 'owned' && deckLack(d));
    if (bt.deckId && !decks.some((d) => d.id === bt.deckId && usable(d))) bt.deckId = '';
    if (!bt.deckId) { const d0 = decks.find(usable); bt.deckId = d0 ? d0.id : ''; }
    const sit = () => {
      const d = data.decks.find((x) => x.id === bt.deckId);
      if (!d) return toast('デッキを選んでください');
      bt.room.send({ t: 'sit', name: (bt.players[me] && bt.players[me].name) || myName() || 'プレイヤー', deckName: d.name, cards: deckCardList(d), unowned: deckLack(d) > 0 });
    };
    const chatIn = h('input.text', { placeholder: 'メッセージ（Enterで送信）', style: 'flex:1', 'data-keep': 'chat',
      onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing && chatIn.value.trim()) { bt.room.send({ t: 'chat', text: chatIn.value.trim() }); chatIn.value = ''; } } });
    const invite = location.origin + location.pathname + '?room=' + bt.room.code;
    return [
      h('div.panel', null,
        h('div.row', { style: 'justify-content:space-between' },
          h('div', null, h('div.label', null, '部屋コード'), h('div.room-code', null, bt.room.code)),
          h('div', null, h('div.label', null, '使えるデッキ'), h('b', null, MODE_LABEL[s.mode])),
          h('div.row', { style: 'gap:6px' },
            h('button.btn', { onclick: () => { navigator.clipboard && navigator.clipboard.writeText(invite); toast('招待URLをコピーしました'); } }, '招待URLをコピー'),
            h('button.btn', { onclick: leaveRoom }, '退出'))),
        h('div.note', { style: 'margin-top:8px' }, '参加者：', Object.values(bt.players).map((p) => p.name + (p.online ? '' : '（離席）')).join('、') || '—',
          s.turn ? `　ターン${s.turn}` : '', '　同期チェック：', h('b', { 'data-digest': '' }, DMBattle.digest(s)))),
      !seated && s.order.length < 2 ? h('div.panel', null,
        h('div.label', null, 'デッキを選んで着席'),
        decks.length ? h('div.row', null,
          h('select', { onchange: (e) => { bt.deckId = e.target.value; } }, decks.map((d) => h('option', { value: d.id, selected: d.id === bt.deckId, disabled: !usable(d) }, d.name + (deckLack(d) ? '（未所持カードあり）' : '')))),
          h('button.btn.primary', { onclick: sit, disabled: !bt.deckId }, '着席する'))
          : h('p.note', { style: 'margin:0' }, '40枚のデッキがありません。「デッキ」タブで作ってください'),
        s.mode === 'owned' && decks.some((d) => !usable(d)) ? h('p.note', null, 'この部屋は「所持カードのみ」なので、未所持カードを含むデッキは選べません') : null) : null,
      s.winner ? h('div.panel', null, h('b', null, `勝者：${s.players[s.winner].name}`)) : null,
      s.order.length ? h('div.seats', null, [...s.order.filter((u) => u === me), ...s.order.filter((u) => u !== me)].map(seatView)) : h('div.panel.note', null, '2人が着席すると対戦が始まります'),
      h('div.panel', null, h('div.row', null, chatIn),
        h('div.battle-log', null, s.log.slice().reverse().map((l) => h('div', { class: l.warn ? 'warn-text' : l.chat ? 'chat' : '' }, l.text)))),
    ];
  }

  // ---------- 描画 ----------
  const TABS = [['open', '開封'], ['collection', '所持リスト'], ['deck', 'デッキ'], ['battle', '対戦'], ['history', '履歴'], ['stats', '集計・データ']];
  function render() {
    $('#tabs').replaceChildren(...TABS.map(([k, t]) => h('button', { class: ui.tab === k ? 'on' : '', onclick: () => { ui.tab = k; render(); } }, t)));
    // 再描画で入力中の欄（data-keep を付けたもの）のフォーカスとカーソル位置を保つ
    const ae = document.activeElement, keep = ae && ae.dataset && ae.dataset.keep;
    const sel = keep && 'selectionStart' in ae ? [ae.selectionStart, ae.selectionEnd] : null;
    const view = { open: renderOpen, collection: renderCollection, deck: renderDeck, battle: renderBattle, history: renderHistory, stats: renderStats }[ui.tab]();
    $('#view').replaceChildren(...view.flat().filter((x) => x != null && x !== false));
    if (keep) { const el = $(`[data-keep="${keep}"]`); if (el) { el.focus(); if (sel) try { el.setSelectionRange(...sel); } catch { /* 範囲指定できない欄 */ } } }
  }
  $('#modal').addEventListener('click', closeModal);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  render();
})();
