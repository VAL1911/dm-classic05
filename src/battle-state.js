/*
 * 対戦の盤面（純粋関数）。部屋で共有している「操作の記録」を先頭から順に apply すると盤面ができる。
 * 2人の画面は同じ記録を同じ順で再生するので、同じ盤面になる。画面・通信には依存しない。
 *
 * 操作（action）の形: { t: 種類, by: uid, at: 時刻, ...中身 }
 *   sit    { name, deckName, cards: [カードId x40], unowned: 未所持カードを含むか }
 *   draw   {}
 *   charge { idx: 手札の位置 }
 *   end    {}
 *   chat   { text }
 */
(function (root) {
  'use strict';
  const DECK_SIZE = 40, MAX_COPIES = 4;

  function mulberry32(a) {
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const strHash = (s) => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.codePointAt(0)) >>> 0; return x; };
  function shuffled(list, seed) {
    const r = mulberry32(seed), a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /**
   * デッキの形が正しいか（40枚・同名4枚まで・存在するカード）。問題なければ null、あればその理由。
   * nameOf(id) はカード名（同名判定用）を返す関数。存在しないIDには null を返す。
   */
  function checkDeck(cards, nameOf) {
    if (!Array.isArray(cards) || cards.length !== DECK_SIZE) return `デッキは${DECK_SIZE}枚にしてください`;
    const byName = {};
    for (const id of cards) {
      const n = nameOf(id);
      if (!n) return '存在しないカードが含まれています';
      byName[n] = (byName[n] || 0) + 1;
      if (byName[n] > MAX_COPIES) return `「${n}」が${MAX_COPIES}枚を超えています`;
    }
    return null;
  }

  /** meta: 部屋の { seed, mode }。nameOf: checkDeck と同じ */
  function initialState(meta, nameOf) {
    return { seed: meta.seed >>> 0, mode: meta.mode || 'free', nameOf, order: [], players: {}, turn: 0, active: null, log: [], winner: null };
  }

  function apply(s, a) {
    const p = s.players[a.by];
    const log = (text, extra) => s.log.push(Object.assign({ at: a.at, by: a.by, text }, extra));
    const warn = (m) => log('⚠ ' + m, { warn: true });
    if (s.winner && a.t !== 'chat') return s;
    switch (a.t) {
      case 'sit': {
        if (p || s.order.length >= 2) return s;
        const err = checkDeck(a.cards, s.nameOf);
        if (err) { warn(`${a.name} のデッキを受け付けられません（${err}）`); return s; }
        if (s.mode === 'owned' && a.unowned) { warn(`${a.name} のデッキには未所持カードが含まれるため、この部屋では使えません`); return s; }
        const deck = shuffled(a.cards, (s.seed ^ strHash(a.by)) >>> 0);
        s.players[a.by] = {
          name: String(a.name).slice(0, 20), deckName: String(a.deckName || '').slice(0, 40), unowned: !!a.unowned,
          deck: deck.slice(10), shields: deck.slice(0, 5), hand: deck.slice(5, 10), mana: [], charged: false,
        };
        s.order.push(a.by);
        log(`${s.players[a.by].name} が「${s.players[a.by].deckName}」で着席`);
        if (s.order.length === 2) {
          s.turn = 1; s.active = s.order[s.seed % 2];
          log(`対戦開始：先攻は ${s.players[s.active].name}（シールド5枚・手札5枚）`);
        }
        return s;
      }
      case 'draw':
        if (!p) return s;
        if (s.active !== a.by) { warn(`${p.name} は自分のターンではありません`); return s; }
        if (!p.deck.length) { s.winner = s.order.find((u) => u !== a.by); log(`${p.name} の山札が切れました → ${s.players[s.winner].name} の勝ち`); return s; }
        p.hand.push(p.deck.shift()); log(`${p.name} がドロー`); return s;
      case 'charge': {
        if (!p) return s;
        if (s.active !== a.by) { warn(`${p.name} は自分のターンではありません`); return s; }
        if (p.charged) { warn(`${p.name} はこのターンすでにマナチャージしています`); return s; }
        const i = a.idx | 0;
        if (i < 0 || i >= p.hand.length) { warn(`${p.name} の手札にそのカードがありません`); return s; }
        const id = p.hand.splice(i, 1)[0];
        p.mana.push(id); p.charged = true;
        log(`${p.name} が「${s.nameOf(id)}」をマナに置いた`, { card: id }); return s;
      }
      case 'end': {
        if (!p || s.active !== a.by) return s;
        p.charged = false;
        s.active = s.order.find((u) => u !== a.by); s.turn++;
        log(`${p.name} がターン終了 → ターン${s.turn}（${s.players[s.active].name}）`); return s;
      }
      case 'chat': log(`${p ? p.name : '観戦者'}: ${String(a.text).slice(0, 200)}`, { chat: true }); return s;
      default: return s;
    }
  }

  /** 盤面の要約。2人の画面で一致すれば同期できている */
  function digest(s) {
    return strHash(JSON.stringify([s.turn, s.active, s.order.map((u) => { const p = s.players[u]; return [u, p.deck, p.hand, p.mana, p.shields]; })])).toString(16).padStart(8, '0');
  }

  root.DMBattle = { DECK_SIZE, MAX_COPIES, mulberry32, shuffled, checkDeck, initialState, apply, digest };
})(typeof window !== 'undefined' ? window : globalThis);
