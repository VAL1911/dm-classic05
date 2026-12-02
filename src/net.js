/**
 * 通信アダプタ。対戦部屋の「操作の記録」を共有するだけの薄い層。
 * 実装は2つ：Firebase（本番）と local（同じブラウザのタブ同士。動作確認用）。
 * どちらも同じ形 { uid, createRoom, joinRoom, room } を返すので、上の層は違いを知らない。
 *
 * room の形:
 *   code, meta{host,seed,mode}, send(action), onAction(cb), onPlayers(cb), leave()
 *   action は { t: 種類, by: uid, at: 時刻, ...中身 }。onAction は記録順に古いものから全件届く。
 */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 読み間違えやすい O0I1 を除く
export const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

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
      send: (a) => D.set(D.push(roomRef(code, 'actions')), { ...a, by: uid, at: D.serverTimestamp() }),
      onAction(cb) { unsubs.push(D.onChildAdded(D.query(roomRef(code, 'actions'), D.orderByKey()), (s) => cb({ id: s.key, ...s.val() }))); },
      onPlayers(cb) { unsubs.push(D.onValue(roomRef(code, 'players'), (s) => cb(s.val() || {}))); },
      async leave() { unsubs.forEach((u) => u()); await D.set(D.ref(db, `rooms/${code}/players/${uid}/online`), false); },
    };
  }
  return {
    kind: 'firebase', uid,
    async createRoom(name, opts = {}) {
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        if ((await D.get(roomRef(code, 'meta'))).exists()) continue;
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
function localNet() {
  let uid = sessionStorage.getItem('dm-local-uid');
  if (!uid) { uid = 'local-' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('dm-local-uid', uid); }
  const key = (code) => 'dm-room/' + code;
  const read = (code) => JSON.parse(localStorage.getItem(key(code)) || 'null');
  const listeners = new Set();
  const write = (code, room) => { localStorage.setItem(key(code), JSON.stringify(room)); listeners.forEach((f) => f(code)); };
  addEventListener('storage', (e) => { if (e.key && e.key.startsWith('dm-room/')) listeners.forEach((f) => f(e.key.slice(8))); });
  let seq = 0;

  function enter(code, name) {
    const r = read(code);
    if (!r) throw new Error('部屋が見つかりません');
    r.players[uid] = { name, online: true, joinedAt: Date.now() };
    write(code, r);
    addEventListener('beforeunload', () => { const x = read(code); if (x?.players[uid]) { x.players[uid].online = false; localStorage.setItem(key(code), JSON.stringify(x)); } });
    const subs = [];
    return {
      code, meta: r.meta,
      send(a) {
        const x = read(code);
        const id = String(Date.now()).padStart(15, '0') + '-' + String(seq++).padStart(4, '0') + '-' + uid;
        x.actions.push({ id, ...a, by: uid, at: Date.now() });
        x.actions.sort((p, q) => (p.id < q.id ? -1 : 1));
        write(code, x);
        return Promise.resolve();
      },
      onAction(cb) {
        const seen = new Set();
        const f = (c) => { if (c !== code) return; for (const a of read(code).actions) if (!seen.has(a.id)) { seen.add(a.id); cb(a); } };
        listeners.add(f); subs.push(f); f(code);
      },
      onPlayers(cb) { const f = (c) => { if (c === code) cb(read(code).players); }; listeners.add(f); subs.push(f); f(code); },
      async leave() { subs.forEach((f) => listeners.delete(f)); const x = read(code); x.players[uid].online = false; write(code, x); },
    };
  }
  return {
    kind: 'local', uid,
    async createRoom(name, opts = {}) {
      const code = newCode();
      write(code, { meta: { host: uid, seed: (Math.random() * 2 ** 32) >>> 0, mode: opts.mode === 'owned' ? 'owned' : 'free', createdAt: Date.now() }, players: {}, actions: [] });
      return enter(code, name);
    },
    async joinRoom(code, name) { return enter(normalizeCode(code), name); },
  };
}
