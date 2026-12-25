/*
 * カードの効果テキストの分類（純粋関数）。効果の案内・網羅状況の集計・今後の自動処理で共用する。
 *
 * classifyLine(text, info) → {
 *   kind:    'keyword'（キーワード能力の行）| 'mechanic'（能力の説明・前置きの行）| 'ability'（処理する能力）
 *   prefix:  'TT'|'SS'|'WS'|'MM'|'SV'|'AC'|'TR'|null   能力の種類を表す前置き
 *   timing:  いつ処理するか（TIMINGS のキー）。分からなければ null
 *   effects: [{ type, n?, who?, opt? }]                何をするか（EFFECTS のキー）。読み取れたものだけ
 *   optional: 「〜てもよい」を含む
 *   conditional: 「〜なら」「〜場合」などの条件を含む
 * }
 * classifyCard(info) → { lines: [...上の結果と text], ... }
 *
 * 言い回しから読み取るだけなので漏れや誤りがありうる。カードごとの補正は今後 data/card-effects.json で行う。
 */
(function (root) {
  'use strict';

  // 「進化」は進化元の指定の行（「進化−」「進化：」「進化V−」など）だけ。「進化ではないクリーチャー」「進化クリーチャーが出た時」は効果の文（魂と記憶の盾・ガウルザガンタ）
  const KEYWORD = /^(ブロッカー|スピードアタッカー|スレイヤー|W・ブレイカー|T・ブレイカー|S・トリガー|パワーアタッカー|進化V?\s*[−\-ー:：]|マナ武装)/;
  /** 能力の説明・前置きだけの行（それ自体は処理しない） */
  const MECHANIC = [
    /^(サイレントスキル|ウェーブストライカー|メタモーフ|チャージャー|アクセル|ターボラッシュ)(（.*）)?$/,
    /^サバイバー（/, /^サバイバー$/,
    /^このクリーチャーで攻撃するかわりに、タップして次のTT能力を使ってもよい。?$/,
    /^このクリーチャーで攻撃する代わりに、タップして次のTT能力を使ってもよい。?$/,
    /^このクリーチャーで攻撃するかわりに、タップしてそのTT能力を使ってもよい。?$/, // 幻想妖精カチュア（書き方が違うだけ）
    /^ターボラッシュ（.*[)）]$/, // ギガクローズ（説明の行。閉じかっこが半角）
  ];

  /** いつ処理するか（上から順に判定。最初に当てはまったもの） */
  const TIMINGS = [
    // 種族をきっかけに誘発する能力（自分の○○が攻撃した・ブロックした・破壊された・出た時）。そのカード自身もその種族なら、自分の時も誘発する
    // 盤面の側で処理している行（大昆虫ジェネラルマンティス・飛雲の求道者ダバ・トーレ）
    ['static', /^パワー5000以上の自分の他のクリーチャーが、相手プレイヤーを攻撃してブロックされなかった時|^相手のターンに、このクリーチャーが自分の手札から自分の墓地に置かれるとき|^相手のクリーチャーが攻撃する時、このクリーチャーは可能(?:であれば|なら)ブロックする|バトルは行われない。ただし、両クリーチャーはタップしたままである/],
    ['raceBlock', /^自分の(?!クリーチャー|他の)[^、。]+?がブロックした時/],
    ['raceUnblocked', /^自分の(?:他の)?[^、。]+?が相手プレイヤーを攻撃してブロックされなかった時/],
    ['raceAttack', /^自分の(?:他の)?[^、。]+?が攻撃する時/],
    // 相手のクリーチャーの攻撃で誘発する（ドルンカ）。光器ドミニカは「攻撃した時」で別に処理している
    ['oppAttack', /^相手の[^、。]+?が攻撃する時/],
    ['raceDestroyed', /^このクリーチャーまたは自分の他の(?!クリーチャー)[^、。]+?が破壊された時|^(?:相手のターン中に)?自分の(?:他の)?[^、。]+?が破壊された時|^他のクリーチャーが破壊された時/],
    ['otherEnter', /^自分の(?!他の|クリーチャー)[^、。]+?をバトルゾーンに出した時|^このクリーチャーがバトルゾーンにある間、自分の(?!他の|クリーチャー)[^、。]+?がバトルゾーンに出たとき|^このクリーチャーがバトルゾーンにある間、自分の他の(?!クリーチャー)[^、。]+?と付く種族がバトルゾーンに出たとき/], // マーチング・スプライト：自分の他の「サイバー」と付く種族
    ['onShieldBreak', /シールドをブレイクした時|シールドをブレイクしたとき|シールドをブレイクする時|シールドをブレイクするとき/],
    ['blocked', /ブロックされた時|ブロックされたとき|ブロックされた場合/],
    ['unblocked', /ブロックされなかった/],
    ['block', /ブロックした時|ブロックしたとき|ブロックのためにタップした/],
    ['attacked', /攻撃された時|攻撃されたとき/],
    ['attack', /攻撃する時|攻撃するとき|攻撃した時|攻撃したとき/],
    ['battle', /バトルする時|バトルするとき|バトルに勝った|バトルに負けた/],
    ['destroyed', /破壊された時|破壊されたとき|破壊される時|破壊されるとき|墓地に置かれる/],
    ['leave', /バトルゾーンを離れ|離れた時|離れたとき/],
    ['otherEnter', /^進化クリーチャーがバトルゾーンに出た(?:時|とき)|他のクリーチャーがバトルゾーンに出た(?:時|とき)|他のクリーチャーをバトルゾーンに出した(?:時|とき)|^クロスギアをバトルゾーンに出した時|^自分のクリーチャーが出た時/],
    ['enter', /出た時|出たとき|出した時|出したとき/],
    ['myTurnStart', /自分のターンのはじめに|各ターンのはじめに/],
    ['oppTurnStart', /相手のターンのはじめに/],
    ['turnEnd', /ターンの終わりに|ターンが終わるとき|ターンが終わる時/],
    ['oppCast', /相手が呪文を唱えた|相手が呪文を唱える/],
    ['discarded', /捨てられた時|捨てられたとき|手札から捨てられ/],
  ];
  const TIMING_LABEL = {
    enter: 'バトルゾーンに出た時', otherEnter: 'ほかのクリーチャーが出た時', raceAttack: '自分の○○が攻撃する時', raceBlock: '自分の○○がブロックした時', raceDestroyed: '自分の○○が破壊された時', raceUnblocked: '自分の○○がブロックされなかった時', oppAttack: '相手の○○が攻撃する時', spell: '呪文', tapAbility: 'TT（タップして使う）', silentSkill: 'SS（ターンのはじめ）',
    attack: '攻撃する時', attacked: '攻撃された時', blocked: 'ブロックされた時', unblocked: 'ブロックされなかった時', block: 'ブロックした時',
    battle: 'バトルする時', onShieldBreak: 'シールドをブレイクした時', destroyed: '破壊された時', leave: 'バトルゾーンを離れる時',
    myTurnStart: '自分のターンのはじめ', oppTurnStart: '相手のターンのはじめ', turnEnd: 'ターンの終わり', oppCast: '相手が呪文を唱えた時', discarded: '捨てられた時',
    static: '常在（いつも効いている）',
  };

  /** 何をするか。[種類, 正規表現, 数値を取る位置] */
  const EFFECTS = [
    ['manaToGrave', /マナゾーンから.*墓地に置|マナゾーンからカードを.*墓地|マナゾーンから.*選び、.*墓地/],
    ['shieldToGrave', /シールドを.*(?:選び|選んで)、?.*墓地に置/],
    ['toDeckTop', /山札の(?:一番)?上に置/],
    ['toShieldNew', /新しいシールドとして|シールドゾーンに置|シールド化|(?:裏向きにして|裏向きのまま)自分のシールドに加え/],
    ['randomDiscard', /相手の手札(?:を|から)(?:カードを)?([0-9]+)?枚?見ないで選/, 1],
    ['peekDiscard', /相手の手札(?:とシールド)?を見/],
    ['oppDiscardAll', /相手は自身の手札をすべて捨て|相手の手札をすべて捨て|各プレイヤーは.*手札をすべて捨て/],
    ['oppChooseDiscard', /相手は自身の手札を([0-9]+)枚選び、捨て|相手は自分自身の手札を([0-9]+)枚選び/, 1],
    ['selfDiscard', /自分の手札を([0-9]+)?枚?(?:選び、|選んで)?捨て/, 1],
    ['topLook', /自分の山札(?:のカードを)?(?:の)?上から([0-9]+)枚(?:まで)?を?見/, 1],
    ['revealTop', /山札の上から([0-9]+)枚(?:目)?を表向き|山札の上から.*出るまで.*表向き|表向きにする。.*出るまで|上から([0-9]+)枚を.*(?:見せる|公開)/, 1],
    ['search', /自分の山札を見|自分の山札から|自分または相手の山札を見/],
    ['oppDeck', /相手の山札/],
    ['draw', /カードを([0-9]+)枚(?:まで)?引|枚数のカードを引|カードを引/, 1],
    ['deckToShield', /山札の(?:上から|一番上の).*シールドに加え/],
    ['deckToMana', /山札の(?:上から|一番上の).*マナゾーンに(?:タップして)?(?:置|加え)/],
    ['deckToGrave', /山札の(?:上から|一番上の).*墓地に置/],
    ['shieldPeek', /シールドを([0-9]+)?枚?(?:まで)?(?:選んで)?見/],
    ['shieldToHand', /シールドを.*手札に加え|裏向きのまま選び、自分の手札に加え/],
    ['handToShield', /手札を.*シールドに加え|手札から.*シールドに加え/],
    ['graveToHand', /墓地から.*手札に戻|墓地にある.*手札に戻/],
    ['graveToBattle', /墓地から.*バトルゾーンに出/],
    ['manaToHand', /マナゾーンから.*手札に戻|マナゾーンにある.*手札に戻/],
    ['bounce', /手札に戻す|手札に戻し/],
    ['toMana', /マナゾーンに置|マナゾーンに送/],
    ['destroy', /破壊する|破壊し/],
    ['tap', /(?<!アン)タップする|(?<!アン)タップし(?!て次の)/],
    ['untap', /アンタップする|アンタップし/],
    ['powerUp', /パワー(?:は|を)?(?:それぞれ)?(?:攻撃中)?\+([0-9]+)/, 1],
    ['powerDown', /パワーは?[−-]([0-9]+)/, 1],
    ['grantKeyword', /「[^」]+」を(?:得る|与える)/],
    ['cannotAttack', /攻撃(?:することが)?できない/],
    ['cannotBlock', /ブロックでき(?:ない|ず)/],
    ['unblockable', /ブロックされない/],
    ['mustAttack', /可能であれば.*攻撃する/],
    ['extraBreak', /シールドをさらに|ブレイクするシールドの数/],
    ['breakShield', /シールドを(?:([0-9]+)枚|1つ|すべて)ブレイクする/, 1],
    ['costReduce', /コストを([0-9]+)?少なく|召喚コストを/, 1],
    ['freeCast', /コストを支払わずに/],
    ['replaceDestroy', /破壊されるかわりに|破壊される時、.*かわりに|墓地に置くかわりに/],
    ['extraTurn', /自分のターンを追加/],
    ['lose', /ゲームに負ける/],
    ['returnToDeck', /山札の(?:一番)?下に|山札に戻/],
    ['shuffle', /シャッフル/],
    ['battleOrder', /バトルさせる/],
    ['summon', /バトルゾーンに出す|バトルゾーンに出して/],
    ['toGrave', /墓地に置く|墓地に置き|墓地に置いて(?:も)?よい/],
    ['attackUntapped', /タップされていない.*攻撃できる|タップされてない.*攻撃できる|アンタップしている.*攻撃できる|タップされていなくても攻撃できる/],
  ];
  /** 自動処理しやすい効果（対象を選んでもらえば機械的に処理できる） */
  const SIMPLE = new Set(['manaToGrave', 'shieldToGrave', 'toDeckTop', 'toShieldNew', 'toGrave', 'randomDiscard', 'peekDiscard', 'oppDiscardAll', 'topLook', 'revealTop', 'search', 'oppDeck', 'draw', 'deckToShield', 'deckToMana', 'deckToGrave',
    'shieldPeek', 'shieldToHand', 'handToShield', 'graveToHand', 'manaToHand', 'bounce', 'toMana', 'destroy', 'tap', 'untap', 'selfDiscard', 'oppChooseDiscard', 'returnToDeck', 'shuffle', 'summon', 'graveToBattle', 'freeCast', 'extraTurn', 'lose', 'breakShield']);
  /** 常に効いている能力の言い回し（タイミングがないとき） */
  const STATIC = /できない|されない|得る|与える|パワーは|パワーを|少なく|可能であれば|可能なら|攻撃できる|召喚できる|召喚することができる|選べない|ステルス|クルー・ブレイカー|ブレイクする$|ブレイクする。$|間、|ある限り|かぎり|場合、このクリーチャー|すべて.*は|^(W・ブレイカー|ブロッカー|スレイヤー|パワーアタッカー|スピードアタッカー)/;

  function classifyLine(text, info) {
    const t = String(text);
    if (KEYWORD.test(t)) return { kind: 'keyword', prefix: null, timing: null, effects: [] };
    // 文明・種族つきのブロッカー・スレイヤー（説明の文に「攻撃するとき」などがあっても、効果の行ではない）
    if (/^(?:(?:光|水|闇|火|自然|ドラゴン)・?)+(?:ブロッカー|スレイヤー)(?=$|[（(])/.test(t)) return { kind: 'keyword', prefix: null, timing: null, effects: [] };
    if (MECHANIC.some((re) => re.test(t))) return { kind: 'mechanic', prefix: null, timing: null, effects: [] };
    const pm = t.match(/^(TT|SS|WS|MM|SV|AC|TR)\s*[−\-ー]/);
    const prefix = pm ? pm[1] : null;
    const body = pm ? t.slice(pm[0].length) : t;
    let timing = null, at = -1;
    for (const [k, re] of TIMINGS) { const m = body.match(re); if (m) { timing = k; at = m.index; break; } }
    // TT・SS の能力は、文中に「〜時」があっても、使った時に処理する
    if (prefix === 'TT') timing = 'tapAbility';
    if (prefix === 'SS') timing = 'silentSkill';
    // 呪文は、文の途中の「〜時」（このターン、〜する時）ではなく唱えた時に処理する
    if (info && info.type === '呪文' && timing && at > 0 && !/^この呪文/.test(body)) timing = 'spell';
    if (!timing && info && info.type === '呪文') timing = 'spell';
    if (!timing && info && info.type === 'クロスギア' && /^これをクロスした/.test(body)) timing = 'static';
    const effects = [];
    const at2 = new Map();
    for (const [type, re, gi] of EFFECTS) {
      const m = body.match(re);
      if (!m) continue;
      if (type === 'bounce' && effects.some((e) => e.type === 'graveToHand' || e.type === 'manaToHand')) continue;
      if (type === 'toMana' && effects.some((e) => e.type === 'deckToMana' || e.type === 'search')) continue; // 山札から選んでマナへ（レインボー・ストーン）は、探す手順の行き先
      if (type === 'search' && effects.some((e) => e.type === 'topLook')) continue;
      if (type === 'destroy' && effects.some((e) => e.type === 'replaceDestroy')) continue;
      if (type === 'tap' && effects.some((e) => e.type === 'untap')) continue;
      if (type === 'tap' && effects.some((e) => e.type === 'deckToMana') && /マナゾーンにタップして/.test(body)) continue; // 山札から「マナゾーンにタップして置く」（クリスタル・フュージョン）
      if (type === 'toGrave' && effects.some((e) => /Grave|destroy|Discard|discard/.test(e.type))) continue;
      if (type === 'shieldPeek' && effects.some((e) => e.type === 'shieldToHand' || e.type === 'shieldToGrave')) continue;
      const e = { type };
      if (gi) { const v = m.slice(1).find((x) => x != null); if (v) e.n = +v; }
      at2.set(e, m.index);
      effects.push(e);
    }
    // 「山札の上から1枚目を裏向きのまま自分のシールドに加える」は deckToShield の1つの手順。toShieldNew と二重にしない（きっかけの「〜を出した時、」は見ない）
    if (effects.some((e) => e.type === 'deckToShield') && !/手札|マナゾーンのカード|このクリーチャーを|このカードを|この呪文を/.test(body.replace(/^[^。]*?(?:時|とき)、/, ''))) {
      const i = effects.findIndex((e) => e.type === 'toShieldNew'); if (i >= 0) effects.splice(i, 1);
    }
    // 文に書かれた順に処理する（「〜を破壊する。その後、相手の手札を…捨てさせる」など）
    effects.sort((a, b) => at2.get(a) - at2.get(b));
    if (!timing && effects.length && STATIC.test(body)) timing = 'static';
    if (!timing && !effects.length && STATIC.test(body)) timing = 'static';
    return {
      kind: 'ability', prefix, timing, effects,
      // かっこ内の「（その「S・トリガー」を使ってもよい）」「（ただし、〜してもよい）」は、効果を使うかどうかではない（妖舞皇女ユリアは強制）
      optional: /てもよい|てよい/.test(body.replace(/（(?:その「S・トリガー」を使ってもよい|ただし[^）]*)）/g, '')),
      conditional: /なら|場合|時に限り|あれば|なければ|多ければ|かわりに|代わりに|以外/.test(body),
    };
  }

  function classifyCard(info) {
    const d = dataOf(info);
    if (d) return { id: info.id, name: info.name, lines: d.lines.map((l, i) => expandLine(l, info.text[i])) };
    return computeCard(info);
  }
  function computeCard(info) {
    return { id: info.id, name: info.name, lines: info.text.map((t) => ({ text: t, ...classifyLine(t, info) })) };
  }

  // ---------- 効果のデータ（data/effects.json。tools/build-effects.js で作る） ----------
  /**
   * カードの文を読み取った結果を事前に書き出したもの。読み込んでいれば、カードの分類とキーワード能力はデータから返す。
   * 文がデータと違うカード（データが古い）は、その場で読み取る
   */
  let DATA = null;
  const DATA_VERSION = 1;
  function useData(d) { DATA = d && d.version === DATA_VERSION ? d : null; return !!DATA; }
  function dataOf(info) {
    if (!DATA || !info) return null;
    const d = DATA.cards[info.id] || DATA.cards[DATA.alias[info.id]];
    if (!d || d.lines.length !== info.text.length || d.lines.some((l, i) => l.h !== textHash(info.text[i]))) return null;
    return d;
  }
  /** 文の確認用の短い値（データが古くなっていないかを見る） */
  function textHash(t) {
    let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
  }
  /** データの行（既定値は省いてある）を、classifyLine と同じ形に戻す */
  function expandLine(l, text) {
    return { text, kind: l.kind, prefix: l.prefix || null, timing: l.timing || null, effects: (l.effects || []).map((e) => ({ ...e })),
      ...(l.kind === 'ability' ? { optional: !!l.optional, conditional: !!l.conditional } : {}) };
  }
  /** 1枚分のデータ（書き出し用）。既定値（null・false・空）は書かない */
  function buildCardData(info) {
    const lines = computeCard(info).lines.map((l) => {
      const o = { h: textHash(l.text), kind: l.kind };
      if (l.prefix) o.prefix = l.prefix;
      if (l.timing) o.timing = l.timing;
      if (l.effects.length) o.effects = l.effects;
      if (l.optional) o.optional = true;
      if (l.conditional) o.conditional = true;
      return o;
    });
    return { keywords: computeKeywords(info), lines };
  }
  /** 全カードのデータ。再録で文が同じカードは alias で初収録のカードを指す */
  function buildData(cards) {
    const out = { version: DATA_VERSION, cards: {}, alias: {} };
    const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
    for (const c of cards) {
      const root = c.reprintOf && byId[c.reprintOf];
      if (root && root.type === c.type && JSON.stringify(root.text) === JSON.stringify(c.text)) { out.alias[c.id] = root.id; continue; }
      out.cards[c.id] = buildCardData(c);
    }
    return out;
  }

  /**
   * 自動処理のしやすさ：
   *   'simple'  タイミングが分かり、効果がすべて SIMPLE で、条件がない
   *   'partial' タイミングは分かり、効果を1つ以上読み取れたが、条件付きか難しい効果を含む
   *   'static'  常に効いている能力（自動処理するなら盤面の計算に組み込む）
   *   'manual'  タイミングか効果が読み取れない
   */
  function automation(line) {
    if (line.kind !== 'ability') return null;
    if (line.timing === 'static') return 'static';
    if (!line.timing || !line.effects.length) return 'manual';
    if (!line.conditional && line.effects.every((e) => SIMPLE.has(e.type))) return 'simple';
    return 'partial';
  }

  // ---------- キーワード能力（所持リスト・デッキ作成画面のフィルター用） ----------
  /**
   * そのカード自身が、能力の行としてキーワード能力を持つか（行の頭がキーワード名）で判定する。
   * 「…に『ブロッカー』を与える／得る」「説明文の中の名前」などは数えない。
   * 行の頭に SS−／WS−／MM−／AC−／TR−／SV−／TT− が付いていても、そのあとがキーワード名なら数える。
   * 文明つきの変種（光ブロッカー・ドラゴン・ブロッカー・闇ステルス・自然・光スレイヤー）は親のキーワードに含める。
   * サバイバーは種族ではなく、能力の行「サバイバー（…）」で判定する（種族だけのカードは持たない）。
   * 進化は能力の行「進化：／進化−」で判定する。
   */
  const PFX = '(?:(?:WS|MM|AC|TR|SS|SV|TT)[−－―-])?';
  const CIVW = '(?:(?:光|水|闇|火|自然|ドラゴン)・?)*';
  const END = '(?=$|[（(：:+＋\\s])';
  const kwRe = (body) => new RegExp('^' + PFX + body + END);
  const KEYWORDS = [
    { key: 'blocker', label: 'ブロッカー', re: kwRe(CIVW + 'ブロッカー') },
    { key: 'wbreaker', label: 'W・ブレイカー', re: kwRe('W・ブレイカー') },
    { key: 'tbreaker', label: 'T・ブレイカー', re: kwRe('T・ブレイカー') },
    { key: 'crewbreaker', label: 'クルー・ブレイカー', re: kwRe('クルー・ブレイカー') },
    { key: 'strigger', label: 'S・トリガー', re: kwRe('S・トリガー(?!X)') },
    { key: 'striggerx', label: 'S・トリガーX', re: kwRe('S・トリガーX') },
    { key: 'speed', label: 'スピードアタッカー', re: kwRe('スピードアタッカー') },
    { key: 'power', label: 'パワーアタッカー', re: kwRe('パワーアタッカー') },
    { key: 'slayer', label: 'スレイヤー', re: kwRe(CIVW + 'スレイヤー') },
    { key: 'stealth', label: 'ステルス', re: kwRe('(?:光|水|闇|火|自然)ステルス') },
    { key: 'saver', label: 'セイバー', re: kwRe('セイバー') },
    { key: 'gzero', label: 'G・ゼロ', re: /^G・ゼロ[−－―：:-]/ },
    { key: 'sympathy', label: 'シンパシー', re: kwRe('シンパシー') },
    { key: 'charger', label: 'チャージャー', re: kwRe('チャージャー') },
    { key: 'evolution', label: '進化', re: /^進化V?[−－―：:-]/ },
    { key: 'ss', label: 'サイレントスキル（SS）', re: /^(?:サイレントスキル|SS[−－―-])/ },
    { key: 'tt', label: 'タップ・トリガー（TT）', re: /^TT[−－―-]/ },
    { key: 'sv', label: 'サバイバー（SV）', re: /^サバイバー(?=$|[（(])/ },
    { key: 'ws', label: 'ウェーブストライカー（WS）', re: /^(?:ウェーブストライカー|WS[−－―-])/ },
    { key: 'mm', label: 'メタモーフ（MM）', re: /^(?:メタモーフ|MM[−－―-])/ },
    { key: 'ac', label: 'アクセル（AC）', re: /^(?:アクセル|AC[−－―-])/ },
    { key: 'tr', label: 'ターボラッシュ（TR）', re: /^(?:ターボラッシュ|TR[−－―-])/ },
  ];
  /** 接頭つきの行（SV−…）はそのキーワードの能力名の行がなくても、接頭の種類のキーワードを持つ */
  const PREFIX_KEY = { SS: 'ss', TT: 'tt', SV: 'sv', WS: 'ws', MM: 'mm', AC: 'ac', TR: 'tr' };
  /**
   * クリーチャー自身が条件つきで得るキーワード（「…の時、このクリーチャーは「W・ブレイカー」を得る」）。
   * 主語が「このクリーチャー（は／に／の）」で、間に「他の」「すべて」「選」がないものだけ。他のカードに与えるもの・クロスギア・呪文は数えない
   */
  const SELF_GAIN = /このクリーチャー(?:は|に|の)((?:(?!他の|すべて|選)[^。])*?)を(?:得る|得、|得て|与える)/g;
  function selfGained(t) {
    const out = [];
    for (const m of t.matchAll(SELF_GAIN)) for (const q of m[1].matchAll(/[「｢]([^」｣]+)[」｣]/g)) for (const k of KEYWORDS) if (k.re.test(q[1])) out.push(k.key);
    return out;
  }
  /**
   * 自分を含む仲間全体に与えるキーワード（「自分の火のクリーチャーはすべて「W・ブレイカー」を得る」「自分のゴーストはすべて…」）。
   * 対象の文明・種族に自分自身が入る時だけ数える（相手の・他の・〜以外 は数えない）
   */
  const GROUP_GAIN = /([^。]*?)(?:は|の)?すべて(?:の[^「｢。]*?)?(?:は|され、)?((?:[「｢][^」｣]+[」｣]と?)+)を(?:得る|得、|得て)/g;
  function groupGained(card, t) {
    const out = [];
    for (const m of t.matchAll(GROUP_GAIN)) {
      const subj = m[1].replace(/^.*?(?:時|間|ば|ら|−|－)、?/, '');
      if (/相手の|他の|以外|選/.test(subj)) continue;
      const g = /(?:自分の)?((?:(?:光|水|闇|火|自然)(?:と|または)?)*)(クリーチャー|[ァ-ヶー・]+(?:と[ァ-ヶー・]+)*)$/.exec(subj.replace(/^バトルゾーンにある/, '').trim());
      if (!g) continue;
      const civs = g[1] ? g[1].split(/と|または/).filter(Boolean) : [];
      if (civs.length && !civs.some((c) => (card.civ || []).includes(c))) continue;
      if (g[2] !== 'クリーチャー' && !g[2].split('と').some((r) => (card.races || []).includes(r))) continue;
      for (const q of m[2].matchAll(/[「｢]([^」｣]+)[」｣]/g)) for (const k of KEYWORDS) if (k.re.test(q[1])) out.push(k.key);
    }
    return out;
  }
  /** カードが持つキーワード能力の key の配列 */
  function keywordsOf(card) {
    const d = dataOf(card);
    return d ? d.keywords.slice() : computeKeywords(card);
  }
  function computeKeywords(card) {
    const got = new Set();
    const creature = /クリーチャー/.test(card.type || '');
    for (const t of card.text || []) {
      for (const k of KEYWORDS) if (k.re.test(t)) got.add(k.key);
      const m = /^(WS|MM|AC|TR|SS|SV|TT)[−－―-]/.exec(t);
      if (m) got.add(PREFIX_KEY[m[1]]);
      if (creature) for (const k of [...selfGained(t), ...groupGained(card, t)]) got.add(k);
    }
    // サバイバー：種族がサバイバーなら、それ自体が能力（他のサバイバーと SV 能力を共有する）
    if (creature && (card.races || []).includes('サバイバー')) got.add('sv');
    return KEYWORDS.filter((k) => got.has(k.key)).map((k) => k.key);
  }

  root.DMEffects = { classifyLine, classifyCard, automation, keywordsOf, useData, buildData, computeCard, computeKeywords, textHash, DATA_VERSION, KEYWORDS, TIMINGS, TIMING_LABEL, EFFECTS, SIMPLE };
})(typeof window !== 'undefined' ? window : globalThis);
