/**
 * 通信アダプタ。対戦部屋の「操作の記録」を共有するだけの薄い層。
 * 実装は2つ：Firebase（本番）と local（同じブラウザのタブ同士。動作確認用）。
 * どちらも同じ形 { uid, createRoom, joinRoom, room } を返すので、上の層は違いを知らない。
 *
 * room の形:
 *   code, meta{host,seed,mode}, send(action), onAction(cb), onPlayers(cb), leave(), close()（部屋ごと削除）
 * net.cleanup(days)：自分が作った部屋のうち、days 日より前のものを削除する（記録がたまり続けないように）
 *   action は { t: 種類, by: uid, at: 時刻, ...中身 }。onAction は記録順に古いものから全件届く。
 */

/** undefined のプロパティを取り除く（Firebase は undefined を書き込めない） */
const clean = (a) => JSON.parse(JSON.stringify(a));
/** undefined のプロパティの場所（なければ null） */
function findUndefined(v, path = '') {
  if (v === undefined) return path || '(root)';
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { const r = findUndefined(x, path ? path + '.' + k : k); if (r) return r; }
  return null;
}
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 読み間違えやすい O0I1 を除く
export const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// 自分が作った部屋の一覧（このブラウザに保存。古い部屋を消すのに使う）
const MY_ROOMS = 'dm-my-rooms';
const myRooms = () => { try { return JSON.parse(localStorage.getItem(MY_ROOMS) || '[]'); } catch { return []; } };
const saveMyRooms = (l) => { try { localStorage.setItem(MY_ROOMS, JSON.stringify(l.slice(-50))); } catch { /* 保存不可 */ } };
const rememberRoom = (code) => saveMyRooms([...myRooms().filter((r) => r.code !== code), { code, at: Date.now() }]);
const forgetRoom = (code) => saveMyRooms(myRooms().filter((r) => r.code !== code));
async function cleanupWith(remove, days) {
  const limit = Date.now() - days * 86400000;
  for (const r of myRooms()) {
    if (r.at >= limit) continue;
    try { await remove(r.code); } catch (e) { console.warn('部屋を消せませんでした', r.code, e); }
    forgetRoom(r.code);
  }
}

export async function createNet(kind = 'firebase') {
  return kind === 'local' ? localNet() : firebaseNet();
}

// ---------------- Firebase ----------------
const FB = 'https://www.gstatic.com/firebasejs/12.11.0/';
async function firebaseNet() {
  const [{ initializeApp }, A, D, { firebaseConfig }] = await Promise.all([
    import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-database.js'), import('./firebase-config.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  const db = D.getDatabase(app);
  const cred = await A.signInAnonymously(auth);
  const uid = cred.user.uid;
  const roomRef = (code, path = '') => D.ref(db, `rooms/${code}${path ? '/' + path : ''}`);

  async function enter(code, name) {
    const metaSnap = await D.get(roomRef(code, 'meta'));
    if (!metaSnap.exists()) throw new Error('部屋が見つかりません');
    const me = roomRef(code, 'players/' + uid);
    await D.set(me, { name, online: true, joinedAt: D.serverTimestamp() });
    D.onDisconnect(D.ref(db, `rooms/${code}/players/${uid}/online`)).set(false);
    const unsubs = [];
    return {
      code, meta: metaSnap.val(),
      send: (a) => D.set(D.push(roomRef(code, 'actions')), { ...clean(a), by: uid, at: D.serverTimestamp() }),
      onAction(cb) { unsubs.push(D.onChildAdded(D.query(roomRef(code, 'actions'), D.orderByKey()), (s) => cb({ id: s.key, ...s.val() }))); },
      onPlayers(cb) { unsubs.push(D.onValue(roomRef(code, 'players'), (s) => cb(s.val() || {}))); },
      onClosed(cb) { let seen = false; unsubs.push(D.onValue(roomRef(code, 'meta'), (s) => { if (s.exists()) seen = true; else if (seen) cb(); })); },
      async leave() { unsubs.forEach((u) => u()); await D.set(D.ref(db, `rooms/${code}/players/${uid}/online`), false); },
      async close() { unsubs.forEach((u) => u()); await D.remove(roomRef(code)); forgetRoom(code); },
    };
  }
  return {
    kind: 'firebase', uid,
    cleanup: (days = 3) => cleanupWith((code) => D.remove(roomRef(code)), days),
    async createRoom(name, opts = {}) {
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        if ((await D.get(roomRef(code, 'meta'))).exists()) continue;
        rememberRoom(code);
        await D.set(roomRef(code, 'meta'), { host: uid, seed: (Math.random() * 2 ** 32) >>> 0, mode: opts.mode === 'owned' ? 'owned' : 'free', createdAt: D.serverTimestamp() });
        return enter(code, name);
      }
      throw new Error('部屋を作れませんでした。もう一度試してください');
    },
    joinRoom: (code, name) => enter(normalizeCode(code), name),
  };
}

// ---------------- local（動作確認用） ----------------
// 部屋の中身を localStorage に置き、ほかのタブへは storage イベントで知らせる。
// 操作・参加者は1件ずつ別の項目に書く（部屋をまるごと読んで書き戻すと、2つの画面が同時に書いた時に片方の操作が消えるため）。
//   dm-room/<code>        … meta
//   dm-room/<code>/p/<uid> … 参加者
//   dm-room/<code>/a/<id>  … 操作
function localNet() {
  let uid = sessionStorage.getItem('dm-local-uid');
  if (!uid) { uid = 'local-' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('dm-local-uid', uid); }
  const key = (code) => 'dm-room/' + code;
  const actCache = new Map();
  const keysOf = (code) => { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(key(code) + '/')) out.push(k); } return out; };
  const read = (code) => {
    const base = JSON.parse(localStorage.getItem(key(code)) || 'null');
    if (!base) return null;
    const players = {}, actions = [];
    for (const k of keysOf(code)) {
      // 操作は書いた後に変わらないので、読んだものは覚えておく（毎回すべてを読み直すと遅くなる）
      const isAct = k.startsWith(key(code) + '/a/');
      const v = isAct && actCache.has(k) ? actCache.get(k) : JSON.parse(localStorage.getItem(k) || 'null');
      if (isAct && v) actCache.set(k, v);
      if (!v) continue;
      if (k.startsWith(key(code) + '/p/')) players[k.slice(key(code).length + 3)] = v;
      else if (k.startsWith(key(code) + '/a/')) actions.push(v);
    }
    actions.sort((p, q) => (p.id < q.id ? -1 : 1));
    return { meta: base.meta, players, actions };
  };
  const listeners = new Set();
  const notify = (code) => listeners.forEach((f) => f(code));
  const setItem = (code, k, v) => { localStorage.setItem(k, JSON.stringify(v)); notify(code); };
  const removeRoom = (code) => { for (const k of keysOf(code)) localStorage.removeItem(k); localStorage.removeItem(key(code)); };
  addEventListener('storage', (e) => { if (e.key && e.key.startsWith('dm-room/')) notify(e.key.slice(8).split('/')[0]); });
  let seq = 0;
  const fixedSeed = (code) => { const b = JSON.parse(localStorage.getItem(key(code)) || 'null'); return !!(b && b.meta && b.meta.fixed); };

  function enter(code, name) {
    const r = read(code);
    if (!r) throw new Error('部屋が見つかりません');
    const pk = key(code) + '/p/' + uid;
    setItem(code, pk, { name, online: true, joinedAt: Date.now() });
    addEventListener('beforeunload', () => { const v = JSON.parse(localStorage.getItem(pk) || 'null'); if (v) localStorage.setItem(pk, JSON.stringify({ ...v, online: false })); });
    const subs = [];
    return {
      code, meta: r.meta,
      send(a) {
        // Firebase と同じく、undefined を含む操作は書き込めない（テストで見落とさないように）
        const bad = findUndefined(a);
        if (bad) return Promise.reject(new Error(`set failed: value argument contains undefined in property '${bad}'`));
        if (!localStorage.getItem(key(code))) return Promise.resolve();
        // seed を固定した自動テストでは、時刻のかわりに操作の通し番号を使う（操作のIDも切り混ぜに使われるため）
        const id = (fixedSeed(code) ? String(keysOf(code).filter((k) => k.startsWith(key(code) + '/a/')).length) : String(Date.now())).padStart(15, '0') + '-' + String(seq++).padStart(4, '0') + '-' + uid;
        setItem(code, key(code) + '/a/' + id, { id, ...a, by: uid, at: Date.now() });
        return Promise.resolve();
      },
      onAction(cb) {
        const seen = new Set();
        const f = (c) => { if (c !== code) return; const r = read(code); if (!r) return; for (const a of r.actions) if (!seen.has(a.id)) { seen.add(a.id); cb(a); } };
        listeners.add(f); subs.push(f); f(code);
      },
      onPlayers(cb) { const f = (c) => { const r = c === code && read(code); if (r) cb(r.players); }; listeners.add(f); subs.push(f); f(code); },
      onClosed(cb) { const f = (c) => { if (c === code && !read(code)) cb(); }; listeners.add(f); subs.push(f); },
      async leave() { subs.forEach((f) => listeners.delete(f)); const v = JSON.parse(localStorage.getItem(pk) || 'null'); if (v) setItem(code, pk, { ...v, online: false }); },
      async close() { subs.forEach((f) => listeners.delete(f)); removeRoom(code); forgetRoom(code); },
    };
  }
  return {
    kind: 'local', uid,
    cleanup: (days = 3) => cleanupWith(async (code) => removeRoom(code), days),
    async createRoom(name, opts = {}) {
      const code = newCode();
      rememberRoom(code);
      // 自動テスト用：テスト用の通信（?net=local）だけ、?seed=数 で山札の並びなどを固定できる
      const fixed = Number(new URLSearchParams(location.search).get('seed'));
      setItem(code, key(code), { meta: { host: uid, seed: Number.isInteger(fixed) && fixed > 0 ? fixed >>> 0 : (Math.random() * 2 ** 32) >>> 0, mode: opts.mode === 'owned' ? 'owned' : 'free', createdAt: Date.now(), ...(Number.isInteger(fixed) && fixed > 0 ? { fixed: true } : {}) } });
      return enter(code, name);
    },
    async joinRoom(code, name) { return enter(normalizeCode(code), name); },
  };
}
