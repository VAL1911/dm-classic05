/*
 * DM Pack Simulator - 開封エンジン（UI・保存先に依存しない純粋ロジック）
 *
 * 他のアプリ（Godot / ネイティブ等）へ移植するときは、このファイルの
 * アルゴリズムと data/*.json をそのまま持っていけば同じ結果になります。
 *
 * 入力:
 *   cardsDb : { cards: Card[] }                  … data/cards.json
 *   setsDb  : { sets: SetConfig[] }              … data/sets.json
 * Card      : { id, set, name, rarity, civ[], cost, type, races[], power, text[] }
 * SetConfig : {
 *   id, name, packsPerBox, cardsPerPack,
 *   slots: [ { name, count, pool } ],           … 1パック内のスロット構成
 *   boxSlots: { [slotName]: { [rarity]: n } }   … そのスロットにBOX全体で入る枚数（合計 = packsPerBox）
 *   boxUnique: [rarity]                          … BOX内でなるべく同名が重ならないレアリティ
 * }
 *   slot.pool : 通常スロットは固定レアリティ（例 "C"）。
 *               "box" と書いたスロットは boxSlots の配分で中身が決まる（＝封入率保証）。
 */
(function (root) {
  'use strict';

  // ---- 乱数（シード指定可能。移植時に同じ結果を再現できるよう mulberry32 を使う） ----
  function makeRng(seed) {
    if (seed == null) return Math.random;
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  const pick = (arr, rng) => arr[Math.floor(rng() * arr.length)];

  function createEngine(cardsDb, setsDb) {
    const cardsById = {};
    const pools = {}; // pools[setId][rarity] = Card[]
    for (const c of cardsDb.cards) {
      cardsById[c.id] = c;
      ((pools[c.set] ||= {})[c.rarity] ||= []).push(c);
    }
    const setsById = {};
    for (const s of setsDb.sets) setsById[s.id] = s;

    function poolOf(setId, rarity) {
      const p = (pools[setId] || {})[rarity];
      if (!p || !p.length) throw new Error(`${setId} に ${rarity} のカードがありません`);
      return p;
    }

    /** BOX内で同名がなるべく重ならないよう、山札方式で引くための袋 */
    function makeBag(setId, rarity, rng, unique) {
      let bag = [];
      return () => {
        if (!unique) return pick(poolOf(setId, rarity), rng);
        if (!bag.length) bag = shuffle(poolOf(setId, rarity).slice(), rng);
        return bag.pop();
      };
    }

    /**
     * 1BOX分の中身を確定させる。
     * 1) "box" スロットの中身（SR/VR/R…）を boxSlots の枚数どおりに並べてシャッフル
     * 2) 各パックに1つずつ割り当て
     * 3) 残りの固定スロット（UC/C）はパック内で同名が重ならないように抽選
     * 戻り値: パックの配列。各パックは カードIDの配列（表示順 = 低レア → 高レア）
     */
    function generateBox(setId, seed) {
      const cfg = setsById[setId];
      if (!cfg) throw new Error('未定義の弾: ' + setId);
      const rng = typeof seed === 'function' ? seed : makeRng(seed);
      const unique = new Set(cfg.boxUnique || []);
      const bags = {};
      const draw = (rarity) => (bags[rarity] ||= makeBag(setId, rarity, rng, unique.has(rarity)))();

      // box スロットごとのレアリティ列を作る
      const boxSlotSeq = {};
      for (const slot of cfg.slots) {
        if (slot.pool !== 'box') continue;
        const dist = cfg.boxSlots[slot.name];
        const seq = [];
        for (const [rarity, n] of Object.entries(dist)) for (let i = 0; i < n; i++) seq.push(rarity);
        const need = cfg.packsPerBox * slot.count;
        if (seq.length !== need) throw new Error(`${setId} ${slot.name}: 枚数合計 ${seq.length} ≠ ${need}`);
        boxSlotSeq[slot.name] = shuffle(seq, rng);
      }

      const packs = [];
      for (let p = 0; p < cfg.packsPerBox; p++) {
        const pack = [];
        const used = new Set();
        const take = (rarity) => {
          for (let tries = 0; tries < 50; tries++) {
            const c = draw(rarity);
            if (!used.has(c.id) || tries === 49) { used.add(c.id); pack.push(c.id); return; }
          }
        };
        for (const slot of cfg.slots) {
          for (let k = 0; k < slot.count; k++) {
            take(slot.pool === 'box' ? boxSlotSeq[slot.name][p * slot.count + k] : slot.pool);
          }
        }
        packs.push(pack);
      }
      return packs;
    }

    /** 1パック開封：新しいBOXを1つ作り、その中からランダムに1パック選ぶ */
    function openSinglePack(setId, seed) {
      const rng = makeRng(seed);
      const box = generateBox(setId, rng);
      return [pick(box, rng)];
    }

    /**
     * バラパック開封：n パックそれぞれを「別々のBOXから1パック抜いたもの」として作る。
     * BOX単位の保証は掛からないが、1パックごとの出現確率は実物のBOXと完全に一致する。
     */
    function openLoosePacks(setId, n, seed) {
      const rng = makeRng(seed);
      const out = [];
      for (let i = 0; i < n; i++) out.push(pick(generateBox(setId, rng), rng));
      return out;
    }

    /**
     * ランダムバラパック開封：パックごとに setIds から弾を等確率で選び、
     * その弾の別々のBOXから1パック抜く（バラパックと同じ作り方）。
     * 戻り値: { packs: カードID配列の配列, packSets: 各パックの弾ID }
     */
    function openRandomLoosePacks(setIds, n, seed) {
      const rng = makeRng(seed);
      const ids = setIds && setIds.length ? setIds : Object.keys(setsById);
      const packs = [], packSets = [];
      for (let i = 0; i < n; i++) {
        const setId = pick(ids, rng);
        packSets.push(setId);
        packs.push(pick(generateBox(setId, rng), rng));
      }
      return { packs, packSets };
    }

    /** BOX開封：1BOX分すべて（封入率保証つき） */
    function openBox(setId, seed) {
      return generateBox(setId, makeRng(seed));
    }

    /** 開封結果（パック配列）の集計 */
    function summarize(packs) {
      const byRarity = {}, byCard = {};
      for (const pack of packs) for (const id of pack) {
        const c = cardsById[id];
        byRarity[c.rarity] = (byRarity[c.rarity] || 0) + 1;
        byCard[id] = (byCard[id] || 0) + 1;
      }
      const dupes = Object.values(byCard).reduce((a, n) => a + (n - 1), 0);
      return { packs: packs.length, cards: packs.reduce((a, p) => a + p.length, 0), kinds: Object.keys(byCard).length, dupes, byRarity, byCard };
    }

    /** 1パックあたりのレアリティ別期待枚数（設定データから計算。画面の「封入率」表示用） */
    function expectedPerPack(setId) {
      const cfg = setsById[setId];
      const e = {};
      for (const slot of cfg.slots) {
        if (slot.pool === 'box') {
          for (const [r, n] of Object.entries(cfg.boxSlots[slot.name])) e[r] = (e[r] || 0) + n / cfg.packsPerBox;
        } else e[slot.pool] = (e[slot.pool] || 0) + slot.count;
      }
      return e;
    }

    return { cardsById, setsById, pools, generateBox, openSinglePack, openLoosePacks, openRandomLoosePacks, openBox, summarize, expectedPerPack };
  }

  const api = { createEngine, makeRng };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DMEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
