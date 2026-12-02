/*
 * 対戦の盤面（純粋関数）。部屋で共有している「操作の記録」を先頭から再生すると盤面ができる。
 * 2人の画面は同じ記録を同じ順で再生するので、同じ盤面になる。画面・通信には依存しない。
 *
 * 手動の対戦卓：効果の処理やルールの判断はプレイヤーが行う。ここでは操作をそのまま盤面に反映し、ログを残す。
 *
 * カード：着席時に1枚ずつ固有のキー k（"座席番号:連番"）を付けた { k, id, tapped, under: [進化元], gears: [クロスギア] }。
 * ゾーン：deck（先頭が山札の上）, hand, mana, battle, shield, grave
 *
 * 操作（action）の形: { id, t: 種類, by: uid, at: 時刻, ...中身 }
 *   sit       { name, deckName, cards: [カードId x40], unowned }
 *   start     {}                       ターン開始（自分のカードをすべてアンタップして1枚ドロー。先攻1ターン目はドローなし）
 *   end       {}                       ターン終了
 *   draw      { n }
 *   charge    { k }                    手札→マナ（1ターン1回まで）
 *   move      { k, to, pos?, tapped? } カードを別のゾーンへ（pos: 'top'|'bottom' は山札のとき）
 *   tap       { k, v }                 タップ（v=true）／アンタップ
 *   untapAll  {}                       自分のカードをすべてアンタップ
 *   attack    { k, target: 'player' | カードのk }  攻撃の宣言（攻撃するカードをタップ）
 *   evolve    { k, onto }              手札の進化クリーチャーを、バトルゾーンのクリーチャーに重ねる
 *   cross     { k, onto } / uncross { k }   クロスギアをクリーチャーにクロス／外す
 *   deckTop   { to, n, tapped? }       山札の上から n 枚を別のゾーンへ
 *   shuffle   {}                       山札をシャッフル（乱数は部屋の種と操作IDで決まる）
 *   reveal    { k }                    手札のカードを相手に見せる
 *   surrender {}
 *   undo      {}                       自分の直前の操作を取り消す（その後に相手が操作していない場合のみ）
 *   chat      { text }
 */
(function (root) {
  'use strict';
  const DECK_SIZE = 40, MAX_COPIES = 4;
  const ZONES = ['deck', 'hand', 'mana', 'battle', 'shield', 'grave'];
  const ZONE_NAME = { deck: '山札', hand: '手札', mana: 'マナゾーン', battle: 'バトルゾーン', shield: 'シールド', grave: '墓地' };
  const PUBLIC = { mana: true, battle: true, grave: true };
  const GAME_ACTIONS = new Set(['start', 'end', 'draw', 'charge', 'move', 'tap', 'untapAll', 'attack', 'evolve', 'cross', 'uncross', 'deckTop', 'shuffle', 'reveal']);

  function mulberry32(a) {
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const strHash = (s) => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.codePointAt(0)) >>> 0; return x; };
  function shuffled(list, seed) {
    const r = mulberry32(seed), a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /** デッキの形が正しいか（40枚・同名4枚まで・存在するカード）。問題なければ null、あればその理由 */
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

  function initialState(meta, nameOf) {
    return { seed: meta.seed >>> 0, mode: meta.mode || 'free', nameOf, order: [], players: {}, turn: 0, active: null, firstPlayer: null, log: [], winner: null, undoable: null };
  }

  /** カードを探す。{ p: 持ち主のuid, zone, list(入っている配列), idx, card, parent(進化元・クロスギアのときの親) } */
  function find(s, k) {
    for (const uid of s.order) {
      const pl = s.players[uid];
      for (const z of ZONES) {
        const list = pl[z];
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (c.k === k) return { p: uid, zone: z, list, idx: i, card: c, parent: null };
          if (z === 'battle') {
            for (const sub of ['under', 'gears']) {
              const j = c[sub].findIndex((x) => x.k === k);
              if (j >= 0) return { p: uid, zone: z, list: c[sub], idx: j, card: c[sub][j], parent: c, sub };
            }
          }
        }
      }
    }
    return null;
  }
  const fresh = (c) => ({ k: c.k, id: c.id, tapped: false, under: [], gears: [] });

  /** 1件の操作を盤面に反映する（undo は replay 側で処理する） */
  function apply(s, a) {
    const p = s.players[a.by];
    const name = (id) => s.nameOf(id) || '?';
    const log = (text, extra) => s.log.push(Object.assign({ at: a.at, by: a.by, text }, extra));
    const warn = (m) => { log('⚠ ' + m, { warn: true }); return false; };
    if (a.t === 'chat') { log(`${p ? p.name : '観戦者'}: ${String(a.text).slice(0, 200)}`, { chat: true }); return false; }
    if (s.winner) return false;
    if (a.t === 'sit') {
      if (p || s.order.length >= 2) return false;
      const err = checkDeck(a.cards, s.nameOf);
      if (err) return warn(`${a.name} のデッキを受け付けられません（${err}）`);
      if (s.mode === 'owned' && a.unowned) return warn(`${a.name} のデッキには未所持カードが含まれるため、この部屋では使えません`);
      const seat = s.order.length;
      const cards = a.cards.map((id, i) => ({ k: `${seat}:${i}`, id, tapped: false, under: [], gears: [] }));
      const deck = shuffled(cards, (s.seed ^ strHash(a.by)) >>> 0);
      s.players[a.by] = {
        seat, name: String(a.name).slice(0, 20), deckName: String(a.deckName || '').slice(0, 40), unowned: !!a.unowned,
        shield: deck.slice(0, 5), hand: deck.slice(5, 10), deck: deck.slice(10), mana: [], battle: [], grave: [], charged: false,
      };
      s.order.push(a.by);
      log(`${s.players[a.by].name} が「${s.players[a.by].deckName}」で着席`);
      if (s.order.length === 2) {
        s.turn = 1; s.active = s.firstPlayer = s.order[s.seed % 2];
        log(`対戦開始：先攻は ${s.players[s.active].name}（シールド5枚・手札5枚）`);
      }
      return false;
    }
    if (!p || s.order.length < 2) return false;
    const opp = s.players[s.order.find((u) => u !== a.by)];
    const owner = (uid) => s.players[uid].name;
    const whose = (uid) => (uid === a.by ? '' : `${owner(uid)}の`);
    switch (a.t) {
      case 'surrender':
        s.winner = s.order.find((u) => u !== a.by); log(`${p.name} が投了しました → ${s.players[s.winner].name} の勝ち`); return false;
      case 'start': {
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        for (const z of ['mana', 'battle']) for (const c of p[z]) { c.tapped = false; for (const g of c.gears) g.tapped = false; }
        const skipDraw = s.turn === 1 && a.by === s.firstPlayer;
        if (!skipDraw) {
          if (!p.deck.length) { s.winner = s.order.find((u) => u !== a.by); log(`${p.name} の山札が切れました → ${s.players[s.winner].name} の勝ち`); return true; }
          p.hand.push(p.deck.shift());
        }
        log(`${p.name} のターン開始：アンタップ${skipDraw ? '（先攻1ターン目はドローなし）' : '・ドロー'}`); return true;
      }
      case 'end': {
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        p.charged = false;
        s.active = s.order.find((u) => u !== a.by); s.turn++;
        log(`${p.name} がターン終了 → ターン${s.turn}（${s.players[s.active].name}）`); return true;
      }
      case 'draw': {
        const n = Math.max(1, Math.min(10, a.n | 0 || 1));
        let i = 0;
        for (; i < n && p.deck.length; i++) p.hand.push(p.deck.shift());
        log(`${p.name} が${i}枚ドロー` + (i < n ? '（山札がありません）' : '')); return i > 0;
      }
      case 'untapAll':
        for (const z of ['mana', 'battle']) for (const c of p[z]) { c.tapped = false; for (const g of c.gears) g.tapped = false; }
        log(`${p.name} が自分のカードをすべてアンタップ`); return true;
      case 'look':
        log(`${p.name} が山札を見ています`); return false;
      case 'shuffle':
        p.deck = shuffled(p.deck, (s.seed ^ strHash(a.id)) >>> 0);
        log(`${p.name} が山札をシャッフル`); return true;
      case 'deckTop': {
        const to = a.to, n = Math.max(1, Math.min(10, a.n | 0 || 1));
        if (!ZONES.includes(to) || to === 'deck') return false;
        const moved = p.deck.splice(0, n);
        if (!moved.length) return warn(`${p.name} の山札がありません`);
        for (const c of moved) { const x = fresh(c); x.tapped = !!a.tapped; p[to].push(x); }
        log(`${p.name} が山札の上から${moved.length}枚を${ZONE_NAME[to]}へ` + (PUBLIC[to] ? `（${moved.map((c) => '「' + name(c.id) + '」').join('')}）` : '')); return true;
      }
    }
    // ここから下はカードを1枚指定する操作
    const f = find(s, a.k);
    if (!f) return warn('そのカードが見つかりません');
    const c = f.card, cn = `「${name(c.id)}」`;
    // 手札と山札・シールドの中身は持ち主だけが操作できる
    if (f.p !== a.by && (f.zone === 'hand' || f.zone === 'deck')) return warn('相手の手札・山札は操作できません');
    switch (a.t) {
      case 'charge': {
        if (f.zone !== 'hand') return false;
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        if (p.charged) return warn(`${p.name} はこのターンすでにマナチャージしています`);
        f.list.splice(f.idx, 1); p.mana.push(fresh(c)); p.charged = true;
        log(`${p.name} が${cn}をマナチャージ`); return true;
      }
      case 'tap': {
        if (!(f.zone === 'mana' || f.zone === 'battle')) return false;
        c.tapped = !!a.v;
        log(`${p.name} が${whose(f.p)}${cn}を${a.v ? 'タップ' : 'アンタップ'}`); return true;
      }
      case 'reveal':
        if (f.zone !== 'hand') return false;
        log(`${p.name} が手札の${cn}を見せた`); return true;
      case 'attack': {
        if (f.zone !== 'battle' || f.parent || f.p !== a.by) return false;
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        c.tapped = true;
        if (a.target === 'player') { log(`${p.name} の${cn}が ${opp.name} を攻撃`, { attack: true }); return true; }
        const t = find(s, a.target);
        if (!t || t.zone !== 'battle' || t.parent) return warn('攻撃先のクリーチャーが見つかりません');
        log(`${p.name} の${cn}が ${owner(t.p)} の「${name(t.card.id)}」を攻撃`, { attack: true }); return true;
      }
      case 'evolve': {
        if (f.zone !== 'hand' || f.p !== a.by) return false;
        const t = find(s, a.onto);
        if (!t || t.zone !== 'battle' || t.parent || t.p !== a.by) return warn('進化元のクリーチャーが見つかりません');
        f.list.splice(f.idx, 1);
        const x = fresh(c);
        x.under = [fresh(t.card), ...t.card.under.map(fresh)];
        x.gears = t.card.gears; x.tapped = t.card.tapped;
        t.list.splice(t.idx, 1, x);
        log(`${p.name} が${cn}を「${name(t.card.id)}」から進化`); return true;
      }
      case 'cross': {
        if (f.zone !== 'battle' || f.p !== a.by) return false;
        const t = find(s, a.onto);
        if (!t || t.zone !== 'battle' || t.parent || t.p !== a.by || t.card.k === c.k) return warn('クロスするクリーチャーが見つかりません');
        f.list.splice(f.idx, 1);
        const g = fresh(c); g.tapped = c.tapped;
        t.card.gears.push(g);
        log(`${p.name} が${cn}を「${name(t.card.id)}」にクロス`); return true;
      }
      case 'uncross': {
        if (!f.parent || f.sub !== 'gears') return false;
        f.list.splice(f.idx, 1); s.players[f.p].battle.push(fresh(c));
        log(`${p.name} が${cn}のクロスを外した`); return true;
      }
      case 'move': {
        const to = a.to;
        if (!ZONES.includes(to)) return false;
        if (to === f.zone && !f.parent && to !== 'deck') return false;
        const dest = s.players[f.p]; // カードは持ち主のゾーンへ
        f.list.splice(f.idx, 1);
        const moving = [fresh(c)];
        if (!f.parent && f.zone === 'battle') {
          // 進化元は一緒に移動、クロスギアはバトルゾーンに残る
          for (const u of c.under) moving.push(fresh(u));
          for (const g of c.gears) dest.battle.push(fresh(g));
        }
        for (const x of moving) {
          if (to === 'deck') { if (a.pos === 'bottom') dest.deck.push(x); else dest.deck.unshift(x); }
          else { x.tapped = to === 'mana' && !!a.tapped; dest[to].push(x); }
        }
        const from = f.parent ? (f.sub === 'under' ? '進化元' : 'クロスギア') : ZONE_NAME[f.zone];
        const shown = PUBLIC[f.zone] || PUBLIC[to] || f.parent;
        const label = shown ? cn : '1枚';
        const extra = moving.length > 1 ? `（進化元${moving.length - 1}枚も一緒に）` : '';
        const verb = a.as === 'summon' ? `${cn}を召喚`
          : a.as === 'cast' ? `呪文${cn}を唱えた（墓地へ）`
          : a.as === 'generate' ? `${cn}をジェネレート`
          : a.as === 'destroy' ? `${whose(f.p)}${cn}を破壊`
          : f.zone === 'shield' && to === 'hand' ? `${whose(f.p)}シールドを1枚ブレイク（${f.p === a.by ? '' : owner(f.p) + 'の'}手札へ）`
          : `${whose(f.p)}${from}の${label}を${to === 'deck' ? (a.pos === 'bottom' ? '山札の下' : '山札の上') : ZONE_NAME[to]}へ${a.tapped && to === 'mana' ? '（タップして）' : ''}`;
        log(`${p.name} が${verb}${extra}`); return true;
      }
      default: return false;
    }
  }

  /**
   * 操作の記録をすべて再生して盤面を作る。
   * undo は「自分の直前の操作（盤面を変えたもの。その後に相手が盤面を変えていない）」を取り消す。
   * 取り消された操作は再生から外し、ログには取り消したことだけを残す。
   */
  function replay(meta, nameOf, actions) {
    const eff = [];      // 再生する操作（取り消されたものを除く）
    const changed = [];  // そのうち盤面を変えた操作（取り消しの対象）
    let s = initialState(meta, nameOf);
    const undoLog = (a, ok) => {
      const p = s.players[a.by], who = p ? p.name : '?';
      s.log.push(ok ? { at: a.at, by: a.by, text: `↩ ${who} が直前の操作を取り消しました`, undo: true }
        : { at: a.at, by: a.by, text: `⚠ ${who} の取り消しはできませんでした（取り消せる操作がないか、相手が操作した後です）`, warn: true });
    };
    for (const a of actions) {
      if (a.t === 'undo') {
        const top = changed[changed.length - 1];
        const ok = !!top && top.by === a.by && !s.winner;
        if (ok) {
          changed.pop(); eff.splice(eff.lastIndexOf(top), 1);
          eff.push({ ...a, t: 'undo-log', ok: true });
          s = initialState(meta, nameOf);
          for (const x of eff) x.t === 'undo-log' ? undoLog(x, x.ok) : apply(s, x);
        } else { eff.push({ ...a, t: 'undo-log', ok: false }); undoLog(a, false); }
        continue;
      }
      eff.push(a);
      if (apply(s, a) && GAME_ACTIONS.has(a.t)) changed.push(a);
    }
    const top = changed[changed.length - 1];
    s.undoable = top && !s.winner ? top.by : null;
    return s;
  }

  /** 盤面の要約。2人の画面で一致すれば同期できている */
  function digest(s) {
    const zone = (l) => l.map((c) => c.k + (c.tapped ? 't' : '') + (c.under.length ? '[' + zone(c.under) + ']' : '') + (c.gears.length ? '{' + zone(c.gears) + '}' : '')).join(',');
    return strHash(JSON.stringify([s.turn, s.active, s.winner, s.order.map((u) => { const p = s.players[u]; return [u, ...ZONES.map((z) => zone(p[z]))]; })])).toString(16).padStart(8, '0');
  }

  root.DMBattle = { DECK_SIZE, MAX_COPIES, ZONES, ZONE_NAME, mulberry32, shuffled, checkDeck, initialState, apply, replay, find, digest };
})(typeof window !== 'undefined' ? window : globalThis);
