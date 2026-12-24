// 画面の通し確認（ブラウザを使う）。npm run test:e2e
//  - 事前に: npm install && npx playwright install chromium（または CHROME_PATH に Chrome の場所を指定）
//  - 対戦は ?net=local（同じブラウザのタブ同士）で確認する。Firebase には接続しない
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css' };

let failures = 0;
const T0 = Date.now();
// E2E_TIME=1 で、確認ごとに始めてからの秒数を出す（遅い所を探す時に）
const check = (cond, label) => { console.log(`${cond ? '✓' : '✗'} ${process.env.E2E_TIME ? `[${((Date.now() - T0) / 1000).toFixed(0)}s] ` : ''}${label}`); if (!cond) failures++; };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
        const idx = path.join(p, 'index.html');
        if (fs.existsSync(idx)) { res.writeHead(200, { 'content-type': TYPES['.html'] }); return res.end(fs.readFileSync(idx)); }
        res.writeHead(404); return res.end();
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
      res.end(fs.readFileSync(p));
    });
    server.listen(0, () => resolve(server));
  });
}

(async () => {
  const server = await serve();
  const base = `http://localhost:${server.address().port}/`;
  // 山札の並び・先攻などを固定する（E2E_SEED=random で毎回ばらばら、E2E_SEED=数 で指定）
  const SEED = process.env.E2E_SEED === 'random' ? 0 : Number(process.env.E2E_SEED) || 42; // 42：省略する確認がない並び
  const NETQ = '?net=local' + (SEED ? '&seed=' + SEED : '');
  console.log('（山札の並び：' + (SEED ? 'seed ' + SEED : 'ばらばら') + '）');
  // 裏になった画面の描画（requestAnimationFrame）やタイマーが間引かれると、クリックの前の「動きが止まるのを待つ」が毎回数秒かかるので止める
  const args = ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args } : { args });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
  const errors = [];
  // 手動操作（カードを好きな場所へ動かすメニュー）は初期はオフ。テストでは使うので、まだ決めていなければオンにしておく
  // 画面ごとの利用者IDも固定する（山札の切り混ぜに使われるため。seed を固定した時だけ）
  let pageNo = 0, frontPage = null;
  const page = async () => {
    const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message));
    // 操作する画面を前に出す（裏のタブは描画が間引かれ、クリック前の「動きが止まるのを待つ」が毎回数秒かかる）
    for (const m of ['click', 'check', 'uncheck', 'fill', 'dblclick', 'hover']) {
      const f = p[m].bind(p);
      p[m] = async (...a) => { if (frontPage !== p) { frontPage = p; await p.bringToFront().catch(() => {}); } return f(...a); };
    }
    // E2E_TIME=1：2.5秒以上かかった画面の操作を出す（遅い所を探す時に）
    if (process.env.E2E_TIME) for (const m of ['click', 'waitForSelector', 'waitForFunction', 'isVisible', 'isEnabled', 'textContent', 'evaluate', 'fill', 'check', 'goto', 'reload', 'dispatchEvent', 'screenshot']) {
      const f = p[m].bind(p);
      p[m] = async (...args) => { const t = Date.now();
        try { return await f(...args); } finally { const d = Date.now() - t; if (d > (+process.env.E2E_SLOW || 2500)) console.log(`  SLOW ${m} ${(d / 1000).toFixed(1)}s ${String(args[0]).slice(0, 90)}`); } };
    }
    const fixedUid = SEED ? 'local-e2e' + (++pageNo) : '';
    await p.addInitScript((u) => { localStorage.setItem('dm-test-free', 'on'); if (localStorage.getItem('dm-manual-ops') === null) localStorage.setItem('dm-manual-ops', 'on'); if (u && !sessionStorage.getItem('dm-local-uid')) sessionStorage.setItem('dm-local-uid', u); }, fixedUid);
    return p;
  };
  try {
    // ---- 開封・所持・デッキ・レシピ ----
    const A = await page();
    await A.goto(base + NETQ);
    await A.evaluate(() => localStorage.clear()); await A.reload();
    // ---- ホーム・遊び方 ----
    check(await A.textContent('#tabs button.on') === 'ホーム' && (await A.textContent('#view')).includes('デュエマで対戦しよう'), '最初にホームが出る');
    check(await A.locator('.g-pair .deck-item').count() === 3 && (await A.textContent('.g-stats .stat >> nth=0')).startsWith('0'), 'ホームに最初から入っているデッキと今の状況が出る');
    for (const [btn, tab] of [['対戦へ', '対戦'], ['デッキへ', 'デッキ'], ['開封へ', '開封']]) {
      await A.click('#tabs button:has-text("ホーム")'); await A.click(`.g-start button:has-text("${btn}")`);
      check(await A.textContent('#tabs button.on') === tab, `ホームの「${btn}」で${tab}タブに移る`);
    }
    await A.click('#tabs button:has-text("遊び方")');
    await A.waitForFunction(() => [...document.querySelectorAll('.g-fig img')].every((i) => i.complete));
    check(await A.locator('.g-fig').count() === 8 && await A.evaluate(() => [...document.querySelectorAll('.g-fig img')].every((i) => i.naturalWidth > 0)), '操作説明の図がすべて表示される');
    await A.click('.g-toc button:has-text("保存とリセット")');
    check(await A.evaluate(() => window.scrollY > 500), '目次を押すと、その見出しまで進む');
    await A.click('.g-guide > .seg button:has-text("デュエマのルール")');
    check(await A.evaluate(() => window.scrollY === 0) && await A.locator('.g-guide .g-sec').count() === 8, '説明を切り替えると、ページの上から出る');
    await A.click('button:has-text("すべてのキーワード能力を見る")');
    check(await A.isVisible('#modal .kwbox') && !(await A.isVisible('#modal button:has-text("この能力で一覧を絞り込む")')), 'ルールの説明からキーワード能力の説明を開ける（絞り込みのボタンは出ない）');
    await A.click('#modal button:has-text("閉じる")');
    await A.click('.g-guide > .seg button:has-text("クラシック05の仕様")');
    check(await A.evaluate(() => { const r = JSON.parse(document.getElementById('data-regulation').textContent); return document.querySelectorAll('.g-cards li').length === r.restricted.length + r.helper.length; }), '制限カード・お助けカードがすべて並ぶ');
    await A.click('.g-cards button >> nth=0'); check((await A.textContent('#modal')).includes('制限カード'), '制限カードを押すとカードの詳細が出る');
    await A.click('#modal button:has-text("閉じる")');
    await A.click('#tabs button:has-text("開封")');
    await A.click('button:has-text("開封する")'); await A.waitForTimeout(300);
    check(await A.locator('.card').count() > 0, '1パック開封でカードが出る');
    await A.click('#tabs button:has-text("所持リスト")');
    check(await A.locator('.cards .card').count() >= 47, '所持リストに開封分とパック以外が並ぶ');
    {
      await A.locator('.filters input[type=search]').fill('ブロッカー'); await A.waitForTimeout(400);
      const t = A.locator('.cards .card').first();
      await t.hover(); await A.waitForTimeout(100);
      check(await A.isVisible('#tip.on'), '所持リストでもカードにマウスを乗せると詳細が出る');
      await t.click(); await A.waitForTimeout(100);
      await A.click('#modal .kw-link >> nth=0'); await A.waitForTimeout(100);
      check(await A.isVisible('#modal .kw-help'), '所持リストのカード詳細でキーワード能力を押すと説明が出る');
      await A.click('#modal button:has-text("閉じる")');
      await A.locator('.filters input[type=search]').fill(''); await A.waitForTimeout(400);
    }
    {
      // 日本語の変換中は一覧を描き直さない（描き直すと変換前の文字が確定してしまう）
      const box = A.locator('.filters input[type=search]');
      await box.click();
      const cdp = await A.context().newCDPSession(A);
      await cdp.send('Input.imeSetComposition', { text: 'じゅもん', selectionStart: 4, selectionEnd: 4 }); await A.waitForTimeout(600);
      const stillSame = await A.evaluate(() => document.activeElement && document.activeElement.type === 'search' && document.activeElement.value === 'じゅもん');
      await cdp.send('Input.insertText', { text: '呪文' }); await A.waitForTimeout(600);
      check(stillSame && (await box.inputValue()) === '呪文', '検索欄は日本語の変換中に確定されず、変換後の文字で検索する');
      await box.fill(''); await A.waitForTimeout(400);
      await A.selectOption('.filters select >> nth=5', 'エンジェル・コマンド'); await A.waitForTimeout(200);
      const races = await A.locator('.cards .card div.meta').allTextContents();
      check(races.length > 0 && races.every((t) => t.includes('エンジェル・コマンド')), '種族のフィルターで、その種族を持つカード（複数種族のカードも）が出る');
      await A.selectOption('.filters select >> nth=5', ''); await A.waitForTimeout(200);
    }
    await A.click('#tabs button:has-text("デッキ")');
    check(await A.locator('.deck-item .chip.starter').count() === 3, '構築済みデッキ3つ（DMC-05〜07）が最初から入っている');
    await A.click('.deck-item:has-text("DMC-07") button:has-text("削除")'); await A.click('#modal button:has-text("削除する")'); await A.reload(); await A.click('#tabs button:has-text("デッキ")');
    check(await A.locator('.deck-item .chip.starter').count() === 2, '構築済みデッキを削除でき、開き直しても戻らない');
    await A.click('#tabs button:has-text("集計・データ")'); await A.click('button:has-text("所持・履歴・集計をリセット")'); await A.click('#modal button:has-text("リセットする")');
    await A.click('#tabs button:has-text("デッキ")');
    check(await A.locator('.deck-item .chip.starter').count() === 3, 'リセットすると構築済みデッキがまた入る');
    check(!(await A.textContent('.deck-list')).includes('DMC-08'), 'DMC-08は初期デッキに入らない');
    // ランダムに作る：火だけを選ぶと、火の単色カードで40枚（制限・お助けの違反なし）。名前は空の下書き
    await A.click('button:has-text("ランダムに作る")'); await A.click('#modal label.check:has-text("火") input'); await A.click('#modal button:has-text("作る")'); await A.waitForTimeout(300);
    const rnd = await A.evaluate(() => { const cs = JSON.parse(document.getElementById('data-cards').textContent).cards; const by = Object.fromEntries(cs.map((c) => [c.id, c]));
      const ids = [...document.querySelectorAll('.deck-side .deck-row .link')].map((b) => b.dataset.cid); return { total: document.querySelector('.deck-side b').textContent, civOk: ids.every((id) => by[id].civ.length === 1 && by[id].civ[0] === '火'), kinds: ids.length, name: document.querySelector('.deck-side input.text').value, issues: !!document.querySelector('.reg-issues') }; });
    check(rnd.total.startsWith('40 / 40') && rnd.civOk && !rnd.issues && rnd.name === '' && rnd.kinds > 10, `ランダムに作る：火の単色だけで40枚、制限違反なし、名前は空（${rnd.kinds}種類）`);
    await A.click('.deck-side button:has-text("もう一度ランダムに作る")'); await A.click('#modal button:has-text("選び直す")'); await A.waitForTimeout(300);
    check((await A.textContent('.deck-side b')).startsWith('40 / 40'), 'ランダムに作る：下書きの画面から選び直せる');
    await A.click('.deck-side button:has-text("戻る")'); await A.waitForTimeout(200);
    if (await A.isVisible('#modal.on')) { await A.locator('#modal button').filter({ hasNotText: /やめる|続ける/ }).first().click(); await A.waitForTimeout(200); }
    await A.click('button:has-text("新しいデッキを作る")');
    await A.fill('.deck-edit input[type=search]', 'スパイラル・ゲート'); await A.waitForTimeout(400);
    await A.locator('.deck-edit .cards .card').first().click(); await A.locator('.deck-edit .cards .card').first().click();
    await A.hover('.deck-edit .cards .card >> nth=0'); await A.waitForTimeout(150);
    check(await A.isVisible('#tip.on') && (await A.textContent('#tip')).includes('スパイラル・ゲート'), 'デッキ作成画面でカードにマウスを乗せると詳細が出る');
    await A.click('.help-btn'); await A.waitForTimeout(100);
    await A.click('#modal .kw-list button:has-text("W・ブレイカー")'); await A.waitForTimeout(100);
    check((await A.textContent('#modal .kw-body')).includes('2枚ブレイク'), 'デッキ作成画面の「？ 説明」でキーワード能力の説明が見られる');
    await A.click('#modal button:has-text("この能力で一覧を絞り込む")'); await A.waitForTimeout(200);
    check(await A.locator('.deck-edit .filters select').nth(4).inputValue() === 'wbreaker' && !(await A.isVisible('#modal.on')), '説明の窓からその能力で一覧を絞り込める');
    await A.selectOption('.deck-edit .filters select >> nth=4', ''); await A.waitForTimeout(100);
    await A.mouse.move(1, 1);
    check((await A.textContent('.deck-side')).includes('×1'), '制限カードは2枚目を入れられない');
    await A.click('.deck-row button.mini:has-text("−")');
    await A.fill('.deck-edit input[type=search]', 'ルビー・グラス'); await A.waitForTimeout(400);
    check((await A.textContent('.deck-edit .cards')).includes('紅玉草'), 'カード名の読み（ルビ）でも検索できる');
    await A.fill('.deck-edit input[type=search]', ''); await A.waitForTimeout(400);
    const kwSel = A.locator('.deck-edit .filters select').filter({ has: A.locator('option:text-is("チャージャー")') });
    check(await kwSel.count() === 1 && await kwSel.locator('option').first().textContent() === 'すべて', 'デッキ作成画面にキーワード能力のプルダウンがある（選択肢に件数は出さない）');
    const allN = await A.locator('.deck-edit .cards .card').count();
    await kwSel.selectOption({ label: 'チャージャー' }); await A.waitForTimeout(300);
    const kwTxt = await A.textContent('.deck-edit .cards');
    check(await A.locator('.deck-edit .cards .card').count() === 15 && !kwTxt.includes('アクア・チャージャー') && allN > 15, 'キーワード能力を選ぶと、そのキーワードを持つカードだけに絞られる');
    await kwSel.selectOption(''); await A.waitForTimeout(300);
    check(await A.locator('.deck-edit .cards .card').count() === allN, 'キーワード能力を「すべて」に戻すと絞り込みが外れる');
    const tiles = A.locator('.deck-edit .cards .card');
    for (let i = 0; i < 12 && (await A.textContent('.deck-side b')).trim() !== '40 / 40枚'; i++) for (let k = 0; k < 4; k++) await tiles.nth(i).click();
    await A.fill('input[data-keep=deckname]', 'テスト'); await A.click('.deck-side .save-btn'); await A.waitForTimeout(200);
    if (await A.isVisible('#modal.on')) await A.click('#modal button:has-text("このまま保存")');
    await A.waitForTimeout(200);
    check(await A.locator('.deck-item').count() === 4, 'デッキを保存できる（構築済み3つ＋作ったデッキ）');
    await A.click('.seg button:has-text("デッキレシピ")');
    check(await A.locator('.deck-item').count() === 1, 'デッキ保存時にレシピにも登録される');

    // ---- 対戦 ----
    await A.evaluate(() => localStorage.setItem('dm-name', 'たろう'));
    await A.click('#tabs button:has-text("対戦")'); await A.waitForSelector('button:has-text("部屋を作る")');
    check(await A.locator('.seg').count() === 0, '部屋を作る前にルールは選ばない（部屋を作るボタンだけ）');
    await A.click('button:has-text("部屋を作る")');
    await A.waitForSelector('.room-code'); const code = await A.textContent('.room-code');
    const B = await page();
    await B.goto(base + '?net=local&room=' + code); await B.waitForSelector('.room-code');
    // 2人とも DMC-06（青銅の鎧が入っている）で着席
    const pickDeck = (pg) => pg.evaluate(() => { const sel = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.text.includes('DMC-06'))); const o = [...sel.options].find((o) => o.text.includes('DMC-06')); sel.value = o.value; sel.dispatchEvent(new Event('change')); });
    // 使えるデッキのルール：初期は自由ルール。部屋主だけが切り替えられ、着席していた人は着席が解除される
    check(await A.inputValue('.rule-select') === 'free' && await B.locator('.rule-select').count() === 0 && (await B.textContent('.rule-box')).includes('自由ルール'), '部屋は自由ルールで始まり、ルールを切り替えられるのは部屋主だけ');
    await pickDeck(A); await A.click('button:has-text("着席する")'); await A.waitForTimeout(200);
    check(await A.isVisible('button:has-text("席を離れる")') && await A.isDisabled('select.seat-locked'), '着席するとデッキの選択が固定され、「席を離れる」が出る');
    await A.click('button:has-text("席を離れる")'); await A.waitForTimeout(200);
    check(await A.isVisible('button:has-text("着席する")'), '「席を離れる」で着席を取り消せる');
    await pickDeck(A); await A.click('button:has-text("着席する")'); await A.waitForTimeout(200);
    await A.selectOption('.rule-select', 'owned'); await A.click('#modal button:has-text("変更する")'); await A.waitForTimeout(300);
    check(await A.isVisible('button:has-text("着席する")') && (await B.textContent('.rule-box')).includes('所持カードのみ'), 'ルールを変えると着席が解除され、相手の画面のルールも変わる');
    await A.selectOption('.rule-select', 'free'); await A.waitForTimeout(300);
    check((await B.textContent('.rule-box')).includes('自由ルール'), '着席している人がいなければ、確認なしでルールを戻せる');
    await pickDeck(A); await A.click('button:has-text("着席する")'); await B.waitForTimeout(150); await pickDeck(B); await B.click('button:has-text("着席する")'); await A.waitForTimeout(300);
    const P = (await A.isEnabled('button:has-text("ターン終了")')) ? A : B, O = P === A ? B : A;
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '着席後、2人の盤面が一致');
    // ---- 観戦：3人目は観戦者。対戦用の全画面表示で、操作メニューは出ず、伏せられたカードはマウスを乗せると見える ----
    const C = await page();
    await C.goto(base + '?net=local&room=' + code); await C.evaluate(() => localStorage.setItem('dm-name', 'みる')); await C.reload(); await C.waitForSelector('.duel-wrap');
    check(await C.isVisible('.spect-chip') && await C.locator('.side').count() === 2 && !(await C.isVisible('button:has-text("ターン終了")')), '観戦者は対戦用の全画面表示で「観戦中」と出て、操作ボタンはない');
    await C.click('.side.opp .hand-zone .bcard >> nth=0'); await C.waitForTimeout(150);
    check(!(await C.isVisible('#bmenu')), '観戦者がカードを押しても操作のメニューは出ない');
    await C.hover('.side.opp .shield-zone .bcard >> nth=0'); await C.waitForTimeout(150);
    check(await C.isVisible('#tip.on'), '観戦者は伏せられたシールドにマウスを乗せると中身が見える');
    await P.hover('.side.opp .hand-zone .bcard >> nth=0'); await P.waitForTimeout(150);
    check(!(await P.isVisible('#tip.on')), '対戦中のプレイヤーには相手の手札の中身は見えない');
    await P.mouse.move(1, 1);
    await C.fill('input[data-keep=chat]', 'がんばれ'); await C.press('input[data-keep=chat]', 'Enter'); await P.waitForTimeout(300);
    check((await P.textContent('.battle-log, .duel-wrap')).includes('みる（観戦）: がんばれ'), '観戦者のチャットには名前が出る');
    check(await A.textContent('[data-digest]') === await C.textContent('[data-digest]'), '観戦者の盤面も一致');
    await C.close();
    const menu = async (pg, sel, item) => { await pg.waitForFunction(() => !window.__dmState || !window.__dmState().locked, null, { timeout: 8000 }).catch(async () => console.log('LOCKED', await pg.evaluate(() => window.__dmState().why))); await pg.click(sel); await pg.waitForSelector('#bmenu'); await pg.click(`#bmenu button:has-text("${item}")`); await pg.waitForTimeout(150); };
    // 出ていれば押す（押す前に消えた・描き直された時は、待ち続けずに次へ進む）
    const clickIf = async (pg, sel, timeout = 3000) => { const b = pg.locator(sel).first(); if (!(await b.isVisible().catch(() => false))) return false; await b.click({ timeout }).catch(() => {}); return true; };
    // 出ている間、押し続ける（効果の「この効果を使わない」を片付けるなど。最大20回）
    const drain = async (pg, sel, wait = 200) => { for (let i = 0; i < 20; i++) { if (!(await clickIf(pg, sel))) return; await pg.waitForTimeout(wait); } };
    /** 名前のカードを山札から（シャッフル次第で手札にあれば手札から）バトルゾーンか手札へ。to：'battle'|'hand' */
    const fetchCard = async (pg, nm, to) => {
      const inHand = pg.locator(`.side.me .hand-zone .bcard:has-text("${nm}")`);
      if (await inHand.count()) {
        if (to === 'hand') return;
        await inHand.first().click(); await pg.waitForSelector('#bmenu');
        if (await pg.isEnabled('#bmenu button:has-text("召喚する")')) {
          await pg.click('#bmenu button:has-text("召喚する")');
          await pg.click('#modal button:has-text("コストを支払わずに")'); await pg.waitForTimeout(300); return;
        }
        // 攻撃の後で召喚できないときは、山札に戻して山札から出す（手動の操作）
        await pg.click('#bmenu button:has-text("山札の上に戻す")'); await pg.waitForTimeout(200);
      }
      // 山札になければ、マナ・シールドから戻してから出す（山札の並び次第で、使うカードが最初のシールドやマナに入っていることがある）
      const where = await pg.evaluate((name) => {
        const { state: s, me } = window.__dmState(), p = s.players[me];
        const at = (zone) => p[zone].findIndex((x) => s.nameOf(x.id) === name);
        return at('deck') >= 0 ? null : at('mana') >= 0 ? { zone: 'mana', k: p.mana[at('mana')].k } : at('shield') >= 0 ? { zone: 'shield', i: at('shield') } : null;
      }, nm);
      if (where && where.zone === 'mana') {
        if (await pg.isVisible('.pile-list')) await pg.click('#modal button.btn.primary:has-text("閉じる")');
        // マナのタイルは文明の色だけで名前が出ないことがあるので、カードの識別子で探す
        await pg.locator(`.side.me .mana-zone .mana-tile[data-k="${where.k}"]`).first().click(); await pg.waitForTimeout(200);
        // マナが少ない時などは、マナゾーンの一覧の窓が開く：その中のカードを押す
        if (!(await pg.isVisible('#bmenu')) && await pg.isVisible('#modal.on')) await pg.locator(`#modal.on .clickable:has-text("${nm}"), #modal.on .deck-row:has-text("${nm}")`).first().click();
        await pg.waitForSelector('#bmenu');
        await pg.click('#bmenu button:has-text("手札に戻す")'); await pg.waitForTimeout(200); return fetchCard(pg, nm, to);
      }
      if (where && where.zone === 'shield') {
        if (await pg.isVisible('.pile-list')) await pg.click('#modal button.btn.primary:has-text("閉じる")');
        await menu(pg, `.side.me .shield-zone .bcard >> nth=${where.i}`, '山札の上に置く'); await pg.waitForTimeout(200);
      }
      if (!(await pg.isVisible('.pile-list'))) await menu(pg, '.side.me .pile >> nth=0', '山札をすべて見る');
      await pg.click(`.pile-list .deck-row:has-text("${nm}") >> nth=0`); await pg.waitForSelector('#bmenu');
      await pg.click(`#bmenu button:has-text("${to === 'battle' ? 'バトルへ' : '手札へ'}")`); await pg.waitForTimeout(150);
      await pg.click('#modal button.btn.primary:has-text("閉じる")'); await pg.waitForTimeout(300);
    };
    const mvN = (pg, k) => pg.evaluate((x) => (window.__mv || {})[x] || 0, k);
    // 手動操作をオフにすると、カードのメニューから手動の項目が消える（切り替えは「手動操作」の欄）
    await P.click('.manual-toggle'); await P.uncheck('.manual-switch input'); await P.waitForTimeout(100);
    await P.click('.side.me .hand-zone .bcard >> nth=0'); await P.waitForSelector('#bmenu');
    const offMenu = await P.textContent('#bmenu');
    check(!offMenu.includes('墓地に捨てる') && !offMenu.includes('山札の上に戻す') && offMenu.includes('マナチャージ'), '手動操作がオフなら、手札のメニューは召喚・マナチャージなどだけになる');
    await P.keyboard.press('Escape'); await P.mouse.click(5, 5);
    await P.check('.manual-switch input'); await P.click('.manual-toggle'); await P.waitForTimeout(100);
    await P.click('.side.me .hand-zone .bcard >> nth=0'); await P.waitForSelector('#bmenu');
    check((await P.textContent('#bmenu')).includes('墓地に捨てる'), '手動操作をオンに戻すと、手動の項目がまた出る');
    await P.keyboard.press('Escape'); await P.mouse.click(5, 5);
    // 召喚（コストを支払わずに）→ 次のターンに攻撃してシールドを選ぶ
    await menu(P, '.side.me .pile >> nth=0', '山札をすべて見る');
    check(await P.locator('.pile-list .deck-row button').count() === 0, '山札の一覧には操作ボタンを並べない（カードを押して選ぶ）');
    const mana0 = await P.locator('.side.me .mana-zone .mana-tile').count();
    if (await P.locator('.side.me .hand-zone .bcard:has-text("青銅の鎧")').count()) await P.click('#modal button.btn.primary:has-text("閉じる")');
    await fetchCard(P, '青銅の鎧', 'battle');
    const manaOK = async () => (await P.locator('.side.me .mana-zone .mana-tile').count()) === mana0 + 1;
    for (let i = 0; i < 30 && !(await manaOK()); i++) await P.waitForTimeout(100);
    check(await P.locator('.side.me .battle-zone .bcard').count() === 1, '山札からバトルゾーンへ出せる');
    const ok = (await manaOK()) && !(await P.isVisible('.effect-panel'));
    if (!ok) console.log('  マナ', await P.locator('.side.me .mana-zone .mana-tile').count(), '期待', mana0 + 1, 'パネル', await P.isVisible('.effect-panel') ? await P.textContent('.effect-panel') : 'なし', 'モーダル', await P.isVisible('#modal.on'));
    check(ok, '選ぶもののない効果（青銅の鎧）は出した時点ですぐ処理される');
    check(await mvN(P, 'summon') >= 1 && await mvN(O, 'summon') >= 1, 'バトルゾーンに出たカードは、両方の画面で飛んでくる動きが出る');
    // 一時効果を手動で付ける（このターンだけ）
    const pw0 = await P.textContent('.side.me .battle-zone .bcard .bc-bottom');
    await menu(P, '.side.me .battle-zone .bcard >> nth=0', '一時効果を付ける');
    await P.fill('#modal input[type=number] >> nth=0', '3000'); await P.dispatchEvent('#modal input[type=number] >> nth=0', 'change');
    await P.click('#modal button.btn.primary:has-text("付ける")'); await P.waitForTimeout(250);
    check(await O.locator('.side.opp .battle-zone .bcard .tmp-on').count() === 1 && (await P.textContent('.side.me .battle-zone .bcard .bc-bottom')) !== pw0, '一時効果を付けるとパワーが変わり、相手の画面にも印が出る');
    // ターンの終わりの処理：エグゼドライブ（自分のターンの終わりに手札に戻す）
    await fetchCard(P, '襲撃者エグゼドライブ', 'battle');
    check((await P.textContent('.turnend-note')).includes('エグゼドライブ'), 'ターンの終わりに処理するものがターン終了ボタンの近くに出る');
    await P.click('button:has-text("ターン終了")'); await P.waitForTimeout(200);
    check(!(await P.textContent('#modal')).includes('マナチャージ'), 'ターン終了の前に、マナチャージしていないことの確認は出さない');
    if ((await P.textContent('#modal')).includes('ターンを終了しますか')) { await P.click('#modal button.btn.primary:has-text("ターン終了")'); await P.waitForTimeout(200); }
    await P.evaluate(() => localStorage.setItem('dm-endturn-confirm', 'off')); // 以降は確認を出さない
    check((await P.textContent('#modal')).includes('ターンの終わりの処理') && (await P.textContent('#modal')).includes('手札に戻す'), 'ターン終了でターンの終わりの処理の一覧が出る');
    await P.click('#modal button:has-text("処理してターン終了")'); await P.waitForTimeout(500);
    check(!(await P.textContent('.side.me .battle-zone')).includes('エグゼドライブ') && (await P.textContent('.side.me .hand-zone')).includes('エグゼドライブ') && await O.isEnabled('button:has-text("ターン終了")'), 'ターンの終わりにエグゼドライブが手札に戻り、ターンが渡る');
    check(await mvN(P, 'bounce') >= 1 && await mvN(O, 'bounce') >= 1, '手札に戻ったカードは手札へ飛んでいく動きが出る');
    await O.click('button:has-text("ターン終了")'); await P.waitForTimeout(250);
    check(await P.locator('.side.me .battle-zone .bcard .tmp-on').count() === 0, '一時効果はターンが変わると消える');
    await menu(P, '.side.me .battle-zone .bcard >> nth=0', '攻撃する');
    const need = +((await P.textContent('.pick-bar button.btn.primary')).match(/\/(\d+)/) || [0, 0])[1];
    for (let i = 0; i < need; i++) await P.click(`.side.opp .shield-zone .bcard >> nth=${i}`);
    await P.click('.pick-bar button.btn.primary');
    let slot = 0;
    for (let i = 0; i < 10 && !slot; i++) { slot = await O.locator('.side.me .shield-zone .shield-slot').count(); if (!slot) await P.waitForTimeout(50); }
    await P.waitForTimeout(300);
    if (await O.isVisible('.pending-panel button:has-text("ブロックしない")')) { await O.click('.pending-panel button:has-text("ブロックしない")'); await P.waitForTimeout(300); }
    await drain(O, '.pending-panel button:has-text("使わない") >> nth=0', 200);
    check(await O.locator('.side.me .shield-zone .bcard').count() === 5 - need, `攻撃で選んだシールド${need}枚がブレイクされる`);
    check(slot >= 1 || !need, 'ブレイクしたシールドは、砕け終わるまで場所を空けておく（残りがすぐ並び直さない）');
    check(await mvN(P, 'atk') >= 1 && await mvN(O, 'atk') >= 1 && await mvN(O, 'aim') >= need && await mvN(O, 'crack') >= need && !(await mvN(P, 'dash')), '攻撃が当たると、対象の縁が光り、攻撃したカードがタップして前後し、シールドが砕ける（対象へ飛ぶ動きはない）');
    // 1手戻す・投了・再戦
    check(!(await P.isVisible('button:has-text("1手戻す")')), '1手戻すは「手動操作」の欄にしまってある');
    await menu(P, '.side.me .pile >> nth=0', '1枚ドロー'); await P.waitForTimeout(200);
    await P.click('.manual-toggle'); await P.waitForTimeout(100);
    check(!(await P.isVisible('.manual-box button:has-text("ドロー")')) && await P.isVisible('.manual-switch:has-text("手動モード")'), '「手動操作」の欄にドローはなく、手動モードの切り替えがある');
    const hand = await P.textContent('.side.me .hand-zone .zone-label');
    await P.click('button:has-text("1手戻す")'); await P.waitForTimeout(200);
    check(await P.textContent('.side.me .hand-zone .zone-label') !== hand, '1手戻すでドローを取り消せる');
    // 手札：使えないカードも薄くせず、使えるカードだけ縁を光らせる
    const dim = await P.$$eval('.side.me .hand-zone .bcard', (els) => els.filter((e) => +getComputedStyle(e).opacity < 1).length);
    check(dim === 0 && await P.locator('.side.me .hand-zone .bcard.unplayable').count() === 0, '手札の使えないカードも通常の明るさで表示される');
    await P.hover('.side.me .hand-zone .bcard >> nth=0'); await P.waitForTimeout(150);
    check(await P.isVisible('#tip.on'), '対戦中も手札にマウスを乗せると効果の吹き出しが出る');
    if (process.env.SHOT) await P.screenshot({ path: process.env.SHOT });
    await P.mouse.move(1, 1);
    // 不具合報告用のログを書き出す：ダウンロードされ、記録から同じ盤面を再生できる
    await O.click('.log-head button:has-text("メニュー")');
    const [dl] = await Promise.all([O.waitForEvent('download', { timeout: 5000 }).catch(() => null), O.click('#bmenu button:has-text("不具合報告用のログを書き出す")')]);
    let logOk = false;
    if (dl) { const fp = await dl.path(); const j = JSON.parse(require('fs').readFileSync(fp, 'utf8')); const { execFileSync } = require('child_process'); const fs2tmp = '/tmp/dm-bug-log-e2e.json'; require('fs').writeFileSync(fs2tmp, JSON.stringify(j));
      const out = execFileSync('node', [require('path').join(__dirname, '../tools/replay-log.js'), fs2tmp]).toString();
      const m = out.match(/同期チェック (\S+)（書き出し時 (\S+)）/); logOk = j.kind === 'dm-classic05-bug-log' && j.actions.length > 5 && !!j.build && !!m && m[1] === m[2]; }
    check(logOk, '不具合報告用のログを書き出せ、記録から同じ盤面を再生できる');
    await O.click('.log-head button:has-text("メニュー")'); await O.click('#bmenu button:has-text("投了")'); await O.click('#modal button:has-text("投了する")'); await P.waitForTimeout(250);
    check(await P.isVisible('.result-panel'), '投了で結果が出る');
    await P.hover('.side.opp .hand-zone .bcard >> nth=0'); await P.waitForTimeout(150);
    check(await P.isVisible('#tip.on'), '決着後（感想戦）は相手の手札にマウスを乗せると中身が見える');
    await P.mouse.move(1, 1);
    await P.click('.result-panel button:has-text("再戦する")'); await P.waitForTimeout(150);
    await O.click('.result-panel button:has-text("再戦する")'); await P.waitForTimeout(250);
    check((await P.textContent('.room-head')).includes('第2戦'), '再戦で第2戦になる');
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '最後まで2人の盤面が一致');
    // 部屋を閉じる
    await P.click('.room-head button:has-text("退出")'); await P.click('#modal button:has-text("部屋を閉じて退出")'); await P.waitForTimeout(200);
    check(await P.evaluate((c) => localStorage.getItem('dm-room/' + c) === null, code), '部屋を閉じると記録が消える');

    // ---- 攻撃する時の効果（スリーアイズ・ドラゴンフライ）：ブロックの前に処理する ----
    const FX_DECK = { 'DM-04-039': 4, 'DM-01-116': 1, 'DM-07-012': 1, 'DM-15-028': 1, 'DM-14-065': 3, 'DM-04-034': 3, 'DM-01-060': 3, 'DM-04-030': 3, 'DM-08-031': 3, 'DM-07-045': 4, 'DM-06-087': 3, 'DM-12-017': 3, 'DM-13-012': 4, 'DM-08-023': 4 };
    for (const pg of [A, B]) {
      await pg.evaluate((cards) => {
        const d = JSON.parse(localStorage.getItem('dm-pack-sim/v1'));
        d.decks.push({ id: 'fx-test', name: '攻撃時効果テスト', cards, createdAt: 0, updatedAt: 0 });
        localStorage.setItem('dm-pack-sim/v1', JSON.stringify(d)); localStorage.setItem('dm-endturn-confirm', 'off');
      }, FX_DECK);
      await pg.goto(base + NETQ); await pg.click('#tabs button:has-text("対戦")'); await pg.waitForSelector('button:has-text("部屋を作る")');
    }
    await A.click('button:has-text("部屋を作る")');
    await A.waitForSelector('.room-code'); const code2 = await A.textContent('.room-code');
    await B.goto(base + '?net=local&room=' + code2); await B.waitForSelector('.room-code');
    const pickFx = (pg) => pg.evaluate(() => { const sel = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.text.includes('攻撃時効果テスト'))); sel.value = [...sel.options].find((o) => o.text.includes('攻撃時効果テスト')).value; sel.dispatchEvent(new Event('change')); });
    await pickFx(A); await A.click('button:has-text("着席する")'); await B.waitForTimeout(150); await pickFx(B); await B.click('button:has-text("着席する")'); await A.waitForTimeout(300);
    const P2 = (await A.isEnabled('button:has-text("ターン終了")')) ? A : B, O2 = P2 === A ? B : A;
    // 手札にあればコストを支払わずに召喚、なければ山札から出す
    const putOut = async (nm) => { await fetchCard(P2, nm, 'battle'); await P2.waitForTimeout(100); };
    await putOut('予言者ジェス');
    // カード詳細：キーワード能力を押すと説明が出る
    await P2.click('.side.me .battle-zone .bcard:has-text("予言者ジェス")'); await P2.waitForTimeout(150); await P2.keyboard.press('Escape'); await P2.mouse.click(5, 5);
    if (await P2.isVisible('.cd-text .kw-link:has-text("ブロッカー")')) {
      await P2.click('.cd-text .kw-link:has-text("ブロッカー")'); await P2.waitForTimeout(100);
      check((await P2.textContent('.kw-help')).includes('かわりに攻撃を受けられる'), 'カード詳細でキーワード能力（ブロッカー）を押すと、その説明が出る');
    } else check(false, 'カード詳細のキーワード能力が押せる形で出ている');
    await putOut('独神兵ローンスピナー');
    await drain(P2, '.effect-panel button:has-text("この効果を使わない")', 150);
    await putOut('スリーアイズ・ドラゴンフライ');
    check(await P2.locator('.side.me .battle-zone .bcard.tapped:has-text("ローンスピナー")').count() === 1, '他のクリーチャーが出た時の効果（ローンスピナー：このクリーチャーをタップする）が自動で処理される');
    await putOut('汽車男');
    await drain(P2, '.effect-panel button:has-text("この効果を使わない")', 150);
    await P2.click('button:has-text("ターン終了")'); await P2.waitForTimeout(250);
    if (await P2.isVisible('#modal.on')) { await P2.click('#modal button.btn.primary'); await P2.waitForTimeout(250); }
    await O2.click('button:has-text("ターン終了")'); await P2.waitForTimeout(250);
    if (await O2.isVisible('#modal.on')) { await O2.click('#modal button.btn.primary'); await P2.waitForTimeout(250); }
    const sh0 = await O2.locator('.side.me .shield-zone .bcard').count();
    // ターン終了の確認：相手にクリーチャーがいなければ、「相手プレイヤーを攻撃できない」クリーチャーは「まだ攻撃できる」に入らない
    await P2.evaluate(() => localStorage.removeItem('dm-endturn-confirm'));
    await P2.click('button:has-text("ターン終了")'); await P2.waitForSelector('#modal.on');
    const endMsg = await P2.textContent('#modal');
    check(endMsg.includes('スリーアイズ') && !endMsg.includes('ジェス'), '相手に攻撃できるクリーチャーがいなければ、予言者ジェスはターン終了の確認に出ない');
    await P2.click('#modal button:has-text("やめる")'); await P2.waitForTimeout(150);
    await P2.evaluate(() => localStorage.setItem('dm-endturn-confirm', 'off'));
    await menu(P2, '.side.me .battle-zone .bcard:has-text("スリーアイズ")', '攻撃する');
    await P2.click('.side.opp .shield-zone .bcard >> nth=0'); await P2.click('.pick-bar button.btn.primary'); await P2.waitForTimeout(400);
    check((await O2.textContent('body')).includes('攻撃する時の効果を処理しています') && await O2.locator('.side.me .shield-zone .bcard').count() === sh0,
      'ブロッカーがいなくても、攻撃する時の効果を処理するまでブレイクしない');
    check(await P2.isDisabled('.pending-panel button:has-text("効果の処理を待っています")'), '効果が残っている間は「ブロックへ進む」を押せない');
    await P2.click('.effect-panel button:has-text("実行")'); await P2.waitForTimeout(200);
    await P2.click('#modal button:has-text("使う")'); await P2.waitForTimeout(200);
    await P2.click('#modal .pay-item:has-text("汽車男")'); await P2.click('#modal button:has-text("決定")'); await P2.waitForTimeout(300);
    await P2.click('.effect-panel button:has-text("実行")'); await P2.waitForTimeout(300);
    check(await P2.locator('.side.me .battle-zone .bcard:has-text("汽車男")').count() === 0 && (await P2.textContent('.side.me .battle-zone .bcard:has-text("スリーアイズ")')).includes('6000'),
      'スリーアイズ：他のクリーチャーを墓地に置いて、パワー+2000');
    // W・ブレイカーになったので、もう1枚選んでからブレイクへ進む
    await P2.waitForSelector('#modal .pay-item'); await P2.click('#modal .pay-item >> nth=0'); await P2.click('#modal button:has-text("決定")'); await P2.waitForTimeout(400);
    await drain(O2, '.pending-panel button:has-text("使わない") >> nth=0', 200);
    check(await O2.locator('.side.me .shield-zone .bcard').count() === sh0 - 2, 'W・ブレイカーを得たので、シールドを2枚ブレイクする');
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '攻撃する時の効果の後も2人の盤面が一致');

    // ---- 破壊される時の「かわりに〜してもよい」（アクア・エージェント：手札に戻してもよい） ----
    await putOut('アクア・エージェント');
    const handN = await P2.locator('.side.me .hand-zone .bcard').count();
    await menu(P2, '.side.me .battle-zone .bcard:has-text("アクア・エージェント")', '破壊する（墓地へ）');
    await P2.waitForSelector('#modal button:has-text("手札に戻す")');
    await P2.click('#modal button:has-text("手札に戻す")'); await P2.waitForTimeout(400);
    check(await P2.locator('.side.me .battle-zone .bcard:has-text("アクア・エージェント")').count() === 0 && await P2.locator('.side.me .hand-zone .bcard').count() === handN + 1,
      '破壊される時に選んで、墓地に置くかわりに手札に戻せる');
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '置き換えの後も2人の盤面が一致');

    // ---- 呪文（エンジェル・ソング：光以外のクリーチャーをすべてタップ） ----
    await putOut('アクア・ソルジャー');
    check(await P2.locator('.side.me .battle-zone .bcard:has-text("アクア・ソルジャー"):not(.tapped)').count() === 1, '（呪文の前）アンタップの光以外のクリーチャーがいる');
    check(!(await P2.isVisible('#modal.on')), '答えた置き換えをもう一度聞かない');
    // 攻撃した後は呪文を唱えられないので、1周してメインステップに戻る
    for (const pg of [P2, O2]) {
      await pg.evaluate(() => localStorage.setItem('dm-endturn-confirm', 'off'));
      await pg.click('button:has-text("ターン終了")'); await pg.waitForTimeout(400);
      if (await pg.isVisible('#modal button:has-text("処理してターン終了")')) { await pg.click('#modal button:has-text("処理してターン終了")'); await pg.waitForTimeout(400); }
    }
    check(await P2.isEnabled('button:has-text("ターン終了")') && (await P2.textContent('body')).includes('マナチャージステップ'), 'ターンが変わるとマナチャージステップから始まる');
    await fetchCard(P2, 'エンジェル・ソング', 'hand');
    await P2.click('.side.me .hand-zone .bcard:has-text("エンジェル・ソング") >> nth=0'); await P2.waitForSelector('#bmenu');
    await P2.click('#bmenu button:has-text("呪文を唱える")'); await P2.click('#modal button:has-text("コストを支払わずに")'); await P2.waitForTimeout(500);
    check(await P2.isVisible('.fx-banner:has-text("エンジェル・ソング")') && await O2.isVisible('.fx-banner:has-text("エンジェル・ソング")'), '演出：呪文を唱えると、2人の画面に発動元の帯が出る');
    await P2.waitForTimeout(300);
    const bzNow = await P2.$$eval('.side .battle-zone .bcard', (els) => els.map((e) => ({ name: e.textContent, tapped: e.classList.contains('tapped') })));
    check(bzNow.filter((x) => !/予言者ジェス/.test(x.name)).every((x) => x.tapped) && bzNow.some((x) => /予言者ジェス/.test(x.name) && !x.tapped),
      '呪文の自動処理：エンジェル・ソングで光以外のクリーチャーがすべてタップされ、光のクリーチャーはそのまま');
    // ---- 呪文（ウェーブ・ランス：クリーチャーを1体選んで手札に戻す） ----
    await fetchCard(P2, 'ウェーブ・ランス', 'hand');
    await P2.click('.side.me .hand-zone .bcard:has-text("ウェーブ・ランス") >> nth=0'); await P2.waitForSelector('#bmenu');
    await P2.click('#bmenu button:has-text("呪文を唱える")'); await P2.click('#modal button:has-text("コストを支払わずに")');
    await P2.waitForTimeout(800); // 対象を選ぶ画面は自動で開く（開かなければ「実行」を押す）
    if (!(await P2.isVisible('#modal .pay-item'))) { await P2.click('.effect-panel button:has-text("実行")'); await P2.waitForTimeout(200); }
    await P2.waitForSelector('#modal .pay-item:has-text("アクア・ソルジャー")');
    await P2.click('#modal .pay-item:has-text("アクア・ソルジャー")'); await P2.click('#modal button:has-text("決定")'); await P2.waitForTimeout(500);
    check(await P2.locator('.side.me .battle-zone .bcard:has-text("アクア・ソルジャー")').count() === 0 && !(await P2.isVisible('#modal.on')),
      '呪文の自動処理：ウェーブ・ランスで選んだクリーチャーが手札に戻る（ドラゴンでなければ引くか聞かない）');
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '呪文の後も2人の盤面が一致');
    // ---- バトルゾーンに出た時（怨念怪人ギャスカ：自分の手札をすべて捨てる） ----
    await putOut('怨念怪人ギャスカ'); await P2.waitForTimeout(400);
    check(await P2.locator('.side.me .hand-zone .bcard').count() === 0, 'バトルゾーンに出た時の自動処理：ギャスカで手札をすべて捨てる');
    check(await O2.isVisible('.fx-banner:has-text("クリーチャーの効果"):has-text("怨念怪人ギャスカ")'), '演出：クリーチャーの効果が処理されると、相手の画面にも発動元の帯が出る');
    if (process.env.SHOT) await O2.screenshot({ path: process.env.SHOT });
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), 'ギャスカの後も2人の盤面が一致');
    // ---- 出来事に反応する能力（相手の天恵の精霊アステリア：相手がカードを引いたら、同じ枚数引く） ----
    await fetchCard(O2, '天恵の精霊アステリア', 'battle'); await P2.waitForTimeout(300);
    await drain(O2, '.effect-panel button:has-text("この効果を使わない")', 150);
    const oHand = await O2.locator('.side.me .hand-zone .bcard').count();
    await menu(P2, '.side.me .pile >> nth=0', '1枚ドロー'); await P2.waitForTimeout(800);
    check(await O2.locator('.side.me .hand-zone .bcard').count() === oHand + 1, '出来事に反応する能力：相手のアステリアが、相手が引いた枚数と同じだけ引く');
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), 'アステリアの後も2人の盤面が一致');
    // ---- 相手に選んでもらう（緑神龍ガミラタール：相手は手札からクリーチャーを1体出してもよい） ----
    const oBattle = await O2.locator('.side.me .battle-zone .bcard').count();
    const oHandCreature = await O2.$$eval('.side.me .hand-zone .bcard', (els) => els.some((e) => !/呪文/.test(e.textContent)));
    await putOut('緑神龍ガミラタール');
    // ほかの効果（ローンスピナー）と同時に誘発すると「実行」で順に進める
    for (let i = 0; i < 4 && !(await O2.isVisible('#modal .box:has-text("手札からクリーチャーを1体選び")')); i++) {
      await clickIf(P2, '.effect-panel button:has-text("実行")');
      await P2.waitForTimeout(500);
    }
    await O2.waitForSelector('#modal .box:has-text("手札からクリーチャーを1体選び")');
    check(true, '相手に選んでもらう：相手の画面に「手札からクリーチャーを出してもよい」の選択画面が出る');
    if (oHandCreature && await O2.locator('#modal .pay-item').count()) {
      await O2.click('#modal .pay-item >> nth=0'); await O2.click('#modal button:has-text("決定")'); await O2.waitForTimeout(500);
      check(await O2.locator('.side.me .battle-zone .bcard').count() === oBattle + 1, '相手に選んでもらう：相手が選んだクリーチャーが相手のバトルゾーンに出る');
    } else { await O2.click('#modal button:has-text("決定")'); await O2.waitForTimeout(300); }
    check(!(await O2.isVisible('#modal .box:has-text("手札からクリーチャーを1体選び")')), '答えたら選択画面が閉じ、もう一度は出ない（出したクリーチャーの効果の画面は別）');
    for (let i = 0; i < 10 && await O2.isVisible('#modal.on'); i++) { const b = O2.locator('#modal button:has-text("使わない"), #modal button:has-text("やめる")'); if (!(await b.count())) break; await b.first().click({ timeout: 3000 }).catch(() => {}); await O2.waitForTimeout(200); }
    for (let i = 0; i < 15 && (await A.textContent('[data-digest]')) !== (await B.textContent('[data-digest]')); i++) await P2.waitForTimeout(200);
    if (process.env.DBG) console.log('DBG-ASK', await P2.evaluate(() => window.__dmState().why));
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '相手が選んだ後も2人の盤面が一致');
    // ---- S・トリガーX（クイック・ディフェンス）：ブレイクされたら、ジェネレートして自分のクリーチャー1体にクロスする ----
    // 残っている効果は両方とも使わない（相手の効果の処理が残っていると、ターンの人は操作できない）
    for (const pg of [P2, O2]) await drain(pg, '.effect-panel button:has-text("この効果を使わない")', 250);
    await P2.waitForTimeout(500);
    // クイック・ディフェンスを自分のシールドの最後に置く（山札か手札から。山札はシャッフルされているので場所はその時しだい）
    let stxReady = true;
    if (await P2.locator('.side.me .hand-zone .bcard:has-text("クイック・ディフェンス")').count()) {
      await menu(P2, '.side.me .hand-zone .bcard:has-text("クイック・ディフェンス") >> nth=0', 'シールドに加える');
    } else {
      await menu(P2, '.side.me .pile >> nth=0', '山札をすべて見る');
      const row = P2.locator('.pile-list .deck-row:has-text("クイック・ディフェンス")');
      if (await row.count()) { await row.first().click(); await P2.waitForSelector('#bmenu'); await P2.click('#bmenu button:has-text("シールドへ")'); await P2.waitForTimeout(150); } else stxReady = false;
      await P2.click('#modal button.btn.primary:has-text("閉じる")');
    }
    await P2.waitForTimeout(300);
    // 光封樹も出しておく（シールドがブレイクされる時に守るか聞かれる。山札か手札にあれば）
    let guardReady = false;
    if (stxReady) {
      if (await P2.locator('.side.me .hand-zone .bcard:has-text("光封樹")').count()) { await fetchCard(P2, '光封樹', 'battle'); guardReady = true; }
      else {
        await menu(P2, '.side.me .pile >> nth=0', '山札をすべて見る');
        const row = P2.locator('.pile-list .deck-row:has-text("光封樹")');
        if (await row.count()) { await row.first().click(); await P2.waitForSelector('#bmenu'); await P2.click('#bmenu button:has-text("バトルへ")'); await P2.waitForTimeout(150); guardReady = true; }
        await P2.click('#modal button.btn.primary:has-text("閉じる")'); await P2.waitForTimeout(300);
      }
      await drain(P2, '.effect-panel button:has-text("この効果を使わない")', 150);
    }
    if (stxReady) {
    await P2.click('button:has-text("ターン終了")'); await P2.waitForTimeout(300);
    if (await P2.isVisible('#modal.on')) { await P2.click('#modal button.btn.primary'); await P2.waitForTimeout(300); }
    await drain(O2, '.effect-panel button:has-text("この効果を使わない")', 150);
    // 攻撃できるクリーチャー（アステリアは相手プレイヤーを攻撃できない）。前のターンにガミラタールの効果で出したものを使う
    const atkO = O2.locator('.side.me .battle-zone .bcard:not(.tapped):not(:has-text("アステリア"))').first();
    // 山札の並びによっては、攻撃できるクリーチャーがいないことがある（その時は下の確認を省略する）
    if (!(await O2.locator('.side.me .battle-zone .bcard:not(.tapped):not(:has-text("アステリア"))').count())) { console.log('（S・トリガーXと光封樹の確認は、相手に攻撃できるクリーチャーがいなかったので省略）'); stxReady = false; }
    if (stxReady) {
    await atkO.click(); await O2.waitForSelector('#bmenu'); if (await O2.isVisible('#bmenu button:has-text("攻撃する"):not([disabled])')) await O2.click('#bmenu button:has-text("攻撃する")'); else await O2.keyboard.press('Escape'); await O2.waitForTimeout(150);
    await O2.locator('.side.opp .shield-zone .bcard').last().click(); await O2.waitForTimeout(200);
    if (!(await O2.isVisible('.pick-bar button.btn.primary')) || !(await O2.isEnabled('.pick-bar button.btn.primary'))) { // 出ていたクリーチャーがプレイヤーを攻撃できない（山札のシャッフルしだい）
      await O2.keyboard.press('Escape'); console.log('（S・トリガーXと光封樹の確認は、相手に攻撃できるクリーチャーがいなかったので省略）');
    } else {
    await O2.click('.pick-bar button.btn.primary'); await O2.waitForTimeout(500);
    // 攻撃したクリーチャーに攻撃する時の効果があれば使わない（どのクリーチャーで攻撃するかは山札のシャッフルしだい）
    await drain(O2, '.effect-panel button:has-text("この効果を使わない")', 400);
    if (await P2.isVisible('.pending-panel button:has-text("ブロックしない")')) { await P2.click('.pending-panel button:has-text("ブロックしない")'); await O2.waitForTimeout(400); }
    if (guardReady) {
      await P2.waitForSelector('.pending-panel:has-text("シールドを守れます")');
      check((await P2.textContent('.pending-panel')).includes('光封樹') && (await O2.textContent('body')).includes('シールドを守るか選んでいます'), '割り込み：シールドがブレイクされる前に、光封樹で守るか聞かれる（相手には待ちの表示）');
      await P2.click('.pending-panel button:has-text("守らない")'); await O2.waitForTimeout(400);
    }
    await P2.waitForSelector('.pending-panel button:has-text("使う")'); await P2.click('.pending-panel button:has-text("使う") >> nth=0'); await P2.waitForTimeout(800);
    if (!(await P2.isVisible('#modal .pay-item'))) { await P2.click('.effect-panel button:has-text("実行")'); await P2.waitForTimeout(300); }
    await P2.waitForSelector('#modal .pay-item');
    check((await P2.textContent('#modal')).includes('S・トリガーX'), 'S・トリガーX：ジェネレートした後、クロスする自分のクリーチャーを選ぶ画面が出る');
    await O2.waitForTimeout(500);
    check(await O2.isDisabled('button:has-text("ターン終了")'), '相手がS・トリガーの効果を処理している間は、ターンの人は操作できない');
    await P2.click('#modal .pay-item >> nth=0'); await P2.click('#modal button:has-text("決定")'); await P2.waitForTimeout(600);
    await O2.waitForTimeout(400);
    check(await O2.isEnabled('button:has-text("ターン終了")'), '相手の効果の処理が終わったら、また操作できる');
    check(await P2.locator('.side.me .battle-zone .xgroup[title*="クイック・ディフェンス"]').count() === 1, 'S・トリガーX：ジェネレートしたクロスギアが、選んだクリーチャーにクロスされる');
    { const xg = P2.locator('.side.me .battle-zone .xgroup[title*="クイック・ディフェンス"]');
      check(await xg.locator('.bcard').count() >= 2 && !(await xg.textContent()).includes('[object'), 'クロス中のクリーチャーの横に、クロスギアのカードが表示される'); }
    check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), 'S・トリガーXの後も2人の盤面が一致');
    }
    }
    } else console.log('（S・トリガーXの確認は、クイック・ディフェンスが最初からシールドかマナにあったので省略）');
    // ---- 誘発の主語・数え方（2回目の見直しで直した行）：単車男は自分が出ても墓地へ行かず、他のクリーチャーが出たら墓地へ。ゲット・レディは相手と同じ枚数まで引く ----
    {
      const SM_DECK = { 'DM-08-032': 4, 'DM-14-026': 4, 'DM-01-116': 1, 'DM-12-004': 1, 'DM-08-050': 1, 'DM-04-055': 1, 'DM-01-060': 4, 'DM-04-034': 4, 'DM-01-094': 4, 'DM-09-022': 4, 'DM-11-048': 4, 'DM-02-060': 4, 'DM-13-037': 2, 'DM-10-047': 2 };
      for (const pg of [A, B]) {
        await pg.evaluate((cards) => { const d = JSON.parse(localStorage.getItem('dm-pack-sim/v1')); d.decks.push({ id: 'sm-test', name: '主語テスト', cards, createdAt: 0, updatedAt: 0 }); localStorage.setItem('dm-pack-sim/v1', JSON.stringify(d)); }, SM_DECK);
        await pg.goto(base + NETQ); await pg.click('#tabs button:has-text("対戦")'); await pg.waitForSelector('button:has-text("部屋を作る")');
      }
      await A.click('button:has-text("部屋を作る")'); await A.waitForSelector('.room-code'); const code3 = await A.textContent('.room-code');
      await B.goto(base + '?net=local&room=' + code3); await B.waitForSelector('.room-code');
      const pickSm = (pg) => pg.evaluate(() => { const sel = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.text.includes('主語テスト'))); sel.value = [...sel.options].find((o) => o.text.includes('主語テスト')).value; sel.dispatchEvent(new Event('change')); });
      await pickSm(A); await A.click('button:has-text("着席する")'); await B.waitForTimeout(150); await pickSm(B); await B.click('button:has-text("着席する")'); await A.waitForTimeout(300);
      const P3 = (await A.isEnabled('button:has-text("ターン終了")')) ? A : B;
      const zoneOf = (pg, nm) => pg.evaluate((name) => { const { state: s, me } = window.__dmState(), p = s.players[me]; return ['battle', 'grave', 'hand', 'mana', 'shield', 'deck'].find((z) => p[z].some((x) => s.nameOf(x.id) === name)); }, nm);
      const countIn = (pg, nm, z) => pg.evaluate(([name, zone]) => { const { state: s, me } = window.__dmState(); return s.players[me][zone].filter((x) => s.nameOf(x.id) === name).length; }, [nm, z]);
      await fetchCard(P3, '単車男', 'battle'); await P3.waitForTimeout(500);
      check(await countIn(P3, '単車男', 'battle') === 1, '誘発の主語：単車男は自分が出ただけでは墓地に置かれない');
      await fetchCard(P3, 'アクア・ソルジャー', 'battle'); await P3.waitForTimeout(900);
      if (await P3.isVisible('.effect-panel button:has-text("実行")')) { await P3.click('.effect-panel button:has-text("実行")'); await P3.waitForTimeout(400); }
      check(await countIn(P3, '単車男', 'battle') === 0 && await countIn(P3, '単車男', 'grave') >= 1, '誘発の主語：自分の他のクリーチャーが出たら、単車男を墓地に置く');
      const hands = () => P3.evaluate(() => { const { state: s, me } = window.__dmState(); const o = s.order.find((u) => u !== me); return [s.players[me].hand.length, s.players[o].hand.length]; });
      await fetchCard(P3, 'ゲット・レディ', 'hand');
      // 自分の手札を相手より少なくしておく（マナに置く）
      while ((await hands())[0] > 3) { await P3.click('.side.me .hand-zone .bcard:not(:has-text("ゲット・レディ")) >> nth=0'); await P3.waitForSelector('#bmenu'); await P3.click('#bmenu button:has-text("山札の下に戻す")'); await P3.waitForTimeout(150); }
      await P3.click('.side.me .hand-zone .bcard:has-text("ゲット・レディ") >> nth=0'); await P3.waitForSelector('#bmenu');
      await P3.click('#bmenu button:has-text("呪文を唱える")'); await P3.click('#modal button:has-text("コストを支払わずに")'); await P3.waitForTimeout(900);
      if (await P3.isVisible('.effect-panel button:has-text("実行")')) { await P3.click('.effect-panel button:has-text("実行")'); await P3.waitForTimeout(500); }
      const [mh, oh] = await hands();
      check(mh === oh, `数え方：ゲット・レディで相手の手札と同じ枚数まで引く（自分${mh}枚・相手${oh}枚）`);
      check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '主語・数え方の確認の後も2人の盤面が一致');
      // ---- サウザンド・スピア：パワー4000以下のクリーチャーをすべて破壊する ----
      for (const pg of [P3]) await drain(pg, '.effect-panel button:has-text("この効果を使わない")', 250);
      const before = await countIn(P3, 'アクア・ソルジャー', 'battle');
      await fetchCard(P3, 'サウザンド・スピア', 'hand');
      await P3.click('.side.me .hand-zone .bcard:has-text("サウザンド・スピア") >> nth=0'); await P3.waitForSelector('#bmenu');
      await P3.click('#bmenu button:has-text("呪文を唱える")'); await P3.click('#modal button:has-text("コストを支払わずに")'); await P3.waitForTimeout(1200);
      check(before > 0 && await countIn(P3, 'アクア・ソルジャー', 'battle') === 0, `サウザンド・スピア：パワー4000以下のクリーチャーをすべて破壊する（${before}体）`);
      // ---- 永刻のクイーン・メイデン（進化）：出た時にカード名を宣言する ----
      await fetchCard(P3, '冷徹のソーダライト', 'battle'); await P3.waitForTimeout(500);
      for (const pg of [P3]) await drain(pg, '.effect-panel button:has-text("この効果を使わない")', 250);
      await fetchCard(P3, '永刻のクイーン・メイデン', 'hand');
      await menu(P3, '.side.me .hand-zone .bcard:has-text("クイーン・メイデン") >> nth=0', '進化する');
      await P3.click('.side.me .bcard.target:has-text("ソーダライト") >> nth=0');
      await P3.click('#modal button:has-text("コストを支払わずに")'); await P3.waitForTimeout(1200);
      await P3.waitForSelector('#modal.on .declare-list .deck-row', { timeout: 5000 }).catch(() => {});
      check(await P3.isVisible('#modal.on .declare-list .deck-row'), 'クイーン・メイデン：出た時に、カード名を宣言する画面が出る（デッキのカードが並ぶ）');
      const topName = await P3.evaluate(() => { const { state: s, me } = window.__dmState(); return s.nameOf(s.players[me].deck[0].id); });
      await P3.fill('#modal .box input.text', topName.slice(0, 3)); await P3.waitForTimeout(200);
      await P3.click(`#modal .declare-list .deck-row:has-text("${topName}") >> nth=0`);
      check((await P3.textContent('#modal')).includes('を宣言しますか'), 'クイーン・メイデン：選ぶと「宣言しますか？」の確認が出る');
      await P3.click('#modal button:has-text("宣言する")'); await P3.waitForTimeout(800);
      const logs = await P3.evaluate(() => window.__dmState().state.log.slice(-4).map((l) => l.text).join('\n'));
      check(logs.includes(`${topName}を宣言しました`) && logs.includes(`山札の1枚目を表向きにしました：${topName}`) && logs.includes(`宣言したカードでしたので、${topName}を手札に加えました`), 'クイーン・メイデン：宣言・表向き・手札に加えた、がログに出る');
      check(await P3.isVisible('.decl-fx') && await (A === P3 ? B : A).isVisible('.decl-fx'), 'クイーン・メイデン：表向きの演出が両方の画面に出る');
      await P3.waitForTimeout(1200); if (process.env.SHOT) await P3.screenshot({ path: process.env.SHOT });
      await P3.waitForTimeout(2800);
      check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), 'クイーン・メイデンの後も2人の盤面が一致');
      // ---- レインボー・ストーン：山札の一覧から1枚選んでマナゾーンへ（バトルゾーンのカードを選ばせない） ----
      await drain(P3, '.effect-panel button:has-text("この効果を使わない")', 250);
      await fetchCard(P3, 'レインボー・ストーン', 'hand');
      const mana0 = await P3.evaluate(() => { const { state: s, me } = window.__dmState(); return s.players[me].mana.length; });
      await P3.click('.side.me .hand-zone .bcard:has-text("レインボー・ストーン") >> nth=0'); await P3.waitForSelector('#bmenu');
      await P3.click('#bmenu button:has-text("呪文を唱える")'); await P3.click('#modal button:has-text("コストを支払わずに")'); await P3.waitForTimeout(800);
      if (!(await P3.isVisible('#modal.on .pay-item'))) { await clickIf(P3, '.effect-panel button:has-text("実行")'); await P3.waitForTimeout(500); }
      const pickTxt = await P3.isVisible('#modal.on') ? await P3.textContent('#modal') : '';
      await P3.click('#modal .pay-item >> nth=0'); await P3.click('#modal button:has-text("決定")'); await P3.waitForTimeout(900);
      const mana1 = await P3.evaluate(() => { const { state: s, me } = window.__dmState(); return s.players[me].mana.length; });
      check(pickTxt.includes('山札から') && mana1 === mana0 + 1, `レインボー・ストーン：山札の一覧から選んだカードがマナゾーンに置かれる（マナ ${mana0} → ${mana1}）`);
      // 効果の処理を「案内だけ」にすると効果は案内だけになる。手動操作の欄の「効果の処理」でいつでも切り替えられる
      if (!(await P3.isVisible('.eff-mode'))) await P3.click('button.manual-toggle');
      await P3.click('.eff-mode button:has-text("案内だけ")'); await P3.waitForTimeout(200);
      await fetchCard(P3, 'サウザンド・スピア', 'hand');
      await P3.click('.side.me .hand-zone .bcard:has-text("サウザンド・スピア") >> nth=0'); await P3.waitForSelector('#bmenu');
      await P3.click('#bmenu button:has-text("呪文を唱える")'); await P3.click('#modal button:has-text("コストを支払わずに")'); await P3.waitForTimeout(800);
      const offOk = await P3.isVisible('.hint:has-text("サウザンド・スピア")');
      if (!(await P3.isVisible('.eff-mode'))) await P3.click('button.manual-toggle');
      await P3.click('.eff-mode button:has-text("毎回確認")'); await P3.waitForTimeout(150);
      const mode2 = await P3.evaluate(() => [localStorage.getItem('dm-auto-effects'), localStorage.getItem('dm-auto-immediate')].join(','));
      await P3.click('.eff-mode button:has-text("自動")'); await P3.waitForTimeout(150);
      const mode3 = await P3.evaluate(() => [localStorage.getItem('dm-auto-effects'), localStorage.getItem('dm-auto-immediate')].join(','));
      check(offOk && mode2 === 'on,off' && mode3 === 'on,on', `効果の処理：案内だけ／毎回確認／自動を、対戦中に手動操作の欄から切り替えられる（${mode2} → ${mode3}）`);
      await P3.click('button:has-text("すべて閉じる")').catch(() => {});
      // ---- 進化V：デス・フェニックスはドラゴン・ゾンビとファイアー・バードの2体を選んで重ねる ----
      const clearFx = async () => { await drain(P3, '.effect-panel button:has-text("この効果を使わない")', 250); };
      await clearFx();
      // 使うカードが墓地などに行っていて取り出せないときは省略する（山札の並び次第）
      const evAt = await P3.evaluate(() => { const { state: s, me } = window.__dmState(), p = s.players[me]; const z = (n) => ['deck', 'hand'].some((k) => p[k].some((x) => s.nameOf(x.id).includes(n))); return z('デス・フェニックス') && z('ギランド') && z('ピッピ・クッピー'); });
      if (!evAt) console.log('（進化Vの確認は、使うカードが山札・手札になかったので省略）');
      else try {
      P3.setDefaultTimeout(10000);
      await fetchCard(P3, 'ピッピ・クッピー', 'battle'); await P3.waitForTimeout(500); await clearFx();
      await fetchCard(P3, 'デス・フェニックス', 'hand');
      await P3.click('.side.me .hand-zone .bcard:has-text("デス・フェニックス") >> nth=0'); await P3.waitForSelector('#bmenu');
      const evoOff = !(await P3.isEnabled('#bmenu button:has-text("進化する")'));
      await P3.keyboard.press('Escape'); await P3.click('body', { position: { x: 5, y: 5 } }).catch(() => {}); await P3.waitForTimeout(200);
      await fetchCard(P3, '黒神龍ギランド', 'battle'); await P3.waitForTimeout(500); await clearFx();
      await menu(P3, '.side.me .hand-zone .bcard:has-text("デス・フェニックス") >> nth=0', '進化する');
      const bar1 = await P3.textContent('.pick-bar');
      await P3.click('.side.me .battle-zone .bcard:has-text("ギランド") >> nth=0'); await P3.waitForTimeout(200);
      const bar2 = await P3.textContent('.pick-bar');
      await P3.click('.side.me .battle-zone .bcard:has-text("ピッピ・クッピー") >> nth=0'); await P3.waitForTimeout(400);
      await clickIf(P3, '#modal button:has-text("コストを支払わずに")');
      await P3.waitForTimeout(800);
      const dfUnder = await P3.evaluate(() => { const { state: s, me } = window.__dmState(); const d = s.players[me].battle.find((x) => s.nameOf(x.id).includes('デス・フェニックス')); return d ? d.under.map((x) => s.nameOf(x.id)).sort().join('、') : ''; });
      check(evoOff && bar1.includes('1体目') && bar2.includes('2体目') && dfUnder.includes('ギランド') && dfUnder.includes('ピッピ・クッピー'), `進化V：2体そろうまで進化できず、2体を選ぶとデス・フェニックスの下に重なる（${evoOff}／${dfUnder}）`);
      await clearFx();
      await P3.waitForTimeout(1500);
      check(await A.textContent('[data-digest]') === await B.textContent('[data-digest]'), '進化Vの後も2人の盤面が一致');
      } catch (e) {
        await P3.screenshot({ path: '/tmp/evov-fail.png' }).catch(() => {});
        check(false, '進化V：画面の操作が止まった（' + String(e.message).split('\n')[0] + '）');
      } finally { P3.setDefaultTimeout(30000); }
      // ---- 「N枚まで引く」は1枚ずつ引くかを選ぶ（エマージェンシー・タイフーン：2枚まで引き、その後手札を1枚捨てる） ----
      const etAt = await P3.evaluate(() => { const { state: s, me } = window.__dmState(), p = s.players[me]; return ['deck', 'hand'].some((k) => p[k].some((x) => s.nameOf(x.id) === 'エマージェンシー・タイフーン')) && p.deck.length >= 3; });
      if (!etAt) console.log('（1枚ずつ引く確認は、エマージェンシー・タイフーンが山札・手札になかったので省略）');
      else try {
        P3.setDefaultTimeout(10000);
        await drain(P3, '.effect-panel button:has-text("この効果を使わない")', 250);
        await fetchCard(P3, 'エマージェンシー・タイフーン', 'hand');
        const before = await P3.evaluate(() => { const { state: s, me } = window.__dmState(); return { hand: s.players[me].hand.length, deck: s.players[me].deck.length }; });
        await menu(P3, '.side.me .hand-zone .bcard:has-text("エマージェンシー") >> nth=0', '呪文を唱える');
        await clickIf(P3, '#modal button:has-text("コストを支払わずに")');
        await P3.waitForSelector('#modal.on button:has-text("1枚引く")');
        const q1 = await P3.textContent('#modal.on');
        await P3.click('#modal.on button:has-text("1枚引く")'); await P3.waitForTimeout(400);
        await P3.waitForSelector('#modal.on button:has-text("ここでやめる")');
        const q2 = await P3.textContent('#modal.on');
        await P3.click('#modal.on button:has-text("ここでやめる")'); await P3.waitForTimeout(400);
        // 手札を1枚捨てる
        await P3.waitForSelector('#modal.on .pay-item');
        await P3.locator('#modal.on .pay-item').first().click(); await P3.click('#modal.on button.btn.primary'); await P3.waitForTimeout(500);
        const after = await P3.evaluate(() => { const { state: s, me } = window.__dmState(); return { hand: s.players[me].hand.length, deck: s.players[me].deck.length }; });
        // 唱えた呪文で手札-1、1枚引いて+1、1枚捨てて-1
        check(q1.includes('0枚引いた') && q2.includes('1枚引いた') && before.deck - after.deck === 1 && before.hand - after.hand === 1,
          `「2枚まで引く」は1枚ずつ引くか選べ、1枚でやめられる（山札 ${before.deck}→${after.deck}、手札 ${before.hand}→${after.hand}）`);
      } catch (e) {
        await P3.screenshot({ path: '/tmp/draweach-fail.png' }).catch(() => {});
        check(false, '1枚ずつ引く：画面の操作が止まった（' + String(e.message).split('\n')[0] + '）');
      } finally { P3.setDefaultTimeout(30000); }

    }
  } catch (e) {
    console.error(e); failures++;
    // 止まった時の様子：画面ごとに、操作の数と最後の操作、止めている理由（2秒おいてもう一度：増え続けるなら描き直しが止まらない）
    for (let round = 0; round < 2; round++) {
      for (const [i, pg] of ctx.pages().entries()) {
        const d = await pg.evaluate(() => { const x = window.__dmState && window.__dmState(); if (!x || !x.state) return null; const st = x.state; return { n: x.n, last: x.last, renders: x.renders, locked: x.locked, why: x.why.slice(0, 200) }; }).catch(() => null);
        if (d) console.log(`STUCK[${round}] page${i}`, JSON.stringify(d));
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (process.env.FAILSHOT) for (const [i, pg] of ctx.pages().entries()) await pg.screenshot({ path: `${process.env.FAILSHOT}-${i}.png` }).catch(() => {});
  }
  if (process.env.E2E_TIME) for (const [i, pg] of ctx.pages().entries()) console.log('  PERF page' + i, await pg.evaluate(() => { const x = window.__dmState && window.__dmState(); return x ? JSON.stringify({ n: x.n, renders: x.renders, renderMs: x.renderMs, replayMs: x.replayMs }) : ''; }).catch(() => ''));
  check(errors.length === 0, 'ページでエラーが出ていない' + (errors.length ? '：' + errors.join(' / ') : ''));
  await browser.close(); server.close();
  console.log(failures ? `\n${failures}件の確認が失敗しました` : '\nすべての確認が通りました');
  process.exit(failures ? 1 : 0);
})();
