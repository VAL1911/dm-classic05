/*
 * 保存先アダプター。アプリ本体は load()/save() だけを使うので、
 * 別アプリへ移植するときはこのファイルだけ差し替えればよい。
 *
 * 保存データ（SaveData）の形 … エクスポートJSONもこの形そのまま
 * {
 *   format: "dm-pack-sim", version: 1,
 *   collection: { [cardId]: 枚数 },
 *   stats: { packs, boxes, cards },
 *   history: [ { id, at(ISO), set, mode: "single"|"loose"|"box", packs: [[cardId,...], ...] } ]  … 新しい順・最大 HISTORY_MAX 件
 *   decks: [ { id, name, cards: { [初収録カードId]: 枚数 }, recipeId?, starter?: 構築済みの番号, createdAt, updatedAt } ]
 *   starterSeeded: 初期デッキを入れたら true（ないときは開いたときに入れる）
 * }
 *
 * デッキレシピは所持データとは別に保存する（リセットや所持データのJSON読み込みでは消えない）
 *   recipes: [ { id, name, memo, cards: { [初収録カードId]: 枚数 }, createdAt, updatedAt } ]
 * レシピ1つを書き出すファイルの形（共有用）
 *   { format: "dm-deck-recipe", version: 1, name, memo, cards: [ { id, name, count } ] }
 */
(function (root) {
  'use strict';
  const HISTORY_MAX = 50;
  const LS_KEY = 'dm-pack-sim/v1';
  const RECIPE_KEY = 'dm-pack-sim/recipes/v1';
  const normalizeRecipes = (a) => (Array.isArray(a) ? a.filter((r) => r && r.id && r.cards && typeof r.cards === 'object').map((r) => ({ memo: '', ...r })) : []);

  function emptyData() {
    return { format: 'dm-pack-sim', version: 1, collection: {}, stats: { packs: 0, boxes: 0, cards: 0 }, history: [], decks: [] };
  }
  function normalize(d) {
    const e = emptyData();
    if (!d || typeof d !== 'object') return e;
    e.collection = d.collection && typeof d.collection === 'object' ? d.collection : {};
    e.stats = Object.assign(e.stats, d.stats || {});
    e.history = Array.isArray(d.history) ? d.history.slice(0, HISTORY_MAX) : [];
    e.decks = Array.isArray(d.decks) ? d.decks.filter((x) => x && x.id && x.cards && typeof x.cards === 'object') : [];
    if (d.starterSeeded) e.starterSeeded = true; // 初期デッキ（構築済み）を入れたか。リセットすると消えて、また入る
    return e;
  }

  /** ブラウザ内保存（localStorage）。artifact の DB が使えないときの予備 */
  function localStore() {
    return {
      kind: 'local',
      async load() {
        try { return normalize(JSON.parse(localStorage.getItem(LS_KEY) || 'null')); } catch { return emptyData(); }
      },
      async save(d) {
        try { localStorage.setItem(LS_KEY, JSON.stringify(d)); } catch { /* 保存不可の環境 */ }
      },
      async loadRecipes() {
        try { return normalizeRecipes(JSON.parse(localStorage.getItem(RECIPE_KEY) || '[]')); } catch { return []; }
      },
      async saveRecipes(list) {
        try { localStorage.setItem(RECIPE_KEY, JSON.stringify(list)); } catch { /* 保存不可の環境 */ }
      },
    };
  }

  /** claude.ai artifact の db（アカウントにひも付き、ブラウザを変えても残る） */
  function artifactDbStore(db, uid) {
    const base = 'data/users/' + uid;
    const colDoc = db.doc(base + '/collection');
    const histDoc = db.doc(base + '/history');
    const recipeDoc = db.doc(base + '/recipes');
    let rchain = Promise.resolve();
    let chain = Promise.resolve();
    return {
      kind: 'cloud',
      async load() {
        const [a, b] = await Promise.all([colDoc.get(), histDoc.get()]);
        const d = a.exists ? a.data() : null;
        const h = b.exists ? b.data() : null;
        return normalize({ ...(d || {}), history: h ? h.items : [] });
      },
      save(d) {
        // 同じドキュメントへの書き込みは1つずつ
        chain = chain.then(async () => {
          await colDoc.set({ format: d.format, version: d.version, collection: d.collection, stats: d.stats, decks: d.decks, starterSeeded: !!d.starterSeeded });
          await histDoc.set({ items: d.history });
        });
        return chain;
      },
      async loadRecipes() {
        const r = await recipeDoc.get();
        return normalizeRecipes(r.exists ? r.data().items : []);
      },
      saveRecipes(list) {
        rchain = rchain.then(() => recipeDoc.set({ items: list }));
        return rchain;
      },
    };
  }

  /** 使える保存先を選ぶ。db が無い・タイムアウトなら localStorage */
  async function openStore() {
    try {
      if (root.claude && typeof root.claude.use === 'function') {
        const timeout = new Promise((r) => setTimeout(() => r(null), 8000));
        const [db, user] = await Promise.race([Promise.all([root.claude.use('db'), root.claude.use('user')]), timeout.then(() => [null, null])]);
        const uid = db && user ? await user.id() : null;
        if (db && uid) {
          const s = artifactDbStore(db, uid);
          await Promise.race([s.load(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))]);
          return s;
        }
      }
    } catch (e) { console.warn('cloud store unavailable', e); }
    return localStore();
  }

  /** 開封結果を保存データに反映（純粋関数） */
  function applyOpening(data, opening) {
    const d = normalize(JSON.parse(JSON.stringify(data)));
    for (const pack of opening.packs) for (const id of pack) d.collection[id] = (d.collection[id] || 0) + 1;
    d.stats.packs += opening.packs.length;
    d.stats.cards += opening.packs.reduce((a, p) => a + p.length, 0);
    if (opening.mode === 'box') d.stats.boxes += 1;
    d.history.unshift(opening);
    d.history = d.history.slice(0, HISTORY_MAX);
    return d;
  }

  root.DMStorage = { openStore, localStore, artifactDbStore, emptyData, normalize, applyOpening, HISTORY_MAX };
})(typeof window !== 'undefined' ? window : globalThis);
