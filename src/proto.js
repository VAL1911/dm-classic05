import { createNet } from './net.js';
import { initialState, apply, digest } from './proto-state.js';

const params = new URLSearchParams(location.search);
const NET_KIND = params.get('net') === 'local' ? 'local' : 'firebase';
const $app = document.getElementById('app');
const h = (tag, attrs, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'class') el.className = v; else el.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
};

let net, room, state, players = {}, error = '';
const name0 = localStorage.getItem('dm-name') || '';

function show(...nodes) { $app.replaceChildren(...nodes); }
function fail(e) { console.error(e); error = e?.message || String(e); render(); }

async function start() {
  show(h('div', { class: 'panel' }, '接続中…（', NET_KIND === 'local' ? '同じブラウザのタブ同士' : 'Firebase', '）'));
  try { net = await createNet(NET_KIND); } catch (e) { return show(h('div', { class: 'panel err' }, '接続できませんでした：', e.message || String(e))); }
  const code = params.get('room');
  if (code && name0) return join(code, name0);
  render();
}

async function enterRoom(r) {
  room = r; state = initialState(r.meta);
  history.replaceState(null, '', `?${NET_KIND === 'local' ? 'net=local&' : ''}room=${r.code}`);
  r.onPlayers((p) => { players = p; render(); });
  r.onAction((a) => { apply(state, a); render(); });
}
async function create(name) { try { localStorage.setItem('dm-name', name); await enterRoom(await net.createRoom(name)); } catch (e) { fail(e); } }
async function join(code, name) { try { localStorage.setItem('dm-name', name); await enterRoom(await net.joinRoom(code, name)); } catch (e) { fail(e); } }

function lobby() {
  const nameIn = h('input', { placeholder: 'プレイヤー名', value: name0, maxlength: 20 });
  const codeIn = h('input', { placeholder: '部屋コード（6文字）', value: params.get('room') || '', maxlength: 8, style: 'text-transform:uppercase;width:12em' });
  const nm = () => nameIn.value.trim() || 'プレイヤー';
  return h('div', { class: 'panel' },
    h('div', { class: 'row' }, nameIn),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'primary', onclick: () => create(nm()) }, '部屋を作る')),
    h('div', { class: 'row', style: 'margin-top:10px' }, codeIn, h('button', { onclick: () => join(codeIn.value, nm()) }, '参加する')),
    error ? h('p', { class: 'err' }, error) : null);
}

function seat(uid) {
  const p = state.players[uid], mine = uid === net.uid, act = state.active === uid;
  return h('div', { class: 'panel' + (act ? ' active' : '') },
    h('div', { class: 'row', style: 'justify-content:space-between' },
      h('b', null, h('span', { class: 'dot' + (players[uid]?.online ? ' on' : '') }), p.name, mine ? '（あなた）' : ''),
      act ? h('span', { class: 'note' }, 'ターン中') : null),
    h('div', { class: 'note' }, `山札 ${p.deck.length}・シールド ${p.shields.length}・手札 ${p.hand.length}・マナ ${p.mana.length}`),
    mine ? [
      h('div', { class: 'note', style: 'margin-top:6px' }, '手札（クリックでマナに置く）'),
      h('div', { class: 'chips' }, p.hand.map((c) => h('button', { disabled: !act || p.charged, onclick: () => room.send({ t: 'charge', card: c }) }, c))),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { disabled: !act, onclick: () => room.send({ t: 'draw' }) }, 'ドロー'),
        h('button', { class: 'primary', disabled: !act, onclick: () => room.send({ t: 'end' }) }, 'ターン終了')),
    ] : h('div', { class: 'note' }, '（手札は非表示）'),
    h('div', { class: 'note', style: 'margin-top:6px' }, 'マナ：', p.mana.join('、') || 'なし'));
}

function render() {
  if (!net) return;
  if (!room) return show(lobby());
  const seated = state.order.includes(net.uid);
  const chatIn = h('input', { placeholder: 'メッセージ', style: 'flex:1', onkeydown: (e) => { if (e.key === 'Enter' && chatIn.value.trim()) { room.send({ t: 'chat', text: chatIn.value.trim() }); chatIn.value = ''; } } });
  const url = location.href;
  show(
    h('div', { class: 'panel' },
      h('div', { class: 'row', style: 'justify-content:space-between' },
        h('div', null, h('div', { class: 'note' }, '部屋コード'), h('div', { class: 'code' }, room.code)),
        h('div', { class: 'row' },
          h('button', { onclick: () => navigator.clipboard?.writeText(url) }, '招待URLをコピー'),
          !seated && state.order.length < 2 ? h('button', { class: 'primary', onclick: () => room.send({ t: 'sit', name: players[net.uid]?.name || 'プレイヤー' }) }, '着席する') : null)),
      h('div', { class: 'note', style: 'margin-top:6px' },
        `接続：${net.kind === 'local' ? 'ローカル（テスト）' : 'Firebase'}　参加者：`, Object.values(players).map((p) => `${p.name}${p.online ? '' : '（離席）'}`).join('、'),
        `　ターン${state.turn}　同期チェック：`, h('b', { 'data-digest': '' }, digest(state)))),
    state.winner ? h('div', { class: 'panel' }, h('b', null, `勝者：${state.players[state.winner].name}`)) : null,
    state.order.length ? h('div', { class: 'grid' }, state.order.map(seat)) : h('div', { class: 'panel note' }, '2人が「着席する」を押すと始まります'),
    h('div', { class: 'panel' }, h('div', { class: 'row' }, chatIn),
      h('div', { class: 'log', style: 'margin-top:8px' }, state.log.slice().reverse().map((l) => h('div', null, l.text)))));
}
start();
