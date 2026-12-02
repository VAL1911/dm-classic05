// 操作の記録から盤面を作る（純粋関数）。2人の画面で同じ記録を再生すれば同じ盤面になる。
export function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const strHash = (s) => { let x = 0; for (const ch of s) x = (x * 31 + ch.codePointAt(0)) >>> 0; return x; };
export function shuffled(list, seed) {
  const r = mulberry32(seed), a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const SAMPLE_DECK = Array.from({ length: 40 }, (_, i) => `カード${i + 1}`);

export function initialState(meta) { return { seed: meta.seed, order: [], players: {}, turn: 0, active: null, log: [], winner: null }; }

/** 1件の操作を盤面に反映する。ルール違反の操作は無視してログに警告を残す */
export function apply(s, a) {
  const p = s.players[a.by];
  const warn = (m) => s.log.push({ at: a.at, by: a.by, text: '⚠ ' + m });
  switch (a.t) {
    case 'sit': {
      if (p || s.order.length >= 2) return s;
      const deck = shuffled(SAMPLE_DECK, (s.seed ^ strHash(a.by)) >>> 0);
      s.players[a.by] = { name: a.name, deck: deck.slice(10), shields: deck.slice(0, 5), hand: deck.slice(5, 10), mana: [], charged: false };
      s.order.push(a.by);
      s.log.push({ at: a.at, by: a.by, text: `${a.name} が着席` });
      if (s.order.length === 2) { s.turn = 1; s.active = s.order[s.seed % 2]; s.log.push({ at: a.at, text: `対戦開始：先攻は ${s.players[s.active].name}` }); }
      return s;
    }
    case 'draw':
      if (!p) return s;
      if (s.active !== a.by) { warn(`${p.name} は自分のターンではないのにドローしようとしました`); return s; }
      if (!p.deck.length) { s.winner = s.order.find((u) => u !== a.by); s.log.push({ at: a.at, text: `${p.name} の山札切れ` }); return s; }
      p.hand.push(p.deck.shift()); s.log.push({ at: a.at, by: a.by, text: `${p.name} がドロー` }); return s;
    case 'charge': {
      if (!p) return s;
      if (s.active !== a.by) { warn(`${p.name} は自分のターンではありません`); return s; }
      if (p.charged) { warn(`${p.name} はこのターンすでにマナチャージしています`); return s; }
      const i = p.hand.indexOf(a.card);
      if (i < 0) { warn(`${p.name} の手札に ${a.card} がありません`); return s; }
      p.mana.push(p.hand.splice(i, 1)[0]); p.charged = true;
      s.log.push({ at: a.at, by: a.by, text: `${p.name} が ${a.card} をマナに置いた` }); return s;
    }
    case 'end': {
      if (!p || s.active !== a.by) return s;
      p.charged = false;
      s.active = s.order.find((u) => u !== a.by); s.turn++;
      s.log.push({ at: a.at, by: a.by, text: `${p.name} がターン終了 → ターン${s.turn}` }); return s;
    }
    case 'chat': s.log.push({ at: a.at, by: a.by, text: `${p ? p.name : '観戦者'}: ${String(a.text).slice(0, 200)}` }); return s;
    default: return s;
  }
}
/** 盤面の要約ハッシュ。2人の画面で一致すれば同期できている */
export function digest(s) { return strHash(JSON.stringify([s.turn, s.active, s.order.map((u) => { const p = s.players[u]; return [u, p.deck, p.hand, p.mana, p.shields]; })])).toString(16).padStart(8, '0'); }
