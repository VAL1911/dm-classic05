/*
 * 対戦の盤面（純粋関数）。部屋で共有している「操作の記録」を先頭から再生すると盤面ができる。
 * 2人の画面は同じ記録を同じ順で再生するので、同じ盤面になる。画面・通信には依存しない。
 *
 * 手動の対戦卓：効果の処理やルールの判断はプレイヤーが行う。ここでは操作をそのまま盤面に反映し、ログを残す。
 *
 * カード：着席時に1枚ずつ固有のキー k（"座席番号:連番"）を付けた { k, id, tapped, under: [進化元], gears: [クロスギア] }。
 * ゾーン：deck（先頭が山札の上）, hand, mana, battle, shield, grave, reveal（表向きにしたカードを処理するまで置く公開ゾーン）
 *
 * 操作（action）の形: { id, t: 種類, by: uid, at: 時刻, ...中身 }
 *   sit       { name, deckName, cards: [カードId x40], unowned }
 *   start     {}                       ターン開始（旧版の部屋用。今は end で自動的に行う）
 *   silentSkill { k, use }             サイレントスキル：ターン開始時にタップされたままのSS持ちクリーチャーについて、SS能力を使う（タップのまま）か、アンタップするか
 *   extraTurn {}                       今のターンを終えて、自分のEXターン（追加ターン）を始める（アンタップ・ドロー）。
 *                                      このターン中に、追加ターンを得るカード（EX_TURN_CARDS）が自分のバトルゾーンにあったときだけ使える
 *   end       {}                       ターン終了。続けて相手のターン開始（相手のカードをすべてアンタップして1枚ドロー）を行う
 *   draw      { n }
 *   （召喚・呪文・ジェネレート・進化・クロスを手札から使う操作には main: true を付ける。メインステップに進み、攻撃の後は使えない）
 *   charge    { k }                    手札→マナ（1ターン1回まで）
 *   move      { k, to, pos?, tapped? } カードを別のゾーンへ（pos: 'top'|'bottom' は山札のとき）
 *   tap       { k, v, as? }            タップ（v=true）／アンタップ。as: 'tt' は「攻撃するかわりにタップしてTT能力を使う」
 *   untapAll  {}                       自分のカードをすべてアンタップ
 *   stand     {}  着席を取り消す（対戦が始まる前だけ）
 *   attack    { k, target: 'player' | カードのk, breaks?: [シールドのk] }  攻撃の宣言（攻撃するカードをタップ）。攻撃の処理（pending）が始まる。
 *             プレイヤーへの攻撃で breaks を選んでいれば、ブロックされなかったときにそのシールドを自動でブレイクする（シールドがなければダイレクトアタック）
 *   block     { k | null }             攻撃された側：ブロックするクリーチャー（null はブロックしない）
 *   swapManaHand {}  各プレイヤーのマナと手札を入れ替え（魔天降臨）／discardWhere { target, maxPower }  手札のパワー以下のクリーチャーをすべて捨てる
 *   aquaUp    { k }  攻撃した側：アクア・マスターで表向きにするシールド（stage 'aqua'）
 *   bbPick    { k }  攻撃した側：ブロックされた時にブレイクするシールド（stage 'bbPick'）
 *   resolve   { destroy: [k], breaks: [k], direct }  攻撃した側：バトルの結果（破壊するクリーチャー）、ブレイクするシールド、ダイレクトアタック
 *   trigger   { k, use }               攻撃された側：ブレイクされたシールドの S・トリガーを使うか
 *   cancelAttack {}                    攻撃の処理を途中でやめる（手動で処理するとき）
 *   move に pay: [マナのk] を付けると、そのマナをタップしてコストを支払う
 *   move に fx: true を付けると、効果で相手の手札を動かせる（パクリオのシールド化、ギガンデュラのマナゾーンへ）
 *   evolve    { k, onto }              手札の進化クリーチャーを、バトルゾーンのクリーチャーに重ねる
 *   cross     { k, onto } / uncross { k }   クロスギアをクリーチャーにクロス／外す
 *   deckTop   { to, n, tapped? }       山札の上から n 枚を別のゾーンへ
 *   shuffle   { target? }              山札をシャッフル（乱数は部屋の種と操作IDで決まる。target で相手の山札）
 *   reveal    { k }                    手札のカードを相手に見せる
 *   look      { n?, target? }          山札を見る（n: 上からn枚だけ。target: 相手の山札）。ログのみ
 *   revealTop { n }                    山札の上から n 枚を表向きにして公開ゾーンへ
 *   arrange   { ks, pos }              山札の中のカード ks を、その順で山札の上（ks[0] が一番上）か下へ
 *   moveAll   { from, to, pos? }       自分の公開ゾーン・手札のカードをすべて移動
 *   randomDiscard { target, n }        相手の手札を見ないで n 枚選び、捨てさせる（乱数は部屋の種と操作IDで決まる）
 *   discard   { k }                    相手の手札・山札のカードを墓地へ（見て選んで捨てさせる・墓地に置かせる）
 *   discardAll { target }              手札をすべて捨てる／捨てさせる
 *   handToDeck {}                      自分の手札をすべて山札に戻してシャッフル
 *   revealHand {}                      自分の手札をすべて相手に見せる（ログのみ）
 *   roulette  { n, only? }             滅亡ルーレット。only があればそのプレイヤーだけ（手札を見せて、コスト n のカードをすべて捨てる）
 *   peekHand  { target }               相手の手札を見る（ログのみ。中身は見た人の画面にだけ出す）
 *   peekShield { k }                   シールドを1枚見て元に戻す（ログのみ）
 *   surrender {}
 *   rematch   {}                       対戦が終わった後、もう一度対戦したいことを伝える。2人がそろうと新しい対戦（デッキを選んで着席し直す）
 *   undo      {}                       自分の直前の操作を取り消す（その後に相手が操作していない場合のみ）
 *   chat      { text }
 */
(function (root) {
  'use strict';
  const DECK_SIZE = 40, MAX_COPIES = 4;
  /** 追加ターンを得るカード（クラシック05の範囲ではこの2枚）。値は EXターン開始時のログに添える注意 */
  const EX_TURN_CARDS = { 聖剣炎獣バーレスク: '', 無双竜機ボルバルザーク: '※ボルバルザーク：このEXターンの終わりにゲームに負けます' };
  const ZONES = ['deck', 'hand', 'mana', 'battle', 'shield', 'grave', 'reveal'];
  const ZONE_NAME = { deck: '山札', hand: '手札', mana: 'マナゾーン', battle: 'バトルゾーン', shield: 'シールド', grave: '墓地', reveal: '公開ゾーン' };
  const PUBLIC = { mana: true, battle: true, grave: true, reveal: true };
  /** 盤面を変える操作（1手戻すの対象） */
  const GAME_ACTIONS = new Set(['start', 'end', 'extraTurn', 'silentSkill', 'block', 'resolve', 'trigger', 'cancelAttack', 'attackGo', 'replaceDestroy', 'declineReplace', 'reshield', 'revealUntilCreature', 'handCycle', 'roulette', 'draw', 'charge', 'move', 'tap', 'untapAll', 'attack', 'evolve', 'cross', 'uncross', 'deckTop', 'shuffle',
    'revealTop', 'revealUntil', 'declareReveal', 'arrange', 'moveAll', 'randomDiscard', 'discard', 'discardAll', 'handToDeck']);

  function mulberry32(a) {
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const strHash = (s) => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.codePointAt(0)) >>> 0; return x; };
  function shuffled(list, seed) {
    const r = mulberry32(seed), a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // ---------- ルールの補助（カードの効果テキストから読み取れるものだけ） ----------
  const has = (info, re) => !!info && info.text.some((t) => re.test(t));
  /** キーワード能力の行（後ろに（説明）が付いていてもよい） */
  const kw = (word) => new RegExp('^' + word + '(\\s*[（(].*)?$');
  const gearInfos = (s, c) => (c.gears || []).map((g) => s.infoOf(g.id)).filter(Boolean);
  // ---------- 常在の能力（いつも効いている能力）の計算 ----------
  // 効果テキストの言い回しから読み取れるものだけ。「このターン」の効果（呪文など）は含まない（バトルの画面で数値を直す）
  const CIVS = ['光', '水', '闇', '火', '自然'];
  const PFX = /^(WS|MM|SV|AC|TR)\s*[−\-ー―－]\s*/;
  const ownerOf = (s, k) => { const f = find(s, k); return f ? f.p : null; };
  const battleCards = (s, uid) => (uid ? s.players[uid].battle : s.order.flatMap((u) => s.players[u].battle)).filter((c) => { const i = s.infoOf(c.id); return i && i.type !== 'クロスギア'; });
  const isSurvivor = (info) => !!info && info.races.includes('サバイバー');
  const isWaveStriker = (info) => !!info && info.text.some((t) => /^ウェーブストライカー/.test(t));

  /** 前置き（WS・MM など）の能力が今使えるか */
  /**
   * 前置きの能力が今使えるか（card はその能力を持つカード）
   *   WS：自分のウェーブストライカーが3体以上　MM：自分のマナが7枚以上
   *   AC（アクセル）：このクリーチャーにクロスギアがクロスされている
   *   TR（ターボラッシュ）：自分のターン中で、このターンに自分の他のクリーチャーがシールドをブレイクしている
   */
  function prefixActive(s, pfx, uid, card) {
    if (!pfx || pfx === 'SV' || pfx === 'TT' || pfx === 'SS') return true;
    if (pfx === 'WS') return battleCards(s, uid).filter((c) => isWaveStriker(s.infoOf(c.id))).length >= 3;
    if (pfx === 'MM') return s.players[uid].mana.length >= 7;
    if (pfx === 'AC') return !!card && !!card.gears && card.gears.length > 0;
    if (pfx === 'TR') return s.active === uid && !!card && ((s.brokeThisTurn || {})[uid] || []).some((k) => k !== card.k);
    return false;
  }
  /** カードの能力の行（サバイバーは、自分の他のサバイバーの SV 能力も持つ） */
  function abilityLines(s, c, uid) {
    const info = s.infoOf(c.id);
    if (!info) return [];
    const own = info.text.map((t) => ({ t, src: c }));
    // シータ・トゥレイト：自分のクリーチャーはすべて、種族にサバイバーを追加する
    const theta = battleCards(s, uid).some((o) => has(s.infoOf(o.id), /^自分のクリーチャーはすべて、種族にサバイバーを追加する/));
    const surv = (i) => isSurvivor(i) || (theta && !!i && i.type.includes('クリーチャー'));
    if (!surv(info)) return own;
    const shared = [];
    for (const o of battleCards(s, uid)) {
      if (o.k === c.k || !surv(s.infoOf(o.id))) continue;
      for (const t of s.infoOf(o.id).text) if (/^SV\s*[−\-ー―－]/.test(t) && !own.some((x) => x.t === t) && !shared.some((x) => x.t === t)) shared.push({ t, src: o });
    }
    return own.concat(shared);
  }

  /** 「自分の他の水のクリーチャー」「ヒューマノイド」などの条件に合うか */
  function specMatch(s, spec, c, cUid, src, srcUid) {
    const info = infoC(s, c);
    if (!info) return false;
    if (/^自分の/.test(spec) && cUid !== srcUid) return false;
    if (/^相手の/.test(spec) && cUid === srcUid) return false;
    if (/他の/.test(spec) && src && c.k === src.k) return false;
    // 「タップされている相手のクリーチャー」
    const tm = spec.match(/^(?:バトルゾーンにある、?)?タップされ(ている|ていない|てない)(.+)$/);
    if (tm) return (tm[1] === 'ている') === !!c.tapped && specMatch(s, tm[2], c, cUid, src, srcUid);
    const body = spec.replace(/^(?:バトルゾーンにある)?(?:自分の|相手の)?(?:他の)?(?:すべての)?/, '').replace(/すべて$/, '');
    // 「ドラゴン以外のクリーチャー」
    const ex = body.match(/^(.+?)以外のクリーチャー$/);
    if (ex) return info.type.includes('クリーチャー') && !specMatch(s, ex[1], c, cUid, src, srcUid);
    if (body === 'ドラゴン') return info.races.some((r) => r.includes('ドラゴン'));
    // 「「サイレントスキル」を持つクリーチャー」
    const km = body.match(/^「(.+?)」を持つクリーチャー$/);
    if (km) return info.type.includes('クリーチャー') && info.text.some((t) => t.startsWith(km[1]));
    if (body === 'クロスギアをクロスしているクリーチャー') return c.gears.length > 0;
    if (/^これをクロスしたクリーチャーと同じ種族のクリーチャー$/.test(body)) {
      const host = s.order.flatMap((u) => s.players[u].battle).find((h) => h.gears.some((g) => g.k === src.k));
      return !!host && s.infoOf(host.id).races.some((r) => info.races.includes(r));
    }
    const cm = body.match(/^((?:光|水|闇|火|自然)(?:と(?:光|水|闇|火|自然))*)の(?:クリーチャー|カード)$/);
    if (cm) return cm[1].split('と').some((cv) => info.civ.includes(cv));
    if (body === 'クリーチャー') return true;
    const races = body.split('と');
    return races.every((r) => r.length > 1) && races.some((r) => info.races.includes(r) || info.races.some((x) => x.endsWith(r)));
  }
  /** 「〜1体につき」の数 */
  function countSpec(s, spec, srcUid, src) {
    const m = spec.match(/^(?:バトルゾーンにある)?(自分の|相手の)?(他の)?(.+)$/);
    let zone = 'battle', body = m ? m[3] : spec, who = m && m[1];
    const zm = spec.match(/(自分の|相手の)?(墓地|シールドゾーン|マナゾーン)にある(.+)$/);
    if (zm) { zone = { 墓地: 'grave', シールドゾーン: 'shield', マナゾーン: 'mana' }[zm[2]]; who = zm[1] || '自分の'; body = zm[3]; }
    if (/^すべての(墓地|マナゾーン)にある/.test(spec)) { who = null; zone = /墓地/.test(spec) ? 'grave' : 'mana'; body = spec.replace(/^すべての(?:墓地|マナゾーン)にある/, ''); }
    // 「自分の手札」「相手の手札」「自分と相手のシールド」「自分のシールド」
    const hm = spec.match(/^(自分と相手の|自分の|相手の)(手札|シールド)$/);
    if (hm) { zone = hm[2] === '手札' ? 'hand' : 'shield'; who = hm[1] === '自分と相手の' ? null : hm[1]; body = 'カード'; }
    // 「相手のマナゾーンでタップされているカード」
    const tm = spec.match(/^(自分の|相手の|すべての)マナゾーンで(タップされている)カード$/);
    if (tm) { zone = 'mana'; who = tm[1] === 'すべての' ? null : tm[1]; body = 'タップされているカード'; }
    const uids = who === '自分の' ? [srcUid] : who === '相手の' ? s.order.filter((u) => u !== srcUid) : s.order;
    let n = 0;
    for (const u of uids) for (const c of s.players[u][zone]) {
      if (m && m[2] && c.k === src.k) continue;
      const info = zone === 'battle' ? infoC(s, c) : s.infoOf(c.id);
      if (!info) continue;
      if (/^タップされ(?:ていない|てない)/.test(body)) { if (c.tapped) continue; }
      else if (/^タップされている/.test(body) && !c.tapped) continue;
      const b = body.replace(/^タップされ(?:ている|ていない|てない)/, '');
      if (b === 'カード') { n++; continue; }
      const nm = b.match(/^《(.+)》$/);
      if (nm) { if (info.name === nm[1]) n++; continue; }
      const cm = b.match(/^((?:光|水|闇|火|自然)(?:(?:と|または)(?:光|水|闇|火|自然))*)の(クリーチャー|カード)$/);
      if (cm) { if (cm[1].split(/と|または/).some((cv) => info.civ.includes(cv)) && (cm[2] === 'カード' || info.type.includes('クリーチャー'))) n++; continue; }
      if (b === 'クリーチャー') { if (info.type.includes('クリーチャー')) n++; continue; }
      if (info.races.includes(b) || (b === 'ドラゴン' && info.races.some((r) => r.includes('ドラゴン')))) n++;
    }
    return n;
  }
  /** 「自分のマナゾーンのカードがすべて光のカードなら」などの条件。読み取れなければ null */
  function condOK(s, cond, uid, src) {
    const p = s.players[uid];
    let m;
    if ((m = cond.match(/自分のマナゾーン(?:にある|の)?(?:カード)?がすべて(光|水|闇|火|自然)のカード/))) return p.mana.length > 0 && p.mana.every((c) => s.infoOf(c.id).civ.every((cv) => cv === m[1]) );
    if (/自分のマナゾーンのカードがすべてタップされている/.test(cond)) return p.mana.length > 0 && p.mana.every((c) => c.tapped);
    if ((m = cond.match(/バトルゾーンに自分の(.+?)が(?:あれば|ある間|ある時)/))) return battleCards(s, uid).some((c) => c.k !== src.k && specMatch(s, m[1], c, uid, src, uid));
    if (/自分のシールドが1枚もな(?:ければ|い時|い)/.test(cond)) return p.shield.length === 0;
    if (/バトルゾーンに進化クリーチャーが1体でもあれば/.test(cond)) return battleCards(s).some((c) => s.infoOf(c.id).type.includes('進化'));
    if (/バトルゾーンに他に自分のクリーチャーがなければ/.test(cond)) return battleCards(s, uid).every((c) => c.k === src.k);
    if (/このクリーチャーがタップされている時/.test(cond)) return !!src.tapped;
    if (/^(?:このクリーチャーが)?バトルゾーンにある間$/.test(cond)) return true;
    // クロスギア：「このカードがどのクリーチャーにもクロスされていない時」（バトルゾーンに単独で置かれている）
    if (/^このカードがどのクリーチャーにもクロスされていない(?:時|間)$/.test(cond)) return !!src && s.order.some((u) => s.players[u].battle.some((b) => b.k === src.k));
    const opp = s.order.find((u) => u !== uid), op = opp && s.players[opp];
    if ((m = cond.match(/^(自分|相手)のシールドが([0-9]+)(?:枚|つ)(以上|以下)/))) { const n = (m[1] === '自分' ? p : op).shield.length; return m[3] === '以上' ? n >= +m[2] : n <= +m[2]; }
    if ((m = cond.match(/^(自分|相手)のシールドが1枚でも/))) return (m[1] === '自分' ? p : op).shield.length > 0;
    if (/^相手のシールドが自分のより多い/.test(cond)) return !!op && op.shield.length > p.shield.length;
    // 「相手のマナゾーンのカードが自分のより多ければ」（グローリー・スノー・グローリー・ストーン）・「〜自分のマナゾーンのカードより多ければ」（聖騎士ミルキーウェイ）
    if (/^相手のマナゾーン(?:にある|の)カード(?:の数)?が自分(?:のマナゾーンのカード|の)より多/.test(cond)) return !!op && op.mana.length > p.mana.length;
    if ((m = cond.match(/^自分の墓地に《(.+?)》が1(?:枚|体)でも/))) return p.grave.some((c) => s.nameOf(c.id) === m[1]);
    if ((m = cond.match(/^バトルゾーンに(自分|相手)の(.+?)が1体でも/))) return battleCards(s, m[1] === '自分' ? uid : opp).some((c) => (!src || c.k !== src.k) && (m[2] === '進化クリーチャー' ? s.infoOf(c.id).type.includes('進化') : specMatch(s, m[2], c, m[1] === '自分' ? uid : opp, src, m[1] === '自分' ? uid : opp)));
    if (/^バトルゾーンに自分のクリーチャーが1体でも/.test(cond)) return battleCards(s, uid).some((c) => s.infoOf(c.id).type.includes('クリーチャー'));
    if (/^相手のターン中$/.test(cond)) return s.active !== uid;
    if (/^自分のターン中$/.test(cond)) return s.active === uid;
    const cre = (u) => battleCards(s, u).filter((c) => (s.infoOf(c.id) || { type: '' }).type.includes('クリーチャー'));
    if ((m = cond.match(/^相手にシールドが([0-9]+)枚もなければ/))) return !!op && op.shield.length < +m[1];
    if (/^バトルゾーンにある相手のクリーチャーの数が自分より多い/.test(cond)) return !!opp && cre(opp).length > cre(uid).length;
    if ((m = cond.match(/^バトルゾーンにタップされていない(自分の)?クリーチャーが他に([0-9]+)体でもあれば/))) return (m[1] ? cre(uid) : s.order.flatMap(cre)).filter((c) => !c.tapped && (!src || c.k !== src.k)).length >= +m[2];
    if ((m = cond.match(/^バトルゾーンに自分のクリーチャーが他に([0-9]+)体以上出ているなら/))) return cre(uid).filter((c) => !src || c.k !== src.k).length >= +m[1];
    if (/^自分のシールドが相手のシールドより多ければ/.test(cond)) return !!op && p.shield.length > op.shield.length;
    if (/^このクリーチャーがタップされている(?:時|間)/.test(cond)) return !!src && !!src.tapped;
    if (/^バトルゾーンに他に自分のクリーチャーがなければ/.test(cond)) return cre(uid).filter((c) => !src || c.k !== src.k).length === 0;
    if ((m = cond.match(/^バトルゾーンに自分の(.+?)が他に([0-9]+)体(もなければ|でもあれば|以上)/))) {
      const n = battleCards(s, uid).filter((c) => (!src || c.k !== src.k) && specMatch(s, m[1], c, uid, src, uid)).length;
      return m[3] === 'もなければ' ? n < +m[2] : n >= +m[2];
    }
    return null;
  }
  /** 「自分のシールドが1枚もない時、〜」「このカードがどのクリーチャーにもクロスされていない時、〜」：常在の条件を外した本文。条件を満たさなければ null */
  const STATIC_COND = /^(このクリーチャーがタップされている時|自分のマナゾーンのカードがすべてタップされている時|自分のシールドが1枚もない時|このカードがどのクリーチャーにもクロスされていない時|バトルゾーンに(?:自分|相手)の.+?が1体でもあれば|バトルゾーンに自分の他の.+?があれば)、/;
  function staticBody(s, body, uid, src) {
    const m = body.match(STATIC_COND);
    if (!m) return body;
    let cond = m[1];
    // 剣撃士ザック・ランバー：自分のマナゾーンのカードがすべてタップされている時（マナが0枚の時は満たさない）
    // ダイナマイト・ピーク：このクリーチャーがタップされている時（「時、」を誘発と読まない）
    if (cond === 'このクリーチャーがタップされている時') return src && src.tapped ? body.slice(m[0].length) : null;
    if (cond === '自分のマナゾーンのカードがすべてタップされている時') { const mana = s.players[uid].mana; return mana.length && mana.every((x) => x.tapped) ? body.slice(m[0].length) : null; }
    const om = cond.match(/^バトルゾーンに自分の他の(.+?)があれば$/);
    if (om) cond = `バトルゾーンに自分の${om[1]}が他に1体でもあれば`;
    return condOK(s, cond, uid, src) === true ? body.slice(m[0].length) : null;
  }
  /**
   * 「このターン」の一時効果（カードに付ける。ターンが変わるか、バトルゾーンを離れると消える）
   *   { turn, power, atk(攻撃中の増減), kws:[キーワード], ub(ブロックされない), untapAtk(タップされていないクリーチャーを攻撃できる),
   *     attackable(タップされていなくても攻撃される), anyPlayer(1:攻撃できない効果を無視して相手プレイヤーを攻撃できる 2:召喚酔いも無視), notes:[] }
   */
  const tmpOf = (s, c) => {
    const a = c && c.tmp && c.tmp.turn === s.turn ? c.tmp : null;
    // 「次の自分のターンが始まるまで」のような、ターンをまたぐ一時効果（until のターンまで）
    const b = c && c.tmpLong && s.turn <= c.tmpLong.until ? c.tmpLong : null;
    if (!b) return a;
    if (!a) return b;
    const out = { ...a, kws: [...a.kws, ...b.kws], notes: [...(a.notes || []), ...(b.notes || [])], power: (a.power || 0) + (b.power || 0), atk: (a.atk || 0) + (b.atk || 0) };
    for (const f of ['ub', 'untapAtk', 'attackable', 'anyPlayer', 'ubCreature', 'toHand', 'dieAfterBattle', 'winUntap']) out[f] = a[f] || b[f];
    out.races = [...(a.races || []), ...(b.races || [])];
    return out;
  };
  /** カードの情報。このターン種族を追加されていれば（レジェンド・アタッカー：アーマード・ドラゴン）、その種族も含める（バトルゾーンにある時だけ） */
  const THETA = /^自分のクリーチャーはすべて、種族にサバイバーを追加する/;
  /**
   * 常在の能力で追加される種族（バトルゾーンにある時）：クロスギアの「これをクロスしたクリーチャーは…種族に〜を追加」（ファイナル・ドラグアーマー）、
   * 自分の「AC−このクリーチャーのパワーは+3000され、種族に〜を追加する」（精撃の使徒アリッサなど）、シータ・トゥレイト（自分のクリーチャーすべてにサバイバー）
   */
  function staticRaces(s, c, i) {
    const out = [];
    for (const g of c.gears || []) for (const t of (s.infoOf(g.id) || { text: [] }).text) { const m = t.match(/^これをクロスしたクリーチャーは.*?種族に([^、。「」]+?)を追加/); if (m) out.push(m[1]); }
    const theta = s.order && s.order.some((u) => s.players[u] && s.players[u].battle.some((b) => has(s.infoOf(b.id), THETA)));
    const hasOwn = i.text.some((t) => /種族に[^、。「」]+?を追加/.test(t) && !/^SV/.test(t));
    if (!out.length && !theta && !hasOwn) return out;
    const f = find(s, c.k);
    if (!f || f.zone !== 'battle' || f.parent) return [];
    if (hasOwn) for (const t of i.text) {
      const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t;
      if (pm && (pm[1] === 'SV' || !prefixActive(s, pm[1], f.p, c))) continue;
      const m = body.match(/^このクリーチャーの[^。]*?種族に([^、。「」]+?)を追加/);
      if (m) out.push(m[1]);
    }
    if (theta && rules.isCreature(i) && s.players[f.p].battle.some((b) => has(s.infoOf(b.id), THETA))) out.push('サバイバー');
    return out;
  }
  const infoC = (s, c) => {
    const i = c && s.infoOf(c.id);
    if (!i) return i;
    const t = tmpOf(s, c), add = [...staticRaces(s, c, i)];
    if (t && t.races && t.races.length) { const f = find(s, c.k); if (f && f.zone === 'battle') add.push(...t.races); }
    const extra = add.filter((r, j) => !i.races.includes(r) && add.indexOf(r) === j);
    return extra.length ? { ...i, races: [...i.races, ...extra] } : i;
  };
  const tmpKw = (s, c, kwName) => { const t = tmpOf(s, c); return !!t && (t.kws || []).some((k) => k === kwName || k.startsWith(kwName + '+')); };
  /** 「ドラゴン」「火のクリーチャー」「水または闇のクリーチャー」「種族にドラゴンとあるクリーチャー」に vs が合うか */
  function vsMatch(s, spec, vs) {
    const vi = infoC(s, vs);
    if (!vi) return false;
    return spec.split('または').some((x) => {
      let m;
      if (/^(?:光|水|闇|火|自然)$/.test(x)) return vi.civ.includes(x); // 「水または闇のクリーチャー」の「水」は文明（奮闘の銅鑼）
      if ((m = x.match(/^((?:光|水|闇|火|自然))のクリーチャー$/))) return vi.civ.includes(m[1]);
      if ((m = x.match(/^種族に(.+?)とあるクリーチャー$/))) return vi.races.some((r) => r.includes(m[1]));
      const r = x.replace(/クリーチャー$/, '');
      return vi.races.some((y) => y === r || y.includes(r));
    });
  }
  const TEMPORARY = /このターン|そのターン|選ぶ|選び|選んで|時、|とき、|唱えた|バトルする|バトル中/;

  /** 常在の能力によるパワーの増減（基本値とクロスギアの +N は含まない）。attacking なら攻撃中の増減も */
  function staticPower(s, c, attacking, vs) {
    const uid = ownerOf(s, c.k);
    if (!uid) return 0;
    let add = 0;
    // 自分の能力
    for (const { t, src } of abilityLines(s, c, uid)) {
      const pm = t.match(PFX), pfx = pm && pm[1];
      let body = (pm ? t.slice(pm[0].length) : t).replace(/＋/g, '+').replace(/（[^）]*）/g, '').replace(/^(?:このクリーチャーがバトルゾーンにある間|バトルゾーンにある間)、/, '');
      if (!prefixActive(s, pfx, uid, c)) continue;
      // 「自分のシールドが1枚もない時、」などの常在の条件（ガザリアス・ドラゴン）：満たしていれば外す。誘発の「時、」とは別
      { const sb = staticBody(s, body, uid, c); if (sb === null) continue; body = sb; }
      let m;
      // 「ブロック中、このクリーチャーのパワーは+N」：ブロックしてバトルしている間（攻撃中でない時）
      if ((m = body.match(/^ブロック中、このクリーチャーのパワーは\+([0-9]+)/))) { if (s.pending && s.pending.blocker === c.k) add += +m[1]; continue; }
      // 「文明1つにつき」：自分のマナゾーンのカードの文明の数（エリクシア）・バトルゾーンにある文明の数（地脈の超人）
      if ((m = body.match(/^このクリーチャーのパワーは、(自分のマナゾーンにあるカードの|バトルゾーンにある)文明1つにつき\+([0-9]+)/))) {
        const cards = /マナ/.test(m[1]) ? s.players[uid].mana : s.order.flatMap((u) => s.players[u].battle);
        add += new Set(cards.flatMap((x) => (s.infoOf(x.id) || { civ: [] }).civ)).size * +m[2]; continue;
      }
      if ((m = body.match(/^(攻撃中、)?このクリーチャーのパワー(?:は|を)、?(.+?)1(?:体|枚)につき、?([+\-−])([0-9]+)/))) {
        if (m[1] && !attacking) continue;
        add += countSpec(s, m[2], uid, c) * (m[3] === '+' ? 1 : -1) * +m[4]; continue;
      }
      // バトルの相手で変わる：「ドラゴンとバトルするとき、このクリーチャーのパワーは+6000される」
      if ((m = body.match(/^(.+?)とバトル(?:する(?:とき|時)|中)、このクリーチャーのパワー(?:は|を)\+([0-9]+)/))) {
        if (vs && vsMatch(s, m[1], vs)) add += +m[2];
        continue;
      }
      if (TEMPORARY.test(body)) continue;
      if ((m = body.match(/^(?:(.+?)、)?(攻撃中、)?このクリーチャーのパワーは、?\+([0-9]+)/))) {
        if (m[2] && !attacking) continue;
        const ok = m[1] ? condOK(s, m[1].replace(/、攻撃中$/, ''), uid, c) : true;
        if (ok) add += +m[3];
      }
    }
    // 他のカード（バトルゾーンのクリーチャーとクロスギア）の能力
    // 自分自身の「自分のクリーチャーすべて」も数える（予言者ラメール・星雲の精霊キルスティン）。「他の」は specMatch が除く
    for (const u of s.order) for (const srcCard of s.players[u].battle.flatMap((b) => [b, ...b.gears])) {
      const info = s.infoOf(srcCard.id);
      if (!info) continue;
      for (const t of info.text) {
        const pm = t.match(PFX), pfx = pm && pm[1], body = (pm ? t.slice(pm[0].length) : t).replace(/（[^）]*）/g, ''); // かっこ内の説明文は見ない
        if (pfx === 'SV' || !prefixActive(s, pfx, u, srcCard)) continue;
        // 光器ペトローバ：出た時に選んだ種族（srcCard.race）のクリーチャーすべてのパワー+N
        const rm = body.match(/種族を1つ選ぶ。その種族のクリーチャーすべてのパワーを\+([0-9]+)する/);
        if (rm) { if (srcCard.race && s.infoOf(c.id) && s.infoOf(c.id).races.includes(srcCard.race)) add += +rm[1]; continue; }
        // 「このクリーチャーがタップされている時、」は常在の条件（大勇者「大地の猛攻」）。誘発の「時、」と取り違えない
        if (TEMPORARY.test(body.replace(/^このクリーチャーがタップされている時、/, '')) || /^これをクロスしたクリーチャーのパワー/.test(body)) continue;
        const m = body.match(/^(?:(このクリーチャーがタップされている時|このクリーチャーがバトルゾーンにある間|相手のターン中|自分のターン中)、)?(攻撃中、)?(?:バトルゾーンにある、?)?(.+?)(?:すべて|全て)?の?パワー(?:は|を)(?:それぞれ)?([+\-−])([0-9]+)/);
        if (!m || /このクリーチャー/.test(m[3])) continue;
        if (m[2] && !attacking) continue;
        if (m[1] && !condOK(s, m[1], u, srcCard)) continue;
        if (specMatch(s, m[3].replace(/すべて$/, ''), c, uid, srcCard, u)) add += (m[4] === '+' ? 1 : -1) * +m[5];
      }
    }
    return add;
  }

  /** 常在の能力で得ているキーワード能力（「ブロッカー」「スレイヤー」など）か */
  let powerDepth = 0; // パワーで決まる能力の判定中（パワーの計算と互いに呼び合わないように）
  /** 「パワーがN以上の時」の判定 */
  const powerAtLeast = (s, c, n) => {
    if (powerDepth > 0) return false;
    powerDepth++;
    try { return rules.power(s, c) >= n; } finally { powerDepth--; }
  };
  /**
   * hits を渡すと、能力を与えている行（常在の能力・ほかのカードの能力）をすべて集めて返す（grantedPA で、実際に与えている「パワーアタッカー+N」の値を見るため）。
   * そのときクロスギアと前置きつきの自分の行（SV−パワーアタッカー+N など）は集めない（grantedPA が別に数える）
   */
  function staticKeyword(s, c, kwName, noTmp, hits) {
    const uid = ownerOf(s, c.k);
    if (!uid) return false;
    if (!hits && !noTmp && tmpKw(s, c, kwName)) return true;
    const q = '「' + kwName;
    const hit = (t) => { if (!hits) return true; hits.push(t); return false; };
    // クロスギアで得る能力：「これをクロスしたクリーチャーは（、パワーがN以上の時、）「W・ブレイカー」を得る」
    if (!hits) for (const g of gearInfos(s, c)) for (const t of g.text) {
      const m = t.match(/^これをクロスしたクリーチャーは(?:、パワーが([0-9]+)以上の(?:時|とき)、)?(.+?)を得/);
      if (m && m[2].includes(q) && (!m[1] || powerAtLeast(s, c, +m[1]))) return true;
    }
    for (const { t } of abilityLines(s, c, uid)) {
      const pm = t.match(PFX), pfx = pm && pm[1], body = (pm ? t.slice(pm[0].length) : t).replace(/（[^）]*）/g, ''); // かっこ内の説明文（「バトルする時」など）は見ない
      if (!prefixActive(s, pfx, uid, c)) continue;
      if (pfx && body.startsWith(kwName)) { if (!hits) return true; continue; } // SV−ブロッカー など
      // 「このクリーチャーは、パワーが6000以上の時、「W・ブレイカー」を得る」
      const pw = body.match(/^このクリーチャーは、パワーが([0-9]+)以上の(?:時|とき)、「(.+?)」を得る/);
      if (pw) { if (pw[2] === kwName && powerAtLeast(s, c, +pw[1]) && hit(body)) return true; continue; }
      const sb = staticBody(s, body, uid, c);
      if (sb === null) continue;
      if (sb !== body) { if (/^このクリーチャー(?:は|に|のパワーは\+[0-9]+され、)、?/.test(sb) && sb.includes(q) && /を(?:得|与え)/.test(sb) && hit(sb)) return true; continue; } // ガザリアス・ドラゴン：「パワーは+4000され、「W・ブレイカー」を得る」
      if (TEMPORARY.test(body) || !body.includes(q)) continue;
      const m = body.match(/^(?:(.+?)、)?このクリーチャー(?:のパワーは\+[0-9]+され、|は|に)/);
      if (m && /を(?:得|与え)/.test(body) && (!m[1] || condOK(s, m[1], uid, c)) && hit(body)) return true;
    }
    // 「自分のクリーチャーすべてに」は、能力を持つクリーチャー自身も含む（紅神龍ジャガルザー）。「他の」は specMatch で除く
    for (const u of s.order) for (const src of s.players[u].battle) {
      const info = s.infoOf(src.id);
      if (!info) continue;
      for (const t of info.text) {
        // かっこ内の説明文（暗黒皇女メガリアの「（「スレイヤー」を得たクリーチャーがバトルする時、…）」）は見ない
        const pm = t.match(PFX), pfx = pm && pm[1], body0 = (pm ? t.slice(pm[0].length) : t).replace(/｢/g, '「').replace(/｣/g, '」').replace(/（[^）]*）/g, '');
        const body = staticBody(s, body0, u, src);
        if (body === null || pfx === 'SV' || !prefixActive(s, pfx, u, src) || TEMPORARY.test(body) || !body.includes(q)) continue;
        const m = body.match(/^(?:(このクリーチャーがバトルゾーンにある間|このクリーチャーがタップされている(?:時|間))、)?(?:バトルゾーンにある、?)?(.+?)(?:すべて)?(?:のパワーは\+[0-9]+され、|はすべて、?|は|に)、?「/);
        if (!m || /^このクリーチャー/.test(m[2])) continue;
        if (m[1] && !condOK(s, m[1], u, src)) continue;
        if (specMatch(s, m[2].replace(/(?:はすべて|すべて)$/, ''), c, uid, src, u) && hit(body)) return true;
      }
    }
    return hits ? hits.length > 0 : false;
  }

  /** 攻撃されないか（attacker が攻撃しようとしているとき） */
  function cantBeAttacked(s, target, attacker) {
    const ti = s.infoOf(target.id), ai = infoC(s, attacker);
    if (!ti || !ai) return false;
    const tu = ownerOf(s, target.k);
    const lines = [...ti.text, ...gearInfos(s, target).flatMap((g) => g.text.map((t) => t.replace(/^これをクロスしたクリーチャーは/, 'このクリーチャーは')))];
    for (const t of lines) {
      const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t;
      if (pm && !prefixActive(s, pm[1], tu, target)) continue;
      if (/^このクリーチャーは攻撃されない/.test(body)) return true;
      let m = body.match(/^このクリーチャーは、((?:光|水|闇|火|自然)(?:または(?:光|水|闇|火|自然))*)のクリーチャー(?:から|に)攻撃(?:またはブロック)?されない/);
      if (m && m[1].split('または').some((cv) => ai.civ.includes(cv))) return true;
      if ((m = body.match(/^このクリーチャーは、パワー([0-9]+)以下のクリーチャーに攻撃(?:またはブロック)?されない/)) && rules.power(s, attacker, true) <= +m[1]) return true;
      if (/^このクリーチャーは、進化ではないクリーチャーから攻撃またはブロックされない/.test(body) && !ai.type.includes('進化')) return true;
      if (/^ドラゴンは、このクリーチャーを攻撃できない/.test(body) && ai.races.some((r) => r.includes('ドラゴン'))) return true;
    }
    // 電脳聖霊グラリス：自分のクリーチャーは、同じ文明のクリーチャーから攻撃されない
    if (s.players[tu].battle.some((b) => has(s.infoOf(b.id), /^自分のクリーチャーは、同じ文明のクリーチャーから攻撃されない/)) && ti.civ.some((cv) => ai.civ.includes(cv))) return true;
    return false;
  }
  /** タップされていないクリーチャーを攻撃できるか（target のクリーチャーに対して） */
  function canAttackUntapped(s, attacker, target) {
    const uid = ownerOf(s, attacker.k), ti = s.infoOf(target.id);
    if ((tmpOf(s, attacker) || {}).untapAtk || (tmpOf(s, target) || {}).attackable) return true;
    // 爆炎料理人メタルコック：クリーチャーはすべて、タップされていない多色クリーチャーを攻撃できる
    if (ti && ti.civ.length > 1 && s.order.some((u) => s.players[u].battle.some((b) => has(s.infoOf(b.id), /^バトルゾーンにあるクリーチャーはすべて、タップされていない多色クリーチャーを攻撃できる/)))) return true;
    for (const { t } of abilityLines(s, attacker, uid)) {
      const pm = t.match(PFX), pfx = pm && pm[1], body = pm ? t.slice(pm[0].length) : t;
      if (!prefixActive(s, pfx, uid, attacker)) continue;
      let m;
      // 「このターン、」の一時効果（照準野郎ジルバの SS：使った時に他のクリーチャーへ付ける）と、ほかのクリーチャーに与える行（下で見る）は、自分の常在の能力ではない
      if (TEMPORARY.test(body) || /^(?:このターン、)?バトルゾーンにある/.test(body)) continue;
      // 「攻撃でき、「パワーアタッカー+4000」を得る」（肉弾兵ウルティモ）の「攻撃でき、」も読む
      if (/(?:タップされていない|タップされてない|アンタップしている)クリーチャーを攻撃(?:できる|することができる|でき、|することができ、)/.test(body)) {
        const cond = body.match(/^(.+?)、このクリーチャーの/);
        if (cond && TEMPORARY.test(cond[1])) continue;
        if (cond && condOK(s, cond[1], uid, attacker) === false) continue;
        if (/クロスギアをクロスされたタップされていない/.test(body) && !(target.gears || []).length) continue; // 超魂ブレイズ：クロスギアをクロスされたものだけ
        return true;
      }
      if ((m = body.match(/(?:タップされていない|タップされてない)((?:光|水|闇|火|自然)(?:と(?:光|水|闇|火|自然))*)のクリーチャーを攻撃できる/))) {
        if (ti && m[1].split('と').some((cv) => ti.civ.includes(cv))) return true;
      }
    }
    // 龍炎鳳エターナル・フェニックス「バトルゾーンにある自分の、ドラゴンまたはフェニックスはすべて、〜攻撃できる」（自分自身も含む）・
    // チッタ・ペロル「バトルゾーンにあるドラゴンはすべて、〜」（どちらのプレイヤーのドラゴンも）
    for (const u of s.order) for (const src of s.players[u].battle) {
      for (const t of (s.infoOf(src.id) || { text: [] }).text) {
        const m = t.match(/^バトルゾーンにある(自分の、?)?(他の)?(.+?)はすべて、タップされていないクリーチャーを攻撃できる/);
        if (m && !(m[1] && u !== uid) && !(m[2] && src.k === attacker.k) && specList(m[3], infoC(s, attacker))) return true;
      }
    }
    return false;
  }
  /** S・トリガーを使えなくする効果（「誰も闇のカードの「S・トリガー」を使えない」）。使えなければ理由 */
  function sTriggerLocked(s, info, user) {
    user = user || (s.pending && s.pending.def);
    const nt = (s.playerFx || []).find((x) => x.kind === 'noSTrigger' && x.until >= s.turn);
    if (nt) return `${nt.src ? `「${s.nameOf(nt.src)}」の効果で` : ''}このターン、誰もS・トリガーを使えません`;
    for (const u of s.order) for (const src of s.players[u].battle) {
      const si = s.infoOf(src.id);
      if (!si) continue;
      for (const t of si.text) {
        const m = t.match(/誰も((?:光|水|闇|火|自然))のカードの「S・トリガー」を使えない/);
        if (m && info.civ.includes(m[1])) return `「${si.name}」の効果で${m[1]}のカードのS・トリガーは使えません`;
        if (/^このクリーチャーがバトルゾーンにある間、相手は「S・トリガー」を使えない/.test(t) && user && user !== u) return `「${si.name}」の効果でS・トリガーは使えません`;
      }
    }
    // 闘匠メサイヤ：このクリーチャーがブレイクしたシールドの「S・トリガー」は使えない
    const atk = s.pending && find(s, s.pending.k);
    if (atk && has(s.infoOf(atk.card.id), /^誰も、このクリーチャーがブレイクしたシールドの「S・トリガー」を使うことはできない/)) return `「${s.nameOf(atk.card.id)}」がブレイクしたシールドのS・トリガーは使えません`;
    // 唱える・召喚することを禁じる効果は、S・トリガーで使う時も効く（聖霊王アルカディアス：光ではない呪文を唱えられない）
    const as = info.type === '呪文' ? 'cast' : rules.isCreature(info) ? 'summon' : null;
    const pl = as && user && playLock(s, info, user, as);
    if (pl) return pl;
    return null;
  }
  /** 召喚・呪文・TT能力・山札を見ることの禁止。as：'summon'|'cast'|'tt'|'look'。禁止されていれば理由の文 */
  function playLock(s, info, uid, as) {
    if (!info) return null;
    const isSpell = info.type === '呪文', isCreature = info.type.includes('クリーチャー');
    // 魔流毒：自分の闇のクリーチャーがいなければ唱えられない（破壊はコストとして唱えた後に選ぶ）
    if (as === 'cast' && isSpell && has(info, /^自分の闇のクリーチャーを1体破壊しなければ、この呪文を唱えることはできない/)
      && !s.players[uid].battle.some((b) => { const bi = s.infoOf(b.id); return bi && bi.type.includes('クリーチャー') && bi.civ.includes('闇'); })) return '自分の闇のクリーチャーがいないので唱えられません';
    if (as === 'cast' && isSpell && has(info, /^相手のシールドが自分のより多ければ、この呪文を唱えることができる/)) {
      const opp = s.order.find((u) => u !== uid);
      if (!(opp && s.players[opp].shield.length > s.players[uid].shield.length)) return '相手のシールドが自分より多い時だけ唱えられます';
    }
    if (as === 'summon' && isCreature && has(info, /^呪文を唱えたターンのみ、このクリーチャーを召喚(?:できる|することができる)/) && !((s.castThisTurn || {})[uid])) return 'このクリーチャーは、呪文を唱えたターンにだけ召喚できます';
    for (const u of s.order) for (const src of s.players[u].battle) {
      const si = s.infoOf(src.id);
      if (!si) continue;
      const by = `「${si.name}」の効果で`;
      for (const t of si.text) {
        if (as === 'cast' && isSpell && /^すべてのプレイヤーは、光ではない呪文を唱えられない/.test(t) && !info.civ.includes('光')) return by + '光ではない呪文は唱えられません';
        if (/^誰も、光以外のクリーチャーを召喚したり、光以外の呪文を唱えることはできない/.test(t) && !info.civ.includes('光') && ((as === 'summon' && isCreature) || (as === 'cast' && isSpell))) return by + '光以外のクリーチャーの召喚・呪文はできません';
        if (as === 'cast' && isSpell && u !== uid && /^相手は、自分自身の墓地にある自然または光の呪文と同じ名前の呪文を唱えることはできない/.test(t)
          && s.players[uid].grave.some((g) => { const gi = s.infoOf(g.id); return gi && gi.type === '呪文' && gi.name === info.name && gi.civ.some((cv) => cv === '自然' || cv === '光'); })) return by + '墓地にある同じ名前の自然・光の呪文は唱えられません';
        if (as === 'tt' && /^誰も、自分自身のクリーチャーのTT能力を使うことはできない/.test(t)) return by + 'TT能力は使えません';
        if (as === 'look' && /^誰も山札を見ることはできない/.test(t)) return by + '山札を見ることはできません';
      }
    }
    return null;
  }
  /** 銀界の守護者ル・ギラ・レシール：進化クリーチャーはタップされた状態でバトルゾーンに出る */
  const evoEntersTapped = (s) => s.order.some((u) => s.players[u].battle.some((b) => has(s.infoOf(b.id), /^このクリーチャーがバトルゾーンにある間、進化クリーチャーはタップされた状態でバトルゾーンに出る/)));
  /** ほかのカードから使えるTT能力（グラザルド・エグゼキューター・クリムゾン・ライフルなど）。[{ src: TT能力を持つカード }] */
  function grantedTT(s, c) {
    const uid = ownerOf(s, c.k), info = s.infoOf(c.id), out = [];
    if (!uid || !info || !info.type.includes('クリーチャー')) return out;
    for (const src of s.players[uid].battle) {
      if (src.k === c.k) continue;
      const si = s.infoOf(src.id);
      if (!si) continue;
      for (const t of si.text) {
        // 守護聖天アーク・バインは「このクリーチャーがバトルゾーンにある間、」がない書き方
        const m = t.match(/^(?:このクリーチャーがバトルゾーンにある間、)?バトルゾーンにある自分の(.+?)をタップし、攻撃する代わりに次のTT能力を使ってもよい/);
        if (m && specMatch(s, m[1], c, uid, src, uid)) out.push({ src });
      }
    }
    // 聖騎士サーベルフィーリ：このクリーチャーをタップして、バトルゾーンにあるクリーチャー1体（相手のも）のTT能力を使ってもよい
    if (has(info, /^このクリーチャーで攻撃する代わりに、タップしてバトルゾーンにあるクリーチャー1体のTT能力を使ってもよい/)) {
      for (const u of s.order) for (const src of s.players[u].battle) {
        if (src.k === c.k || out.some((x) => x.src.k === src.k)) continue;
        const si = s.infoOf(src.id);
        if (si && si.type.includes('クリーチャー') && has(si, /^TT\s*[−\-ー―－]/)) out.push({ src });
      }
    }
    for (const g of c.gears) if (has(s.infoOf(g.id), /^これをクロスしたクリーチャーで攻撃するかわりに、?タップして次のTT能力を使ってもよい/)) out.push({ src: g });
    return out;
  }
  /** 相手の効果で選べないか（光器ペトローバ・聖皇エール・ソニアス・ペトリアル・フレーム）。tap なら「タップできない」（不屈のウレックス）も */
  function untargetable(s, c, chooser, tap) {
    const owner = ownerOf(s, c.k);
    if (!owner || owner === chooser) return false;
    const info = s.infoOf(c.id);
    if (has(info, /^相手が(?:バトルゾーンにある)?クリーチャーを選ぶ時、このクリーチャー(?:は選べない|を選ぶことはできない)/)) return true;
    if (gearInfos(s, c).some((g) => has(g, /^相手がバトルゾーンのクリーチャーを選ぶ時、これをクロスしてあるクリーチャーを選ぶことはできない/))) return true;
    if (tap && has(info, /^相手はこのクリーチャーをタップできない/)) return true;
    return false;
  }
  /** 召喚・呪文のコストの増減（「光のクリーチャーを召喚するコストと光の呪文を唱えるコストは、それぞれ+2される」） */
  function costModifier(s, info) {
    let add = 0;
    for (const u of s.order) for (const src of s.players[u].battle) {
      const si = s.infoOf(src.id);
      if (!si) continue;
      for (const t of si.text) {
        const m = t.match(/((?:光|水|闇|火|自然))のクリーチャーを召喚するコストと(?:光|水|闇|火|自然)の呪文を唱えるコストは、それぞれ\+([0-9]+)/);
        if (m && info.civ.includes(m[1]) && (info.type.includes('クリーチャー') || info.type === '呪文')) add += +m[2];
      }
    }
    return add;
  }

  /**
   * 支払うコスト（常在の能力による増減を含む）。uid：支払うプレイヤー。opts.onto：クロスする先のクリーチャー
   *   増える：〇〇のクリーチャーを召喚するコストと〇〇の呪文を唱えるコストは+N・水または闇の呪文は2多く・闇以外のクリーチャーは2多く
   *   減る：シンパシー・自分のクリーチャー／呪文／ドラゴン／すべてのクリーチャー／クロスギアのコスト軽減・クロスする先・フェアリー・ギフト
   */
  function payCost(s, info, uid, opts = {}) {
    if (!info) return 0;
    const isCreature = info.type.includes('クリーチャー'), isSpell = info.type === '呪文', isGear = info.type === 'クロスギア';
    let cost = (+info.cost || 0) + (isGear ? 0 : costModifier(s, info));
    const cuts = []; // [減らす数, 下限]
    const floorOf = (t) => { const m = t.match(/コストは([0-9]+)(より少なく|以下に)(?:は)?ならない/); return m ? (m[2] === '以下に' ? +m[1] + 1 : +m[1]) : 1; };
    // シンパシー（このカード自身）
    for (const t of info.text) {
      const m = t.match(/^シンパシー：(.+?)(?:（(.*)）|$)/);
      if (!m || !isCreature || !uid) continue;
      const races = m[1].replace(/^自分の/, '').split(/および|と|または/).map((r) => r.replace(/・?クリーチャー$/, '').trim()).filter(Boolean);
      const n = s.players[uid].battle.filter((b) => { const bi = infoC(s, b); return bi && bi.type.includes('クリーチャー') && bi.races.some((r) => races.includes(r)); }).length;
      if (n) cuts.push([n, floorOf(m[2] || '')]);
    }
    for (const u of s.order) for (const src of s.players[u].battle) for (const card of [src, ...src.gears]) {
      const si = s.infoOf(card.id);
      if (!si) continue;
      const mine = u === uid, uncrossed = card === src && si.type === 'クロスギア';
      for (const t of si.text) {
        let m;
        if (/^水または闇の呪文を唱える時、支払うコストは2多くなる/.test(t) && isSpell && info.civ.some((c) => c === '水' || c === '闇')) cost += 2;
        if (/^闇以外のクリーチャーを召喚する時、支払うコストは2多くなる/.test(t) && isCreature && !info.civ.includes('闇')) cost += 2;
        if (!mine && !/^すべてのクリーチャーの召喚コスト/.test(t)) continue;
        if ((m = t.match(/^(このカードがどのクリーチャーにもクロスされていない時、)?自分のクリーチャーを召喚する時、?支払うコストは([0-9]+)少なくなる/)) && isCreature && (!m[1] || uncrossed)) cuts.push([+m[2], floorOf(t)]);
        else if ((m = t.match(/^自分の呪文を唱えるコストを([0-9]+)少なくする/)) && isSpell) cuts.push([+m[1], floorOf(t)]);
        else if ((m = t.match(/^自分のドラゴンの召喚コストを([0-9]+)少なくする/)) && isCreature && info.races.some((r) => r.includes('ドラゴン'))) cuts.push([+m[1], floorOf(t)]);
        else if ((m = t.match(/^すべてのクリーチャーの召喚コストを([0-9]+)少なくする/)) && isCreature) cuts.push([+m[1], floorOf(t)]);
        else if ((m = t.match(/^自分のクロスギアをジェネレートまたはクロスする時、支払うコストは([0-9]+)少なくなる/)) && isGear) cuts.push([+m[1], floorOf(t)]);
      }
    }
    if (isGear && opts.onto) for (const t of (s.infoOf(opts.onto.id) || { text: [] }).text) {
      const m = t.match(/^このクリーチャーにクロスギアをクロスする時、支払うコストは([0-9]+)少なくなる/);
      if (m) cuts.push([+m[1], floorOf(t)]);
    }
    // フェアリー・ギフト：次に召喚する自分のクリーチャー1体
    if (isCreature && uid) for (const x of playerFxOf(s, uid, 'discount')) cuts.push([x.n || 0, 1]);
    if (cuts.length) {
      // 多色は文明ごとに別のマナが要るので、コストを減らしても文明の数より少なくならない（dmwiki「多色」のQ&A：スター・ピッピー、アカシック・ファイナル）
      const floor = Math.max(...cuts.map(([, f]) => f), new Set(info.civ || []).size);
      const before = cost;
      cost -= cuts.reduce((a, [n]) => a + n, 0);
      if (cost < floor) cost = Math.min(before, floor);
    }
    return Math.max(0, cost);
  }

  /**
   * 多色の支払い：マナ1枚は持っている文明のうち1つとしてだけ使え、カードの文明ごとに別のマナが1枚ずつ要る
   * （総合ゲームルール 107・112、dmwiki「多色」）。薫風妖精コートニーで「すべての文明」になったマナも1枚1文明分。
   * manaCivs：マナ1枚ごとの文明の配列。need：カードの文明。文明ごとに別のマナを割り当てる（二部マッチング）。
   * order：割り当てを試すマナの順（先のものほど使われやすい。省略時は添字の順）。返り値 { 文明: マナの添字 }（割り当てられない文明は入らない）
   */
  function civMatch(manaCivs, need, order) {
    const civs = [...new Set(need || [])], idx = order || manaCivs.map((_, i) => i);
    const owner = new Map(); // マナの添字 → 文明
    const tryCiv = (cv, seen) => {
      for (const i of idx) {
        if (seen.has(i) || !(manaCivs[i] || []).includes(cv)) continue;
        seen.add(i);
        if (!owner.has(i) || tryCiv(owner.get(i), seen)) { owner.set(i, cv); return true; }
      }
      return false;
    };
    for (const cv of civs) tryCiv(cv, new Set());
    const out = {};
    for (const [i, cv] of owner) out[cv] = i;
    return out;
  }
  /** 選んだマナで払えるか：枚数がコストと同じで、文明ごとに別のマナを割り当てられるか。civOk は文明ごとに割り当てられたか */
  function payCheck(manaCivs, need, cost) {
    const m = civMatch(manaCivs, need);
    const civOk = Object.fromEntries([...new Set(need || [])].map((cv) => [cv, cv in m]));
    return { n: manaCivs.length, civOk, ok: manaCivs.length === cost && Object.values(civOk).every(Boolean) };
  }
  /**
   * 払うマナを選ぶ（使えるマナの添字の配列）。文明の割り当ては文明の少ないマナから試し、払える組み合わせがあれば必ず見つける。
   * 残りの枚数は文明の少ないマナから足す（多色のマナを後に残す）。払えないときも、選べるだけ選んで返す
   */
  function payPick(manaCivs, need, cost) {
    const order = manaCivs.map((_, i) => i).sort((a, b) => manaCivs[a].length - manaCivs[b].length || a - b);
    const chosen = Object.values(civMatch(manaCivs, need, order));
    for (const i of order) { if (chosen.length >= cost) break; if (!chosen.includes(i)) chosen.push(i); }
    return chosen;
  }

  /**
   * 効果で得ているパワーアタッカーの値の合計（なければ 0）。パワーアタッカーは重複し、すべて足す（dmwiki「パワーアタッカー」）。
   * 一時効果（ナチュラル・ブーストなど。2回かければ2回分）・クロスギア・WS などの条件つきの行は、それぞれ足す。
   * 他のクリーチャーが常在で与えるもの（staticKeyword）は、どのカードが与えているかまで読まないので、値の大きいもの1つだけ
   */
  function grantedPA(s, c) {
    const uid = ownerOf(s, c.k);
    if (!uid) return 0;
    const val = (t) => { const m = t.match(/パワーアタッカー\+([0-9]+)/); return m ? +m[1] : 0; };
    let sum = 0;
    for (const k of (tmpOf(s, c) || {}).kws || []) sum += val(k);
    for (const g of gearInfos(s, c)) for (const t of g.text) if (/^これをクロスしたクリーチャーは「パワーアタッカー\+/.test(t)) sum += val(t);
    for (const { t } of abilityLines(s, c, uid)) {
      const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t;
      if (pm && pm[1] !== 'SV' && !prefixActive(s, pm[1], uid, c)) continue;
      if (pm && /^パワーアタッカー\+/.test(body)) sum += val(body);
    }
    // 常在の能力で得ている分：実際に与えている行の値だけを見て、一番大きいもの（霊光の化身とシェル・レガシーで、与えていない方の値を拾っていた）。
    // 一時効果・クロスギア・前置きつきの自分の行は上で足したので除く（ジージョのトンカチで +8000 になっていた）
    const hits = [];
    if (staticKeyword(s, c, 'パワーアタッカー', true, hits)) sum += Math.max(0, ...hits.map(val));
    return sum;
  }

  /** 「光と闇のクリーチャー」「サイバーロードとヘドリアン」「水のクリーチャー」「リキッド・ピープル」に info が合うか */
  function specList(spec, info) {
    const parts = spec.replace(/のクリーチャー$/, '').replace(/クリーチャー$/, '').split(/と|または/).map((x) => x.replace(/の$/, '').trim()).filter((x) => x !== '');
    if (!parts.length) return info.type.includes('クリーチャー');
    return parts.some((x) => (['光', '水', '闇', '火', '自然'].includes(x) ? info.civ.includes(x) : x === '多色' ? info.civ.length > 1 : info.races.some((r) => r === x || r.includes(x))));
  }
  /** 文明・種族つきのブロッカー（「火・自然ブロッカー」「ドラゴン・ブロッカー」「光ブロッカー」）が attacker をブロックできるか。該当しなければ null */
  function limitedBlocker(s, b, attacker) {
    const bi = infoC(s, b), ai = infoC(s, attacker);
    if (!bi || !ai) return null;
    for (const t of bi.text) {
      const m = t.match(/^((?:光|水|闇|火|自然|ドラゴン)(?:・(?:光|水|闇|火|自然))*)・?ブロッカー/);
      if (m) return m[1].split('・').some((x) => (x === 'ドラゴン' ? ai.races.some((r) => r.includes('ドラゴン')) : ai.civ.includes(x)));
    }
    return null;
  }
  /** blocker が attacker の攻撃をブロックできるか（target：攻撃先） */
  function canBlock(s, attacker, blocker, target) {
    if (blocker.tapped || (target && target !== 'player' && target.k === blocker.k)) return false;
    // ノーブル・エンフォーサー（クロスされていない時）：パワー2000以下のクリーチャーはブロックできない
    for (const u of s.order) for (const src of s.players[u].battle) for (const t of (s.infoOf(src.id) || { text: [] }).text) {
      const sb = staticBody(s, t, u, src), m = sb && sb !== t && sb.match(/^パワー([0-9]+)以下のクリーチャーは攻撃もブロックもできない/);
      if (m && rules.power(s, blocker) <= +m[1]) return false;
    }
    const lb = limitedBlocker(s, blocker, attacker);
    if (!(rules.blocker(s, blocker) || lb === true)) return false;
    const ub = rules.unblockable(s, attacker, target);
    if (ub === true || (ub && rules.power(s, blocker) <= ub)) return false;
    const ai = infoC(s, attacker), bi = infoC(s, blocker), uid = ownerOf(s, attacker.k);
    const lines = [...abilityLines(s, attacker, uid).map(({ t }) => t), ...gearInfos(s, attacker).flatMap((g) => g.text.map((t) => t.replace(/^これをクロスしたクリーチャーは/, 'このクリーチャーは')))];
    for (const t of lines) {
      const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t;
      if (pm && !prefixActive(s, pm[1], uid, attacker)) continue;
      const cm = body.match(/^(.+?(?:なら|あれば|ならば|時))、このクリーチャー/);
      if (cm && !/^このクリーチャー/.test(cm[1]) && condOK(s, cm[1], uid, attacker) !== true) continue;
      let m;
      if ((m = body.match(/((?:光|水|闇|火|自然)(?:または(?:光|水|闇|火|自然))*)のクリーチャーに(?:攻撃または)?ブロックされない/)) && m[1].split('または').some((cv) => bi.civ.includes(cv))) return false;
      if ((m = body.match(/パワー([0-9]+)以上のクリーチャーに(?:攻撃または)?ブロックされない/)) && rules.power(s, blocker) >= +m[1]) return false;
      if (/パワーがこのクリーチャーより小さいクリーチャーにブロックされない/.test(body) && rules.power(s, blocker) < rules.power(s, attacker, true)) return false;
      if (/進化ではないクリーチャーから攻撃またはブロックされない/.test(body) && !bi.type.includes('進化')) return false;
    }
    void ai;
    return true;
  }

  const canBlock_ = (...a) => canBlock(...a);
  const MUST_ATK = /^このクリーチャーは、?可能(?:であれば|なら)毎ターン攻撃する/;
  /**
   * 「可能であれば攻撃する」がかかっていて、いま攻撃できるクリーチャー（ターンを終える前に攻撃しなければならないもの）。
   * 攻撃できない（タップ・召喚酔い・「攻撃できない」効果）か、攻撃できる先がなければ攻撃しなくてよい（dmwiki「攻撃強制」）
   */
  function mustAttackLeft(s, uid) {
    const opp = s.order.find((u) => u !== uid);
    return s.players[uid].battle.filter((c) => {
      const info = s.infoOf(c.id);
      if (!rules.isCreature(info) || c.tapped || !mustAttack(s, c)) return false;
      const ap = rules.anyPlayer(s, c);
      if (rules.cantAttack(s, c) && !ap) return false;
      if (rules.sick(s, c) && ap < 2) return false;
      const canPlayer = (!rules.cantAttackPlayer(info) || ap > 0) && !rules.protectedFrom(s, c, opp);
      if (rules.cantAttack(s, c) || rules.sick(s, c)) return canPlayer;
      return canPlayer || s.players[opp].battle.some((t) => canAttackCreature(s, c, t));
    });
  }
  /** 「可能であれば攻撃する」が今かかっているか */
  function mustAttack(s, c) {
    const uid = ownerOf(s, c.k), info = s.infoOf(c.id);
    if (!uid || !info) return false;
    if (info.text.some((t) => MUST_ATK.test(t))) return true;
    if ((s.forced || []).some((e) => e.turn === s.turn && (e.k ? e.k === c.k && (e.ent == null || e.ent === (c.entered | 0)) : e.uid === uid))) return true;
    for (const u of s.order) for (const src of s.players[u].battle) {
      const si = s.infoOf(src.id);
      if (!si) continue;
      for (const t of si.text) {
        const m = t.match(/^(相手のターン中、このクリーチャーがタップされていたら、)?(?:このクリーチャーがバトルゾーンにある間、)?(相手の|すべての)クリーチャー(?:はすべて|は)、可能(?:であれば|なら)(?:毎ターン)?攻撃する/);
        if (!m) continue;
        if (m[2] === '相手の' && uid === u) continue;
        if (m[1] && !(src.tapped && s.active !== u)) continue;
        return true;
      }
    }
    return false;
  }
  /** attacker が target（クリーチャー）を攻撃できるか */
  function canAttackCreature(s, attacker, target) {
    const ti = s.infoOf(target.id), ai = infoC(s, attacker);
    if (!ti || !ai || ti.type === 'クロスギア' || ownerOf(s, target.k) === ownerOf(s, attacker.k)) return false;
    if (has(ai, /^このクリーチャーは、クリーチャーを攻撃できない。$/)) return false;
    if (cantBeAttacked(s, target, attacker)) return false;
    if (has(ai, /^このクリーチャーは、「ブロッカー」を持つクリーチャーだけを攻撃できる/) && !rules.blocker(s, target)) return false; // 戦男
    return !!target.tapped || canAttackUntapped(s, attacker, target);
  }
  /** 攻撃しなければならないクリーチャー（アバス・ノナリス、不落の超人、戦いの化身）。攻撃できるものだけ。なければ [] */
  function forcedTargets(s, attacker) {
    const au = ownerOf(s, attacker.k), out = [];
    // 攻撃誘導を受けないもの：召喚酔い・「攻撃できない」の一時的な例外でプレイヤーだけ攻撃できる、クリーチャーを攻撃できない（dmwiki「攻撃誘導」）
    if (rules.sick(s, attacker) || rules.cantAttack(s, attacker)) return out;
    for (const u of s.order) {
      if (u === au) continue;
      for (const t of s.players[u].battle) {
        const ti = s.infoOf(t.id);
        if (!ti) continue;
        for (const x of ti.text) {
          let ks = [];
          if (/^相手のクリーチャーは、可能であればこのクリーチャーを攻撃する/.test(x)) ks = [t.k];
          else if (/^相手のターン中、このクリーチャーがタップされていて、そのターンにまだ攻撃を受けていない場合、相手のクリーチャーは可能ならこのクリーチャーを攻撃する/.test(x)) {
            if (t.tapped && s.active !== u && !(s.attackedThisTurn || []).includes(t.k)) ks = [t.k];
          } else {
            const m = x.match(/^このクリーチャーがバトルゾーンにある間、相手の攻撃クリーチャーは、可能であれば(.+?)を攻撃する/);
            if (m) ks = s.players[u].battle.filter((b) => (infoC(s, b) || { races: [] }).races.includes(m[1])).map((b) => b.k);
          }
          for (const k of ks) { const d = find(s, k); if (d && !out.includes(k) && canAttackCreature(s, attacker, d.card)) out.push(k); }
        }
      }
    }
    return out;
  }

  /**
   * バトルの結果、それぞれが破壊されるか。ap・dp は画面で直したパワー。
   * { killA, killD, notes: [理由] }（a：攻撃側、d：ブロックしたクリーチャーか攻撃されたクリーチャー、blocked：ブロックによるバトルか）
   */
  function battleKills(s, a, d, ap, dp, blocked) {
    const ai = infoC(s, a), di = infoC(s, d), notes = [];
    const nm = (c) => `「${s.nameOf(c.id)}」`;
    const aWin = has(ai, /^このクリーチャーはすべてのバトルに勝つ/), dWin = has(di, /^このクリーチャーはすべてのバトルに勝つ/);
    if (blocked && has(ai, /^このクリーチャーの攻撃がブロックされた場合、バトルは行われない|^このクリーチャーがブロックされたとき、バトルは行われない/)) return { killA: false, killD: false, notes: [`${nm(a)}の攻撃はブロックされたので、バトルは行われない`] };
    // 不屈の使徒チーキ・クーレ：ブロックした時、バトルは行われない
    if (blocked && has(di, /^このクリーチャーが攻撃をブロックした時、バトルは行われない/)) return { killA: false, killD: false, notes: [`${nm(d)}がブロックしたので、バトルは行われない`] };
    let killA = aWin && dWin ? false : aWin ? false : dWin ? true : ap <= dp;
    let killD = aWin && dWin ? false : dWin ? false : aWin ? true : dp <= ap;
    if (aWin || dWin) notes.push(`${nm(aWin ? a : d)}はすべてのバトルに勝つ`);
    // 邪獄ギリアム・聖清の精霊アムニス：〇〇のクリーチャーとのバトルに負けても墓地に置かれない
    const survive = (x, xi, yi) => { const m = xi.text.map((t) => t.match(/^このクリーチャーは、((?:光|水|闇|火|自然))のクリーチャーとのバトルに負けても、墓地には置かれない/)).find(Boolean); return !!m && yi.civ.includes(m[1]); };
    if (killA && !aWin && !dWin && survive(a, ai, di)) { killA = false; notes.push(`${nm(a)}は${s.nameOf(d.id)}とのバトルに負けても墓地に置かれない`); }
    if (killD && !aWin && !dWin && survive(d, di, ai)) { killD = false; notes.push(`${nm(d)}は${s.nameOf(a.id)}とのバトルに負けても墓地に置かれない`); }
    const side = (x, xi, y, yi, role) => {
      let kill = false;
      const why = (t) => { kill = true; notes.push(t); };
      // 相手のスレイヤー（文明つきの「自然・光スレイヤー」も）
      if (rules.slayer(s, y)) why(`${nm(y)}のスレイヤーで${nm(x)}も破壊`);
      for (const t of yi.text) {
        const m = t.match(/^((?:光|水|闇|火|自然)(?:・(?:光|水|闇|火|自然))*)スレイヤー/);
        if (m && m[1].split('・').some((c) => xi.civ.includes(c))) why(`${nm(y)}の${m[1]}スレイヤーで${nm(x)}も墓地へ`);
      }
      // 自分の能力：バトルの後に自分を破壊・勝っても墓地
      if (has(xi, /^このクリーチャー(?:が|は)バトルする時、バトルの後、このクリーチャーを破壊する/)) why(`${nm(x)}はバトルの後に自分を破壊`);
      if (has(xi, /^このクリーチャーはバトルに勝っても、バトルの後、(?:持ち主の墓地に置かれる|破壊される)/)) why(`${nm(x)}はバトルに勝っても墓地へ`);
      if (role === 'blocker' && has(xi, /^このクリーチャーがブロックした時、バトルの後でこのクリーチャーを破壊する/)) why(`${nm(x)}はブロックしたのでバトルの後に破壊`);
      if ((tmpOf(s, x) || {}).dieAfterBattle) why(`${nm(x)}はこのターン、バトルの後に墓地へ（${tmpOf(s, x).dieAfterBattle}）`);
      return kill;
    };
    if (side(a, ai, d, di, 'attacker')) killA = true;
    if (side(d, di, a, ai, blocked ? 'blocker' : 'target')) killD = true;
    return { killA, killD, notes };
  }

  /** プレイヤーにかかっている効果（kind で絞る） */
  const playerFxOf = (s, uid, kind) => (s.playerFx || []).filter((x) => x.uid === uid && x.kind === kind && s.turn <= x.until);

  /** キング・トラファルガー・デコ・クラスター・アクア・ライダー：相手がこのターンにクリーチャーを召喚するか呪文を唱えていれば「ブロッカー」 */
  function oppActedBlocker(s, c) {
    if (!has(s.infoOf(c.id), /^相手がクリーチャーを召喚するか呪文を唱えた場合、そのターンが終わるまで、このクリーチャーは「ブロッカー」を得る/)) return false;
    const owner = ownerOf(s, c.k);
    return s.order.some((u) => u !== owner && ((s.castThisTurn || {})[u] || (s.summonThisTurn || {})[u]));
  }
  const rules = {
    /** 種族（このターン追加された種族も含む）。画面の種族の判定はこれを使う */
    races: (s, c) => (infoC(s, c) || { races: [] }).races,
    speedAttacker: (info) => has(info, kw('スピードアタッカー')),
    blocker: (s, c) => has(s.infoOf(c.id), kw('ブロッカー')) || gearInfos(s, c).some((g) => has(g, /「ブロッカー」を得る/)) || staticKeyword(s, c, 'ブロッカー') || oppActedBlocker(s, c),
    slayer: (s, c) => has(s.infoOf(c.id), kw('スレイヤー')) || staticKeyword(s, c, 'スレイヤー')
      || ((s.attackedThisTurn || []).includes(c.k) && has(s.infoOf(c.id), /^攻撃を受けたとき、このクリーチャーはこのターンが終わるまで「スレイヤー」を得る/)), // ポイズン・ティアラ
    /** 攻撃できないか（条件つき・ほかのカードの効果も） */
    cantAttack: (s, c) => {
      const info = s.infoOf(c.id), uid = ownerOf(s, c.k);
      if (!info) return false;
      const negated = has(info, /^MM−このクリーチャーの「このクリーチャーは攻撃することができない」という効果を無効にする/) && prefixActive(s, 'MM', uid, c);
      if (!negated && (has(info, /^このクリーチャーは攻撃(することが)?できない。$/) || gearInfos(s, c).some((g) => has(g, /^これをクロスしたクリーチャーは攻撃することができない。$/)))) return true;
      for (const t of info.text) {
        const m = t.match(/^(.+?)、このクリーチャーは攻撃することができない/);
        // 「〜を墓地に置かなければ」「手札を捨てなければ」は攻撃のためのコストなので、ここでは止めない（案内で手動）
        if (m && !/(?:置か|捨て)なければ$/.test(m[1]) && condOK(s, m[1], uid, c) === true) return true;
      }
      for (const u of s.order) for (const src of s.players[u].battle) {
        const si = s.infoOf(src.id);
        if (!si) continue;
        for (const t of si.text) {
          let m;
          if ((m = t.match(/^パワー([0-9]+)以上のクリーチャーは攻撃できない/)) && rules.power(s, c) >= +m[1]) return true; // 予言者マリエル
          const sb = staticBody(s, t, u, src);
          if (sb && sb !== t && (m = sb.match(/^パワー([0-9]+)以下のクリーチャーは攻撃もブロックもできない/)) && rules.power(s, c) <= +m[1]) return true; // ノーブル・エンフォーサー
          if (/^「スピードアタッカー」を持つクリーチャーは、バトルゾーンに出たターン、攻撃できない/.test(t) && c.entered === s.turn && (has(info, kw('スピードアタッカー')) || staticKeyword(s, c, 'スピードアタッカー'))) return true; // ディオーネ
        }
      }
      return false;
    },
    cantAttackPlayer: (info) => has(info, /^このクリーチャーは、?相手プレイヤーを攻撃できない。$/) || has(info, /^このクリーチャーは、「ブロッカー」を持つクリーチャーだけを攻撃できる/),
    cantAttackCreature: (info) => has(info, /^このクリーチャーは、クリーチャーを攻撃できない。$/),
    /** ブロックされない：true、パワーN以下にブロックされない：N、なし：0 */
    /**
     * ブロックされないか：true（ブロックされない）、数値 N（パワーN以下にブロックされない）、0（ブロックされる）。target：攻撃先（'player' かクリーチャー）。
     * ブロックするクリーチャーによって変わるもの（文明・パワーN以上・進化でない など）は canBlock で判定する
     */
    unblockable(s, c, target) {
      const info = s.infoOf(c.id), tm = tmpOf(s, c) || {}, uid = ownerOf(s, c.k);
      if (!info) return 0;
      if (tm.ub === true) return true;
      if (tm.ubCreature && target && target !== 'player') return true;
      let n = typeof tm.ub === 'number' ? tm.ub : 0;
      const vsCreature = target && target !== 'player';
      // 自分の能力（SV の共有・前置き・条件つきも）とクロスギア
      const lines = [...abilityLines(s, c, uid).map(({ t }) => t), ...gearInfos(s, c).flatMap((g) => g.text.filter((t) => /^これをクロスしたクリーチャー/.test(t)).map((t) => t.replace(/^これをクロスしたクリーチャー(?:は|の)/, 'このクリーチャーは')))];
      for (const t of lines) {
        const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t;
        if (pm && !prefixActive(s, pm[1], uid, c)) continue;
        if (TEMPORARY.test(body) && !/^クリーチャーを攻撃中/.test(body)) continue;
        let m;
        // 条件つき：「〇〇なら、このクリーチャーはブロックされない」
        const cm = body.match(/^(.+?(?:なら|あれば|ならば|時))、このクリーチャー(?:のパワーは|は)/);
        if (cm && !/^このクリーチャー|^クリーチャーを攻撃中|^攻撃中/.test(cm[1]) && condOK(s, cm[1], uid, c) !== true) continue;
        // 鳥神兵クウザ：「クリーチャーを攻撃中、」はクリーチャーを攻撃している時だけ（先に見る。下の一般の「ブロックされない」に当てない）
        if (/^(?:クリーチャーを攻撃中、このクリーチャーはブロックされない|このクリーチャーは、クリーチャーを攻撃するときブロックされない)/.test(body)) { if (vsCreature) return true; continue; }
        if (/(?:このクリーチャーは、?|され、)ブロックされ(?:ない|ず)/.test(body)) return true;
        if ((m = body.match(/パワー([0-9]+)以下のクリーチャーに(?:攻撃または)?ブロックされない/))) n = Math.max(n, +m[1]);
      }
      // ステルス：相手のマナゾーンにその文明のカードがあればブロックされない（「闇ステルス」を得る、も）
      const opp = s.order.find((u) => u !== uid);
      for (const cv of ['光', '水', '闇', '火', '自然']) {
        const st = has(info, new RegExp('^' + cv + 'ステルス')) || staticKeyword(s, c, cv + 'ステルス');
        if (st && opp && s.players[opp].mana.some((m) => (s.infoOf(m.id) || { civ: [] }).civ.includes(cv))) return true;
      }
      // ほかのカードの能力：「自分の光と闇のクリーチャーはブロックされない」「すべてのリキッド・ピープルはブロックされない」
      for (const u of s.order) for (const src of s.players[u].battle) {
        const si = s.infoOf(src.id);
        if (!si) continue;
        for (const t of si.text) {
          const m = t.match(/^(?:このクリーチャーがバトルゾーンにある間、)?(?:バトルゾーンにある)?(自分の|すべての)(他の)?(.+?)はブロックされない/);
          if (!m || (m[1] === '自分の' && u !== uid) || (m[2] && src.k === c.k)) continue;
          if (specList(m[3], info)) return true;
        }
      }
      return n;
    },
    breakers(s, c) {
      const info = s.infoOf(c.id), uid = ownerOf(s, c.k);
      let n = has(info, kw('T・ブレイカー')) || staticKeyword(s, c, 'T・ブレイカー') ? 3 : has(info, kw('W・ブレイカー')) || staticKeyword(s, c, 'W・ブレイカー') ? 2 : 1;
      n += gearInfos(s, c).filter((g) => has(g, /シールドを(?:さらに)?もう1(?:つ|枚)ブレイク(?:する|し、)/)).length; // 「〜を得、シールドをもう1枚ブレイクし、」（ファイナル・ドラグアーマー）
      // クルー・ブレイカー：自分の他のXのクリーチャー1体につき、さらに1枚／超竜バハム：自分のドラゴノイド1体につき、さらに1枚
      for (const t of info ? info.text : []) {
        let m;
        if ((m = t.match(/^クルー・ブレイカー：([^（(]+)/))) n += countSpec(s, `自分の他の${m[1].trim()}`, uid, c);
        else if ((m = t.match(/^このクリーチャーは、バトルゾーンにある自分の(.+?)1体につき、シールドをさらにもう1枚ブレイクする/))) n += countSpec(s, `自分の${m[1]}`, uid, c);
      }
      // 大昆虫ジェネラルマンティス：パワー5000以上の自分の他のクリーチャーが相手プレイヤーを攻撃してブロックされなかった時、シールドをさらにもう1枚ブレイク
      if (uid && s.players[uid].battle.some((b) => b.k !== c.k && has(s.infoOf(b.id), /^パワー5000以上の自分の他のクリーチャーが、相手プレイヤーを攻撃してブロックされなかった時、シールドをさらにもう1枚ブレイクする/)) && rules.power(s, c, true) >= 5000) n += 1;
      // インパクト・アブソーバー（クロスされていない時）：クリーチャーは攻撃1回につきシールドを1枚しかブレイクできない
      if (s.order.some((u) => s.players[u].battle.some((b) => (s.infoOf(b.id) || {}).type === 'クロスギア' && has(s.infoOf(b.id), /^このカードがどのクリーチャーにもクロスされていない時、クリーチャーは攻撃1回につきシールドを1枚しかブレイクできない/)))) n = 1;
      return n;
    },
    /**
     * パワー：基本値＋クロスギア＋常在の能力＋「このターン」の一時効果（attacking なら攻撃中の増減とパワーアタッカーも）。
     * vs（バトルの相手）を渡すと、相手で変わる増減も入れる
     */
    power(s, c, attacking, vs) {
      const info = s.infoOf(c.id);
      let p = parseInt((info && info.power) || '0', 10) || 0;
      let mult = 1; // パワード・スタリオン：1枚につき2倍（2枚で4倍。+−の修正を足した後に掛ける）
      for (const g of gearInfos(s, c)) for (const t of g.text) {
        let m;
        if ((m = t.match(/^これをクロスしたクリーチャーのパワーは\+(\d+)/))) p += +m[1];
        else if ((m = t.match(/^これをクロスしたクリーチャーのパワーは、(.+?)1(?:体|枚)につき\+(\d+)/))) p += countSpec(s, m[1], ownerOf(s, c.k), c) * +m[2];
        else if (/^これをクロスしたクリーチャーのパワーは2倍/.test(t)) mult *= 2;
      }
      if (attacking && info) {
        const m = info.text.map((t) => t.match(/^パワーアタッカー\+(\d+)$/)).find(Boolean);
        p += (m ? +m[1] : 0) + grantedPA(s, c); // パワーアタッカーは重複して足す
      }
      try { p += staticPower(s, c, attacking, vs); } catch (e) { /* 読み取れない能力は無視 */ }
      // 予言者ポラリス：自分のクリーチャーが攻撃された時（そのバトルの間）、パワー+2000
      const pdx = s.pending, own = ownerOf(s, c.k);
      if (pdx && pdx.target === c.k && s.players[own] && s.players[own].battle.some((b) => has(s.infoOf(b.id), /^自分のクリーチャーが攻撃された時、そのクリーチャーのパワーは\+2000される/))) p += 2000;
      // 日輪の守護者ソル・ガーラ：誰かが呪文を唱えた時、そのターンが終わるまで+3000（唱えた回数ぶん）
      if (has(info, /^誰かが呪文を唱えた時、そのターンが終わるまで、このクリーチャーのパワーは\+3000される/)) p += 3000 * Object.values(s.castCount || {}).reduce((a, b) => a + b, 0);
      const tm = tmpOf(s, c);
      if (tm) p += (tm.power || 0) + (attacking ? tm.atk || 0 : 0);
      return p * mult;
    },
    /** 能力を含まない元のパワー */
    basePower: (s, c) => parseInt((s.infoOf(c.id) || {}).power || '0', 10) || 0,
    sTrigger: (info) => has(info, /^S・トリガー/),
    isCreature: (info) => !!info && info.type.includes('クリーチャー'),
    /** 召喚酔い：このターンに出た進化でないクリーチャー（スピードアタッカーは除く） */
    sick: (s, c) => c.entered === s.turn && !c.evo && !(c.orig && (s.infoOf(c.id) || { type: '' }).type.includes('進化')) && !has(s.infoOf(c.id), kw('スピードアタッカー')) && !staticKeyword(s, c, 'スピードアタッカー'),
    cantBeAttacked, canAttackUntapped, sTriggerLocked, costModifier, payCost, civMatch, payCheck, payPick, playLock, abilityLines, untargetable, grantedTT,
    /** 「このターン」の一時効果（なければ null） */
    tmp: tmpOf,
    /** 相手プレイヤーを攻撃できない効果を無視できるか（1：「攻撃できない」も無視　2：召喚酔いも無視） */
    anyPlayer: (s, c) => Math.max((tmpOf(s, c) || {}).anyPlayer || 0, playerFxOf(s, ownerOf(s, c.k), 'anyPlayer').length ? 2 : 0),
    /** 条件文（「自分のシールドが5枚以上あれば」など）を満たすか。読み取れなければ null */
    cond: (s, cond, uid, src) => { try { return condOK(s, cond, uid, src || { k: null }); } catch (e) { return null; } },
    /** 「破壊される時、墓地に置くかわりに〜」の置き換え先 */
    destroyReplace: (s, c, destroy) => destroyReplace(s, c, ownerOf(s, c.k), destroy),
    mustAttack, mustAttackLeft: (s, uid) => mustAttackLeft(s, uid), canAttackCreature, forcedTargets, battleKills, playerFxOf, canBlock, gZero, guardOptions: (s, uid) => guardOptions(s, uid), evoOk: (s, evoId, c, uid, c2) => evoOk(s, evoId, c, uid, c2), isEvoV: (s, evoId) => isEvoV(s, evoId), stepOf: (s, uid) => stepOf(s, uid), offerIntact: (s, o) => offerIntact(s, o),
    /** attacker がプレイヤー target を攻撃できないようにする効果（調和と繁栄の罠）。あれば理由の文 */
    protectedFrom: (s, attacker, target) => {
      const ai = infoC(s, attacker);
      const x = ai && playerFxOf(s, target, 'protect').find((y) => ai.civ.includes(y.civ));
      return x ? `${s.players[target].name}は${x.civ}のクリーチャーに攻撃されない${x.src ? `（「${s.nameOf(x.src)}」）` : ''}` : null;
    },
    /** 「相手のクリーチャーが攻撃する時、このクリーチャーは可能であればブロックする」 */
    mustBlock: (s, c) => has(s.infoOf(c.id), /^相手のクリーチャーが攻撃する時、このクリーチャーは可能(?:であれば|なら)ブロックする/),
    /** 「このクリーチャーはすべてのバトルに勝つ」 */
    winsAll: (s, c) => has(s.infoOf(c.id), /^このクリーチャーはすべてのバトルに勝つ/),
    /** 前置き（WS・MM・AC・TR）の能力が今使えるか */
    prefixActive: (s, pfx, c) => prefixActive(s, pfx, ownerOf(s, c.k), c),
  };

  /**
   * クラシック05のデッキ構築の制限（data/regulation.json）。
   * restricted：同名カードはデッキに restrictedMax 枚まで。helper（お助けカード）：リストのカードは合計 helperMax 枚まで
   */
  let REG = { restricted: [], restrictedMax: 1, helper: [], helperMax: 1 };
  function setRegulation(r) { if (r) REG = { ...REG, ...r }; }
  /** 制限の違反を一覧にする。counts: { カード名: 枚数 } */
  function regulationIssues(counts) {
    const issues = [];
    for (const n of REG.restricted) if ((counts[n] || 0) > REG.restrictedMax) issues.push(`制限カード「${n}」は${REG.restrictedMax}枚まで（${counts[n]}枚）`);
    const helpers = REG.helper.filter((n) => counts[n]);
    const total = helpers.reduce((a, n) => a + counts[n], 0);
    if (total > REG.helperMax) issues.push(`お助けカードは合計${REG.helperMax}枚まで（${helpers.map((n) => `${n}×${counts[n]}`).join('、')}）`);
    return issues;
  }

  /** デッキの形が正しいか（40枚・同名4枚まで・存在するカード・制限）。問題なければ null、あればその理由 */
  function checkDeck(cards, nameOf) {
    if (!Array.isArray(cards) || cards.length !== DECK_SIZE) return `デッキは${DECK_SIZE}枚にしてください`;
    const byName = {};
    for (const id of cards) {
      const n = nameOf(id);
      if (!n) return '存在しないカードが含まれています';
      byName[n] = (byName[n] || 0) + 1;
      if (byName[n] > MAX_COPIES) return `「${n}」が${MAX_COPIES}枚を超えています`;
    }
    const issues = regulationIssues(byName);
    return issues.length ? issues[0] : null;
  }

  function initialState(meta, nameOf, infoOf) {
    return { seed: meta.seed >>> 0, mode: meta.mode || 'free', host: meta.host || null, nameOf, infoOf: infoOf || (() => null), pending: null, ssPending: null, events: {}, offers: [], brokeThisTurn: {}, attackedThisTurn: [], attackersThisTurn: {}, forced: [], scheduled: [], playerFx: [], asks: [], order: [], players: {}, turn: 0, active: null, firstPlayer: null, log: [], winner: null, undoable: null, exReady: null,
      game: 1, results: [], rematch: [] };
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
  const fresh = (c) => ({ k: c.k, id: c.orig || c.id, tapped: false, under: [], gears: [] }); // 変身中のカードは、離れると元のカードに戻る
  const isMulti = (s, id) => { const i = s.infoOf(id); return !!i && i.civ.length > 1; };

  /** サイレントスキルを持つカードか */
  const hasSilentSkill = (s, id) => { const i = s.infoOf(id); return !!i && i.text.some((t) => /^サイレントスキル/.test(t) || /^SS\s*[−\-ー―－]/.test(t)); };
  /**
   * ターン開始のアンタップ。タップされているサイレントスキル持ちのクリーチャーはアンタップせず、
   * SS能力を使うかどうかの選択（ssPending）に回す
   */
  function untapForTurnStart(s, uid) {
    const p = s.players[uid], ss = [];
    // ターンのはじめのアンタップを止める効果
    const allBattle = s.order.flatMap((u) => s.players[u].battle);
    const anyHas = (re) => allBattle.some((c) => has(s.infoOf(c.id), re));
    const noMana = p.battle.some((c) => has(s.infoOf(c.id), /^自分のターンのはじめに、自分のマナゾーンにあるカードをアンタップできない/)); // 緑神龍クスダルフ
    const noSpellMana = anyHas(/^誰も、自分自身のマナゾーンの呪文カードをアンタップできない/); // ガイアクラッシュ・クロウラー
    const noCreature = anyHas(/^バトルゾーンにあるクリーチャーは、ターンのはじめにアンタップされない/); // ルナ・フォートレス
    const kept = [];
    for (const z of ['mana', 'battle']) for (const c of p[z]) {
      const info = s.infoOf(c.id) || { text: [], type: '' };
      let keep = false;
      if (z === 'mana') keep = noMana || (noSpellMana && info.type === '呪文');
      else keep = (noCreature && info.type.includes('クリーチャー')) || has(info, /^ターンのはじめにアンタップする時、このクリーチャーはアンタップしない/) || c.noUntapTurn === s.turn;
      if (keep) { if (c.tapped && z === 'battle') kept.push(s.nameOf(c.id) || '?'); }
      else if (z === 'battle' && c.tapped && hasSilentSkill(s, c.id)) ss.push(c.k);
      else c.tapped = false;
      for (const g of c.gears) g.tapped = false;
    }
    if (noMana) s.log.push({ by: uid, text: '（緑神龍クスダルフの効果で、マナゾーンのカードはアンタップされない）' });
    if (kept.length) s.log.push({ by: uid, text: `（効果でアンタップされない：${kept.map((n) => '「' + n + '」').join('')}）` });
    s.ssPending = ss.length ? { uid, ks: ss } : null;
    if (ss.length) s.log.push({ by: uid, text: `（サイレントスキル：タップされている${ss.length}体は、アンタップするかSS能力を使うかを選びます）` });
  }
  /**
   * 「破壊される時、墓地に置くかわりに〜」の置き換え（任意でないもの）。{ to, shuffle, by } またはnull
   *   destroy：破壊によって墓地に置かれるか（「墓地に置かれるとき」は破壊でなくても置き換える）
   */
  const REPLACE_TO = [[/^(?:自分の)?手札に戻す/, 'hand'], [/^(?:自分の)?マナゾーンに置く/, 'mana'], [/^裏向きにして自分のシールドに加える/, 'shield'], [/^自分の山札に戻す。その後、山札をシャッフルする/, 'deck']];
  function destroyReplace(s, c, uid, destroy) {
    const tm = tmpOf(s, c);
    if (destroy && tm && tm.toHand) return { to: 'hand', shuffle: false, by: tm.toHand };
    // 天光の精霊ミハイル：他のクリーチャーはバトルゾーンから墓地に置かれるかわりに、バトルゾーンにとどまる
    const mh = s.order.flatMap((u) => s.players[u].battle).find((b) => b.k !== c.k && has(s.infoOf(b.id), /^このクリーチャーがバトルゾーンにある間、他のクリーチャーがバトルゾーンから墓地に置かれるとき、そのクリーチャーは墓地に置かれるかわりにバトルゾーンにとどまる/));
    if (mh && (s.infoOf(c.id) || { type: '' }).type.includes('クリーチャー')) return { stay: true, by: s.nameOf(mh.id) };
    // 不死身の果実（破壊される時）・ライフ・チャージャー（バトルゾーンから墓地に置かれる時）：このターン、かわりにマナゾーンへ
    const pf = (s.playerFx || []).find((x) => x.uid === uid && x.until >= s.turn && (x.kind === 'graveToMana' || (destroy && x.kind === 'destroyToMana')));
    if (pf && (s.infoOf(c.id) || { type: '' }).type.includes('クリーチャー')) return { to: 'mana', shuffle: false, by: pf.src ? s.nameOf(pf.src) : 'このターンの効果' };
    const ci = s.infoOf(c.id);
    // 大昆虫ギガマンティス：バトルゾーンにある間、自分の他の自然のクリーチャーがバトルゾーンから墓地に置かれる時、かわりにマナゾーンへ（破壊以外も）
    const gm = ci && ci.type.includes('クリーチャー') && ci.civ.includes('自然') && s.players[uid].battle.find((b) => b.k !== c.k && has(s.infoOf(b.id), /^このクリーチャーがバトルゾーンにある間に、自分の他の自然のクリーチャーがバトルゾーンから墓地に置かれるとき、その自然のクリーチャーを自分のマナゾーンに置く/));
    if (gm) return { to: 'mana', shuffle: false, by: s.nameOf(gm.id) };
    if (destroy && ci && ci.type.includes('クリーチャー')) {
      const mine = s.players[uid].battle;
      // サイレント・マジシャン：自分の「サイレントスキル」を持つクリーチャーが破壊される時、かわりに手札へ
      const mg = hasSilentSkill(s, c.id) && mine.find((b) => has(s.infoOf(b.id), /^自分の「サイレントスキル」を持つクリーチャーが破壊される時、墓地に置くかわりに自分の手札に戻す/));
      if (mg) return { to: 'hand', shuffle: false, by: s.nameOf(mg.id) };
      // 五連の精霊オファニス：5文明そろっていれば、自分のクリーチャーは破壊される時、かわりに手札へ
      const of = mine.find((b) => has(s.infoOf(b.id), /^自分のクリーチャーが破壊される時、バトルゾーンに5文明すべてのカードが揃っていれば、そのクリーチャーを墓地に置くかわりに自分の手札に戻す/));
      if (of && fiveCivs(s)) return { to: 'hand', shuffle: false, by: s.nameOf(of.id) };
      for (const t of ci.text) {
        let m;
        // 双光の使徒カリュート：同じ名前のクリーチャーが他にいれば、かわりに手札へ
        if ((m = t.match(/^このクリーチャーが破壊された時、バトルゾーンに《(.+?)》が他に1体でもあれば、このクリーチャーを墓地に置くかわりに自分の手札に戻す/))
          && s.order.some((u) => s.players[u].battle.some((b) => b.k !== c.k && s.nameOf(b.id) === m[1]))) return { to: 'hand', shuffle: false, by: ci.name };
        // 竜舞の化身：マナにドラゴンのクリーチャーがあれば、かわりにマナへ。その後、マナのドラゴンを1体手札へ（画面で選ぶ）
        if (/^このクリーチャーが破壊される時、自分のマナゾーンに種族にドラゴンとあるクリーチャーが1体でもあれば、このクリーチャーを墓地に置くかわりに自分のマナゾーンに置く/.test(t)
          && s.players[uid].mana.some((x) => { const xi = s.infoOf(x.id); return xi && xi.type.includes('クリーチャー') && xi.races.some((r) => r.includes('ドラゴン')); }))
          return { to: 'mana', shuffle: false, by: ci.name, after: '種族にドラゴンとあるクリーチャーを1体、自分のマナゾーンから手札に戻す' };
      }
    }
    // 生命と霊力の変換：このターン、自分の墓地に置かれるカードはかわりにタップしてマナへ
    if (anyGraveToMana(s, uid, c.k)) return { to: 'mana', shuffle: false, by: '生命と霊力の変換', tapped: true };
    const srcs = [[c, /^このクリーチャーが(破壊される|バトルゾーンから自分の墓地に置かれる)(?:時|とき)、墓地に置くかわりに(.+)$/], ...c.gears.map((g) => [g, /^これをクロスしたクリーチャーが(破壊される)(?:時|とき)、墓地に置くかわりに(.+)$/])];
    for (const [src, re] of srcs) {
      const info = s.infoOf(src.id);
      if (!info) continue;
      for (const t of info.text) {
        const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t;
        if (pm && !prefixActive(s, pm[1], uid, c)) continue;
        const m = body.match(re);
        if (!m || /てもよい|てよい|場合|あれば/.test(body)) continue;
        if (m[1] === '破壊される' && !destroy) continue;
        const d = REPLACE_TO.find(([r]) => r.test(m[2]));
        if (d) return { to: d[1], shuffle: d[1] === 'deck', by: info.name };
      }
    }
    return null;
  }
  // ---------- 破壊される時の「かわりに〜してもよい」（セイバー・手札に戻してもよい など） ----------
  /** 破壊されるクリーチャー c（持ち主 uid）に使える、選んで使う置き換え。[{ type, by(k), label, cost?, after? }] */
  function replaceOptions(s, c, uid) {
    const info = s.infoOf(c.id), out = [];
    if (!info || !info.type.includes('クリーチャー')) return out;
    // セイバー：自分の〇〇が破壊される時、このクリーチャーをかわりに破壊してもよい
    for (const b of s.players[uid].battle) {
      if (b.k === c.k) continue;
      const bi = s.infoOf(b.id);
      if (!bi || !bi.type.includes('クリーチャー')) continue;
      for (const t of bi.text) {
        const m = t.match(/^セイバー\s*[:：]\s*([^（(]+)/);
        if (!m) continue;
        const race = m[1].trim();
        if (race === 'クロスギア') continue;
        if (race !== '全種族' && !info.races.some((r) => r === race || r.endsWith(race))) continue;
        out.push({ type: 'saver', by: b.k, label: `セイバー：かわりに「${bi.name}」を破壊する` });
        break;
      }
    }
    for (const t of info.text) {
      const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t;
      if (pm && !prefixActive(s, pm[1], uid, c)) continue;
      let m;
      if ((m = body.match(/^このクリーチャーが破壊される時、墓地に置くかわりに手札に戻してもよい。?(?:(?:そうしたら|そうした場合)、?(自分の手札を1枚、?(?:墓地に置く|捨てる)))?/))) {
        out.push({ type: 'toHand', label: '墓地に置くかわりに手札に戻す' + (m[1] ? '（その後、手札を1枚捨てる）' : ''), after: m[1] ? 'discard' : null });
      } else if (/^このクリーチャーが破壊される時、かわりに自分の手札を1枚墓地に置いてよい。そうしたら、このクリーチャーを手札に戻す/.test(body)) {
        out.push({ type: 'toHand', label: 'かわりに手札を1枚墓地に置き、このクリーチャーを手札に戻す', cost: 'hand' });
      } else if ((m = body.match(/^このクリーチャーが破壊される時、種族に(.+?)とあるカードを1枚、自分の手札から捨ててもよい。そうした場合、このクリーチャーは墓地に置かれるかわりにバトルゾーンにとどまる/))) {
        out.push({ type: 'stay', label: `手札の${m[1]}を1枚捨てて、バトルゾーンにとどまる`, cost: 'hand', race: m[1] });
      } else if (/^このクリーチャーが破壊される時、ファイアー・バード1体とアース・ドラゴン1体を自分のマナゾーンから自分の墓地に置いてもよい。そうした場合、このクリーチャーは墓地に置かれるかわりにバトルゾーンにとどまる/.test(body) && manaPair(s, uid)) {
        // 緑神龍ソウルガルダス：マナのファイアー・バードとアース・ドラゴンを1体ずつ墓地へ（どれを置くかは自動で選ぶ）
        out.push({ type: 'stay', label: 'マナのファイアー・バードとアース・ドラゴンを1体ずつ墓地に置いて、バトルゾーンにとどまる', cost: 'manaPair' });
      } else if (/^このクリーチャーが破壊される時、かわりに、このクリーチャーにクロスしてあるクロスギアを1枚墓地に置いてもよい/.test(body) && c.gears.length) {
        out.push({ type: 'stay', label: 'クロスしてあるクロスギアを1枚墓地に置いて、バトルゾーンにとどまる', cost: 'gear' });
      }
    }
    return out;
  }
  /** マナゾーンのファイアー・バードとアース・ドラゴン（クリーチャー）を1枚ずつ。なければ null */
  /** 緑神龍ソウルガルダス：マナのファイアー・バードとアース・ドラゴン1体ずつ。pick（[ファイアー・バードのk, アース・ドラゴンのk]）で選べる */
  function manaPair(s, uid, pick) {
    const isR = (x, r) => { const xi = infoC(s, x); return xi && xi.type.includes('クリーチャー') && xi.races.includes(r); };
    const m = s.players[uid].mana;
    if (Array.isArray(pick)) {
      const fb = m.find((x) => x.k === pick[0] && isR(x, 'ファイアー・バード')), ed = m.find((x) => x !== fb && x.k === pick[1] && isR(x, 'アース・ドラゴン'));
      if (fb && ed) return [fb, ed];
    }
    const fb = m.find((x) => isR(x, 'ファイアー・バード')), ed = m.find((x) => x !== fb && isR(x, 'アース・ドラゴン'));
    return fb && ed ? [fb, ed] : null;
  }
  /** 破壊した後に、持ち主が選べる置き換えがあれば申し出を残す（snap：破壊する前のクリーチャー） */
  function offerReplace(s, snap, uid, aid) {
    const opts = replaceOptions(s, snap, uid);
    if (!opts.length) return;
    s.offers.push({ id: `${aid}:${snap.k}`, k: snap.k, uid, snap: JSON.parse(JSON.stringify(snap)), opts, turn: s.turn });
  }
  /**
   * 「〜してもよい」を持ち主に聞く申し出（置き換えの申し出と同じ仕組み）。いったん既定の処理（墓地へ・タップのまま）をしておき、
   * 使うと答えたら opt.type の処理をする：toBattle（墓地からバトルゾーンへ）・toMana（墓地からマナへ）・untap（アンタップ）
   */
  function offerMay(s, uid, aid, c, opt, ask, snap) {
    s.offers.push({ id: `${aid}:${c.k}:${opt.type}`, k: c.k, uid, snap: snap || { ...fresh(c), under: [], gears: [] }, opts: [opt], ask, turn: s.turn });
  }
  /** 申し出のカードが、破壊した直後の場所にまだあるか */
  function offerIntact(s, o) {
    const pl = s.players[o.uid];
    if (o.opts[0] && o.opts[0].type === 'untap') return pl.battle.some((x) => x.k === o.k && x.tapped);
    const inGrave = (k) => pl.grave.some((x) => x.k === k);
    return inGrave(o.k) && o.snap.under.every((u) => inGrave(u.k)) && o.snap.gears.every((g) => pl.battle.some((x) => x.k === g.k));
  }
  /** 破壊したクリーチャーを、破壊する前の状態でバトルゾーンに戻す（墓地のカードとクロスギアを元に戻す） */
  function restoreSnap(s, o) {
    const pl = s.players[o.uid];
    const ks = new Set([o.k, ...o.snap.under.map((u) => u.k)]);
    pl.grave = pl.grave.filter((x) => !ks.has(x.k));
    const gs = new Set(o.snap.gears.map((g) => g.k));
    pl.battle = pl.battle.filter((x) => !gs.has(x.k));
    pl.battle.push(JSON.parse(JSON.stringify(o.snap)));
  }

  /** 太陽王ソウル・フェニックス：バトルゾーンを離れる時、一番上のカードだけが離れる */
  const soulSplit = (s, c) => c.under.length > 0 && has(s.infoOf(c.id), /^このクリーチャーがバトルゾーンを離れる時、一番上のカードだけがバトルゾーンから離れる/);
  /**
   * 一番上のカードだけが離れた時、残った進化元を重なりを保ってバトルゾーンに残す（総合ルール 801.4。大自然の意志・太陽王ソウル・フェニックス）。
   * c.under は「すぐ下のカード, その下…」の順に平らに並んでいるので、進化のカードの数だけ下の山を読み直す：
   * 多段進化は1つ下の進化が新しい一番上、進化Vの下の2体は別々のクリーチャー。タップの状態と出たターン（召喚酔い）は引き継ぐ。
   * クロスギアは、残ったクリーチャーが1体ならクロスしたまま、2体以上ならバトルゾーンに残す（どれにクロスするか決まらないため）
   */
  function splitUnder(s, pl, c) {
    const list = c.under;
    const span = (i) => { // list[i] を一番上にした山の枚数
      const info = s.infoOf(list[i].id), evo = !!info && info.type.includes('進化');
      const k = !evo ? 0 : isEvoV(s, list[i].id) ? 2 : 1;
      let len = 1;
      for (let j = 0; j < k && i + len < list.length; j++) len += span(i + len);
      return len;
    };
    const stacks = [];
    for (let i = 0; i < list.length;) {
      const len = span(i), top = fresh(list[i]);
      top.under = list.slice(i + 1, i + len).map(fresh); top.tapped = !!c.tapped; top.entered = c.entered;
      stacks.push(top); i += len;
    }
    pl.battle.push(...stacks);
    if (stacks.length === 1) stacks[0].gears = c.gears.map(fresh); else for (const g of c.gears) pl.battle.push(fresh(g));
  }
  /** タップされた状態でバトルゾーンに出るか（光器ドミニカ・バインド・シャドウ・聖霊王エルフェウス・サイレント・マジシャン） */
  function entersTapped(s, id, uid) {
    const info = s.infoOf(id);
    if (!info || !info.type.includes('クリーチャー')) return false;
    if (info.type.includes('進化') && evoEntersTapped(s)) return true;
    if (has(info, /^このクリーチャーは、?(?:タップされた状態でバトルゾーンに出る|タップして出る)/)) return true;
    for (const u of s.order) for (const src of s.players[u].battle) {
      const si = s.infoOf(src.id);
      if (!si) continue;
      if (u !== uid && has(si, /^相手クリーチャーはタップされた状態でバトルゾーンに出る/)) return true;
      if (has(si, /^闇のクリーチャーはタップして出る/) && info.civ.includes('闇')) return true;
      if (u === uid && has(si, /^自分の「サイレントスキル」を持つクリーチャーは、タップしてバトルゾーンに置かれる/) && info.text.some((t) => /^サイレントスキル/.test(t))) return true;
    }
    return false;
  }
  /** 停滞の影タイム・トリッパー：相手はカードをマナゾーンに置く時、タップして置く */
  const manaEntersTapped = (s, uid) => s.order.some((u) => u !== uid && s.players[u].battle.some((b) => has(s.infoOf(b.id), /^相手はカードをマナゾーンに置く時、タップして置く/)));
  /** バトルゾーンに5文明すべてのカードがそろっているか（クロスギア・進化元も数える） */
  const fiveCivs = (s) => {
    const civs = new Set(s.order.flatMap((u) => s.players[u].battle).flatMap((c) => [c, ...c.gears, ...c.under]).flatMap((c) => (s.infoOf(c.id) || { civ: [] }).civ));
    return ['光', '水', '闇', '火', '自然'].every((v) => civs.has(v));
  };
  /** 生命と霊力の変換：このターン、このカード以外のカードが自分の墓地に置かれる時、かわりにタップしてマナゾーンへ */
  const anyGraveToMana = (s, uid, k) => (s.playerFx || []).find((x) => x.uid === uid && x.until >= s.turn && x.kind === 'anyGraveToMana' && x.srcK !== k);
  /**
   * 手札から墓地に置く（捨てる）時の置き換え。置いた先の名前を返す。
   * 相手のターン中に捨てられるとバトルゾーンに出るクリーチャー（飛雲の求道者ダバ・トーレ・緑神龍アーク・デラセルナ・宣凶師ビンゴレ・無頼聖者サンフィスト）
   */
  function handToGrave(s, uid, c, aid) {
    const pl = s.players[uid], info = s.infoOf(c.id), x = fresh(c);
    if (info && info.type.includes('クリーチャー') && s.active !== uid
      && has(info, /^(?:相手のターンに、このクリーチャーが自分の手札から自分の墓地に置かれるとき|相手のターン中、このクリーチャーが自分の手札から捨てられる時)、墓地に置くかわりにバトルゾーンに(?:置く|出す)/)) {
      x.entered = s.turn; if (entersTapped(s, c.id, uid)) x.tapped = true;
      pl.battle.push(x); recordEvent(s, aid, { t: 'enter', k: x.k, uid });
      s.log.push({ by: uid, text: `「${s.nameOf(c.id)}」は相手のターン中に捨てられたので、墓地に置くかわりにバトルゾーンに出た` });
      return 'battle';
    }
    if (anyGraveToMana(s, uid, c.k)) { x.tapped = true; pl.mana.push(x); return 'mana'; }
    pl.grave.push(x);
    // 無頼聖者サンフィスト：かわりにバトルゾーンに出して「もよい」→ 持ち主に聞く
    if (info && info.type.includes('クリーチャー') && s.active !== uid && has(info, /^相手のターン中、このクリーチャーが自分の手札から捨てられる時、墓地に置くかわりにバトルゾーンに出してもよい/)) {
      offerMay(s, uid, aid, x, { type: 'toBattle', label: 'バトルゾーンに出す' }, `「${s.nameOf(c.id)}」が手札から捨てられました。墓地に置くかわりにバトルゾーンに出しますか？`);
    }
    return 'grave';
  }
  /** G・ゼロの条件。満たしていれば true、満たしていなければ false、読み取れなければ null */
  function gZero(s, info, uid) {
    const t = info && info.text.map((x) => x.match(/^G・ゼロ\s*[−\-ー:：]\s*(.+?)、このクリーチャーをコストを支払わずに召喚してもよい/)).find(Boolean);
    if (!t) return null;
    const cond = t[1], all = s.order.flatMap((u) => s.players[u].battle.map((c) => [c, u]));
    const creatures = all.filter(([c]) => (s.infoOf(c.id) || { type: '' }).type.includes('クリーチャー'));
    let m;
    if (/^バトルゾーンに5文明すべてのカードがそろっていれば$/.test(cond)) return fiveCivs(s);
    if ((m = cond.match(/^([0-9]+)枚以上手札を持つプレイヤーがいれば$/))) return s.order.some((u) => s.players[u].hand.length >= +m[1]);
    if ((m = cond.match(/^(自分|相手)の墓地にクリーチャーが([0-9]+)体以上あれば$/))) {
      const u = m[1] === '自分' ? uid : s.order.find((x) => x !== uid);
      if (!s.players[u]) return null;
      return s.players[u].grave.filter((c) => (s.infoOf(c.id) || { type: '' }).type.includes('クリーチャー')).length >= +m[2];
    }
    if ((m = cond.match(/^(?:バトルゾーンに)?(.+?)(?:・クリーチャー)?が(?:([0-9]+)体以上|1体でも)?あれば$/))) {
      const n = m[2] ? +m[2] : 1, spec = m[1];
      const nm = spec.match(/^《(.+)》$/);
      const hit = creatures.filter(([c, u]) => (nm ? s.nameOf(c.id) === nm[1] : specMatch(s, spec, c, u, null, uid)));
      return hit.length >= n;
    }
    return null;
  }
  /** バトルゾーンのクリーチャーを墓地へ（破壊）。置き換えがあればそちらへ。ログ用の文を返す */
  /** クリーチャーが破壊された時の、クロスギア・クロスしていたクロスギアの能力（クイック・ディフェンス・アイス・メデューサ）を画面に知らせる */
  function gearAfter(s, c, uid, aid) {
    for (const g of c.gears) { const t = (s.infoOf(g.id) || { text: [] }).text.find((x) => /^これをクロスしたクリーチャーが破壊された時、自分のクリーチャー1体に、コストを支払わずにこれをクロスしてもよい/.test(x)); if (t) recordEvent(s, aid, { t: 'after', uid, id: g.id, k: g.k, text: t });
      // そのほかの「これをクロスしたクリーチャーが破壊された時、〜」（デモニック・プロテクター）は、画面でクロスギアの「破壊された時」として処理する
      else if ((s.infoOf(g.id) || { text: [] }).text.some((x) => /^これをクロスしたクリーチャーが破壊された時、/.test(x))) recordEvent(s, aid, { t: 'gearDestroyed', uid, id: g.id, k: g.k }); }
    const t = c.gears.length && (s.infoOf(c.id) || { text: [] }).text.find((x) => /^このクリーチャーが破壊された時、このクリーチャーにクロスしてあったクロスギアをすべて、自分の他のクリーチャー1体に、コストを支払わずにクロスしてもよい/.test(x));
    if (t) recordEvent(s, aid, { t: 'after', uid, id: c.id, k: c.k, text: t, gks: c.gears.map((g) => g.k) });
  }
  /** クリーチャーが破壊されて墓地に置かれた時（崩壊と灼熱の牙：相手はマナとシールドを1枚ずつ選んで墓地に置く） */
  /** バトルゾーンを離れた出来事。act：離れる直前に条件を満たしていた WS・MM・AC・TR（英霊貴族ムーンライト・デクロワゾー・ブローチの「破壊された時」は、破壊される直前の状態で判定する） */
  function leaveEv(s, c, uid) {
    const act = ['WS', 'MM', 'AC', 'TR'].filter((x) => prefixActive(s, x, uid, c));
    return { t: 'leave', k: c.k, id: c.id, uid, ...(act.length ? { act } : {}) };
  }
  /**
   * 円舞の使徒ラストル：相手のターン中、自分の手札を捨てる時、かわりにこのクリーチャーを破壊すれば捨てなくてよい。
   * 相手が直接捨てさせる操作（randomDiscard・discardAll・手札を墓地へ）を止め、持ち主に聞く（ask の rastle）。答えが「捨てる」なら止めた操作を行う
   */
  function rastleHold(s, a, target) {
    if (a.rastleOK || a.by === target || s.active === target || !s.players[target]) return false;
    if (!s.players[target].battle.some((b) => has(s.infoOf(b.id), /^相手のターン中、自分の手札を捨てる時、その手札のかわりにこのクリーチャーを破壊すれば1枚も捨てなくてよい/))) return false;
    const act = {}; for (const [k, v] of Object.entries(a)) if (!['id', 'by', 'at'].includes(k) && v !== undefined) act[k] = v;
    // 1枚ずつ捨てさせる操作が続く時（discard を複数回）は、まだ答えていない同じ確認にまとめる（確認は1回。破壊すれば全部捨てない）
    const open = (s.asks || []).find((y) => y.kind === 'rastle' && !y.done && y.by === a.by && y.to === target);
    if (open) { (open.acts ||= open.act ? [open.act] : []).push(act); return true; }
    (s.asks ||= []).push({ id: `${a.id}:rastle`, by: a.by, to: target, kind: 'rastle', n: 1, f: {}, acts: [act], text: '手札を捨てるかわりに円舞の使徒ラストルを破壊するか', done: false });
    s.log.push({ by: a.by, text: `${s.players[target].name} が「円舞の使徒ラストル」で手札を捨てないか選んでいます` });
    return true;
  }
  function onDestroyed(s, c, uid, seedId) {
    // 2回唱えたら2組（j で選択の id を分ける。同じ id だと2組目に答えられずターンを終えられなかった）
    for (const [j, x] of (s.playerFx || []).filter((y) => y.kind === 'collapse' && y.uid === uid && s.turn <= y.until).entries()) {
      const mk = (kind, text, i) => ({ id: `${seedId}:collapse:${c.k}:${j}:${i}`, by: x.by, to: uid, kind, n: 1, f: {}, src: x.src, text, done: false });
      (s.asks ||= []).push(mk('manaToGrave', 'マナゾーンのカードを1枚選んで墓地に置く', 1), mk('shieldToGrave', 'シールドを1枚選んで墓地に置く', 2));
    }
  }
  function sendToGrave(s, d, destroy, seedId, force) {
    const owner = s.players[d.p], c = d.card;
    const r = force || destroyReplace(s, c, d.p, destroy);
    if (r && r.stay) return `（「${r.by}」の効果で墓地に置かれずバトルゾーンにとどまる）`;
    if (destroy && !r) offerReplace(s, c, d.p, seedId);
    if (destroy) onDestroyed(s, c, d.p, seedId);
    if (r && r.after) recordEvent(s, seedId, { t: 'after', uid: d.p, id: c.id, k: c.k, text: r.after });
    if (destroy) gearAfter(s, c, d.p, seedId);
    recordEvent(s, seedId, leaveEv(s, c, d.p));
    d.list.splice(d.idx, 1);
    const moving = [fresh(c), ...(soulSplit(s, c) ? [] : c.under.map(fresh))];
    if (soulSplit(s, c)) splitUnder(s, owner, c);
    else for (const g of c.gears) owner.battle.push(fresh(g));
    const to = r ? r.to : 'grave';
    if (to === 'mana' && r && r.tapped) for (const x of moving) x.tapped = true;
    if (to === 'mana') for (const x of moving) if (isMulti(s, x.id)) x.tapped = true; // 墓地に置くかわりにマナへ：多色カードはタップして置く（剛勇傀儡ガシガシなど、置き換え全体）
    if (to === 'deck') owner.deck.push(...moving); else owner[to].push(...moving);
    if (r && r.shuffle) owner.deck = shuffled(owner.deck, (s.seed ^ strHash(String(seedId) + c.k)) >>> 0);
    return r ? `（「${r.by}」の効果で墓地に置くかわりに${{ hand: '手札に戻した', mana: 'マナゾーンに置いた', shield: 'シールドに加えた', deck: '山札に戻してシャッフル' }[to]}）` : '';
  }
  /** ブロックされた時にシールドを1枚ブレイクする能力があれば、その名前 */
  function blockedBreak(s, pd) {
    const atk = find(s, pd.k);
    if (!atk) return null;
    const info = s.infoOf(atk.card.id);
    if (has(info, /^このクリーチャーがブロックされるとき、相手のシールドが1枚でもあれば、そのうちの1枚をブレイクする/)) return info.name;
    if (pd.target === 'player' && info && info.text.some((t) => /^TR\s*[−\-ー―－]\s*このクリーチャーが相手プレイヤーを攻撃してブロックされたとき、相手のシールドが1枚でもあれば/.test(t)) && prefixActive(s, 'TR', pd.by, atk.card)) return info.name;
    const fx = (s.playerFx || []).find((x) => x.uid === pd.by && x.until >= s.turn && x.kind === 'blockedBreak' && (!x.civ || info.civ.includes(x.civ)) && (!x.n || pd.target === 'player') && (!x.ks || x.ks.includes(pd.k))); // ks：唱えた時にいたクリーチャーだけ（獣達の挽歌）
    return fx ? (fx.src ? s.nameOf(fx.src) : 'このターンの効果') : null;
  }
  /** このターンにシールドをブレイクしたクリーチャー（ターボラッシュの判定用。ターンが変わると消す） */
  const noteBreak = (s, pd, n = 1) => { const b = (s.brokeThisTurn ||= {}); (b[pd.by] ||= []).push(pd.k); const c = (s.brokenCount ||= {}); c[pd.by] = (c[pd.by] || 0) + n; };
  /** 盤面の出来事を、きっかけになった操作IDごとに記録する（画面側で能力の自動処理に使う） */
  const recordEvent = (s, aid, ev) => { if (aid) (s.events[aid] ||= []).push(ev); };

  /** シールドをブレイクして手札へ。S・トリガーがあれば攻撃された側に確認する段階へ */
  /**
   * シールドがブレイクされる時の「かわりに」（守る側が選ぶ）。[{ type, by(k), label }]
   *   光封樹：かわりにこのクリーチャーを破壊／光器ナスターシャ：かわりにこのクリーチャーを墓地へ／聖天使グライス・メジキューラ：手札を2枚捨てて守る
   */
  function guardOptions(s, uid) {
    const pl = s.players[uid], out = [];
    for (const b of pl.battle) {
      const bi = s.infoOf(b.id);
      if (!bi || !bi.type.includes('クリーチャー')) continue;
      if (has(bi, /^自分のシールドが1枚ブレイクされる時、かわりにこのクリーチャーを破壊してもよい/)) out.push({ type: 'destroySelf', by: b.k, label: `かわりに「${bi.name}」を破壊する` });
      if (has(bi, /^このクリーチャーがバトルゾーンにある間、自分のシールドが1枚ブレイクされるとき、かわりにこのクリーチャーを自分の墓地に置いてもよい/)) out.push({ type: 'graveSelf', by: b.k, label: `かわりに「${bi.name}」を墓地に置く` });
      if (has(bi, /^自分のシールドがブレイクされる時、自分の手札を2枚捨ててもよい。そうした場合、そのシールドはブレイクされない/) && pl.hand.length >= 2) out.push({ type: 'discard2', by: b.k, label: `手札を2枚捨てて守る（「${bi.name}」）` });
    }
    return out;
  }
  /** ブレイクされるシールドを守る側が選ぶか（理由のカード名）。メロッペはどちらの側にいても、キュロロは守る側（相手のクリーチャーのブレイク） */
  function defenderPicks(s, pd) {
    const mer = (u) => s.players[u].battle.some((b) => has(s.infoOf(b.id), /^自分のシールドを相手が選ぶ時、相手が選ぶかわりに自分が選ぶ|^相手のシールドを自分が選ぶ時、自分が選ぶかわりに相手自身が選ぶ/));
    if (mer(pd.def) || mer(pd.by)) return 'メロッペ';
    if (pd.k && s.players[pd.def].battle.some((b) => has(s.infoOf(b.id), /^このクリーチャーがバトルゾーンにある間、自分のシールドが相手のクリーチャーにブレイクされるとき、ブレイクされるシールドを裏向きのまま自分で選ぶ/))) return 'キュロロ';
    return null;
  }
  function breakShields(s, pd, ks, aid) {
    const ap = s.players[pd.by], dp = s.players[pd.def];
    // メロッペ・キュロロ：ブレイクされるシールドを、守る側が選ぶ（stage 'defPick'。答えると defPick 操作でここに戻る）
    const live = ks.filter((k) => dp.shield.some((x) => x.k === k));
    if (!pd.defChosen && live.length && live.length < dp.shield.length && defenderPicks(s, pd)) {
      s.pending = { ...pd, stage: 'defPick', defPick: { n: live.length, prev: pd.stage || null } };
      s.log.push({ by: pd.def, text: `${dp.name} がブレイクされるシールドを${live.length}枚選んでいます（${defenderPicks(s, pd)}）`, attack: true });
      return;
    }
    // 守る側が「かわりに」を使えるなら、先に選んでもらう（stage 'guard'。答えると guard 操作でここに戻る）
    if (!pd.guarded && ks.some((k) => dp.shield.some((x) => x.k === k)) && guardOptions(s, pd.def).length) {
      s.pending = { ...pd, stage: 'guard', guard: { ks: ks.filter((k) => dp.shield.some((x) => x.k === k)), prev: pd.stage || null } };
      s.log.push({ by: pd.def, text: `${dp.name} はシールドを守るか選んでいます`, attack: true });
      return;
    }
    // 「シールドをブレイクする時、相手はそのシールドを手札に加えるかわりに墓地に置く」（ボルメテウス・ホワイト・ドラゴンなど）
    const atk = find(s, pd.k);
    const toGrave = !!atk && has(s.infoOf(atk.card.id), /^このクリーチャーがシールドをブレイクする時、相手はそのシールドを手札に加えるかわりに(?:自身の)?墓地に置く/);
    // 緑神龍ダグラドルグラン（AC）：「相手はそのシールドを手札ではなく持ち主のマナゾーンに置く」（多色はタップ）
    const toMana = !toGrave && !!atk && s.infoOf(atk.card.id).text.some((t) => { const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t; return /^このクリーチャーがシールドをブレイクする時、相手はそのシールドを手札ではなく持ち主のマナゾーンに置く/.test(body) && (!pm || prefixActive(s, pm[1], pd.by, atk.card)); });
    const broken = [];
    for (const k of ks) {
      const i = dp.shield.findIndex((x) => x.k === k);
      if (i < 0) continue;
      const x = dp.shield.splice(i, 1)[0], y = fresh(x);
      if (toMana) { y.tapped = isMulti(s, y.id); dp.mana.push(y); } else (toGrave ? dp.grave : dp.hand).push(y);
      broken.push(x.k);
    }
    if ((toGrave || toMana) && broken.length) {
      s.log.push({ by: pd.by, text: `${ap.name} が ${dp.name} のシールドを${broken.length}枚ブレイク（「${s.nameOf(atk.card.id)}」の効果で手札ではなく${toMana ? 'マナゾーン' : '墓地'}へ：${broken.map((k) => '「' + s.nameOf((toMana ? dp.mana : dp.grave).find((x) => x.k === k).id) + '」').join('')}）`, attack: true });
      recordEvent(s, aid, { t: 'break', by: pd.by, k: pd.k, n: broken.length });
      noteBreak(s, pd, broken.length);
      s.pending = pd.resume || null;
      return;
    }
    // 陽炎の守護者ブルー・メルキス：ブレイクしたシールドを見せ、S・トリガーを持つ呪文は攻撃した側が唱えて墓地へ。ほかは手札へ（S・トリガーは使えない）
    if (atk && broken.length && has(s.infoOf(atk.card.id), /^このクリーチャーが相手のシールドをブレイクする時、相手はそのシールドを手札に加えるかわりに見せる。その中の「S・トリガー」を持つ呪文をすべて、自分がコストを支払わずに唱え/)) {
      const cast = [];
      for (const k of broken) {
        const i = dp.hand.findIndex((x) => x.k === k), x = dp.hand[i], xi = s.infoOf(x.id);
        if (xi && xi.type === '呪文' && rules.sTrigger(xi)) { dp.hand.splice(i, 1); dp.grave.push(fresh(x)); cast.push(x); recordEvent(s, aid, { t: 'stealCast', by: pd.by, k: x.k, id: x.id }); }
      }
      s.log.push({ by: pd.by, text: `${ap.name} が ${dp.name} のシールドを${broken.length}枚ブレイク（「${s.nameOf(atk.card.id)}」の効果で見せる：${broken.map((k) => '「' + s.nameOf((dp.hand.find((x) => x.k === k) || cast.find((x) => x.k === k)).id) + '」').join('')}）`
        + (cast.length ? `。${ap.name} が${cast.map((x) => '「' + s.nameOf(x.id) + '」').join('')}をコストを支払わずに唱えた` : ''), attack: true });
      recordEvent(s, aid, { t: 'break', by: pd.by, k: pd.k, n: broken.length });
      noteBreak(s, pd, broken.length);
      s.pending = pd.resume || null;
      return;
    }
    if (broken.length) {
      // 宣凶師ルベルス：自分のクリーチャーがブレイクしたシールドを、相手は見せる
      const show = !!atk && ap.battle.some((b) => has(s.infoOf(b.id), /^自分のクリーチャーがブレイクしたシールドを、相手は見せる/));
      s.log.push({ by: pd.by, text: `${ap.name} が ${dp.name} のシールドを${broken.length}枚ブレイク` + (show ? `（宣凶師ルベルスの効果で見せる：${broken.map((k) => '「' + s.nameOf(dp.hand.find((x) => x.k === k).id) + '」').join('')}）` : ''), attack: true });
      recordEvent(s, aid, { t: 'break', by: pd.by, k: pd.k, n: broken.length });
      noteBreak(s, pd, broken.length);
    }
    const triggers = broken.filter((k) => rules.sTrigger(s.infoOf(dp.hand.find((x) => x.k === k).id)));
    s.pending = triggers.length ? { ...pd, stage: 'trigger', broken: triggers } : pd.resume || null;
  }
  /**
   * プレイヤーへの攻撃がブロックされなかったとき：攻撃時に選んだシールドがあればそのままブレイク、
   * シールドがなければダイレクトアタック。選んでいなければ攻撃した側が選ぶ段階（resolve）へ
   */
  /** 攻撃の宣言（と攻撃する時の効果）の後、ブロックの段階へ進める。ブロックできるクリーチャーがいなければ、そのまま進む */
  /**
   * ブロックする（block の操作と、大勇者「猛虎の怒り」・マインド・キャプチャーで指定したブロッカーの自動ブロックで同じ処理）。
   * f はブロックするクリーチャー。lured なら指定ブロック（「ブロックした時」「ブロックされた時」も普通のブロックと同じく誘発する：画面は block の出来事で拾う）
   */
  function blockWith(s, pd, f, aid, a, lured) {
    const c = f.card, pl = s.players[pd.def], cn = `「${s.nameOf(c.id)}」`;
    c.tapped = true; pd.blocker = c.k; pd.stage = 'resolve';
    // ブロックされた時、相手のシールドを1枚ブレイクする（ガイアクロウ・ワスプ・カーボナイト・ビートル・爆転の化身・獣達の挽歌）
    const bb = blockedBreak(s, pd);
    // デジロン：手札の進化ではないブロッカーをタップして置き、このクリーチャーは手札へ。置いたクリーチャーがかわりにバトルする
    if (a.swap && has(s.infoOf(c.id), /^このクリーチャーがブロックした時、進化クリーチャーではない、「ブロッカー」を持つクリーチャーを1体、自分の手札からバトルゾーンにタップして置いてもよい/)) {
      const hc = pl.hand.find((x) => x.k === a.swap), hi = hc && s.infoOf(hc.id);
      if (hc && hi && hi.type.includes('クリーチャー') && !hi.type.includes('進化') && rules.blocker(s, hc)) {
        pl.hand.splice(pl.hand.indexOf(hc), 1);
        const nx = fresh(hc); nx.tapped = true; nx.entered = s.turn; pl.battle.push(nx); recordEvent(s, aid, { t: 'enter', k: nx.k, uid: a.by });
        f.list.splice(f.idx, 1); for (const g of c.gears) pl.battle.push(fresh(g)); pl.hand.push(fresh(c), ...c.under.map(fresh));
        pd.blocker = nx.k;
        s.log.push({ by: a.by, text: `「${cn}」の効果で、手札の「${s.nameOf(nx.id)}」をタップして置き、「${cn}」は手札へ（かわりに「${s.nameOf(nx.id)}」がバトルする）`, attack: true });
      }
    }
    // 粛清者アイザク：ブロックする時に選んだ自分のクリーチャーを、バトルの後でアンタップする
    if (a.untapAfter && has(s.infoOf(c.id), /^このクリーチャーがブロックする時、バトルゾーンにある自分のクリーチャーを1体選んでもよい。このクリーチャーのバトルの後、選んだクリーチャーをアンタップする/)) {
      const u = find(s, a.untapAfter); if (u && u.zone === 'battle' && u.p === a.by && !u.parent) pd.untapAfter = u.card.k;
    }
    s.log.push({ at: a.at, by: a.by, text: lured ? `${pl.name} の${cn}は可能であればブロックするので、ブロックした` : `${pl.name} が${cn}でブロック`, attack: true });
    akashicCheck(s, pd, aid);
    if (bb && s.players[pd.def].shield.length) {
      // ブレイクするシールドは攻撃した側が選ぶ（2枚以上あれば stage 'bbPick'。bbPick 操作で続きへ）
      const sh = s.players[pd.def].shield;
      if (sh.length > 1) {
        s.pending = { ...pd, stage: 'bbPick', bbName: bb, bbPrev: pd.stage };
        s.log.push({ by: pd.by, text: `（「${bb}」の効果で、ブロックされたので相手のシールドを1枚ブレイクする。${s.players[pd.by].name} がシールドを選んでいます）`, attack: true });
      } else {
        s.log.push({ by: pd.by, text: `（「${bb}」の効果で、ブロックされたので相手のシールドを1枚ブレイク）`, attack: true });
        breakShields(s, { by: pd.by, def: pd.def, k: pd.k, target: 'player', stage: 'break', broken: [], extra: true, resume: pd }, [sh[0].k], aid);
      }
    }
    recordEvent(s, aid, { t: 'block', k: c.k, by: pd.def, lured: !!lured });
  }
  /** 守る側に、攻撃されたクリーチャー target で誘発する「攻撃された時」の能力があるか（バイバイ・アメーバは盤面がバトルの後に処理するので除く） */
  function defAttackedFx(s, pd, target) {
    if (has(s.infoOf(target.id), /^このクリーチャーが攻撃された(?:時|とき)、(?!バトルの後、攻撃クリーチャーを持ち主の手札に戻す)/)) return true;
    return s.players[pd.def].battle.some((b) => has(s.infoOf(b.id), /^自分のクリーチャーが攻撃された(?:時|とき)/));
  }
  function toBlockStage(s, pd, aid) {
    const atk = find(s, pd.k), dp = s.players[pd.def];
    if (!atk || atk.zone !== 'battle') { pd.stage = 'resolve'; return; } // 効果で攻撃クリーチャーがいなくなった（パネルで終える）
    const t = pd.target !== 'player' ? find(s, pd.target) : null;
    if (pd.target !== 'player' && (!t || t.zone !== 'battle')) { pd.stage = 'resolve'; return; }
    const ub = rules.unblockable(s, atk.card, t ? t.card : 'player');
    let canBlock = dp.battle.filter((b) => canBlock_(s, atk.card, b, t ? t.card : 'player'));
    // 守る側の「攻撃された時」の処理が終わるまでバトルを確定しない（defDone で外す）。ブロックできるクリーチャーがいても（ブロックした・しない・指定ブロックにかかわらず）待つ
    if (t && defAttackedFx(s, pd, t.card)) pd.defHold = true;
    // 大勇者「猛虎の怒り」・マインド・キャプチャー：選んだブロッカーは可能であればブロックし、他のクリーチャーにはブロックされない
    if (pd.lure) {
      const lb = canBlock.find((b) => b.k === pd.lure);
      if (lb) { blockWith(s, pd, find(s, lb.k), aid, { by: pd.def }, true); return; }
      canBlock = [];
    }
    pd.stage = canBlock.length ? 'block' : 'resolve';
    if (!canBlock.length) akashicCheck(s, pd, aid);
    if (!canBlock.length) {
      s.log.push({ by: pd.by, text: ub === true ? '（このクリーチャーはブロックされない）' : `（${dp.name} はブロックできるクリーチャーがいません）` });
      if (!t) unblockedToPlayer(s, pd, aid);
    }
  }
  /**
   * 電磁無頼アカシック・サード：バトルする時、山札の上からクリーチャーが出るまで表向きにし、このターン、そのクリーチャーに変身する。表向きにしたカードはすべて墓地へ
   * 変身：カードの id を変身先に置き換え、元の id を orig に残す（名前・パワー・能力などはすべて変身先のものになる。元の能力は働かない）。
   * ターンが終わる時、またはバトルゾーンを離れる時に元に戻る（fresh が orig を使う）。タップ・クロスギア・召喚酔い・ほかから受けている効果は引き継ぐ。
   * 変身によってバトルゾーンに出たわけではないので、出た時の能力は使えない。変身先の「バトルする時」「攻撃する時」「ブロックした時」などは、もう過ぎているので誘発しない
   */
  function akashicCheck(s, pd, aid) {
    if (pd.akashic || pd.stage !== 'resolve') return;
    const other = pd.blocker || (pd.target !== 'player' ? pd.target : null);
    if (!other) return;
    pd.akashic = true;
    for (const k of [pd.k, other]) {
      const d = find(s, k);
      if (!d || d.zone !== 'battle' || !has(s.infoOf(d.card.id), /^このクリーチャーがバトルする時、自分の山札の上から、クリーチャーが出るまでカードを表向きにする/)) continue;
      const pl = s.players[d.p], shown = [];
      let got = null;
      while (pl.deck.length) { const x = pl.deck.shift(); shown.push(x); const xi = s.infoOf(x.id); if (xi && xi.type.includes('クリーチャー')) { got = x; break; } }
      const from = s.nameOf(d.card.id);
      pl.grave.push(...shown.map(fresh));
      if (got) {
        d.card.orig = d.card.orig || d.card.id; d.card.id = got.id; d.card.asTurn = s.turn; d.card.asAid = aid || null;
        recordEvent(s, aid, { t: 'transform', k: d.card.k, id: got.id, uid: d.p });
      }
      s.log.push({ by: d.p, text: `「${from}」：山札の上から${shown.length}枚を表向きにした（${shown.map((x) => '「' + s.nameOf(x.id) + '」').join('')}）`
        + (got ? `。このターン「${s.nameOf(got.id)}」に変身（パワー${s.infoOf(got.id).power || 0}）` : '。クリーチャーは出なかった') + '。表向きにしたカードはすべて墓地へ', attack: true });
      // 変身先のパワーが0以下なら、すぐ破壊される（黒神龍イゾリストヴァルなど）
      if (got && rules.power(s, d.card) <= 0) { const nm = s.nameOf(d.card.id), note = sendToGrave(s, d, true, aid); s.log.push({ by: d.p, text: `「${nm}」はパワーが0以下なので破壊${note}`, attack: true }); }
    }
  }
  /**
   * 進化元に指定できるか（S・トリガーで出す進化クリーチャー用）。「進化−自分の○○1体の上に置く」の○○（種族）を見る。
   * サバイバーはシータ・トゥレイトがいれば自分のクリーチャーすべて
   */
  /**
   * 進化元の条件。null：条件なし。[[A, B]]：A か B 1体。進化V は [[A], [B]]（A 1体と B 1体を重ねる）
   * 「進化−自分の〇〇1体の上に置く」「進化：〇〇・クリーチャー1体の上に置く」「進化：自分のAまたはB1体の上に置く」
   * 「進化V−自分のA1体とB1体を重ねた上に置く」
   */
  function evoSlots(info) {
    const words = (x) => x.split('または').map((w) => w.replace(/・?クリーチャー$/, ''));
    for (const line of info.text) {
      const v = line.match(/^進化V\s*[−\-ー：:]\s*(?:自分の)?(.+?)1体と(.+?)1体を重ねた上に置く/);
      if (v) return [words(v[1]), words(v[2])];
      const m = line.match(/^進化\s*[−\-ー：:]\s*(?:自分の)?(.+?)1体の上に置く/);
      if (m) return [words(m[1])];
    }
    return null;
  }
  /** 進化元の条件の1つ（want）に、クリーチャー t が合うか */
  function evoSlotOk(s, want, t, uid) {
    const ti = infoC(s, t);
    // 式神イノセント：MM−どんな種族の進化クリーチャーを、このクリーチャーの上に置いてもよい
    // 無垢の宝剣：好きな種族の進化クリーチャーを、このクリーチャーの上に置いてもよい（前置きなし）
    for (const line of ti.text) {
      const m = line.match(/^(?:(MM)\s*[−\-ー―－]\s*)?(?:どんな|好きな)種族の進化クリーチャーを、このクリーチャーの上に置いてもよい/);
      if (m && (!m[1] || prefixActive(s, 'MM', uid))) return true;
    }
    if (want.includes('サバイバー') && (isSurvivor(ti) || battleCards(s, uid).some((o) => has(s.infoOf(o.id), /^自分のクリーチャーはすべて、種族にサバイバーを追加する/)))) return true;
    return want.some((w) => ti.races.some((r) => r.includes(w)));
  }
  /**
   * 進化クリーチャー evoId を t の上に置けるか。
   * 進化V は t2 も渡すと2体そろっているかを確かめる。t2 を渡さないときは「t を1体目にして、もう1体がいるか」
   */
  function evoOk(s, evoId, t, uid, t2) {
    const info = s.infoOf(evoId), ti = t && s.infoOf(t.id);
    if (!info || !ti || !ti.type.includes('クリーチャー')) return false;
    const slots = evoSlots(info);
    if (!slots) return true;
    if (slots.length === 1) return evoSlotOk(s, slots[0], t, uid);
    const [A, B] = slots;
    const pair = (x, y) => (evoSlotOk(s, A, x, uid) && evoSlotOk(s, B, y, uid)) || (evoSlotOk(s, B, x, uid) && evoSlotOk(s, A, y, uid));
    if (t2) { const i2 = s.infoOf(t2.id); return t2.k !== t.k && !!i2 && i2.type.includes('クリーチャー') && pair(t, t2); }
    return s.players[uid].battle.some((o) => o.k !== t.k && s.infoOf(o.id) && s.infoOf(o.id).type.includes('クリーチャー') && pair(t, o));
  }
  /** 進化Vか（進化元を2体選ぶ） */
  function isEvoV(s, evoId) { const info = s.infoOf(evoId); return !!info && (evoSlots(info) || []).length === 2; }
  /**
   * 進化クリーチャー x を、バトルゾーンのクリーチャー t の上に重ねる。
   * t が変身中（アカシック・サード）なら、進化クリーチャーもターンの終わりまで変身先のまま（公式Q&A：進化しても効果を引き継ぐ）。
   * ターンの終わりに進化クリーチャーに戻る
   */
  /** ルナ・エクリプス：自分の他のクリーチャーをバトルゾーンに出す時、このクリーチャーを手札に戻す（召喚・効果で出す・進化） */
  function lunaReturn(s, uid, enteringK, aid) {
    const p = s.players[uid];
    for (const lu of p.battle.slice()) {
      if (lu.k === enteringK || !has(s.infoOf(lu.id), /^自分の他のクリーチャーをバトルゾーンに出す時、このクリーチャーを自分の手札に戻す/)) continue;
      p.battle.splice(p.battle.indexOf(lu), 1); for (const g of lu.gears) p.battle.push(fresh(g));
      p.hand.push(fresh(lu), ...lu.under.map(fresh)); recordEvent(s, aid, leaveEv(s, lu, uid));
      s.log.push({ by: uid, text: `「${s.nameOf(lu.id)}」は自分の他のクリーチャーがバトルゾーンに出たので手札に戻った` });
      recordEvent(s, aid, { t: 'boardFx', id: lu.id, k: null, uid, zone: 'hand', text: '自分の他のクリーチャーがバトルゾーンに出たので手札に戻った' });
    }
  }
  function putEvolution(s, uid, x, t, aid, t2) {
    x.under = [fresh(t.card), ...t.card.under.map(fresh), ...(t2 ? [fresh(t2.card), ...t2.card.under.map(fresh)] : [])];
    x.gears = t2 ? [...(t.card.gears || []), ...(t2.card.gears || [])] : t.card.gears;
    // 進化V：2体目は進化クリーチャーの下へ（バトルゾーンから取り除く）
    if (t2) { const f2 = find(s, t2.card.k); if (f2) f2.list.splice(f2.idx, 1); } x.tapped = t.card.tapped || entersTapped(s, x.id, uid); x.entered = s.turn; x.evo = true;
    if (t.card.orig) {
      x.orig = x.id; x.id = t.card.id; x.asTurn = t.card.asTurn; x.asAid = null;
      s.log.push({ by: uid, text: `（変身中の「${s.nameOf(t.card.id)}」から進化したので、ターンの終わりまで「${s.nameOf(t.card.id)}」のまま）` });
    }
    (s.summonThisTurn ||= {})[uid] = true;
    // シャムシャム・カブキリ：他のクリーチャーが進化した時、このクリーチャーを破壊する
    for (const u of s.order) for (const b of s.players[u].battle.slice()) {
      if (b.k === x.k || b.k === t.card.k || (t2 && b.k === t2.card.k) || !has(s.infoOf(b.id), /^他のクリーチャーが進化した時、このクリーチャーを破壊する/)) continue;
      const d = find(s, b.k); if (d) { const note = sendToGrave(s, d, true, aid); s.log.push({ by: u, text: `「${s.nameOf(b.id)}」は他のクリーチャーが進化したので破壊${note}` }); }
    }
    const tt = find(s, t.card.k);
    if (tt) tt.list.splice(tt.idx, 1, x); else s.players[uid].battle.push(x);
    // 進化クリーチャーもバトルゾーンに出るので、ルナ・エクリプスは手札に戻る（進化元になったルナ・エクリプスは下にあるので戻らない）
    lunaReturn(s, uid, x.k, aid);
  }
  /**
   * いまのステップ：'charge'（マナチャージ）→ 'main'（メイン）→ 'attack'（攻撃）。
   * 手札からの召喚・呪文・ジェネレート・クロス（操作に main: true）をしたらメイン、攻撃したら攻撃へ自動で進む。戻れない
   */
  function stepOf(s, uid = s.active) {
    if ((s.attackersThisTurn || {})[uid] || (s.pending && s.pending.by === uid)) return 'attack';
    if ((s.mainThisTurn || {})[uid]) return 'main';
    return 'charge';
  }
  /** 手札から使う操作（main: true）の確認。使えなければ理由、使えれば null（メインステップに進める） */
  function mainPlay(s, a) {
    if (!a.main) return null;
    if (s.active !== a.by) return '自分のターンのメインステップでだけ使えます';
    if (stepOf(s, a.by) === 'attack') return '攻撃を始めた後は、召喚・呪文・ジェネレート・クロスはできません';
    (s.mainThisTurn ||= {})[a.by] = true;
    return null;
  }
  /** ターンが終わる時：変身していたカードを元に戻す（ターンの終わりの処理は、ターンを渡す前に済んでいる） */
  function revertTransforms(s) {
    for (const u of s.order) for (const c of s.players[u].battle) if (c.orig) { c.id = c.orig; delete c.orig; delete c.asTurn; delete c.asAid; }
  }
  /**
   * アクア・マスター：相手プレイヤーを攻撃してブロックされなかった時、相手のシールドをひとつ選び、表向きにする。
   * 裏向きのシールドが2枚以上あれば攻撃した側が選ぶ（stage 'aqua'。aquaUp 操作で続きへ）。1枚ならそれを表向きにする。待つなら true
   */
  function aquaStep(s, pd) {
    if (pd.aqDone || pd.target !== 'player' || pd.blocker) return false;
    const atk = find(s, pd.k), dp = s.players[pd.def];
    if (!atk || !has(s.infoOf(atk.card.id), /^このクリーチャーが相手プレイヤーを攻撃してブロックされなかった時、相手のシールドをひとつ選び、表向きにする/)) return false;
    const cand = dp.shield.filter((x) => !x.up);
    if (cand.length > 1) {
      pd.stage = 'aqua';
      if (defenderPicks(s, pd) === 'メロッペ') pd.aquaDef = true; // メロッペ：表向きにするシールドは持ち主（守る側）が選ぶ
      s.log.push({ by: pd.by, text: `${s.players[pd.by].name} が「${s.nameOf(atk.card.id)}」の効果で表向きにするシールドを選んでいます`, attack: true });
      return true;
    }
    pd.aqDone = true;
    if (cand.length) aquaFlip(s, pd, cand[0]);
    return false;
  }
  function aquaFlip(s, pd, x) {
    const dp = s.players[pd.def], i = dp.shield.indexOf(x) + 1;
    x.up = true;
    s.log.push({ by: pd.by, text: `「アクア・マスター」の効果で${dp.name}のシールド（${i}枚目）を表向きにした：「${s.nameOf(x.id)}」`, attack: true });
  }
  function unblockedToPlayer(s, pd, aid) {
    const ap = s.players[pd.by], dp = s.players[pd.def];
    if (!pd.unblockedNoted) { pd.unblockedNoted = true; noteUnblocked(s, pd, aid); }
    if (!dp.shield.length) {
      s.pending = null; s.winner = pd.by;
      s.log.push({ by: pd.by, text: `${ap.name} のダイレクトアタック！ → ${ap.name} の勝ち`, attack: true });
      return;
    }
    if (aquaStep(s, pd)) return;
    if (!pd.breaks) { pd.stage = 'resolve'; return; }
    const atk = find(s, pd.k);
    const n = Math.min(atk ? rules.breakers(s, atk.card) : 1, dp.shield.length);
    let ks = pd.breaks.filter((k) => dp.shield.some((x) => x.k === k)).slice(0, n);
    // 選んだシールドが減っていたら、残りから足す
    for (const x of dp.shield) { if (ks.length >= n) break; if (!ks.includes(x.k)) ks.push(x.k); }
    breakShields(s, pd, ks, aid);
  }

  /**
   * 追加ターンを得たかを覚えておく（ターンが変わると消える）。
   * 無双竜機ボルバルザーク：このターンに自分のバトルゾーンに出た時。聖剣炎獣バーレスク：相手プレイヤーを攻撃してブロックされなかった時（exUnblocked）
   */
  function checkExTurn(s) {
    if (!s.active || s.winner) return;
    const p = s.players[s.active];
    const c = p && p.battle.find((x) => s.nameOf(x.id) === '無双竜機ボルバルザーク' && x.entered === s.turn);
    if (c && (!s.exReady || s.exReady.uid !== s.active)) s.exReady = { uid: s.active, name: s.nameOf(c.id) };
  }
  /** 相手プレイヤーへの攻撃がブロックされなかった（聖剣炎獣バーレスクの追加ターン） */
  function noteUnblocked(s, pd, aid) {
    const atk = find(s, pd.k);
    // 画面側で「相手プレイヤーを攻撃してブロックされなかった時」の効果を出すための出来事（ブロックできるクリーチャーがいない時も）
    if (atk) recordEvent(s, aid, { t: 'unblocked', k: pd.k, by: pd.by });
    if (atk && pd.by === s.active && s.nameOf(atk.card.id) === '聖剣炎獣バーレスク' && (!s.exReady || s.exReady.uid !== s.active)) {
      s.exReady = { uid: s.active, name: '聖剣炎獣バーレスク' };
      s.log.push({ by: pd.by, text: '「聖剣炎獣バーレスク」がブロックされなかったので、このターンの後に自分のターンを追加する（「EXターン開始」で始める）', attack: true });
    }
  }
  /** 1件の操作を盤面に反映する（undo は replay 側で処理する） */
  function apply(s, a) {
    const t0 = s.turn, g0 = s.game, n0 = s.log.length, who0 = s.active && s.players[s.active] ? s.players[s.active].name : '';
    const pd0 = s.pending;
    const changed = applyAction(s, a);
    if (changed) afterAttack(s, pd0, a.id);
    if (changed) zeroPowerCheck(s, a.id);
    checkExTurn(s);
    libraryOut(s);
    // ログに「何戦目の何ターン目の出来事か」を付ける（画面でターンの区切りを出すため）
    for (let i = n0; i < s.log.length; i++) { const e = s.log[i]; if (e.turn == null) { e.turn = t0; e.turnOf = who0; } if (e.game == null) e.game = g0; }
    return changed;
  }
  /**
   * パワーが0以下のクリーチャーは破壊される（古の羅漢バグレンの「タップされている相手のクリーチャーは-1000」など、常在の効果で0以下になった時も）。
   * 破壊したことで他のクリーチャーのパワーが変わることがあるので、0以下がいなくなるまで繰り返す
   */
  // パワーを0以下にしうるカードか（文に「-数」があるか、元のパワーが0）。毎回すべてのパワーを計算すると遅いので、カードごとに覚えておく
  const mayZeroCache = new Map();
  function mayZero(s, id) {
    if (mayZeroCache.has(id)) return mayZeroCache.get(id);
    const info = s.infoOf(id);
    const v = !!info && (!(parseInt(info.power, 10) > 0) || info.text.some((t) => /パワー[^。]*-[0-9]+|-[0-9]+される/.test(t)));
    mayZeroCache.set(id, v);
    return v;
  }
  /**
   * 攻撃が終わった時（攻撃の処理が残っていなくなった時）の効果。
   * ねじれる者ボーン・スライム：「このクリーチャーが相手プレイヤーを攻撃する時、攻撃の後、破壊する」
   * （相手プレイヤーを攻撃した時だけ。ブロックされても、バトルに勝って残っていれば攻撃の後に破壊する）。フレンジー・ドラムは攻撃先を問わない
   */
  function afterAttack(s, pd0, aid) {
    if (!pd0 || !pd0.k || s.winner || (s.pending && s.pending.k === pd0.k)) return;
    const d = find(s, pd0.k);
    if (!d || d.zone !== 'battle' || d.parent) return;
    const info = s.infoOf(d.card.id);
    // メタルカオス・ドラゴン（AC）：このターンはじめて攻撃した時だけ、攻撃の後にアンタップする
    if (d.card.tapped && ((s.atkCount || {})[pd0.k] || {}).n === 1 && ((s.atkCount || {})[pd0.k] || {}).t === s.turn && info.text.some((t) => { const pm = t.match(PFX), body = pm ? t.slice(pm[0].length) : t; return /^このクリーチャーがこのターンはじめて攻撃する時、攻撃の後、このクリーチャーをアンタップする/.test(body) && (!pm || prefixActive(s, pm[1], d.p, d.card)); })) {
      d.card.tapped = false;
      s.log.push({ by: d.p, text: `${s.players[d.p].name}の「${s.nameOf(d.card.id)}」は、このターンはじめての攻撃の後にアンタップ`, attack: true });
    }
    // フレンジー・ドラム：「このクリーチャーが攻撃する時、攻撃の後、このクリーチャーを破壊する」（攻撃先を問わない）
    if (!(pd0.target === 'player' && has(info, /^このクリーチャーが相手プレイヤーを攻撃する時、攻撃の後、破壊する/)) && !has(info, /^このクリーチャーが攻撃する時、攻撃の後、このクリーチャーを破壊する/)) return;
    const nm = s.nameOf(d.card.id), owner = s.players[d.p];
    const note = sendToGrave(s, d, true, aid);
    recordEvent(s, aid, { t: 'zeroDestroy', k: pd0.k, uid: d.p }); // 画面で「破壊された時」を出す（パワー0の破壊と同じ扱い）
    s.log.push({ by: d.p, text: `${owner.name}の「${nm}」は攻撃の後に破壊${note}`, attack: true });
  }
  function zeroPowerCheck(s, aid) {
    if (!s.turn || s.winner) return;
    // バトルゾーンに、パワーを0以下にしうるカードがなければ調べない
    if (!s.order.some((u) => s.players[u] && s.players[u].battle.some((c) => mayZero(s, c.id) || (c.gears || []).some((g) => mayZero(s, g.id))))) return;
    for (let guard = 0; guard < 20; guard++) {
      let hit = null;
      for (const u of s.order) for (const c of (s.players[u] || { battle: [] }).battle) {
        const info = s.infoOf(c.id);
        if (!hit && info && info.type.includes('クリーチャー') && rules.power(s, c) <= 0) hit = c;
      }
      if (!hit) return;
      const d = find(s, hit.k), nm = s.nameOf(hit.id), owner = s.players[d.p];
      const note = sendToGrave(s, d, true, aid);
      recordEvent(s, aid, { t: 'zeroDestroy', k: hit.k, uid: d.p }); // 画面で「破壊された時」を出す
      s.log.push({ by: d.p, text: `${owner.name}の「${nm}」はパワーが0以下なので破壊${note}`, attack: true });
    }
  }
  /**
   * ライブラリアウト：山札が0枚になったプレイヤーは、その時点で負け（最後の1枚を引いた時も、効果の途中でも）。
   * 表向きにしているだけのカード（公開ゾーン）は山札にあるものとして数える。2人同時に0枚なら引き分け（winner: 'draw'）
   */
  function libraryOut(s) {
    if (s.winner || s.order.length < 2 || !s.turn) return;
    const out = s.order.filter((u) => { const p = s.players[u]; return p && !p.deck.length && !(p.reveal || []).length; });
    if (!out.length) return;
    if (out.length === 2) { s.winner = 'draw'; s.log.push({ text: '2人の山札が同時に0枚になりました → 引き分け' }); return; }
    s.winner = s.order.find((u) => u !== out[0]);
    s.log.push({ text: `${s.players[out[0]].name} の山札が0枚になりました → ${s.players[s.winner].name} の勝ち` });
  }
  /** 2人が再戦を選んだら、同じ部屋で新しい対戦を始める（ログと戦績は残す） */
  function startNewGame(s, a) {
    const w = s.players[s.winner];
    s.results.push({ game: s.game, winner: s.winner === 'draw' ? '引き分け' : w ? w.name : '?', winnerUid: s.winner });
    s.seed = (s.seed ^ strHash(a.id)) >>> 0;
    s.game++;
    Object.assign(s, { order: [], players: {}, turn: 0, active: null, firstPlayer: null, winner: null, pending: null, ssPending: null, brokeThisTurn: {}, attackedThisTurn: [], attackersThisTurn: {}, forced: [], scheduled: [], playerFx: [], asks: [], exReady: null, rematch: [],
      // 前の対戦の最後のターンの記録を持ち越さない（残っているとマナチャージステップが終わった扱いになる）
      mainThisTurn: {}, castThisTurn: {}, castCount: {}, summonThisTurn: {}, drawCount: {}, offers: [], busy: null });
    s.log.push({ at: a.at, text: `── 第${s.game}戦 ──　2人ともデッキを選んで着席してください`, game: s.game, turn: 0, sep: true });
  }
  function applyAction(s, a) {
    const p = s.players[a.by];
    const name = (id) => s.nameOf(id) || '?';
    const log = (text, extra) => s.log.push(Object.assign({ at: a.at, by: a.by, text }, extra));
    const warn = (m) => { log('⚠ ' + m, { warn: true }); return false; };
    if (a.t === 'chat') { log(`${p ? p.name : a.name ? String(a.name).slice(0, 20) + '（観戦）' : '観戦者'}: ${String(a.text).slice(0, 200)}`, { chat: true }); return false; }
    if (a.t === 'rematch') {
      if (!s.winner || !p || s.rematch.includes(a.by)) return false;
      s.rematch.push(a.by);
      log(`${p.name} が再戦を希望しています`);
      if (s.rematch.length >= 2) { startNewGame(s, a); return 'reset'; }
      return false;
    }
    if (s.winner) return false;
    // 使えるデッキのルールの変更（部屋主だけ・対戦が始まる前だけ）。着席していた人は着席を解除する
    if (a.t === 'setMode') {
      if (!s.host || a.by !== s.host) return warn('ルールを変えられるのは部屋主だけです');
      if (s.order.length >= 2) return warn('対戦中はルールを変えられません');
      const m = a.mode === 'owned' ? 'owned' : 'free';
      if (m === s.mode) return false;
      s.mode = m;
      const left = s.order.map((u) => s.players[u].name);
      s.order = []; s.players = {};
      log(`部屋主の ${String(a.name || '').slice(0, 20) || '?'} が、使えるデッキを「${m === 'owned' ? '所持カードのみ' : '自由ルール'}」に変更` + (left.length ? `（${left.join('・')} の着席を解除）` : ''));
      return false;
    }
    // 対戦が始まる前なら、着席を取り消せる（デッキを選び直す）
    if (a.t === 'stand') {
      if (!p || s.order.length >= 2) return false;
      s.order = s.order.filter((u) => u !== a.by); delete s.players[a.by];
      s.order.forEach((u, i) => { s.players[u].seat = i; });
      log(`${p.name} が席を離れた`);
      return false;
    }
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
        shield: deck.slice(0, 5).map((x) => Object.assign(x, { init: true })), hand: deck.slice(5, 10), deck: deck.slice(10), mana: [], battle: [], grave: [], reveal: [], charged: false,
      };
      s.order.push(a.by);
      log(`${s.players[a.by].name} が「${s.players[a.by].deckName}」で着席`);
      if (s.order.length === 2) {
        s.turn = 1; s.active = s.firstPlayer = s.order[s.seed % 2];
        s.log.push({ at: a.at, text: `対戦開始：先攻は ${s.players[s.active].name}（シールド5枚・手札5枚。先攻1ターン目はドローなし）` });
      }
      return false;
    }
    if (!p || s.order.length < 2) return false;
    const opp = s.players[s.order.find((u) => u !== a.by)];
    const owner = (uid) => s.players[uid].name;
    const whose = (uid) => (uid === a.by ? '' : `${owner(uid)}の`);
    switch (a.t) {
      case 'busy': {
        // 相手のターン中に自分の効果を処理している（S・トリガーなど）。その間、ターンの人は盤面を操作できない（記録に残すだけで盤面は変えない）
        if (a.v) { if (s.busy === a.by) return false; s.busy = a.by; } else { if (s.busy !== a.by) return false; s.busy = null; }
        return true;
      }
      case 'playerFx': {
        // プレイヤーにかかる効果。kind：protect（civ の文明を持つクリーチャーに攻撃されない）・noCharge（手札をマナゾーンに置けない）。until のターンまで
        if (!['protect', 'noCharge', 'discount', 'destroyToMana', 'graveToMana', 'anyGraveToMana', 'noSTrigger', 'blockerDies', 'lure', 'blockedBreak', 'sekihi', 'collapse', 'anyPlayer', 'breakDraw', 'attackDraw'].includes(a.kind) || !s.players[a.target]) return false;
        const x = { kind: a.kind, uid: a.target, civ: a.civ ? String(a.civ).slice(0, 4) : null, until: a.until | 0 || s.turn + 1, src: a.src || null, n: Math.max(0, Math.min(9, a.n | 0)), srcK: a.srcK ? String(a.srcK).slice(0, 20) : null };
        if (Array.isArray(a.ks)) x.ks = a.ks.filter((k) => typeof k === 'string').slice(0, 40).map((k) => k.slice(0, 20)); // 効果を受けるクリーチャー（唱えた時にいたもの）
        if (x.kind === 'collapse') { x.by = a.by; (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、${s.players[x.uid].name}のクリーチャーが破壊された時、${s.players[x.uid].name}はマナとシールドを1枚ずつ墓地に置く`); return true; }
        if (x.kind === 'sekihi') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、自分のクリーチャーを召喚した時、山札から同じ名前のクリーチャーを1体出してもよい`); return true; }
        if (x.kind === 'blockedBreak') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、自分の${x.civ ? x.civ + 'の' : ''}クリーチャーが${x.n ? '相手プレイヤーを' : ''}攻撃してブロックされた時、相手のシールドを1枚ブレイクする`); return true; }
        if (x.kind === 'blockerDies') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、自分のクリーチャーをブロックした相手クリーチャーは、バトルに勝っても墓地に置かれる`); return true; }
        if (x.kind === 'lure') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、自分のクリーチャーが攻撃する時、相手のブロッカーを1体選んで、そのクリーチャーにだけブロックさせられる`); return true; }
        if (x.kind === 'anyGraveToMana') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、このカード以外のカードが自分の墓地に置かれる時、かわりにタップしてマナゾーンに置く`); return true; }
        // ダイヤモンド・カッター：このターン、自分のクリーチャーは相手プレイヤーを攻撃できない効果（召喚酔いも）をすべて無視する（唱えた後に出たクリーチャーも）
        if (x.kind === 'anyPlayer') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、${s.players[x.uid].name}のクリーチャーは相手プレイヤーを攻撃できない効果をすべて無視する（召喚酔いも）`); return true; }
        // ミラクル・サーチャー：このターン、自分のクリーチャーがシールドをブレイクするたびに（1枚ごとに）、カードを n 枚引いてもよい（画面が break の出来事で聞く）
        if (x.kind === 'breakDraw') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、自分のクリーチャーがシールドをブレイクするたびに、カードを${x.n}枚引いてもよい`); return true; }
        // インスペクト・シード：このターン、自分のクリーチャーが攻撃する時、カードを1枚引いてもよい（画面が攻撃の時に聞く）
        if (x.kind === 'attackDraw') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、自分のクリーチャーが攻撃する時、カードを1枚引いてもよい`); return true; }
        if (x.kind === 'noSTrigger') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、誰も「S・トリガー」を使えない`); return true; }
        if (x.kind === 'destroyToMana' || x.kind === 'graveToMana') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、自分のクリーチャーが${x.kind === 'destroyToMana' ? '破壊される' : 'バトルゾーンから墓地に置かれる'}時、墓地のかわりにマナゾーンに置く`); return true; }
        if (x.kind === 'discount') { (s.playerFx ||= []).push(x); log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：このターン、次に召喚するクリーチャー1体のコストを${x.n}少なくする`); return true; }
        (s.playerFx ||= []).push(x);
        const who = s.players[x.uid].name;
        log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：次の${p.name}のターンのはじめまで、${who}は${x.kind === 'protect' ? `${x.civ}のクリーチャーに攻撃されない` : '手札をマナゾーンに置けない'}`);
        return true;
      }
      case 'ask': {
        // 相手に選んでもらう（「相手は自分自身のクリーチャーを1体選び、破壊する」など）。相手の画面に選ぶ画面が出る
        // putFromHand：手札からクリーチャーを出す／keepMana：マナを n 枚残して残りを墓地へ／shuffle：山札をシャッフル／reshield：シールドを山札に入れてシャッフルし、同じ枚数をシールドに置き直す
        const KINDS = ['discard', 'destroy', 'toGrave', 'toMana', 'bounce', 'manaToGrave', 'manaToHand', 'shieldToGrave', 'putFromHand', 'keepMana', 'shuffle', 'reshield', 'pickOppShield', 'pickOwnShield', 'drawEach', 'battleOrManaToGrave', 'creatureOrShieldToGrave', 'keepOne', 'keepShields', 'oneOfTwo', 'mayUntap', 'deckTopOrder'];
        // mayUntap：相手のターンの終わりの「このクリーチャーをアンタップしてもよい」を、持ち主に使うか聞く（閃光の求道者ラ・ベイル）。f.srcK がそのクリーチャー
        if (!KINDS.includes(a.kind) || !s.players[a.to] || a.to === a.by) return false;
        const af = a.f || {};
        const x = { id: a.id, by: a.by, to: a.to, kind: a.kind, n: Math.max(1, Math.min(9, a.n | 0 || 1)),
          f: { untapped: !!af.untapped, civNot: af.civNot ? String(af.civNot).slice(0, 4) : null, maxPower: af.maxPower ? af.maxPower | 0 : 0, upTo: !!af.upTo, then: af.then === 'bounceSrc' ? 'bounceSrc' : null, srcK: af.srcK ? String(af.srcK).slice(0, 40) : null },
          src: a.src || null, text: String(a.text || '').slice(0, 120), done: false };
        // drawEach：各プレイヤーが同時に引く（相手は n 枚、頼んだ人は selfN 枚。may なら相手は引くか選べる）
        if (a.kind === 'drawEach') { x.selfN = Math.max(0, Math.min(9, a.selfN | 0)); x.may = !!a.may; x.n = Math.max(0, Math.min(9, a.n | 0)); }
        // keepOne：頼んだ人が残す自分のクリーチャー selfK（バトル・コロシアム）／oneOfTwo：ks の2枚から相手が1枚を手札へ、残りは rest へ（英知と追撃の宝剣）
        if (a.kind === 'keepOne') x.selfK = a.selfK || null;
        if (a.kind === 'keepShields') x.n = Math.max(0, Math.min(99, a.n | 0));
        if (a.kind === 'oneOfTwo') { x.ks = (Array.isArray(a.ks) ? a.ks : []).slice(0, 2); x.rest = a.rest === 'destroy' ? 'destroy' : 'grave'; x.zone = a.zone === 'mana' ? 'mana' : 'battle'; }
        (s.asks ||= []).push(x);
        if (a.kind === 'mayUntap') log(`${s.players[x.to].name} の「${x.src ? name(x.src) : '効果'}」：ターンの終わりに「${x.text}」を使うか ${s.players[x.to].name} が選ぶ`);
        else log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：${s.players[x.to].name}が選ぶ「${x.text}」`);
        return true;
      }
      case 'answerAsk': {
        const x = (s.asks || []).find((y) => y.id === a.sid);
        if (!x || x.done || x.to !== a.by) return false;
        // deckTopOrder：持ち主が、進化クリーチャー（と進化元）を山札の上に置く順番を選んだ（コーライル。総合ルール 401.4）。order[0] が一番上
        // rastle：円舞の使徒ラストル。相手が直接捨てさせる操作を止めていた。yes：ラストルを破壊した（持ち主が先に破壊する）ので捨てない／no：止めていた操作を行う
        if (x.kind === 'rastle') {
          x.done = true;
          if (a.yes) { log(`${p.name}：「円舞の使徒ラストル」を破壊したので、手札を捨てない`); return true; }
          (x.acts || (x.act ? [x.act] : [])).forEach((act, i) => applyAction(s, { ...act, id: i ? `${a.id}:${i}` : a.id, by: x.by, rastleOK: true }));
          return true;
        }
        if (x.kind === 'deckTopOrder') {
          x.done = true;
          const d = x.f && x.f.srcK && find(s, x.f.srcK);
          if (!d || d.zone !== 'battle' || d.parent || d.p !== a.by) return true;
          return applyAction(s, { ...a, t: 'move', k: x.f.srcK, to: 'deck', pos: 'top', order: Array.isArray(a.order) ? a.order : [] }) || true;
        }
        // keepOne：2人が1体ずつ選び、その他のクリーチャーをすべてタップ（バトル・コロシアム）
        if (x.kind === 'keepOne') {
          const keep = [x.selfK, a.pick].filter(Boolean);
          // 不屈のウレックス（相手はこのクリーチャーをタップできない）：唱えた人（x.by）の相手のものはタップしない
          for (const u of s.order) for (const b of s.players[u].battle) if (!keep.includes(b.k) && !(s.infoOf(b.id) || { type: '' }).type.includes('クロスギア') && !(u !== x.by && has(s.infoOf(b.id), /^相手はこのクリーチャーをタップできない/))) b.tapped = true; // 「選ぶ」効果ではないので、選べないクリーチャー（エール・ソニアス）はタップする
          x.done = true; log(`「${x.src ? name(x.src) : '効果'}」：選んだクリーチャー以外をすべてタップ`); return true;
        }
        // keepShields：相手が残すシールドを選び、残りを手札に加える（S・トリガーは使える。憎悪と怒りの獄門）
        if (x.kind === 'keepShields') {
          const sh = s.players[x.to].shield, keep = (Array.isArray(a.keep) ? a.keep : []).filter((k) => sh.some((y) => y.k === k));
          const rest = sh.filter((y) => !keep.includes(y.k)).map((y) => y.k);
          x.done = true;
          log(`${p.name} がシールドを${keep.length}枚残し、${rest.length}枚を手札に加える`);
          if (rest.length) breakShields(s, { by: x.by, def: x.to, k: null, target: 'player', stage: 'break', broken: [], extra: true, resume: s.pending }, rest, a.id);
          return true;
        }
        // mayUntap：持ち主が「使う」（yes）を選んだら、そのクリーチャーをアンタップする
        if (x.kind === 'mayUntap') {
          const f = x.f.srcK && find(s, x.f.srcK);
          x.done = true;
          if (a.yes && f && f.zone === 'battle' && !f.parent && f.p === x.to && f.card.tapped) { f.card.tapped = false; log(`${p.name} の「${name(f.card.id)}」：ターンの終わりにアンタップ`); }
          else log(`${p.name}：「${x.src ? name(x.src) : '効果'}」の効果を使わない`);
          return true;
        }
        // drawEach：2人が同時に引く（ファンキー・ウィザード・アドラス）。山札が0枚になればライブラリアウト（同時なら引き分け）
        if (x.kind === 'drawEach') {
          const draw = (u, n) => { const pl = s.players[u]; let i = 0; for (; i < n && pl.deck.length; i++) pl.hand.push(pl.deck.shift()); (s.drawCount ||= {})[u] = (s.drawCount[u] || 0) + i; return i; };
          const oppN = x.may && !a.yes ? 0 : x.n;
          const got = [draw(x.by, x.selfN), draw(x.to, oppN)];
          x.done = true;
          // 引いた記録（天恵の精霊アステリア：相手が引いた枚数と同じだけ引く）
          [x.by, x.to].forEach((u, i) => { if (got[i]) recordEvent(s, a.id, { t: 'drew', uid: u, n: got[i] }); });
          log(`「${x.src ? name(x.src) : '効果'}」：${s.players[x.by].name} が${got[0]}枚・${s.players[x.to].name} が${got[1]}枚引いた（同時）`);
          return true;
        }
        // pickOwnShield：メロッペ（相手のシールドを選ぶ効果は、そのシールドの持ち主が選ぶ）。頼まれた人が自分のシールドを n 枚（f.upTo なら n 枚まで）選び、頼んだ人の効果で使う（x.picks）
        if (x.kind === 'pickOwnShield' && !a.none) {
          const sh = s.players[x.to].shield, picks = (Array.isArray(a.picks) ? a.picks : []).filter((k, i, arr) => sh.some((y) => y.k === k) && arr.indexOf(k) === i).slice(0, x.n);
          if (!x.f.upTo && picks.length < Math.min(x.n, sh.length)) return warn(`シールドを${Math.min(x.n, sh.length)}つ選んでください`);
          x.picks = picks; log(`${p.name} が自分のシールドを${picks.length}つ選んだ（メロッペ：${x.text}）`);
        }
        // pickOppShield：頼んだ人のシールドを、相手が裏向きのまま1つ選ぶ（ラッキー・ダーツ）
        if (x.kind === 'pickOppShield' && !a.none) {
          const i = s.players[x.by].shield.findIndex((y) => y.k === a.pick);
          if (i < 0) return warn('シールドを1つ選んでください');
          x.pick = a.pick; log(`${p.name} が ${s.players[x.by].name} のシールドを1つ選んだ（${i + 1}枚目）`);
        }
        x.done = true; x.got = Math.max(0, a.n | 0);
        if (a.none) log(`${p.name}：選べるカードがなかった`);
        else if (x.f.upTo && !x.got) log(`${p.name}：「${x.text}」で何も選ばなかった`);
        return true;
      }
      case 'breakShield': {
        // 攻撃以外でシールドをブレイクする（暴発秘宝ベンゾ・SS ゲジラ・神拳の超人など）。攻撃の途中なら、S・トリガーのあとで攻撃に戻る
        const tp = s.players[a.target];
        if (!tp || (s.pending && s.pending.stage === 'trigger')) return false;
        const ks = (Array.isArray(a.ks) ? a.ks : []).filter((k) => tp.shield.some((x) => x.k === k));
        if (!ks.length) return false;
        const src = a.src && find(s, a.src);
        breakShields(s, { by: a.by, def: a.target, k: src ? src.card.k : null, target: 'player', stage: 'break', broken: [], extra: true, resume: s.pending }, ks, a.id);
        return true;
      }
      case 'schedule': {
        // 「このターンの終わりに〜」の予約。kind：untap（ks）・untapOwn（civ）・untapRace（race）・toHand（ks）・destroy（ks）・pickDestroyEntered（race）・lose・note
        const KINDS = ['untap', 'untapOwn', 'untapRace', 'toHand', 'destroy', 'pickDestroyEntered', 'lose', 'note', 'manaEach', 'beastCharge'];
        if (!KINDS.includes(a.kind)) return false;
        const x = { id: a.id, by: a.by, when: 'turnEnd', turn: a.turn | 0 || s.turn, kind: a.kind, ks: Array.isArray(a.ks) ? a.ks.slice(0, 10) : [],
          race: a.race ? String(a.race).slice(0, 40) : null, civ: a.civ ? String(a.civ).slice(0, 4) : null, optional: !!a.optional, src: a.src || null, text: String(a.text || '').slice(0, 200), done: false };
        (s.scheduled ||= []).push(x);
        log(`${p.name}${x.src ? `の「${name(x.src)}」` : ''}：${x.turn === s.turn ? 'このターン' : `ターン${x.turn}`}の終わりに「${x.text}」（予約）`);
        return true;
      }
      case 'doneScheduled': {
        const x = (s.scheduled || []).find((y) => y.id === a.sid);
        if (!x || x.done) return false;
        x.done = true;
        if (a.skip) log(`${p.name}：予約していた${x.src ? `「${name(x.src)}」の` : ''}「${x.text}」を行わなかった`);
        return true;
      }
      case 'lose': {
        // 効果による敗北（ボルバルザークなど）
        const tp = s.players[a.target || a.by];
        if (!tp || s.winner) return false;
        s.pending = null; s.winner = s.order.find((u) => u !== (a.target || a.by));
        log(`${tp.name} は${a.src ? `「${name(a.src)}」の効果で` : '効果で'}ゲームに負けた → ${s.players[s.winner].name} の勝ち`); return true;
      }
      case 'surrender':
        s.pending = null; s.winner = s.order.find((u) => u !== a.by); log(`${p.name} が投了しました → ${s.players[s.winner].name} の勝ち`); return false;
      case 'start': {
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        untapForTurnStart(s, a.by);
        const skipDraw = s.turn === 1 && a.by === s.firstPlayer;
        if (!skipDraw) {
          if (!p.deck.length) { s.winner = s.order.find((u) => u !== a.by); log(`${p.name} の山札が切れました → ${s.players[s.winner].name} の勝ち`); return true; }
          p.hand.push(p.deck.shift());
        }
        log(`${p.name} のターン開始：アンタップ${skipDraw ? '（先攻1ターン目はドローなし）' : '・ドロー'}`); return true;
      }
      case 'extraTurn': {
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        if (!s.exReady || s.exReady.uid !== a.by) return warn('このターンは追加ターンを得ていません');
        if (s.offers.some((o) => o.uid !== a.by && offerIntact(s, o))) return warn('相手が確認に答えるまで、ターンを終えられません');
        // 攻撃の途中（ブロック・S・トリガーの確認・バトルの結果待ち）や、相手に選ばせている途中はターンを終えられない
        if (s.pending) return warn(s.pending.stage === 'trigger' ? '相手がS・トリガーを使うか答えるまで、ターンを終えられません' : '攻撃の処理が終わるまで、ターンを終えられません');
        if (s.asks.some((x) => x.by === a.by && !x.done)) return warn('相手が選び終わるまで、ターンを終えられません');
        // 「可能であれば攻撃する」クリーチャーが攻撃できるうちは、ターンを終えられない（タップ能力を使ってタップするのはよい）
        { const left = mustAttackLeft(s, a.by); if (left.length) return warn(`「${left.map((c) => name(c.id)).join('」「')}」は可能であれば攻撃するので、攻撃するまでターンを終えられません`); }
        s.offers = [];
        const src = s.exReady.name;
        revertTransforms(s);
        p.charged = false; s.turn++; s.exReady = null; s.pending = null; s.brokeThisTurn = {}; s.attackedThisTurn = []; s.attackersThisTurn = {}; s.mainThisTurn = {}; s.castThisTurn = {}; s.castCount = {}; s.brokenCount = {}; s.summonThisTurn = {}; s.scheduled = (s.scheduled || []).filter((x) => !x.done && x.turn >= s.turn);
        untapForTurnStart(s, a.by);
        if (!p.deck.length) { s.winner = s.order.find((u) => u !== a.by); log(`${p.name} がEXターンを開始（${src}）：山札が切れました → ${s.players[s.winner].name} の勝ち`); return true; }
        p.hand.push(p.deck.shift()); s.drawCount = { [a.by]: 1 };
        log(`${p.name} がEXターンを開始（「${src}」）→ ターン${s.turn}（${p.name}）：アンタップ・ドロー`, { ex: true });
        if (EX_TURN_CARDS[src]) log(EX_TURN_CARDS[src], { warn: true });
        return true;
      }
      case 'end': {
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        // 無双竜機ボルバルザーク・聖剣炎獣バーレスク：追加ターンは必ず行う（普通のターン終了で飛ばせない）
        if (s.exReady && s.exReady.uid === a.by) return warn(`「${s.exReady.name}」の追加ターンがあるので、「EXターン開始」でターンを終えてください`);
        // 相手がまだ答えていない「〜してもよい」の確認があれば、ターンを終えずに待つ
        if (s.offers.some((o) => o.uid !== a.by && offerIntact(s, o))) return warn('相手が確認に答えるまで、ターンを終えられません');
        // 攻撃の途中（ブロック・S・トリガーの確認・バトルの結果待ち）や、相手に選ばせている途中はターンを終えられない
        if (s.pending) return warn(s.pending.stage === 'trigger' ? '相手がS・トリガーを使うか答えるまで、ターンを終えられません' : '攻撃の処理が終わるまで、ターンを終えられません');
        if (s.asks.some((x) => x.by === a.by && !x.done)) return warn('相手が選び終わるまで、ターンを終えられません');
        // 「可能であれば攻撃する」クリーチャーが攻撃できるうちは、ターンを終えられない（タップ能力を使ってタップするのはよい）
        { const left = mustAttackLeft(s, a.by); if (left.length) return warn(`「${left.map((c) => name(c.id)).join('」「')}」は可能であれば攻撃するので、攻撃するまでターンを終えられません`); }
        s.offers = []; // 自分が答えていない「かわりに〜してもよい」は、ターンが終わったら使わなかったことにする
        revertTransforms(s); // 変身は「ターンの終わりまで」
        p.charged = false; s.exReady = null; s.pending = null; s.brokeThisTurn = {}; s.attackedThisTurn = []; s.attackersThisTurn = {}; s.mainThisTurn = {}; s.castThisTurn = {}; s.castCount = {}; s.brokenCount = {}; s.summonThisTurn = {}; s.scheduled = (s.scheduled || []).filter((x) => !x.done && x.turn > s.turn);
        s.active = s.order.find((u) => u !== a.by); s.turn++;
        // 相手のターン開始：アンタップしてドロー（先攻1ターン目のドローなしは、ゲーム開始時にそのまま始まるので通らない）
        const np = s.players[s.active];
        untapForTurnStart(s, s.active);
        if (!np.deck.length) {
          s.winner = a.by;
          log(`${p.name} がターン終了 → ターン${s.turn}（${np.name}）：${np.name} の山札が切れました → ${p.name} の勝ち`); return true;
        }
        np.hand.push(np.deck.shift()); s.drawCount = { [s.active]: 1 };
        log(`${p.name} がターン終了 → ターン${s.turn}（${np.name}）：アンタップ・ドロー`); return true;
      }
      case 'force': {
        // 「可能であれば攻撃する」を付ける：k のクリーチャー、または target のプレイヤーのクリーチャーすべて。turn のターンの間
        const turn = a.turn | 0 || s.turn + 1;
        if (a.k) {
          const d = find(s, a.k);
          if (!d || d.zone !== 'battle' || d.parent) return false;
          (s.forced ||= []).push({ k: a.k, turn });
          log(`${p.name}${a.src ? `の「${name(a.src)}」` : ''}：${s.players[d.p].name}の「${name(d.card.id)}」は${turn === s.turn ? 'このターン' : '次のターン'}、可能であれば攻撃する`);
          return true;
        }
        const tp = s.players[a.target];
        if (!tp) return false;
        // 唱えた時にいるクリーチャーだけ（後から出たクリーチャーは強制しない。強制突撃 dmwiki）。出し直したものに効かないよう、出たターン（ent）も覚える
        for (const b of tp.battle) if (rules.isCreature(s.infoOf(b.id))) (s.forced ||= []).push({ k: b.k, ent: b.entered | 0, turn });
        log(`${p.name}${a.src ? `の「${name(a.src)}」` : ''}：${tp.name}のクリーチャーはすべて、${turn === s.turn ? 'このターン' : '次のターン'}可能であれば攻撃する`);
        return true;
      }
      case 'draw': {
        const n = Math.max(1, Math.min(40, a.n | 0 || 1));
        let i = 0;
        for (; i < n && p.deck.length; i++) p.hand.push(p.deck.shift());
        (s.drawCount ||= {})[a.by] = ((s.drawCount || {})[a.by] || 0) + i; // ギガブランド：このターンに引いた枚数
        log(`${p.name} が${i}枚ドロー` + (i < n ? '（山札がありません）' : '')); return i > 0;
      }
      case 'untapAll':
        for (const z of ['mana', 'battle']) for (const c of p[z]) { c.tapped = false; for (const g of c.gears) g.tapped = false; }
        log(`${p.name} が自分のカードをすべてアンタップ`); return true;
      case 'block':
        if (a.k != null) break; // カードを指定するブロックは下で処理
        if (!s.pending || s.pending.stage !== 'block' || s.pending.def !== a.by) return false;
        log(`${p.name} はブロックしない`);
        if (s.pending.target === 'player') unblockedToPlayer(s, s.pending, a.id); else s.pending.stage = 'resolve';
        return true;
      case 'aquaUp': {
        // アクア・マスター：表向きにするシールドを選んだ
        const pd = s.pending;
        if (!pd || pd.stage !== 'aqua' || (pd.aquaDef ? pd.def : pd.by) !== a.by) return false;
        const x = s.players[pd.def].shield.find((y) => y.k === a.k && !y.up) || s.players[pd.def].shield.find((y) => !y.up);
        pd.aqDone = true;
        if (x) aquaFlip(s, pd, x);
        unblockedToPlayer(s, pd, a.id);
        return true;
      }
      case 'bbPick': {
        // ブロックされた時に1枚ブレイクするシールドを選んだ
        const pd = s.pending;
        if (!pd || pd.stage !== 'bbPick' || pd.by !== a.by) return false;
        const sh = s.players[pd.def].shield, x = sh.find((y) => y.k === a.k) || sh[0];
        const resume = { ...pd, stage: pd.bbPrev }; delete resume.bbName; delete resume.bbPrev;
        s.pending = resume;
        if (x) breakShields(s, { by: pd.by, def: pd.def, k: pd.k, target: 'player', stage: 'break', broken: [], extra: true, resume }, [x.k], a.id);
        return true;
      }
      case 'replaceDestroy':
      case 'declineReplace': {
        const i = s.offers.findIndex((o) => o.id === a.offer);
        if (i < 0) return false;
        const o = s.offers[i], pl = s.players[o.uid];
        if (o.uid !== a.by) return false;
        if (a.t === 'declineReplace') { s.offers.splice(i, 1); log(`${pl.name}：「${name(o.snap.id)}」の${o.ask ? '効果' : '置き換え'}を使わない`); return true; }
        const opt = o.opts[a.opt | 0];
        if (!opt || !offerIntact(s, o)) { s.offers.splice(i, 1); return warn(o.ask ? 'その効果はもう使えません' : '置き換えはもう使えません'); }
        if (opt.type === 'toBattle' || opt.type === 'toMana' || opt.type === 'untap') {
          s.offers.splice(i, 1);
          const nm = name(o.snap.id);
          if (opt.type === 'untap') { pl.battle.find((x) => x.k === o.k).tapped = false; log(`「${nm}」をアンタップ`); return true; }
          pl.grave = pl.grave.filter((x) => x.k !== o.k);
          const x = fresh(o.snap);
          if (opt.type === 'toMana') { x.tapped = !!o.snap.tapped || isMulti(s, x.id); pl.mana.push(x); log(`${pl.name}：「神魂の守護者シュノーク・ラー」の効果で「${nm}」をマナゾーンに戻した`); return true; }
          x.entered = s.turn; if (entersTapped(s, x.id, o.uid)) x.tapped = true;
          pl.battle.push(x); recordEvent(s, a.id, { t: 'enter', k: x.k, uid: o.uid });
          log(`${pl.name}：「${nm}」を墓地に置くかわりにバトルゾーンに出した`); return true;
        }
        // コスト：手札のカード（種族の指定があれば合うもの）／クロスしてあるクロスギア
        let costCard = null;
        if (opt.cost === 'hand') {
          costCard = pl.hand.find((x) => x.k === a.cost);
          const ci = costCard && s.infoOf(costCard.id);
          if (!costCard || (opt.race && !(ci && ci.races.some((r) => r.includes(opt.race))))) return warn('コストにするカードを選んでください');
        }
        if (opt.cost === 'gear' && !o.snap.gears.some((g) => g.k === a.cost)) return warn('墓地に置くクロスギアを選んでください');
        const pair = opt.cost === 'manaPair' ? manaPair(s, o.uid, a.pair) : null;
        if (opt.cost === 'manaPair' && !pair) { s.offers.splice(i, 1); return warn('マナゾーンにファイアー・バードとアース・ドラゴンがそろっていません'); }
        if (opt.type === 'saver' || opt.type === 'saverGear') {
          const sv = find(s, opt.by);
          if (!sv || sv.zone !== 'battle' || sv.parent) { s.offers.splice(i, 1); return warn('セイバーのクリーチャーがいません'); }
        }
        if (opt.type === 'saverGear') {
          // クロスギアを元に戻す（クロスしていたクリーチャーがいればそこへ）。かわりにセイバーを破壊
          s.offers.splice(i, 1);
          pl.grave = pl.grave.filter((x) => x.k !== o.k);
          const host = o.gearHost && find(s, o.gearHost);
          if (host && host.zone === 'battle' && !host.parent) host.card.gears.push({ ...o.snap }); else pl.battle.push({ ...o.snap });
          const sv = find(s, opt.by), svName = name(sv.card.id), note = sendToGrave(s, sv, true, a.id);
          log(`${pl.name}：セイバー「${svName}」をかわりに破壊して、「${name(o.snap.id)}」はバトルゾーンに残る${note}`);
          return true;
        }
        s.offers.splice(i, 1);
        const nm = name(o.snap.id);
        if (opt.type === 'toHand') {
          // 手札へ（進化元も手札へ。クロスギアはバトルゾーンに残ったまま）
          const ks = [o.k, ...o.snap.under.map((u) => u.k)];
          const moving = pl.grave.filter((x) => ks.includes(x.k));
          pl.grave = pl.grave.filter((x) => !ks.includes(x.k));
          pl.hand.push(...moving.map(fresh));
        } else restoreSnap(s, o);
        let costNote = '';
        if (costCard) { pl.hand = pl.hand.filter((x) => x.k !== costCard.k); pl.grave.push(fresh(costCard)); costNote = `（手札の「${name(costCard.id)}」を墓地に置いた）`; }
        if (pair) { pl.mana = pl.mana.filter((x) => !pair.includes(x)); pl.grave.push(...pair.map(fresh)); costNote = `（マナの${pair.map((x) => '「' + name(x.id) + '」').join('')}を墓地に置いた）`; }
        if (opt.cost === 'gear') {
          const host = find(s, o.k).card, gi = host.gears.findIndex((g) => g.k === a.cost);
          const [g] = host.gears.splice(gi, 1); pl.grave.push(fresh(g)); costNote = `（クロスギア「${name(g.id)}」を墓地に置いた）`;
        }
        if (opt.type === 'saver') {
          const sv = find(s, opt.by), svName = name(sv.card.id);
          const note = sendToGrave(s, sv, true, a.id);
          log(`${pl.name}：セイバー「${svName}」をかわりに破壊して、「${nm}」はバトルゾーンにとどまる${note}`);
        } else log(`${pl.name}：「${nm}」は${opt.type === 'toHand' ? '墓地に置くかわりに手札に戻った' : '墓地に置かれるかわりにバトルゾーンにとどまる'}${costNote}`);
        return true;
      }
      case 'revealUntilCreature': {
        // 転生プログラム：target の山札の上から、進化ではないクリーチャーが出るまで表向きにする。出たクリーチャーをバトルゾーンへ、ほかは墓地へ
        const tp = s.players[a.target];
        if (!tp) return false;
        const shown = [];
        let got = null;
        while (tp.deck.length) {
          const c = tp.deck.shift(), ci = s.infoOf(c.id);
          if (ci && ci.type.includes('クリーチャー') && !ci.type.includes('進化')) { got = c; break; }
          shown.push(c);
        }
        tp.grave.push(...shown.map(fresh));
        if (got) { const x = fresh(got); x.entered = s.turn; x.tapped = entersTapped(s, got.id, a.target); tp.battle.push(x); }
        log(`${tp.name} が山札の上から表向きにした：${[...shown, ...(got ? [got] : [])].map((c) => '「' + name(c.id) + '」').join('') || 'なし'}` + (got ? `。「${name(got.id)}」をバトルゾーンに出し、残り${shown.length}枚を墓地へ` : '。クリーチャーが出なかった'));
        if (got) recordEvent(s, a.id, { t: 'enter', k: got.k, uid: a.target });
        return true;
      }
      case 'handCycle': {
        // サイクロン・パニック：各プレイヤーは手札を山札に戻してシャッフルし、同じ枚数を引く
        const notes = [];
        for (const u of s.order) {
          const pl = s.players[u], n = pl.hand.length;
          pl.deck = shuffled([...pl.deck, ...pl.hand.splice(0).map(fresh)], (s.seed ^ strHash(a.id + u)) >>> 0);
          pl.hand.push(...pl.deck.splice(0, n));
          notes.push(`${pl.name}：${n}枚`);
        }
        log(`${p.name}：各プレイヤーは手札を山札に戻してシャッフルし、同じ枚数を引いた（${notes.join('・')}）`); return true;
      }
      case 'roulette': {
        // 滅亡ルーレット：数字を選び、各プレイヤーは手札を見せ、そのコストのカードをすべて捨てる（唱えた人から）
        // only：その1人だけ処理する（文の順に、唱えた人 → 相手 と1人ずつ送る）。見せた手札は出来事 reveal に残す（相手の画面に出す）
        const n = a.n | 0, notes = [];
        for (const u of a.only ? [a.only] : [a.by, ...s.order.filter((x) => x !== a.by)]) {
          if (!s.players[u]) continue;
          const pl = s.players[u], out = pl.hand.filter((c) => (s.infoOf(c.id) || {}).cost === n);
          recordEvent(s, a.id, { t: 'reveal', uid: u, ids: pl.hand.map((c) => c.id), out: out.map((c) => c.id), n });
          notes.push(`${pl.name}の手札：${pl.hand.map((c) => '「' + name(c.id) + '」').join('') || 'なし'} → ${out.length}枚捨てる`);
          pl.hand = pl.hand.filter((c) => !out.includes(c)); for (const c of out) handToGrave(s, u, c, a.id);
          if (out.length) recordEvent(s, a.id, { t: 'discard', uid: u, n: out.length });
        }
        log(`${p.name}：数字「${n}」を選んだ。${notes.join('／')}`); return true;
      }
      case 'reshield': {
        // アクア・パトロール：シールドを山札に入れてシャッフルし、山札の上から同じ枚数をシールドに置き直す
        if (!p) return false;
        const m = p.shield.length;
        p.deck = shuffled([...p.deck, ...p.shield.splice(0).map(fresh)], (s.seed ^ strHash(a.id)) >>> 0);
        p.shield.push(...p.deck.splice(0, m).map(fresh));
        log(`${p.name} がシールド${m}枚を山札に入れてシャッフルし、山札の上から${m}枚をシールドに置き直した`); return true;
      }
      case 'setLure': {
        // 攻撃する時に選ぶ「可能であればブロックする」相手のブロッカー（大勇者「猛虎の怒り」・マインド・キャプチャー）
        const pd = s.pending;
        if (!pd || pd.by !== a.by || !['attackFx', 'block'].includes(pd.stage)) return false;
        const d = find(s, a.lure);
        if (!d || d.zone !== 'battle' || d.parent || d.p !== pd.def || !rules.blocker(s, d.card)) return warn('ブロッカーを選んでください');
        pd.lure = d.card.k;
        if (pd.stage === 'block') toBlockStage(s, pd, a.id);
        log(`${p.name}：${s.players[d.p].name}の「${name(d.card.id)}」は可能であればこのクリーチャーの攻撃をブロックし、他のクリーチャーにはブロックされない`, { attack: true });
        return true;
      }
      case 'defPick': {
        // メロッペ・キュロロ：ブレイクされるシールドを守る側が選んだ
        const pd = s.pending;
        if (!pd || pd.stage !== 'defPick' || pd.def !== a.by) return false;
        const dp = s.players[pd.def], ks = [...new Set(Array.isArray(a.ks) ? a.ks : [])].filter((k) => dp.shield.some((x) => x.k === k));
        if (ks.length !== Math.min(pd.defPick.n, dp.shield.length)) return warn(`シールドを${pd.defPick.n}枚選んでください`);
        log(`${dp.name} がブレイクされるシールドを選んだ`, { attack: true });
        const back = { ...pd, stage: pd.defPick.prev, defChosen: true }; delete back.defPick;
        if (!back.stage) delete back.stage;
        breakShields(s, back, ks, a.id);
        return true;
      }
      case 'guard': {
        // シールドがブレイクされる時の「かわりに」。uses：[{ by, shield, cost:[手札のk,k] }]（使わなければ空）
        const pd = s.pending;
        if (!pd || pd.stage !== 'guard' || pd.def !== a.by) return false;
        const dp = s.players[pd.def], opts = guardOptions(s, pd.def), saved = [], notes = [], usedBy = new Set();
        for (const u of Array.isArray(a.uses) ? a.uses.slice(0, 10) : []) {
          const o = opts.find((x) => x.by === u.by && (!u.type || x.type === u.type));
          if (!o || !pd.guard.ks.includes(u.shield) || saved.includes(u.shield)) continue;
          const g = find(s, o.by);
          if (o.type !== 'discard2' && (usedBy.has(o.by) || !g || g.zone !== 'battle')) continue;
          if (o.type === 'discard2') {
            const cs = (Array.isArray(u.cost) ? u.cost : []).map((k) => dp.hand.find((x) => x.k === k)).filter(Boolean);
            if (cs.length !== 2 || cs[0] === cs[1]) continue;
            for (const c of cs) { dp.hand.splice(dp.hand.indexOf(c), 1); handToGrave(s, pd.def, c, a.id); }
            recordEvent(s, a.id, { t: 'discard', uid: pd.def, n: 2 });
            notes.push(`手札の${cs.map((c) => '「' + name(c.id) + '」').join('')}を捨てて`);
          } else {
            const nm = name(g.card.id);
            const note = sendToGrave(s, g, o.type === 'destroySelf', a.id);
            notes.push(`「${nm}」を${o.type === 'destroySelf' ? '破壊して' : '墓地に置いて'}${note}`);
          }
          usedBy.add(o.by); saved.push(u.shield);
        }
        log(saved.length ? `${dp.name}：${notes.join('、')}、シールドを${saved.length}枚守った` : `${dp.name}：シールドを守らない`, { attack: true });
        const rest = pd.guard.ks.filter((k) => !saved.includes(k));
        const back = { ...pd, stage: pd.guard.prev, guarded: true }; delete back.guard;
        if (!back.stage) delete back.stage;
        breakShields(s, back, rest, a.id);
        return true;
      }
      case 'defDone': {
        // 守る側の「攻撃された時」の処理（エコロバルーン・ビートル・予言者ポラリスなど）が終わった。攻撃側はこれを待ってからバトルを確定する
        const pd = s.pending;
        if (!pd || !pd.defHold || pd.def !== a.by) return false;
        delete pd.defHold;
        return true;
      }
      case 'attackGo': {
        const pd = s.pending;
        if (!pd || pd.stage !== 'attackFx' || pd.by !== a.by) return false;
        if (pd.target === 'player' && Array.isArray(a.breaks)) pd.breaks = a.breaks.slice(0, 10);
        toBlockStage(s, pd, a.id);
        return true;
      }
      case 'cancelAttack':
        if (!s.pending || (s.pending.by !== a.by && s.pending.def !== a.by)) return false;
        s.pending = null; log(`${p.name} が攻撃の処理を中断（以降は手動で処理）`); return true;
      case 'resolve': {
        const pd = s.pending;
        if (!pd || pd.stage !== 'resolve' || pd.by !== a.by) return false;
        if (pd.defHold) return warn('相手の「攻撃された時」の処理が終わるのを待っています');
        const dp = s.players[pd.def];
        const destroyed = [];
        // 剛勇傀儡ガシガシ：バトルに負ける時、墓地に置くかわりに、バトルしている2体を持ち主のマナゾーンへ
        const fighters = [pd.k, pd.blocker || (pd.target !== 'player' ? pd.target : null)].filter(Boolean);
        const dl = Array.isArray(a.destroy) ? a.destroy : [];
        // ブロックしたクリーチャーが、バトルの前に（効果などで）バトルゾーンを離れていたか。破壊する前に確かめる
        const blockerGone = !!pd.blocker && !((find(s, pd.blocker) || {}).zone === 'battle');
        const lostKs = [];
        // 「バトルに負ける時」：パワーが相手以下の時だけ（パワーで勝っていてスレイヤーで破壊される時は負けではない。dmwiki「スレイヤー」）
        const pw = (k) => { const f = find(s, k), o = fighters.find((x) => x !== k), of = o && find(s, o); return f ? rules.power(s, f.card, k === pd.k, of && of.card) : 0; };
        const loses = (k) => { const o = fighters.find((x) => x !== k); return !o || !find(s, o) || pw(k) <= pw(o); };
        // バトルに勝った（パワーが相手より大きく、相手が破壊される）。スレイヤーで自分も破壊されても勝った扱い（雷炎賢者エイジス。dmwiki「スレイヤー」）。画面が「バトルに勝った時」に使う
        if (fighters.length === 2 && !(pd.blocker && !((find(s, pd.blocker) || {}).zone === 'battle'))) for (const w of fighters) {
          const l = fighters.find((x) => x !== w), wf = find(s, w), lf = find(s, l);
          if (wf && lf && dl.includes(l) && pw(w) > pw(l)) recordEvent(s, a.id, { t: 'battleWin', k: w, id: wf.card.id, uid: wf.p, gears: (wf.card.gears || []).map((g) => [g.k, g.id]), lost: l, lostId: lf.card.id, role: w === pd.k ? 'attacker' : pd.blocker ? 'blocker' : 'target' });
        }
        const gk = fighters.find((k) => dl.includes(k) && loses(k) && (() => { const f = find(s, k); return f && f.zone === 'battle' && has(s.infoOf(f.card.id), /^このクリーチャーがバトルに負ける時、このクリーチャーを墓地に置くかわりに、そのバトルをしているクリーチャーを2体とも持ち主のマナゾーンに置く/); })());
        if (gk) {
          const by = name(find(s, gk).card.id), moved = [];
          for (const k of fighters) { const d = find(s, k); if (d && d.zone === 'battle' && !d.parent) { moved.push(`${s.players[d.p].name}の「${name(d.card.id)}」`); sendToGrave(s, d, false, a.id, { to: 'mana', shuffle: false, by }); } }
          log(`バトルの結果：「${by}」の効果で、${moved.join('と')}を墓地に置くかわりに持ち主のマナゾーンへ`);
        }
        for (const k of dl) {
          if (gk && fighters.includes(k)) continue;
          const d = find(s, k);
          if (!d || d.zone !== 'battle' || d.parent) continue;
          const owner = s.players[d.p], nm = name(d.card.id);
          const note = sendToGrave(s, d, true, a.id);
          destroyed.push(`${owner.name}の「${nm}」${note}`);
          lostKs.push(k);
        }
        // ブラック・スレイヤー：このターン、自分のクリーチャーをブロックした相手クリーチャーは、バトルに勝っても墓地へ
        if (pd.blocker && (s.playerFx || []).some((x) => x.uid === pd.by && x.until >= s.turn && x.kind === 'blockerDies')) {
          const bd = find(s, pd.blocker);
          if (bd && bd.zone === 'battle' && !bd.parent) { const nm = name(bd.card.id); const note = sendToGrave(s, bd, false, a.id); destroyed.push(`${dp.name}の「${nm}」（ブラック・スレイヤーの効果で墓地へ）${note}`); }
        }
        // バトルの結果のログ：両方破壊は「相打ち」、片方だけはその破壊、どちらも破壊されなければ「どちらも破壊されない」
        // （チーキ・クーレのようにバトルを行わず、どちらも破壊されないものも「どちらも破壊されない」）
        const fought = (pd.target !== 'player' || !!pd.blocker) && !blockerGone;
        const mutual = fought && fighters.length === 2 && fighters.every((k) => lostKs.includes(k));
        if (destroyed.length) log(mutual ? `バトルの結果：相打ち（${destroyed.join('、')}を破壊）` : `バトルの結果：${destroyed.join('、')}を破壊`);
        else if (blockerGone) log('（ブロックしたクリーチャーがバトルゾーンにいないので、バトルは行われない）');
        else if (fought && !gk) log('バトルの結果：どちらも破壊されない');
        // 無限掌：「このターン、そのクリーチャーがバトルに勝った時、アンタップする」（勝った＝相手だけが破壊された）
        if (fought && fighters.length === 2) for (const w of fighters) {
          const l = fighters.find((x) => x !== w), wf = find(s, w);
          if (lostKs.includes(w) || !lostKs.includes(l) || !wf || wf.zone !== 'battle' || wf.parent || !wf.card.tapped) continue;
          const wu = (tmpOf(s, wf.card) || {}).winUntap;
          if (wu) { wf.card.tapped = false; log(`「${wu}」の効果で、バトルに勝った「${name(wf.card.id)}」をアンタップ`); }
        }
        if (pd.untapAfter) { const u = find(s, pd.untapAfter); if (u && u.zone === 'battle' && u.card.tapped) { u.card.tapped = false; log(`「粛清者アイザク」の効果で「${name(u.card.id)}」をアンタップ`); } }
        // バトルの後の効果
        if (pd.target !== 'player' || pd.blocker) {
          const bl = pd.blocker && find(s, pd.blocker);
          if (bl && bl.zone === 'battle' && bl.card.tapped && has(s.infoOf(bl.card.id), /^このクリーチャーがブロックした(?:時|とき)、バトルの後(?:で|、)(?:このクリーチャーを)?アンタップする|^このクリーチャーをブロックのためにタップしたときは、バトルのあとでアンタップする/)) {
            bl.card.tapped = false; log(`「${name(bl.card.id)}」はブロックしたので、バトルの後にアンタップ`);
          }
          const tg = pd.target !== 'player' && find(s, pd.target), at = find(s, pd.k);
          if (tg && at && at.zone === 'battle' && !at.parent && has(s.infoOf(tg.card.id), /^このクリーチャーが攻撃された時、バトルの後、攻撃クリーチャーを持ち主の手札に戻す/)) {
            const owner = s.players[at.p];
            at.list.splice(at.idx, 1);
            owner.hand.push(fresh(at.card), ...at.card.under.map(fresh));
            for (const g of at.card.gears) owner.battle.push(fresh(g));
            log(`「${name(tg.card.id)}」の効果で、攻撃した「${name(at.card.id)}」を${owner.name}の手札に戻した`);
          }
        }
        if (a.direct) {
          s.pending = null; s.winner = a.by;
          log(`${p.name} のダイレクトアタック！ → ${p.name} の勝ち`, { attack: true }); return true;
        }
        breakShields(s, pd, Array.isArray(a.breaks) ? a.breaks : [], a.id);
        return true;
      }
      case 'look': {
        const tp = a.target && s.players[a.target] ? s.players[a.target] : p;
        log(`${p.name} が${tp === p ? '' : tp.name + 'の'}山札${a.n ? `の上から${a.n}枚` : ''}を見ています`); return false;
      }
      case 'shuffle': {
        const tp = a.target && s.players[a.target] ? s.players[a.target] : p;
        tp.deck = shuffled(tp.deck, (s.seed ^ strHash(a.id)) >>> 0);
        log(`${p.name} が${tp === p ? '' : tp.name + 'の'}山札をシャッフル`); return true;
      }
      case 'revealTop': {
        const n = Math.max(1, Math.min(10, a.n | 0 || 1));
        const moved = p.deck.splice(0, n);
        if (!moved.length) return warn(`${p.name} の山札がありません`);
        p.reveal.push(...moved.map(fresh));
        log(`${p.name} が山札の上から${moved.length}枚を表向きにした：${moved.map((c) => '「' + name(c.id) + '」').join('')}`); return true;
      }
      case 'revealUntil': {
        // 偶発と弾幕の要塞：自分の山札の上から、クリーチャーが出るまで表向きにする（出たクリーチャーも公開ゾーンへ）
        const shown = [];
        while (p.deck.length) {
          const c = p.deck.shift(); shown.push(c);
          const ci = s.infoOf(c.id);
          if (ci && ci.type.includes('クリーチャー')) break;
        }
        if (!shown.length) return warn(`${p.name} の山札がありません`);
        p.reveal.push(...shown.map(fresh));
        log(`${p.name} がクリーチャーが出るまで山札の上から表向きにした：${shown.map((c) => '「' + name(c.id) + '」').join('')}`); return true;
      }
      case 'arrange': {
        const ks = Array.isArray(a.ks) ? a.ks : [];
        const picked = ks.map((k) => p.deck.find((c) => c.k === k)).filter(Boolean);
        if (!picked.length) return false;
        p.deck = p.deck.filter((c) => !picked.includes(c));
        if (a.pos === 'bottom') p.deck.push(...picked); else p.deck.unshift(...picked);
        log(`${p.name} が山札の${picked.length}枚を好きな順で山札の${a.pos === 'bottom' ? '下' : '上'}に置いた`); return true;
      }
      case 'moveAll': {
        const from = a.from === 'hand' ? 'hand' : 'reveal', to = a.to;
        if (!ZONES.includes(to) || to === from || !p[from].length) return false;
        const moved = p[from].splice(0);
        if (from === 'hand' && to === 'grave') recordEvent(s, a.id, { t: 'discard', uid: a.by, n: moved.length });
        for (const c of moved) { if (from === 'hand' && to === 'grave') { handToGrave(s, a.by, c, a.id); continue; } const x = fresh(c);
          if (to === 'grave' && anyGraveToMana(s, a.by, c.k)) { x.tapped = true; p.mana.push(x); log(`（生命と霊力の変換：${name(c.id)}を墓地に置くかわりにタップしてマナゾーンへ）`); continue; } /* 表向きのカードなどをまとめて墓地へ */ if (to === 'deck') { if (a.pos === 'bottom') p.deck.push(x); else p.deck.unshift(x); } else { if (to === 'mana') x.tapped = isMulti(s, x.id); p[to].push(x); } }
        const shown = PUBLIC[from] || PUBLIC[to];
        log(`${p.name} が${ZONE_NAME[from]}のカード${moved.length}枚をすべて${to === 'deck' ? (a.pos === 'bottom' ? '山札の下' : '山札の上') : ZONE_NAME[to]}へ` + (shown ? `：${moved.map((c) => '「' + name(c.id) + '」').join('')}` : '')); return true;
      }
      case 'swapManaHand': {
        // 魔天降臨：各プレイヤーはマナゾーンのカードと手札をまるごと入れ替え、その後マナゾーンのカードをすべてタップする
        for (const u of s.order) {
          const pl = s.players[u], m = pl.mana.map(fresh), hd = pl.hand.map(fresh);
          pl.hand = m; pl.mana = hd.map((x) => Object.assign(x, { tapped: true }));
        }
        log(`${p.name}：各プレイヤーはマナゾーンと手札を入れ替え、マナゾーンのカードをすべてタップした`); return true;
      }
      case 'discardWhere': {
        // 根絶のデクロワゾー：相手は手札からパワー maxPower 以下のクリーチャーをすべて捨てる
        const tp = s.players[a.target];
        if (!tp) return false;
        const mp = a.maxPower | 0;
        // パワーは印刷の数（「6000+」のような + つきも数で比べる）
        const got = tp.hand.filter((c) => { const i = s.infoOf(c.id); return i && i.type.includes('クリーチャー') && (parseInt(i.power, 10) || 0) <= mp; });
        if (got.length && rastleHold(s, a, a.target)) return true; // 捨てるカードがなければ聞かない
        tp.hand = tp.hand.filter((c) => !got.includes(c));
        for (const c of got) handToGrave(s, a.target, c, a.id);
        if (got.length) recordEvent(s, a.id, { t: 'discard', uid: a.target, n: got.length });
        log(`${tp.name} が手札からパワー${mp}以下のクリーチャーをすべて捨てた：${got.length ? got.map((c) => '「' + name(c.id) + '」').join('') : 'なし'}`); return true;
      }
      case 'randomDiscard': {
        const tp = s.players[a.target];
        if (!tp) return false;
        if (tp.hand.length && rastleHold(s, a, a.target)) return true;
        const n = Math.max(1, Math.min(10, a.n | 0 || 1));
        const r = mulberry32((s.seed ^ strHash(a.id)) >>> 0), got = [];
        for (let i = 0; i < n && tp.hand.length; i++) got.push(tp.hand.splice(Math.floor(r() * tp.hand.length), 1)[0]);
        if (!got.length) return warn(`${tp.name} の手札がありません`);
        for (const c of got) handToGrave(s, a.target, c, a.id); recordEvent(s, a.id, { t: 'discard', uid: a.target, n: got.length });
        log(`${p.name} が${tp === p ? '自分' : tp.name}の手札を見ないで${got.length}枚選び、捨てさせた：${got.map((c) => '「' + name(c.id) + '」').join('')}`); return true;
      }
      case 'discardAll': {
        const tp = s.players[a.target] || p;
        if (!tp.hand.length) return false;
        if (s.players[a.target] && rastleHold(s, a, a.target)) return true;
        const got = tp.hand.splice(0);
        const tu = s.players[a.target] ? a.target : a.by;
        for (const c of got) handToGrave(s, tu, c, a.id); recordEvent(s, a.id, { t: 'discard', uid: tu, n: got.length });
        log(`${p.name} が${tp === p ? '自分の' : tp.name + 'の'}手札をすべて捨て${tp === p ? 'た' : 'させた'}（${got.length}枚）：${got.map((c) => '「' + name(c.id) + '」').join('')}`); return true;
      }
      case 'handToDeck': {
        if (!p.hand.length) return false;
        const n = p.hand.length;
        p.deck = shuffled([...p.deck, ...p.hand.splice(0).map(fresh)], (s.seed ^ strHash(a.id)) >>> 0);
        log(`${p.name} が手札${n}枚をすべて山札に戻してシャッフル`); return true;
      }
      case 'revealHand':
        log(`${p.name} が手札をすべて見せた：${p.hand.map((c) => '「' + name(c.id) + '」').join('') || 'なし'}`); return false;
      case 'peekHand': {
        const tp = s.players[a.target];
        if (!tp) return false;
        log(`${p.name} が${tp.name}の手札を見ています`); return false;
      }
      case 'declareReveal': {
        // 永刻のクイーン・メイデン：カード名を宣言し、山札の1枚目を表向きにする。宣言したカードなら手札へ、それ以外はマナゾーンへ
        const nm = String(a.name || '').slice(0, 40);
        if (!nm) return false;
        const top = p.deck[0];
        log(`${p.name}は${nm}を宣言しました`);
        if (!top) { log(`${p.name} の山札がありません`); return true; }
        p.deck.shift();
        const hit = name(top.id) === nm, x = fresh(top);
        log(`${p.name}が山札の1枚目を表向きにしました：${name(top.id)}`);
        if (hit) { p.hand.push(x); log(`宣言したカードでしたので、${name(top.id)}を手札に加えました`); }
        else { x.tapped = isMulti(s, top.id) || manaEntersTapped(s, a.by); p.mana.push(x); log(`宣言したカードではなかったので、${name(top.id)}をマナゾーンに置きました`); }
        s.lastDeclare = { by: a.by, name: nm, k: x.k, id: x.id, hit };
        return true;
      }
      case 'deckTop': {
        const to = a.to, n = Math.max(1, Math.min(40, a.n | 0 || 1));
        if (!ZONES.includes(to) || to === 'deck') return false;
        const moved = p.deck.splice(0, n);
        if (!moved.length) return warn(`${p.name} の山札がありません`);
        let conv = 0;
        for (const c of moved) {
          const x = fresh(c);
          // 生命と霊力の変換：墓地に置くかわりにタップしてマナゾーンへ
          if (to === 'grave' && anyGraveToMana(s, a.by, c.k)) { x.tapped = true; p.mana.push(x); conv++; continue; }
          x.tapped = !!a.tapped || (to === 'mana' && (isMulti(s, c.id) || manaEntersTapped(s, a.by))) || (to === 'battle' && entersTapped(s, c.id, a.by)); if (to === 'battle') x.entered = s.turn; p[to].push(x);
        }
        if (conv) log(`（生命と霊力の変換：${conv}枚を墓地に置くかわりにタップしてマナゾーンへ）`);
        log(`${p.name} が山札の上から${moved.length}枚を${ZONE_NAME[to]}へ` + (PUBLIC[to] ? `（${moved.map((c) => '「' + name(c.id) + '」').join('')}）` : '')); return true;
      }
    }
    // ここから下はカードを1枚指定する操作
    const f = find(s, a.k);
    if (!f) return warn('そのカードが見つかりません');
    const c = f.card, cn = `「${name(c.id)}」`;
    // 相手の手札・山札は、墓地に置かせる（discard）以外は操作できない
    // ただし効果で相手の手札を動かすとき（fx：パクリオのシールド化、ギガンデュラのマナゾーンへ）は動かせる
    if (f.p !== a.by && (f.zone === 'hand' || f.zone === 'deck') && a.t !== 'discard' && !(a.t === 'move' && a.fx && f.zone === 'hand')) return warn('相手の手札・山札は操作できません');
    switch (a.t) {
      case 'silentSkill': {
        const sp = s.ssPending;
        if (!sp || sp.uid !== a.by || !sp.ks.includes(c.k)) return false;
        sp.ks = sp.ks.filter((k) => k !== c.k);
        if (!sp.ks.length) s.ssPending = null;
        if (a.use) { log(`${p.name} が${cn}のサイレントスキルを使う（アンタップしない）`, { ex: true }); recordEvent(s, a.id, { t: 'silentSkill', by: a.by, k: c.k }); }
        else { c.tapped = false; log(`${p.name} が${cn}をアンタップ`); }
        return true;
      }
      case 'trigger': {
        const pd = s.pending;
        if (!pd || pd.stage !== 'trigger' || pd.def !== a.by || !pd.broken.includes(c.k) || f.zone !== 'hand') return false;
        // 進化クリーチャー（シータ・トゥレイト）は、進化元を選んで重ねる（いなければ使えない）
        const evoT = a.use && rules.isCreature(s.infoOf(c.id)) && s.infoOf(c.id).type.includes('進化') ? find(s, a.onto) : null;
        if (a.use && rules.isCreature(s.infoOf(c.id)) && s.infoOf(c.id).type.includes('進化')
          && !(evoT && evoT.zone === 'battle' && !evoT.parent && evoT.p === a.by && evoOk(s, c.id, evoT.card, a.by))) return warn('進化元のクリーチャーを選んでください');
        if (a.use && sTriggerLocked(s, s.infoOf(c.id), a.by)) return warn(sTriggerLocked(s, s.infoOf(c.id), a.by));
        pd.broken = pd.broken.filter((k) => k !== c.k);
        if (a.use) {
          const info = s.infoOf(c.id);
          f.list.splice(f.idx, 1);
          const x = fresh(c);
          const atkF = pd.k ? find(s, pd.k) : null;
          const ev = { cid: c.id, kind: 'S・トリガー', trig: atkF ? `「${name(atkF.card.id)}」のブレイク` : 'シールドのブレイク' };
          // ポコルル：シールドをブレイクしたこのクリーチャーは、相手がS・トリガーを使ったらアンタップしてもよい → 攻撃した側に聞く
          if (atkF && atkF.zone === 'battle' && atkF.card.tapped && has(s.infoOf(atkF.card.id), /^このクリーチャーがシールドをブレイクし、相手が「S・トリガー」を使った場合、このクリーチャーをアンタップしてもよい/)) {
            if (!s.offers.some((o) => o.k === atkF.card.k && o.opts[0].type === 'untap')) offerMay(s, pd.by, a.id, atkF.card, { type: 'untap', label: 'アンタップする' }, `相手がS・トリガーを使いました。「${name(atkF.card.id)}」をアンタップしますか？`);
          }
          if (rules.isCreature(info) && !evoT) (s.summonThisTurn ||= {})[a.by] = true; else if (info && info.type === '呪文') { (s.castThisTurn ||= {})[a.by] = true; (s.castCount ||= {})[a.by] = ((s.castCount || {})[a.by] || 0) + 1; }
          if (evoT) { const tn = name(evoT.card.id); putEvolution(s, a.by, x, evoT, a.id); log(`${p.name} が S・トリガーで${cn}を「${tn}」から進化`, { attack: true, ev }); }
          else if (rules.isCreature(info)) { x.entered = s.turn; if (entersTapped(s, x.id, a.by)) x.tapped = true; p.battle.push(x); log(`${p.name} が S・トリガーで${cn}を召喚${x.tapped ? '（タップして出た）' : ''}`, { attack: true, ev }); }
          else if (info && info.type === 'クロスギア') { p.battle.push(x); log(`${p.name} が S・トリガーで${cn}をジェネレート`, { attack: true, ev }); }
          else if (p.battle.some((b) => has(s.infoOf(b.id), /^このクリーチャーがバトルゾーンにある間、S・トリガーを使って自分の呪文を唱えたとき、その呪文を墓地に置くかわりに自分の手札に戻す/))) { p.hand.push(x); log(`${p.name} が S・トリガーで呪文${cn}を唱えた（「超神龍バイラス・ゲイル」の効果で墓地に置くかわりに手札へ）`, { attack: true, ev }); }
          else { p.grave.push(x); log(`${p.name} が S・トリガーで呪文${cn}を唱えた`, { attack: true, ev }); }
        } else log(`${p.name} は${cn}のS・トリガーを使わない`);
        if (!pd.broken.length) s.pending = pd.resume || null;
        return true;
      }
      case 'discard': {
        if (f.zone !== 'hand' && f.zone !== 'deck') return false;
        if (f.zone === 'hand' && rastleHold(s, a, f.p)) return true; // 相手の手札を見て捨てさせる（解体人形ジェニーなど）・手動の「捨てさせる」
        f.list.splice(f.idx, 1);
        if (f.zone === 'hand') { handToGrave(s, f.p, c, a.id); recordEvent(s, a.id, { t: 'discard', uid: f.p, n: 1 }); }
        else if (anyGraveToMana(s, f.p, c.k)) { const x = fresh(c); x.tapped = true; s.players[f.p].mana.push(x); } else s.players[f.p].grave.push(fresh(c));
        const self = f.p === a.by;
        log(f.zone === 'hand' ? `${p.name} が${whose(f.p)}手札の${cn}を${self ? '捨てた' : '捨てさせた'}` : `${p.name} が${whose(f.p)}山札の${cn}を墓地に${self ? '置いた' : '置かせた'}`); return true;
      }
      case 'peekShield':
        if (f.zone !== 'shield') return false;
        log(`${p.name} が${whose(f.p)}シールドを1枚見て元に戻した`); return false;
      case 'charge': {
        if (f.zone !== 'hand') return false;
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        if (p.charged) return warn(`${p.name} はこのターンすでにマナチャージしています`);
        if (stepOf(s, a.by) !== 'charge') return warn('手札からのマナチャージは、マナチャージステップだけです（召喚・呪文・攻撃の後はできません）');
        if (playerFxOf(s, a.by, 'noCharge').length) return warn(`${p.name} は効果で手札をマナゾーンに置けません`);
        f.list.splice(f.idx, 1);
        const x = fresh(c); x.tapped = isMulti(s, c.id) || manaEntersTapped(s, a.by); p.mana.push(x); p.charged = true;
        log(`${p.name} が${cn}をマナチャージ${x.tapped ? (isMulti(s, c.id) ? '（多色なのでタップして）' : '（タップして）') : ''}`); return true;
      }
      case 'tap': {
        if (!(f.zone === 'mana' || f.zone === 'battle')) return false;
        if (a.as === 'tt') {
          // TT能力を使えるのはクリーチャーだけ（クロスギアのTT能力は、クロスしたクリーチャーをタップして使う）
          if (f.zone !== 'battle' || (s.infoOf(c.id) || {}).type === 'クロスギア') return warn('TT能力はクリーチャーをタップして使います（クロスギア自身はTT能力を使えません）');
          const why = playLock(s, s.infoOf(c.id), a.by, 'tt'); if (why) return warn(why);
          // TT能力は攻撃の代わりなので、攻撃できないクリーチャーは使えない（与えられたTTも、一時効果で攻撃できない時も。公式Q&A 31896）
          if (rules.cantAttack(s, c) && !rules.anyPlayer(s, c)) return warn('攻撃できないクリーチャーはTT能力を使えません');
        }
        c.tapped = !!a.v;
        log(a.as === 'tt' ? `${p.name} が${cn}をタップしてTT能力を使った` : `${p.name} が${whose(f.p)}${cn}を${a.v ? 'タップ' : 'アンタップ'}`, a.as === 'tt' ? { attack: true, ev: { cid: c.id, kind: 'TT', trig: 'タップして使った' } } : undefined); return true;
      }
      case 'reveal':
        if (f.zone !== 'hand') return false;
        log(`${p.name} が手札の${cn}を見せた`); return true;
      case 'attack': {
        if (f.zone !== 'battle' || f.parent || f.p !== a.by) return false;
        if (s.active !== a.by) return warn(`${p.name} のターンではありません`);
        let t = null;
        if (a.target !== 'player') {
          t = find(s, a.target);
          if (!t || t.zone !== 'battle' || t.parent) return warn('攻撃先のクリーチャーが見つかりません');
        }
        const prot = !t && rules.protectedFrom(s, c, s.order.find((u) => u !== a.by));
        if (prot) return warn(prot);
        // 攻撃誘導（アバス・ノナリス・不落の超人・戦いの化身）：攻撃するなら、指定されたクリーチャーのどれかを攻撃する（攻撃しないのは自由）
        { const forced = forcedTargets(s, c); if (forced.length && !(t && forced.includes(t.card.k))) return warn(`${cn}が攻撃するなら、${forced.map((k) => `「${name(find(s, k).card.id)}」`).join('か')}を攻撃しなければなりません`); }
        c.tapped = true;
        // タップしたことでパワーが0以下になった（古の羅漢バグレンなど）：攻撃する前に破壊される
        if (rules.power(s, c) <= 0) {
          const note = sendToGrave(s, f, true, a.id);
          recordEvent(s, a.id, { t: 'zeroDestroy', k: c.k, uid: a.by });
          log(`${p.name} の${cn}はタップされてパワーが0以下になったので、攻撃する前に破壊${note}`, { attack: true });
          return true;
        }
        if (t) (s.attackedThisTurn ||= []).push(t.card.k);
        (s.attackersThisTurn ||= {})[a.by] = ((s.attackersThisTurn || {})[a.by] || 0) + 1;
        { const ac = (s.atkCount ||= {}), o = ac[c.k]; ac[c.k] = { t: s.turn, n: o && o.t === s.turn ? o.n + 1 : 1 }; } // クリーチャーごとの、このターンの攻撃の回数（メタルカオス・ドラゴン）
        const oppUid = s.order.find((u) => u !== a.by);
        const breaks = !t && Array.isArray(a.breaks) ? a.breaks.slice(0, 10) : null;
        s.pending = { by: a.by, def: oppUid, k: c.k, target: a.target, stage: 'attackFx', blocker: null, broken: [], breaks, aid: a.id }; // aid：攻撃の操作ごとの目印（defDone の通知に使う）
        log(t ? `${p.name} の${cn}が ${owner(t.p)} の「${name(t.card.id)}」を攻撃`
          : `${p.name} の${cn}が ${opp.name} を攻撃` + (breaks && breaks.length ? `（シールド${breaks.length}枚を狙う）` : !opp.shield.length ? '（シールドなし）' : ''), { attack: true });
        // 攻撃する時の効果がある：攻撃側が処理し終える（attackGo）まで、ブロックの前で待つ
        if (a.hold) { log('（攻撃する時の効果を処理してから、ブロックに進みます）'); return true; }
        toBlockStage(s, s.pending, a.id);
        return true;
      }
      case 'block': {
        const pd = s.pending;
        if (!pd || pd.stage !== 'block' || pd.def !== a.by) return false;
        if (a.k == null) { pd.stage = 'resolve'; log(`${p.name} はブロックしない`); akashicCheck(s, pd, a.id); if (pd.target === 'player') { pd.unblockedNoted = true; noteUnblocked(s, pd, a.id); } aquaStep(s, pd); return true; }
        if (f.p !== a.by || f.zone !== 'battle' || f.parent || c.tapped) return warn('そのクリーチャーではブロックできません');
        blockWith(s, pd, f, a.id, a, false);
        return true;
      }
      case 'evolve': {
        if (f.zone !== 'hand' || f.p !== a.by) return false;
        const t = find(s, a.onto);
        if (!t || t.zone !== 'battle' || t.parent || t.p !== a.by) return warn('進化元のクリーチャーが見つかりません');
        const t2 = isEvoV(s, c.id) ? find(s, a.onto2) : null;
        if (isEvoV(s, c.id) && (!t2 || t2.zone !== 'battle' || t2.parent || t2.p !== a.by || t2.card.k === t.card.k)) return warn('進化Vは進化元を2体選んでください');
        if (!evoOk(s, c.id, t.card, a.by, t2 && t2.card)) return warn(t2 ? `「${name(t.card.id)}」と「${name(t2.card.id)}」からは進化できません（進化元の種族が違います）` : `「${name(t.card.id)}」からは進化できません（進化元の種族が違います）`);
        { const why = mainPlay(s, a); if (why) return warn(why); }
        const paid = [];
        if (Array.isArray(a.pay)) for (const mk of a.pay) { const m = p.mana.find((y) => y.k === mk && !y.tapped); if (m) { m.tapped = true; paid.push(m); } }
        f.list.splice(f.idx, 1);
        const tn = name(t.card.id) + (t2 ? `」と「${name(t2.card.id)}` : '');
        putEvolution(s, a.by, fresh(c), t, a.id, t2);
        log(`${p.name} が${cn}を「${tn}」から進化${paid.length ? `（マナ${paid.length}枚をタップ）` : ''}`, { ev: { cid: c.id, kind: '進化', trig: `「${tn}」から進化` } }); return true;
      }
      case 'peelTop': {
        // 進化クリーチャーの一番上のカードだけを墓地（to：grave／mana）へ。下のカードはクリーチャーとして残る（シェル・ポーチなど）
        if (f.zone !== 'battle' || f.parent || !c.under.length) return warn('進化クリーチャーを選んでください');
        const to = a.to === 'mana' ? 'mana' : 'grave', owner = s.players[f.p];
        const [nx, ...rest] = c.under;
        const keep = { ...fresh(nx), tapped: c.tapped, entered: c.entered, under: rest.map(fresh), gears: c.gears };
        f.list.splice(f.idx, 1, keep);
        const top = fresh(c); if (to === 'mana') top.tapped = isMulti(s, top.id);
        owner[to].push(top);
        recordEvent(s, a.id, leaveEv(s, c, f.p));
        log(`${p.name} が${whose(f.p)}「${cn}」の一番上のカードを${ZONE_NAME[to]}へ（「${name(nx.id)}」が残る）`); return true;
      }
      case 'shieldToHand': {
        // 効果で自分のシールドを手札に加え、その「S・トリガー」を使ってもよい（妖舞皇女ユリア）。ブレイクではない（ブレイクした時の能力は働かない）
        if (f.zone !== 'shield' || f.p !== a.by) return false;
        f.list.splice(f.idx, 1); const x = fresh(c); p.hand.push(x);
        log(`${p.name} がシールドを1枚手札に加えた（「${a.src ? name(a.src) : '効果'}」）`);
        if (rules.sTrigger(s.infoOf(x.id)) && !s.winner) s.pending = { by: a.by, def: a.by, k: null, target: 'player', stage: 'trigger', broken: [x.k], extra: true, resume: s.pending };
        return true;
      }
      case 'shieldUp': {
        // シールドを表向きにする（処罰の精霊ウラルス・アクア・マスター）。シールドゾーンにある間は表向きのまま
        if (f.zone !== 'shield' || c.up) return false;
        c.up = true;
        log(`${p.name} が${whose(f.p)}シールドを1枚表向きにした：${cn}`); return true;
      }
      case 'cross': {
        if (f.zone !== 'battle' || f.p !== a.by) return false;
        const t = find(s, a.onto);
        if (!t || t.zone !== 'battle' || t.parent || t.p !== a.by || t.card.k === c.k) return warn('クロスするクリーチャーが見つかりません');
        { const why = mainPlay(s, a); if (why) return warn(why); }
        const paid = [];
        if (Array.isArray(a.pay)) for (const mk of a.pay) { const m = p.mana.find((y) => y.k === mk && !y.tapped); if (m) { m.tapped = true; paid.push(m); } }
        f.list.splice(f.idx, 1);
        const g = fresh(c); g.tapped = c.tapped;
        t.card.gears.push(g);
        log(`${p.name} が${cn}を「${name(t.card.id)}」にクロス${paid.length ? `（マナ${paid.length}枚をタップ）` : ''}`, { ev: { cid: c.id, kind: 'クロス', trig: `「${name(t.card.id)}」にクロス` } });
        // 式神シャーマン：このクリーチャーにクロスする時、山札の上から1枚をタップしてマナへ（画面の効果の帯は boardFx で出す）
        if (has(s.infoOf(t.card.id), /^このクリーチャーにクロスギアをクロスする時、自分の山札の上から1枚目を、タップして自分のマナゾーンに置く/) && p.deck.length) {
          const m = fresh(p.deck.shift()); m.tapped = true; p.mana.push(m);
          log(`「${name(t.card.id)}」の効果で山札の上から1枚をタップしてマナゾーンへ（「${name(m.id)}」）`);
          recordEvent(s, a.id, { t: 'boardFx', id: t.card.id, k: t.card.k, uid: a.by, zone: 'mana', text: `山札の上から1枚をタップしてマナゾーンへ（「${name(m.id)}」）` });
        }
        return true;
      }
      case 'uncross': {
        if (!f.parent || f.sub !== 'gears') return false;
        f.list.splice(f.idx, 1); s.players[f.p].battle.push(fresh(c));
        log(`${p.name} が${cn}のクロスを外した`); return true;
      }
      case 'noUntap': {
        // 驚愕の化身：次のそのプレイヤーのターンのはじめにアンタップできない
        if (f.zone !== 'battle' || f.parent) return false;
        c.noUntapTurn = a.turn | 0 || s.turn + 1;
        log(`${p.name}${a.src ? `の「${name(a.src)}」` : ''}：${cn}は次のターンのはじめにアンタップできない`); return true;
      }
      case 'chooseRace': {
        if (f.zone !== 'battle' || f.parent) return false;
        c.race = String(a.race || '').slice(0, 40);
        log(`${p.name} が${cn}の種族に「${c.race}」を選んだ`); return true;
      }
      case 'buff': {
        // 「このターン」の一時効果を付ける（a.clear なら外す）
        if (f.zone !== 'battle' || f.parent) return false;
        const ks = [c.k, ...(Array.isArray(a.more) ? a.more : [])];
        const got = [];
        for (const k of ks) {
          const d = find(s, k);
          if (!d || d.zone !== 'battle' || d.parent) continue;
          const x = d.card;
          if (a.clear) { delete x.tmp; delete x.tmpLong; got.push(d); continue; }
          const long = a.until > s.turn;
          const cur = long ? x.tmpLong && s.turn <= x.tmpLong.until && x.tmpLong : x.tmp && x.tmp.turn === s.turn && x.tmp;
          const t = cur || { turn: s.turn, power: 0, atk: 0, kws: [], notes: [] };
          if (long) t.until = Math.max(t.until || 0, a.until | 0);
          t.power += a.power | 0; t.atk += a.atk | 0;
          for (const kk of Array.isArray(a.kws) ? a.kws.slice(0, 8) : []) if (typeof kk === 'string' && (!t.kws.includes(kk) || /^パワーアタッカー\+\d+$/.test(kk))) t.kws.push(kk.slice(0, 30)); // パワーアタッカーは重ねがけで足す
          if (a.ub) t.ub = a.ub === true || t.ub === true ? true : Math.max(t.ub || 0, a.ub | 0);
          if (a.ubCreature) t.ubCreature = true;
          if (a.dieAfterBattle) t.dieAfterBattle = String(a.dieAfterBattle).slice(0, 40);
          if (a.toHand) t.toHand = String(a.toHand).slice(0, 40);
          // 種族の追加（レジェンド・アタッカー）
          for (const r of Array.isArray(a.races) ? a.races.slice(0, 4) : []) if (typeof r === 'string' && !(t.races || []).includes(r)) (t.races = t.races || []).push(r.slice(0, 30));
          if (a.winUntap) t.winUntap = String(a.winUntap).slice(0, 40); // 無限掌：バトルに勝った時アンタップ
          if (a.untapAtk) t.untapAtk = true;
          if (a.attackable) t.attackable = true;
          if (a.anyPlayer) t.anyPlayer = Math.max(t.anyPlayer || 0, a.anyPlayer | 0);
          if (a.note) t.notes.push(String(a.note).slice(0, 80));
          if (long) x.tmpLong = t; else x.tmp = t;
          got.push(d);
        }
        if (!got.length) return false;
        const desc = a.clear ? '一時効果を外した' : [a.power ? `パワー${a.power > 0 ? '+' : ''}${a.power}` : '', a.atk ? `攻撃中パワー+${a.atk}` : '', ...(a.kws || []).map((k) => `「${k}」`),
          a.ub ? (a.ub === true ? 'ブロックされない' : `パワー${a.ub}以下のクリーチャーにブロックされない`) : '', a.ubCreature ? 'クリーチャーを攻撃する時ブロックされない' : '', a.winUntap ? 'バトルに勝った時アンタップ' : '', Array.isArray(a.races) && a.races.length ? `種族に${a.races.join('・')}を追加` : '', a.toHand ? '破壊される時、墓地に置くかわりに手札に戻す' : '', a.dieAfterBattle ? 'バトルしたらバトルの後、勝っても墓地へ' : '', a.untapAtk ? 'タップされていないクリーチャーを攻撃できる' : '', a.attackable ? 'タップされていなくても攻撃される' : '', a.anyPlayer ? '相手プレイヤーを攻撃できる' : '', a.note || ''].filter(Boolean).join('・') + (a.until > s.turn ? '（次の自分のターンが始まるまで）' : '（このターン）');
        log(`${p.name}${a.src ? `の「${name(a.src)}」` : ''}：${got.map((d) => whose(d.p) + '「' + name(d.card.id) + '」').join('、')}に ${desc}`);
        // パワー0以下になったクリーチャーは破壊される
        for (const d of got) {
          if (a.clear || rules.power(s, d.card) > 0) continue;
          const dd = find(s, d.card.k), owner = s.players[dd.p], nm = name(dd.card.id);
          const note = sendToGrave(s, dd, true, a.id);
          recordEvent(s, a.id, { t: 'zeroDestroy', k: d.card.k, uid: dd.p });
          log(`${owner.name}の「${nm}」はパワーが0以下になったので破壊${note}`);
        }
        return true;
      }
      case 'move': {
        if (!ZONES.includes(a.to)) return false;
        if (a.as === 'summon' || a.as === 'cast') { const why = playLock(s, s.infoOf(c.id), a.by, a.as); if (why) return warn(why); }
        { const why = mainPlay(s, a); if (why) return warn(why); }
        if (a.as === 'cast') { (s.castThisTurn ||= {})[a.by] = true; (s.castCount ||= {})[a.by] = ((s.castCount || {})[a.by] || 0) + 1; }
        if (a.as === 'summon') (s.summonThisTurn ||= {})[a.by] = true;
        // 効果で進化クリーチャーをバトルゾーンに出す（a.onto・a.onto2：進化元）。神殿・地龍の化身・石碑など。進化元に重ねる
        if (a.onto && a.to === 'battle' && f.zone !== 'battle' && !f.parent && rules.isCreature(s.infoOf(c.id)) && s.infoOf(c.id).type.includes('進化')) {
          const t = find(s, a.onto), v = isEvoV(s, c.id), t2 = v ? find(s, a.onto2) : null;
          if (!t || t.zone !== 'battle' || t.parent || t.p !== f.p || (v && (!t2 || t2.zone !== 'battle' || t2.parent || t2.p !== f.p || t2.card.k === t.card.k)) || !evoOk(s, c.id, t.card, f.p, t2 && t2.card)) return warn('進化元のクリーチャーを選んでください');
          f.list.splice(f.idx, 1);
          const tn = name(t.card.id) + (t2 ? `」と「${name(t2.card.id)}` : ''), summoned = !!(s.summonThisTurn || {})[f.p];
          putEvolution(s, f.p, fresh(c), t, a.id, t2);
          if (!summoned) delete s.summonThisTurn[f.p]; // 効果で出したので召喚ではない
          log(`${p.name} が${ZONE_NAME[f.zone]}から${cn}を「${tn}」の上に重ねてバトルゾーンへ（効果で進化）`); return true;
        }
        // バトルゾーンから墓地へ：「墓地に置くかわりに〜」の置き換え
        const repl = a.to === 'grave' && f.zone === 'battle' && !f.parent && !a.noReplace ? destroyReplace(s, c, f.p, a.as === 'destroy') : null;
        // チャージャー：唱えた呪文は墓地のかわりにマナゾーンへ
        const charger = a.as === 'cast' && a.to === 'grave' && has(s.infoOf(c.id), /^チャージャー/);
        const to = charger ? 'mana' : repl ? (repl.stay ? 'battle' : repl.to) : a.to; // stay：ミハイルでバトルゾーンにとどまる
        if (f.zone === 'hand' && !f.parent && to === 'grave' && a.as !== 'cast' && rastleHold(s, a, f.p)) return true;
        if (f.zone === 'hand' && !f.parent && to === 'grave' && a.as !== 'cast') {
          // 手札を捨てた（相手のターン中に捨てられるとバトルゾーンに出るクリーチャー・生命と霊力の変換の置き換えもここで）
          f.list.splice(f.idx, 1);
          const where = handToGrave(s, f.p, c, a.id);
          recordEvent(s, a.id, { t: 'discard', uid: f.p, n: 1 });
          log(`${p.name} が${whose(f.p)}手札の${cn}を${where === 'grave' ? '墓地へ' : where === 'mana' ? '墓地のかわりにマナゾーンへ（生命と霊力の変換）' : '捨てた'}`); return true;
        }
        // 神魂の守護者シュノーク・ラー：相手によってマナゾーンのカードが墓地に置かれる時、マナゾーンに戻してもよい → 持ち主に聞く
        if (f.zone === 'mana' && to === 'grave' && (a.by !== f.p || a.byOpp) && s.players[f.p].battle.some((b) => has(s.infoOf(b.id), /^このクリーチャーがバトルゾーンにある間、相手によって自分のマナゾーンのカードが自分の墓地に置かれるとき、そのカードをマナゾーンに戻してもよい|^このクリーチャーがバトルゾーンにある間、相手によって自分のマナゾーンのカードが自分の墓地に置かれるとき、そのカードを自分のマナゾーンに戻してもよい/))) {
          f.list.splice(f.idx, 1);
          const g = fresh(c); s.players[f.p].grave.push(g);
          offerMay(s, f.p, a.id, g, { type: 'toMana', label: 'マナゾーンに戻す' }, `${cn}がマナゾーンから墓地に置かれました。「神魂の守護者シュノーク・ラー」の効果でマナゾーンに戻しますか？`, { ...g, tapped: !!c.tapped });
          log(`${p.name} が${whose(f.p)}マナの${cn}を墓地へ`); return true;
        }
        // 生命と霊力の変換：このターン、自分の墓地に置かれるカード（このカード以外）はかわりにタップしてマナゾーンへ
        if (to === 'grave' && !repl && !charger && !(f.zone === 'battle' && !f.parent) && anyGraveToMana(s, f.p, c.k)) {
          f.list.splice(f.idx, 1); const x = fresh(c); x.tapped = true; s.players[f.p].mana.push(x);
          log(`${p.name} が${cn}を墓地のかわりにマナゾーンへ（生命と霊力の変換）`); return true;
        }
        if (f.zone === 'battle' && !f.parent && to !== 'battle') recordEvent(s, a.id, leaveEv(s, c, f.p)); // バトルゾーンを離れた
        if (a.as === 'destroy' && to === 'grave' && f.zone === 'battle' && !f.parent) { offerReplace(s, c, f.p, a.id); gearAfter(s, c, f.p, a.id); onDestroyed(s, c, f.p, a.id); }
        // 神器の守護者リーン・セウス（セイバー：クロスギア）：自分のクロスギアがバトルゾーンから墓地に置かれる時、かわりにこのクリーチャーを破壊してもよい
        if (to === 'grave' && f.zone === 'battle' && (s.infoOf(c.id) || {}).type === 'クロスギア') {
          const sv = s.players[f.p].battle.find((b) => has(s.infoOf(b.id), /^セイバー\s*[:：]\s*クロスギア/));
          if (sv) s.offers.push({ id: `${a.id}:${c.k}`, k: c.k, uid: f.p, snap: { ...fresh(c), tapped: !!c.tapped }, gearHost: f.parent ? f.parent.k : null, opts: [{ type: 'saverGear', by: sv.k, label: `セイバー：かわりに「${name(sv.id)}」を破壊する` }], turn: s.turn });
        }
        if (repl && repl.stay) { log(`「${cn}」は「${repl.by}」の効果で墓地に置かれず、バトルゾーンにとどまる`); return true; }
        if (to === f.zone && !f.parent && to !== 'deck') return false;
        const dest = s.players[f.p]; // カードは持ち主のゾーンへ
        // コストの支払い：自分のアンタップのマナをタップ
        const paid = [];
        if (Array.isArray(a.pay)) for (const mk of a.pay) { const m = p.mana.find((x) => x.k === mk && !x.tapped); if (m) { m.tapped = true; paid.push(m); } }
        f.list.splice(f.idx, 1);
        const moving = [fresh(c)];
        if (!f.parent && f.zone === 'battle') {
          // 進化元は一緒に移動（太陽王ソウル・フェニックスは一番上だけ離れ、進化元は別々のクリーチャーとして残る）、クロスギアはバトルゾーンに残る
          // a.top：一番上のカードだけを動かす（大自然の意志）。進化元はバトルゾーンに残る
          if (soulSplit(s, c) || (a.top && c.under.length)) splitUnder(s, dest, c);
          else { for (const u of c.under) moving.push(fresh(u)); for (const g of c.gears) dest.battle.push(fresh(g)); }
        }
        // 進化クリーチャーを山札の上に置く順番（a.order：一番上から順のキー。持ち主が選ぶ）。なければ今まで通り（進化元が一番上）
        if (to === 'deck' && a.pos !== 'bottom' && Array.isArray(a.order) && a.order.length === moving.length && moving.every((x) => a.order.includes(x.k))) {
          moving.sort((x, y) => a.order.indexOf(y.k) - a.order.indexOf(x.k));
        }
        for (const x of moving) {
          if (to === 'deck') { if (a.pos === 'bottom') dest.deck.push(x); else dest.deck.unshift(x); }
          else { x.tapped = to === 'mana' && (!!a.tapped || !!(repl && repl.tapped) || isMulti(s, x.id) || manaEntersTapped(s, f.p)); if (to === 'battle') { x.entered = s.turn; if (x === moving[0] && entersTapped(s, x.id, f.p)) x.tapped = true; } dest[to].push(x); }
        }
        // ルナ・エクリプス：自分の他のクリーチャーをバトルゾーンに出す時、このクリーチャーを手札に戻す
        if (to === 'battle' && f.zone !== 'battle' && rules.isCreature(s.infoOf(c.id))) lunaReturn(s, f.p, c.k, a.id);
        const from = f.parent ? (f.sub === 'under' ? '進化元' : 'クロスギア') : ZONE_NAME[f.zone];
        const shown = PUBLIC[f.zone] || PUBLIC[to] || f.parent;
        const label = shown ? cn : '1枚';
        const extra = moving.length > 1 ? `（進化元${moving.length - 1}枚も一緒に）` : !f.parent && f.zone === 'battle' && c.under.length && (a.top || soulSplit(s, c)) ? '（一番上のカードだけ。進化元はバトルゾーンに残る）' : '';
        const verb = a.as === 'summon' ? `${cn}を召喚`
          : a.as === 'cast' ? `呪文${cn}を唱えた（${charger ? 'チャージャー：マナゾーンへ' : '墓地へ'}）`
          : a.as === 'generate' ? `${cn}をジェネレート`
          : a.as === 'destroy' ? `${whose(f.p)}${cn}を破壊`
          : f.zone === 'shield' && to === 'hand' && a.fx && f.p === a.by ? 'シールドを1枚手札に加えた'
          : f.zone === 'shield' && to === 'hand' ? `${whose(f.p)}シールドを1枚ブレイク（${f.p === a.by ? '' : owner(f.p) + 'の'}手札へ）`
          : `${whose(f.p)}${from}の${label}を${to === 'deck' ? (a.pos === 'bottom' ? '山札の下' : '山札の上') : ZONE_NAME[to]}へ${a.tapped && to === 'mana' ? '（タップして）' : ''}`;
        if (repl && repl.shuffle) dest.deck = shuffled(dest.deck, (s.seed ^ strHash(a.id)) >>> 0);
        const replNote = repl ? `（「${repl.by}」の効果で墓地に置くかわりに${{ hand: '手札に戻した', mana: 'マナゾーンに置いた', shield: 'シールドに加えた', deck: '山札に戻してシャッフル' }[to]}）` : '';
        // フェアリー・ギフト：次に召喚するクリーチャー1体のコスト軽減は、召喚したら使い切る
        if (a.as === 'summon') { const i = (s.playerFx || []).findIndex((x) => x.uid === a.by && x.kind === 'discount' && s.turn <= x.until); if (i >= 0) s.playerFx.splice(i, 1); }
        const played = { summon: '召喚', cast: '呪文', generate: 'ジェネレート' }[a.as];
        log(`${p.name} が${verb}${replNote}${extra}${paid.length ? `（マナ${paid.length}枚をタップ）` : a.as === 'summon' || a.as === 'cast' || a.as === 'generate' ? '（コストを支払わずに）' : ''}`,
          played ? { ev: { cid: c.id, kind: played, trig: paid.length ? `マナ${paid.length}枚で${a.as === 'cast' ? '唱えた' : played}` : 'コストを支払わずに' } } : undefined); return true;
      }
      default: return false;
    }
  }

  /**
   * 操作の記録をすべて再生して盤面を作る。
   * undo は「自分の直前の操作（盤面を変えたもの。その後に相手が盤面を変えていない）」を取り消す。
   * 取り消された操作は再生から外し、ログには取り消したことだけを残す。
   */
  function replay(meta, nameOf, actions, infoOf) {
    const eff = [];      // 再生する操作（取り消されたものを除く）
    const changed = [];  // そのうち盤面を変えた操作（取り消しの対象）
    let s = initialState(meta, nameOf, infoOf);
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
          s = initialState(meta, nameOf, infoOf);
          for (const x of eff) x.t === 'undo-log' ? undoLog(x, x.ok) : apply(s, x);
        } else { eff.push({ ...a, t: 'undo-log', ok: false }); undoLog(a, false); }
        continue;
      }
      eff.push(a);
      const r = apply(s, a);
      if (r === 'reset') changed.length = 0; // 新しい対戦が始まったら、前の対戦の操作は取り消せない
      else if (r && GAME_ACTIONS.has(a.t)) changed.push(a);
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

  root.DMBattle = { DECK_SIZE, MAX_COPIES, EX_TURN_CARDS, rules, setRegulation, regulationIssues, get REG() { return REG; }, ZONES, ZONE_NAME, mulberry32, shuffled, checkDeck, initialState, apply, replay, find, digest };
})(typeof window !== 'undefined' ? window : globalThis);
