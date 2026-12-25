// カードの能力の文から、効果の値（対象・条件・予約・一時効果・相手に選ばせる効果・表向きにする効果）を読み取る。
// 画面（src/app.js）と、効果のデータを書き出す道具（tools/build-effects.js）の両方で使う。ブラウザに依存しない
(function (root) {
  'use strict';
  const CIV_RE = /(光|水|闇|火|自然)の(?:クリーチャー|カード|呪文)/;
  /** 対象の条件を効果テキストから読み取る */
  // 種族の一覧（対象の種族を読むため）。画面・道具の初めに useRaces で渡す
  let RACE_RE = null;
  function useRaces(list) {
    const rs = [...new Set(list)].filter(Boolean).sort((a, b) => b.length - a.length).map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    RACE_RE = rs.length ? new RegExp('(' + rs.join('|') + ')(?=を|1体|[0-9]+体|すべて|と|または|か)', 'g') : null;
  }
  /** 対象の種族（「リビング・デッドを1体」「エンジェル・コマンドとデーモン・コマンドをすべて」）。「」の中は数えない */
  function targetRaces(t) {
    if (!RACE_RE) return [];
    // 「自分のガーディアンを出した時、」などのきっかけの部分は対象ではないので除く
    const plain = t.replace(/「[^」]*」/g, '').replace(/^[^。]*?(?:時|とき)、/, '');
    return [...new Set([...plain.matchAll(RACE_RE)].map((x) => x[1]))];
  }
  function parseTarget(t) {
    const m = (re) => t.match(re);
    // 「自分のシールドが5枚以上あれば」のような条件の枚数は、対象の数ではない
    const cnt = m(/([0-9]+)(?:体|枚)(?!以上|以下)(まで)?/);
    // 「このクリーチャーをバトルゾーンに出した時、」などのきっかけの部分は対象ではない
    const body = t.replace(/「[^」]*」/g, '').replace(/^[^。]*?(?:時|とき)、/, '').replace(/このクリーチャーを/g, '');
    // 「相手のターン中に〜時、」はいつ働くかの条件で、対象の持ち主ではない（巡霊者ソラリオ：自分のクリーチャーをアンタップ）
    // 無双竜機ボルバルザーク：「その後、このターンの後に自分のターンを追加する。〜自分はゲームに負ける」は対象の持ち主ではない
    const ow = t.replace(/(?:相手|自分)のターン中に、?/g, '').replace(/このターンの後に自分のターンを追加する|自分はゲームに負ける/g, '');
    return {
      owner: /相手は、?(?:バトルゾーンにある)?自分自身の/.test(ow) ? 'opp' : /各プレイヤー/.test(ow) ? 'any' : /相手の/.test(ow) && !/自分または相手/.test(ow) ? 'opp' : /自分の/.test(ow) ? 'self' : 'any',
      all: /すべて/.test(t),
      n: cnt ? +cnt[1] : 1, upTo: !!(cnt && cnt[2]) || /てもよい|てよい/.test(t),
      maxPower: (m(/パワー([0-9]+)以下/) || [])[1], minPower: (m(/パワー([0-9]+)以上/) || [])[1], eqPower: (m(/パワー([0-9]+)の(?:クリーチャー|相手)/) || [])[1],
      civ: (m(CIV_RE) || [])[1],
      // 「闇ではないクリーチャー」「光以外のクリーチャー」：その文明を持つカードを除く（悪魔神バロム）
      civNot: (m(/(光|水|闇|火|自然)(?:ではない|以外の)(?:クリーチャー|カード|呪文)/) || [])[1], civs: (m(/((?:光|水|闇|火|自然))または((?:光|水|闇|火|自然))のクリーチャー/) || []).slice(1, 3),
      gear: /クロスギア/.test(t),
      // 「クロスギアを1枚、自分の墓地（マナゾーン）から〜」：バトルゾーン以外から選ぶときもクロスギアだけ（聖騎士リーンカーネル・式神ハンター）
      gearOnly: /クロスギアを[0-9]+枚、/.test(body),
      tapped: /タップされている/.test(t), untapped: /タップされていない/.test(t),
      blocker: /「ブロッカー」を持つ/.test(t), nonEvo: /進化ではない|進化でない/.test(t), evo: /進化クリーチャー/.test(t) && !/進化ではない/.test(t),
      other: /他の/.test(t),
      spell: /呪文(?:カード)?を/.test(t), creature: /クリーチャーを/.test(body),
      races: targetRaces(t),
      // 「種族にドラゴンとあるクリーチャーを」「ドラゴンをすべて」（ディメンジョン・チョーカー）：種族の名前にその語を含むもの
      raceHas: (body.match(/種族に(.+?)とある(?:クリーチャー|カード)を/) || body.match(/(?:^|、)(ドラゴン)を(?:すべて|[0-9]+体)/) || [])[1],
      maxCost: (m(/コスト([0-9]+)以下/) || [])[1], minCost: (m(/コスト([0-9]+)以上/) || [])[1],
      // 効果の元（クロスギアならクロスしたクリーチャー）とくらべたパワー：'lt'＝より小さい、'le'＝同じかそれより小さい
      vsSrcPower: /パワーがこのクリーチャーより小さい/.test(t) ? 'lt' : /これをクロスしたクリーチャーとパワーが同じかそれより小さい/.test(t) ? 'le' : undefined,
    };
  }
  const BUFF_KW = /^(W・ブレイカー|T・ブレイカー|スピードアタッカー|スレイヤー|ブロッカー|パワーアタッカー\+[0-9]+)$/;
  function parseBuff(text) {
    text = String(text).replace(/｢/g, '「').replace(/｣/g, '」').replace(/（[^）]*）|\([^)]*\)/g, '');
    // 「ブロックした時、このクリーチャーのパワーは+4000される」のような誘発するパワーの増減も、そのターンの効果として扱う
    // 「次の自分のターンが始まるまで」（フル・ディフェンサー）は、相手のターンの終わりまで続く一時効果
    const LONG = /(?:自分の)?次の(?:自分の)?ターン(?:が始まるまで|のはじめまで)/;
    const long = LONG.test(text);
    if (long) text = text.replace(LONG, 'このターン');
    if (!/このターン|そのターン/.test(text) && !/(?:時|とき)、このクリーチャーのパワーは\+[0-9]+される。?$/.test(text)) return null;
    // 戦艦男：「このターンにバトルした自分の闇のクリーチャーは、バトルの後、勝っても自分の墓地に置かれる」
    let die = false;
    text = text.replace(/このターンにバトルした自分の(?:(?:光|水|闇|火|自然)の)?クリーチャーは、バトルの後、勝っても自分の墓地に置かれる。?/, () => { die = true; return ''; });
    if (/種族を1つ選ぶ|につき|可能であれば|カードを1枚引|墓地に置かれる|手札から好きな枚数/.test(text)) return null;
    const mod = {};
    let m;
    if ((m = text.match(/パワー(?:は|を|が)、?(?:このターン(?:が終わるまで|の終わりまで)、?)?(?:それぞれ)?(攻撃中)?\+([0-9]+)/))) { if (m[1] || /攻撃中、/.test(text)) mod.atk = +m[2]; else mod.power = +m[2]; }
    if ((m = text.match(/パワーは?[−-]([0-9]+)/))) mod.power = -m[1];
    // 「種族にアーマード・ドラゴンを追加し」（レジェンド・アタッカー）
    if ((m = text.match(/種族に([^、。「」]+?)を追加/))) mod.races = [m[1]];
    const kws = [...new Set([...text.matchAll(/「([^」]+)」(?!を持つ)/g)].map((x) => x[1]).filter((x) => BUFF_KW.test(x)))];
    if (kws.length) mod.kws = kws;
    if (/ブロックされない/.test(text) && !/以下のクリーチャーにブロックされない|攻撃する時ブロックされない|他のクリーチャーにブロックされない/.test(text)) mod.ub = true;
    if (/がタップされていなくても攻撃できる/.test(text)) mod.attackable = true;
    else if (/(?:タップされていない|アンタップされている)クリーチャーを攻撃/.test(text)) mod.untapAtk = true;
    if (/攻撃することができない効果をすべて無視/.test(text)) mod.anyPlayer = 2;
    else if (/相手プレイヤーを攻撃することができる/.test(text)) mod.anyPlayer = 1;
    if (die) mod.dieAfterBattle = true;
    if (long) mod.long = true;
    const note = [...text.matchAll(/「([^」]+)」を得る/g)].map((x) => x[1]).find((x) => !BUFF_KW.test(x) && !/ブロックされない|攻撃できる/.test(x));
    if (note) mod.note = note;
    if (!Object.keys(mod).length) return null;
    // 対象：「このターン」の文か、その前の文から読む
    const sents = text.split('。');
    const i = Math.max(0, sents.findIndex((x) => /このターン|そのターン/.test(x)));
    const tgtText = [sents[i], sents[i - 1] || ''].find((x) => /(自分|相手)の.*?クリーチャー|このクリーチャー|(自分|相手)の.+?はすべて/.test(x)) || '';
    const base = { mod };
    if (/このクリーチャー(?:は|の|に)/.test(tgtText) && !/選/.test(tgtText)) return { ...base, who: 'self' };
    m = tgtText.match(/(自分|相手)の(他の)?(.*?)クリーチャー(?:を)?(?:([0-9]+)体(まで)?|すべて|はすべて|は|に|の)/);
    let spec = '', owner = 'self', n = 0, upTo = false, other = false;
    if (m) { owner = m[1] === '相手' ? 'opp' : 'self'; other = !!m[2]; spec = m[3]; n = m[4] ? +m[4] : 0; upTo = !!m[5] || /てもよい|てよい/.test(tgtText); }
    else if ((m = tgtText.match(/(自分|相手)の(.+?)はすべて/))) { owner = m[1] === '相手' ? 'opp' : 'self'; spec = m[2]; }
    else if (tgtText) return null;
    if (/選/.test(tgtText) && !n) n = 1;
    return { ...base, who: n ? 'pick' : 'all', owner, other, spec, n, upTo };
  }
  const DELAY_RE = /(?:この|その|自分の)ターンの終わりに、?/;
  /** 誘発した行を、その場で処理する部分と、ターンの終わりに予約する部分に分ける。{ imm, delayed } */
  function splitDelayed(text) {
    const m = String(text).match(DELAY_RE);
    if (!m || /終わりまで/.test(text.slice(m.index, m.index + 12))) return null;
    if (/^(?:相手のクリーチャーが攻撃した時|自分のシールドを相手のクリーチャーがブレイクした時)/.test(text)) return null; // ターンの終わりの処理でまとめて判定
    return { imm: text.slice(0, m.index).replace(/[、]$/, ''), delayed: text.slice(m.index + m[0].length) };
  }
  /** 行のうち、相手（や各プレイヤー）が選ぶ部分を読む。{ mine: 自分の部分の手順 | null, asks: [{ kind, n, f, text }], desc } 読み取れなければ null */
  function parseAsk(text) {
    if (/てもよい|てよい|残りを|1体ずつ選ぶ。その後|手札から(?:クリーチャーを)?[0-9]+体(?:まで)?選び|見ないで|につき|同じ数のシールド|数字/.test(text)) return null;
    const asks = [];
    let mine = null, m;
    // 「このターン、相手のクリーチャーが破壊された時、」で始まるもの（崩壊と灼熱の牙）は、その時に聞く（個別の処理）
    if (/^このターン、相手のクリーチャーが破壊された時/.test(text)) return null;
    // 腐敗勇騎ドルマークス：自分も相手も、クリーチャー1体を破壊し、マナを1枚墓地へ
    if (/自分のクリーチャー1体を破壊し、カードを1枚自分のマナゾーンから墓地に置く。その後、相手は自身のクリーチャーを1体破壊し、自身のマナゾーンからカードを1枚選んで墓地に置く/.test(text)) {
      return { mine: [{ kind: 'destroy', n: 1 }, { kind: 'manaToGrave', n: 1 }],
        asks: [{ kind: 'destroy', n: 1, f: {}, text: '自分のクリーチャーを1体選んで破壊する' }, { kind: 'manaToGrave', n: 1, f: {}, text: 'マナゾーンのカードを1枚選んで墓地に置く' }] };
    }
    if ((m = text.match(/相手は、?(?:バトルゾーンにある|バトルゾーンから)?(?:自身|自分自身)の(タップされていない)?クリーチャーを1体選び、?(破壊する|持ち主の墓地に置く|持ち主のマナゾーンに置く|持ち主の手札に戻す)/))) {
      asks.push({ kind: { 破壊する: 'destroy', 持ち主の墓地に置く: 'toGrave', 持ち主のマナゾーンに置く: 'toMana', 持ち主の手札に戻す: 'bounce' }[m[2]], n: 1, f: { untapped: !!m[1] }, text: `自分の${m[1] ? 'タップされていない' : ''}クリーチャーを1体選び、${m[2]}` });
      const my = text.match(/自分の(タップされていない)?クリーチャーを1体破壊する。その後、/);
      if (my) mine = { kind: 'destroy', untapped: !!my[1] };
    }
    // 薔薇公爵ハザリア：相手は自分自身のクリーチャーを1体破壊する（選ぶのは相手）
    if (!asks.length && /相手は(?:自身|自分自身)のクリーチャーを1体破壊する/.test(text)) asks.push({ kind: 'destroy', n: 1, f: {}, text: '自分のクリーチャーを1体選んで破壊する' });
    // クライシス・ボーラー：バトルゾーンかマナゾーンから自分のカードを1枚
    if (/相手は、?バトルゾーンかマナゾーンから(?:自身|自分自身)のカードを1枚選び、持ち主の墓地に置く/.test(text)) asks.push({ kind: 'battleOrManaToGrave', n: 1, f: {}, text: 'バトルゾーンかマナゾーンから自分のカードを1枚選んで墓地に置く' });
    // 生命剥奪：クリーチャー1体か、シールド1枚（そのS・トリガーは使えない）
    if (/相手は、?バトルゾーンにある(?:自身|自分自身)のクリーチャー1体か、(?:自身|自分自身)のシールドを1枚選び、それを持ち主の墓地に置く/.test(text)) asks.push({ kind: 'creatureOrShieldToGrave', n: 1, f: {}, text: '自分のクリーチャー1体か、シールド1枚を選んで墓地に置く（S・トリガーは使えない）' });
    // ドリル・スコール：自分のマナを1枚墓地に置き、その後、相手もマナを1枚選んで墓地に置く
    if (/^カードを1枚、自分のマナゾーンから自分の墓地に置く。その後、相手はカードを1枚、(?:自身|自分自身)のマナゾーンから選び、持ち主の墓地に置く/.test(text)) {
      return { mine: { kind: 'manaToGrave', n: 1 }, asks: [{ kind: 'manaToGrave', n: 1, f: {}, text: 'マナゾーンのカードを1枚選んで墓地に置く' }] };
    }
    // 猿神兵アッシュ：相手はカードを1枚自身のマナゾーンから選び、墓地に置く
    if (/相手はカードを1枚(?:自身|自分自身)のマナゾーンから選び、墓地に置く/.test(text)) asks.push({ kind: 'manaToGrave', n: 1, f: {}, text: 'マナゾーンのカードを1枚選んで墓地に置く' });
    if ((m = text.match(/相手は(?:自身|自分自身)の手札を([0-9]+)枚選び、?捨てる/))) asks.push({ kind: 'discard', n: +m[1], f: {}, text: `手札を${m[1]}枚選んで捨てる` });
    if ((m = text.match(/相手は自分自身のマナゾーンからカードを1枚選び、持ち主の墓地に置く/)) && !/その後、相手は自分自身のシールド/.test(text)) asks.push({ kind: 'manaToGrave', n: 1, f: {}, text: 'マナゾーンのカードを1枚選んで墓地に置く' });
    // 各プレイヤー：自分も選ぶ
    if ((m = text.match(/各プレイヤーは、?(?:カードを([0-9]+)枚、自身のマナゾーンから選び|自分自身のマナゾーンから(火以外の)?カードを([0-9]+)枚(?:ずつ)?選び)、それぞれの(墓地に置く|手札に戻す)/))) {
      const n = +(m[1] || m[3]), kind = m[4] === '墓地に置く' ? 'manaToGrave' : 'manaToHand', civNot = m[2] ? '火' : null;
      asks.push({ kind, n, f: { civNot }, text: `マナゾーンの${civNot ? '火以外の' : ''}カードを${n}枚選んで${m[4] === '墓地に置く' ? '墓地に置く' : '手札に戻す'}` });
      mine = { kind, n, civNot };
    }
    // シュトラ：各プレイヤーはカードを1枚、自身のマナゾーンから手札に戻す
    if ((m = text.match(/各プレイヤーはカードを([0-9]+)枚、自身のマナゾーンから手札に戻す/))) { asks.push({ kind: 'manaToHand', n: +m[1], f: {}, text: `マナゾーンのカードを${m[1]}枚選んで手札に戻す` }); mine = { kind: 'manaToHand', n: +m[1] }; }
    if (/各プレイヤーは自分自身のシールドを1枚ずつ選び、持ち主の墓地に置く/.test(text)) { asks.push({ kind: 'shieldToGrave', n: 1, f: {}, text: 'シールドを1枚選んで墓地に置く' }); mine = { kind: 'shieldToGrave', n: 1 }; }
    if (!asks.length) return null;
    return { mine, asks };
  }
  /** 「自分のシールドが5枚以上あれば、」などの前提条件を切り出す。{ cond, body } */
  function splitCond(text) {
    const m = String(text).match(/(?:^|、|−)([^、。−]*?(?:であれば|あれば|ならば|場合|多ければ))、/);
    if (!m || /そうした|そうしなければ|しかいない|それ以下の|それが|そのカードが|選んだ|そのクリーチャー/.test(m[1])) return null;
    return { cond: m[1], body: text.replace(m[1] + '、', '') };
  }
  /** 「〜てもよい。そうした場合、〜」（コストを払って効果） */
  const isCostLine = (t) => /てもよい。そうした(?:場合|なら|ら)、|てよい。そうした(?:場合|なら|ら)、/.test(t);
  /** 表向きにしたカードの振り分け。{ n, spec, yes, no } */
  function parseReveal(text) {
    const dest = (t) => (/手札に加え/.test(t) ? 'hand' : /バトルゾーンに出す|^出す/.test(t) ? 'battle' : /墓地に置/.test(t) ? 'grave' : /マナゾーンに置/.test(t) ? 'mana' : null);
    let m = text.match(/上から([0-9]+)枚を(?:すべてのプレイヤーに見せる|表向きにする|表向きにしてもよい)。その中(?:の|から)(.+?)をすべて自分の手札に加え、それ以外(?:のカード)?を自分の墓地に置く/);
    if (m) return { n: +m[1], spec: m[2], yes: 'hand', no: 'grave' };
    if (/カード名を1つ選/.test(text)) return null;
    m = text.match(/上から1枚目を表向きに(?:する|してもよい)。(?:それ|そのカード)が(.+?)(?:であれば|なら)、?(.+?)(?:。|、)(?:それ以外のカードであれば|そうでなければ|[^、。]+?でなければ)、?(.+?)。/);
    if (m && dest(m[2]) && dest(m[3])) return { n: 1, spec: m[1], yes: dest(m[2]), no: dest(m[3]) };
    return null;
  }

  root.DMParse = { useRaces, targetRaces, CIV_RE, parseTarget, BUFF_KW, parseBuff, DELAY_RE, splitDelayed, parseAsk, splitCond, isCostLine, parseReveal };
})(typeof window !== 'undefined' ? window : globalThis);
