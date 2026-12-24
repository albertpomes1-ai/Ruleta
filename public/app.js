'use strict';
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app'), sheet = $('#sheet');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CHIPS = [1, 2, 5, 10, 20, 50, 100];
const COLOR_NAME = { red: 'vermell', black: 'negre', green: 'verd' };
const signed = n => (n > 0 ? '+' + n : n < 0 ? '−' + -n : '0');
const store = {
  get: k => { try { return localStorage.getItem('ruleta:' + k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem('ruleta:' + k, v); } catch {} },
  del: k => { try { localStorage.removeItem('ruleta:' + k); } catch {} },
};

let session = null; // { code, token }
let S = null;       // últim estat rebut
let base = location.origin;
let source = null, retry = null;
let tab = 'crupier', pane = 0, picked = null, correcting = false, endsAt = null, board = null, screen = '', sheetKind = null;
let coin = null;  // fitxa triada: es manté d'una ronda a l'altra
let pending = []; // apostes fetes al mòbil que el servidor encara no ha confirmat
let dragging = 0;

// Només toca el DOM si ha canviat: així no es perd cap toc mentre els altres aposten.
function setHtml(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
}

async function post(path, body) {
  let r, j;
  try { r = await fetch(path, { method: 'POST', body: JSON.stringify(body) }); j = await r.json(); }
  catch { throw new Error('No hi ha connexió amb la sala. Comprova el Wi-Fi.'); }
  if (!r.ok) throw new Error(j.error);
  return j;
}
async function act(type, data = {}) {
  try { await post('/api/act', { ...data, ...session, type }); return true; }
  catch (e) { toast(e.message); return false; }
}

// ---------- Connexió ----------
function enter(code, token) {
  session = { code, token };
  store.set(code, token);
  store.set('last', code);
  history.replaceState(null, '', '/?sala=' + code);
  connect();
}
function connect() {
  clearTimeout(retry);
  if (source) source.close();
  source = new EventSource(`/api/events?code=${session.code}&token=${session.token}`);
  source.addEventListener('base', e => { base = JSON.parse(e.data); });
  source.onmessage = e => { $('#offline').hidden = true; onState(JSON.parse(e.data)); };
  source.addEventListener('kicked', () => leave('L’organitzador t’ha tret de la sala.'));
  source.onerror = async () => {
    $('#offline').hidden = !S;
    if (source.readyState !== EventSource.CLOSED) return;
    // El servidor ha respost amb un error: potser la sala ja no existeix.
    try {
      const r = await fetch(`/api/room?code=${session.code}`);
      if (r.ok || r.status === 404) return leave(r.ok ? 'Ja no ets en aquesta sala.' : 'Aquesta sala ja no existeix.');
    } catch {}
    retry = setTimeout(connect, 2500);
  };
}
function leave(msg) {
  if (source) source.close();
  const code = session.code;
  store.del(code);
  if (store.get('last') === code) store.del('last');
  session = S = null; screen = ''; board = null;
  $('#offline').hidden = true;
  closeSheet();
  history.replaceState(null, '', '/');
  home();
  if (msg) toast(msg);
}

function onState(next) {
  const prev = S;
  S = next;
  endsAt = S.closesIn === null ? null : Date.now() + S.closesIn;
  const changed = !prev || prev.phase !== S.phase;
  pending = changed ? [] : pending.filter(p => !S.me.actions.some(a => a.key === p.key));
  if (changed) {
    picked = null; correcting = false;
    if (S.me.admin) tab = S.phase === 'betting' && S.me.playing ? 'jugar' : 'crupier';
    if (S.phase === 'result') openSheet('result');
    else if (sheetKind === 'result') closeSheet();
  } else if (S.phase === 'result' && prev.number !== S.number) { correcting = false; openSheet('result'); }
  else if (sheetKind === 'ranking') openSheet('ranking');
  render();
}

// ---------- Peces ----------
const me = () => S.players.find(p => p.id === S.me.id);
const playing = () => S.players.filter(p => p.playing);
function ranked() {
  let pos = 0, last = null;
  return playing().slice().sort((a, b) => b.total - a.total).map((p, i) => {
    if (p.total !== last) { pos = i + 1; last = p.total; }
    return { ...p, pos };
  });
}
const names = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' i ' + a[a.length - 1]);
const dot = p => `<i class="who" style="--c:${p.color}">${esc([...p.name][0].toUpperCase())}</i>`;
const ball = n => `<b class="ball ${colorOf(n)}">${n}</b>`;
const roundText = () => (S.round ? `Ronda ${S.round}${S.maxRounds ? ' de ' + S.maxRounds : ''}` : 'Sala ' + S.code);

function rankingHtml(withDelta) {
  return `<ol class="rank">${ranked().map(p => `<li class="${p.id === S.me.id ? 'me' : ''}"><span class="pos">${p.pos}</span>${dot(p)}<span class="nm">${esc(p.name)}</span>${withDelta ? `<span class="dl ${p.delta > 0 ? 'up' : p.delta < 0 ? 'down' : ''}">${signed(p.delta)}</span>` : ''}<b class="tot">${p.total}</b></li>`).join('')}</ol>`;
}
function historyHtml() {
  if (!S.history.length) return '';
  return `<h3>Qui ha guanyat cada ronda</h3><ul class="hist">${S.history.slice().reverse().map(h => `<li><span class="r">${h.round}</span>${ball(h.number)}<span class="nm">${h.winners.length ? esc(names(h.winners)) : 'Ningú'}</span><b>${h.best ? '+' + h.best : ''}</b></li>`).join('')}</ul>`;
}

// ---------- Entrada ----------
function home(code = '') {
  screen = 'home';
  app.className = 'door';
  const last = store.get('last'), canBack = last && store.get(last);
  app.innerHTML = `<div class="hero">${wheelSvg()}</div>
    <main><h1>Ruleta entre amics</h1><p class="lead">La bola gira a taula. Les apostes, al mòbil.</p>
    ${canBack ? `<button class="btn ghost" data-act="back">Torna a la sala ${esc(last)}</button>` : ''}
    <form data-form="create"><label for="nm">El teu nom</label><input id="nm" name="name" maxlength="16" autocomplete="given-name" required value="${esc(store.get('name') || '')}">
    <button class="btn main">Crea una sala</button></form>
    <form data-form="code" class="code"><label for="cd">Tens un codi?</label><div><input id="cd" name="code" maxlength="4" autocapitalize="characters" autocomplete="off" placeholder="ABCD" required value="${esc(code)}"><button class="btn ghost">Entra</button></div></form></main>`;
}
async function joinScreen(code) {
  let info;
  try {
    const r = await fetch('/api/room?code=' + encodeURIComponent(code));
    info = await r.json();
    if (!r.ok) { home(); return toast(info.error); }
  } catch { home(code); return toast('No hi ha connexió amb la sala. Has d’estar al mateix Wi-Fi.'); }
  screen = 'join';
  app.className = 'door';
  app.innerHTML = `<div class="hero">${wheelSvg()}</div>
    <main><h1>${esc(info.host)} t’espera a taula</h1><p class="lead">Sala ${esc(info.code)}. Comences amb 100 fitxes.</p>
    ${info.open ? `<form data-form="join" data-code="${esc(info.code)}"><label for="nm">El teu nom</label><input id="nm" name="name" maxlength="16" autocomplete="given-name" required value="${esc(store.get('name') || '')}"><button class="btn main">Seu a taula</button></form>`
    : '<p class="note">La sala està tancada. Demana a l’organitzador que l’obri i torna a obrir l’enllaç.</p>'}</main>`;
}

// ---------- Sala ----------
function render() {
  const view = S.phase === 'final' ? 'final'
    : S.me.admin && (tab === 'crupier' || !S.me.playing || S.phase === 'lobby') ? 'crupier'
    : S.phase === 'lobby' ? 'wait' : 'play';
  if (screen !== view) {
    screen = view;
    board = null;
    app.className = 'room ' + view;
    app.innerHTML = '<header class="bar"></header>' + (view === 'play'
      ? `<div class="status"></div>
         <div class="stage"><div class="views" role="tablist"><button role="tab" data-act="pane" data-i="0">Taulell</button><button role="tab" data-act="pane" data-i="1">Ruleta</button></div>
         <div class="board"></div></div>
         <div class="tray"><div class="info"></div><div class="chips">${CHIPS.map(c => `<button class="chip c${c}" data-act="chip" data-v="${c}" aria-label="Fitxa de ${c}"><span>${c}</span></button>`).join('')}</div>
         <div class="tools"><button data-act="undo">Desfés</button><button data-act="clear">Treu-ho tot</button><button data-act="repeat">Repeteix</button></div></div>`
      : '<main class="scroll"><section class="p1"></section><section class="p2"></section><section class="p3"></section></main>');
    if (view === 'play') {
      board = new Board($('.board'), {
        coin: () => coin || 0, afford: n => !!coin && coin * n <= available(), onBet: placeBet, onBlocked: blocked, onSwipe: showPane,
        onDrag: n => { dragging = n; paintTray(); },
      });
      swipeTabs($('.views'));
      showPane(pane);
    }
  }
  paintBar(view);
  ({ play: paintPlay, crupier: paintCrupier, wait: paintWait, final: paintFinal })[view]();
  tick();
}
function paintBar(view) {
  const r = S.me.playing && ranked().find(p => p.id === S.me.id);
  const seg = S.me.admin && S.me.playing && !['lobby', 'final'].includes(S.phase)
    ? `<div class="seg"><button data-act="tab" data-t="crupier" aria-pressed="${view === 'crupier'}">Crupier</button><button data-act="tab" data-t="jugar" aria-pressed="${view === 'play'}">Jugar</button></div>` : '';
  setHtml($('.bar'), `<span class="rd">${roundText()}</span>${seg}${S.round ? `<button class="rk" data-act="ranking">${r ? `<b>${r.pos}</b> de ${playing().length}` : 'Rànquing'}</button>` : `<button class="rk" data-act="exit">Surt</button>`}`);
}
function statusHtml() {
  if (S.phase === 'betting') return '<strong>Feu les vostres apostes</strong><span class="clock"></span><i class="time"></i>';
  if (S.phase === 'closed') return '<strong>No va més</strong><span>La bola ja gira</span>';
  if (S.phase === 'result') return `<strong>Número guanyador</strong>${ball(S.number)}`;
  return '';
}
function paintPlay() {
  setHtml($('.status'), statusHtml());
  $('.status').dataset.phase = S.phase;
  const map = {};
  for (const a of [...S.me.actions, ...pending]) for (const s of a.spots) map[s] = (map[s] || 0) + a.amount;
  board.enabled = S.phase === 'betting';
  if (!board.enabled && board.drag) board.cancel();
  $('.board').classList.toggle('off', S.phase !== 'betting');
  board.bets(map, S.phase === 'result' ? S.number : null);
  paintTray();
}
const available = () => S.me.chips - pending.reduce((t, p) => t + p.amount * p.spots.length, 0);
async function placeBet(spots) {
  const bet = { key: Math.random().toString(36).slice(2, 12), spots, amount: coin };
  const drop = () => { if (pending.includes(bet)) { pending = pending.filter(p => p !== bet); if (S && board) paintPlay(); } };
  pending.push(bet);
  paintPlay();
  if (await act('bet', bet)) setTimeout(drop, 1500); else drop();
}
function blocked(n) {
  if (!coin) {
    const c = $('.chips');
    c.classList.remove('nudge'); void c.offsetWidth; c.classList.add('nudge');
    return toast('Primer tria una fitxa.');
  }
  toast(available() ? `${n} × ${coin} = ${n * coin}, i et queden ${available()} fitxes.` : 'No et queden fitxes per apostar.');
}
function paintTray() {
  if (!board || !S) return;
  const open = S.phase === 'betting', chips = available() - dragging * (coin || 0), st = me().staked + S.me.chips - chips;
  let hint;
  if (!open) hint = S.phase === 'result' ? 'Esperant nova ronda' : 'Apostes tancades';
  else if (!chips && !st) hint = 'T’has quedat sense fitxes';
  else if (!chips && !dragging) hint = 'Ho has apostat tot';
  else if (dragging) hint = `${dragging} × ${coin} = ${dragging * coin}`;
  else if (!coin) hint = 'Tria una fitxa';
  else if (coin > chips) hint = 'Tria’n una de més petita';
  else hint = 'Ara llisca pels números';
  setHtml($('.info'), `<span class="bal"><b>${chips}</b> fitxes</span><span class="hint">${hint}</span><span class="stk">${st ? `Apostat <b>${st}</b>` : ''}</span>`);
  document.querySelectorAll('.chip').forEach(c => { c.disabled = !open || +c.dataset.v > chips + dragging * (coin || 0); c.setAttribute('aria-pressed', +c.dataset.v === coin); });
  $('[data-act=undo]').disabled = $('[data-act=clear]').disabled = !open || !st;
  $('[data-act=repeat]').disabled = !open || !S.me.canRepeat || !!S.me.actions.length;
}
function showPane(i) {
  pane = i;
  if (board) board.show(i);
  document.querySelectorAll('.views button').forEach((b, k) => b.setAttribute('aria-selected', k === i));
}
function swipeTabs(el) {
  let x = null;
  el.addEventListener('pointerdown', e => { x = e.clientX; });
  el.addEventListener('pointerup', e => { if (x !== null && Math.abs(e.clientX - x) > 30) showPane(e.clientX < x ? 1 : 0); x = null; });
}

function inviteHtml() {
  const link = `${base}/?sala=${S.code}`;
  const text = `Vine a jugar a la ruleta! Entra aquí i posa el teu nom: ${link}`;
  return `<div class="invite"><div class="qrbox">${qrSvg(link)}</div><div><span class="k">Codi de la sala</span><strong class="big">${S.code}</strong><span class="url">${esc(link.replace(/^https?:\/\//, ''))}</span></div></div>
    <a class="btn wa" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Convida per WhatsApp</a>
    <div class="row"><button class="btn ghost" data-act="copy">Copia l’enllaç</button><button class="btn ghost" data-act="lock" data-o="${S.open ? '' : 1}">${S.open ? 'Tanca l’entrada' : 'Obre l’entrada'}</button></div>
    ${/^http:/.test(base) ? '<p class="note">Els mòbils han d’estar connectats al mateix Wi-Fi que aquest ordinador.</p>' : ''}`;
}
function peopleHtml(showBets) {
  const list = playing();
  if (!list.length) return '<p class="empty">Encara no hi ha ningú. Envia l’enllaç i aniran apareixent aquí.</p>';
  return `<ul class="people">${list.map(p => `<li class="${p.online ? '' : 'away'}">${dot(p)}<span class="nm">${esc(p.name)}${p.id === S.me.id ? ' (tu)' : p.online ? '' : ' · desconnectat'}</span>${showBets ? `<span class="${p.staked ? 'yes' : 'no'}">${p.staked ? 'Aposta ' + p.staked : 'Sense aposta'}</span>` : ''}${p.admin ? '' : `<button class="x" data-act="kick" data-id="${p.id}" data-n="${esc(p.name)}" aria-label="Treu ${esc(p.name)}">Treu</button>`}</li>`).join('')}</ul>`;
}
const choice = (label, key, cur, opts) => `<div class="opt"><span>${label}</span><div class="seg">${opts.map(([v, t]) => `<button data-act="set" data-k="${key}" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${t}</button>`).join('')}</div></div>`;

function paintCrupier() {
  const [a, b, c] = ['.p1', '.p2', '.p3'].map(s => $(s));
  if (S.phase === 'lobby') {
    setHtml(a, inviteHtml());
    setHtml(b, `<h2>A taula <small>${playing().length}</small></h2>${peopleHtml(false)}`);
    setHtml(c, `<h2>La partida</h2>${choice('Rondes', 'maxRounds', S.maxRounds, [[5, 5], [10, 10], [20, 20], [0, 'Sense límit']])}${choice('Temps per apostar', 'seconds', S.seconds, [[30, '30 s'], [60, '60 s'], [90, '90 s'], [0, 'Sense límit']])}${choice('Tu també jugues', 'playing', S.me.playing, [[true, 'Sí'], [false, 'No']])}
      <button class="btn main" data-act="open" ${playing().length ? '' : 'disabled'}>Comença la partida</button>
      <button class="link" data-act="move">Porta l’organització des d’un altre dispositiu</button>`);
    return;
  }
  const lastRound = S.maxRounds && S.round >= S.maxRounds;
  const broke = S.phase === 'result' && playing().every(p => !p.total);
  if (S.phase === 'betting') {
    const inn = playing().filter(p => p.staked).length;
    setHtml(a, `<div class="status" data-phase="betting">${statusHtml()}</div><button class="btn main" data-act="close">No va més: tanca les apostes</button>`);
    setHtml(b, `<h2>Han apostat <small>${inn} de ${playing().length}</small></h2>${peopleHtml(true)}`);
  } else if (S.phase === 'closed' || correcting) {
    setHtml(a, `<h2>${correcting ? 'Quin número és el correcte?' : 'Quin número ha sortit?'}</h2><div class="pad">${Array.from({ length: 37 }, (_, n) => `<button class="${colorOf(n)}" data-act="pick" data-n="${n}" aria-pressed="${picked === n}">${n}</button>`).join('')}</div>
      <button class="btn main sticky" data-act="confirm" ${picked === null ? 'disabled' : ''}>${picked === null ? 'Tria el número guanyador' : `Confirma el ${picked} ${COLOR_NAME[colorOf(picked)]}`}</button>
      ${correcting ? '<button class="link" data-act="nocorrect">Deixa-ho com estava</button>' : '<button class="link" data-act="open">Reobre les apostes</button>'}`);
    setHtml(b, `<h2>Apostes</h2>${peopleHtml(true)}`);
  } else {
    setHtml(a, `<div class="status" data-phase="result">${statusHtml()}</div>${broke ? '<p class="note">Ningú no té fitxes. Toca acabar la partida.</p>' : ''}${nextButton(lastRound || broke)}<button class="link" data-act="correct">M’he equivocat de número</button>`);
    setHtml(b, `<h2>Classificació</h2>${rankingHtml(true)}`);
  }
  setHtml(c, `<details><summary>Convida més gent</summary>${inviteHtml()}</details><button class="link" data-act="move">Porta l’organització des d’un altre dispositiu</button>${S.phase === 'result' && (lastRound || broke) ? '' : '<button class="link" data-act="finish">Acaba la partida ara</button>'}`);
}
const nextButton = end => (end ? '<button class="btn main" data-act="end">Mostra el guanyador</button>' : `<button class="btn main" data-act="open">Obre la ronda ${S.round + 1}</button>`);

function paintWait() {
  setHtml($('.p1'), `<h1>Ja ets a taula, ${esc(me().name)}</h1><p class="lead">Tens 100 fitxes. ${esc(S.players.find(p => p.admin).name)} obrirà les apostes quan hi sigueu tots.</p>`);
  setHtml($('.p2'), `<h2>A taula <small>${playing().length}</small></h2><ul class="people">${playing().map(p => `<li class="${p.online ? '' : 'away'}">${dot(p)}<span class="nm">${esc(p.name)}${p.id === S.me.id ? ' (tu)' : ''}</span></li>`).join('')}</ul>`);
  setHtml($('.p3'), `<h2>Com s’aposta</h2><ol class="how"><li>Tria una fitxa.</li><li>Llisca el dit pels números, al taulell o a la ruleta: cada número que toques rep aquesta fitxa.</li><li>Un número paga 35 a 1. Dotzenes i columnes, 2 a 1. Color, parell o meitat, 1 a 1.</li></ol>`);
}
function paintFinal() {
  const r = ranked(), top = r.filter(p => p.pos === 1);
  setHtml($('.p1'), `<div class="champ">${top.map(dot).join('')}<h1>${top.length > 1 ? 'Empat: guanyen' : 'Guanya'} ${esc(names(top.map(p => p.name)))}</h1><p class="lead">Amb ${top.length ? top[0].total : 0} fitxes</p></div>${S.me.admin ? '<button class="btn main" data-act="newgame">Torna a jugar amb 100 fitxes</button>' : '<p class="note">Si l’organitzador en comença una altra, hi entraràs sol.</p>'}`);
  setHtml($('.p2'), `<h2>Classificació final</h2>${rankingHtml(false)}`);
  setHtml($('.p3'), historyHtml());
}

// ---------- Fulls ----------
function openSheet(kind) {
  const fresh = sheetKind !== kind || kind === 'result';
  sheetKind = kind;
  let h = '';
  if (kind === 'result') {
    const last = S.history[S.history.length - 1], m = me(), end = S.maxRounds && S.round >= S.maxRounds || playing().every(p => !p.total);
    h = `<div class="spin">${wheelSvg(S.number)}<div class="num ${colorOf(S.number)}"><b>${S.number}</b><span>${COLOR_NAME[colorOf(S.number)]}</span></div></div>
      <div class="after"><h2>${last.winners.length ? `${esc(names(last.winners))} ${last.winners.length > 1 ? 'guanyen' : 'guanya'} la ronda: <em>+${last.best}</em>` : 'Aquesta ronda guanya la banca'}</h2>
      ${S.me.playing ? `<p class="lead">${m.delta > 0 ? `Tu guanyes ${m.delta} fitxes.` : m.delta < 0 ? `Tu perds ${-m.delta} fitxes.` : m.staked ? 'Tu et quedes igual.' : 'Tu no has apostat.'}</p>` : ''}
      ${rankingHtml(true)}${S.me.admin ? nextButton(end) : ''}<button class="btn ghost" data-act="shut">Tanca</button></div>`;
  } else if (kind === 'ranking') {
    h = `<h2>Classificació</h2>${rankingHtml(false)}${historyHtml()}<button class="btn ghost" data-act="shut">Tanca</button>`;
  } else if (kind === 'move') {
    const link = `${base}/?sala=${S.code}#clau=${session.token}`;
    h = `<h2>Organitza des del mòbil</h2><p class="lead">Escaneja aquest codi amb el teu mòbil. No el comparteixis: qui el tingui podrà triar el número guanyador.</p><div class="qrbox lone">${qrSvg(link)}</div><button class="btn ghost" data-act="shut">Tanca</button>`;
  }
  const body = `<div class="panel ${kind}" role="dialog" aria-modal="true" tabindex="-1">${h}</div>`;
  if (fresh) sheet._h = null;
  setHtml(sheet, body);
  sheet.hidden = false;
  if (fresh) { app.inert = true; $('.panel').focus({ preventScroll: true }); }
}
function closeSheet() { sheetKind = null; sheet.hidden = true; sheet._h = null; sheet.innerHTML = ''; app.inert = false; }
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });
addEventListener('keydown', e => { if (e.key === 'Escape' && sheetKind) closeSheet(); });

// ---------- Rellotge ----------
function tick() {
  if (!S || S.phase !== 'betting') return;
  const left = endsAt ? Math.max(0, endsAt - Date.now()) : null, s = Math.ceil(left / 1000);
  document.querySelectorAll('.clock').forEach(c => { c.textContent = left === null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; c.classList.toggle('hot', left !== null && s <= 10); });
  document.querySelectorAll('.time').forEach(t => { t.style.transform = `scaleX(${left === null ? 0 : left / (S.seconds * 1000)})`; });
}
setInterval(tick, 250);
// Els allotjaments gratuïts adormen el servidor si no rep peticions: mentre hi ha partida, se'n fa una de tant en tant.
setInterval(() => { if (session) fetch('/api/room?code=' + session.code).catch(() => {}); }, 4 * 60 * 1000);

// ---------- Accions ----------
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { // sense https el navegador no deixa fer servir clipboard
    const t = document.createElement('textarea');
    t.value = text; t.style.position = 'fixed'; t.style.opacity = 0;
    document.body.append(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) return toast(text);
  }
  toast('Enllaç copiat');
}
const actions = {
  back() { const c = store.get('last'); enter(c, store.get(c)); },
  exit() { if (S.me.admin && !confirm('Vols sortir de la sala? Hi podràs tornar des de la pantalla d’inici.')) return; source.close(); session = S = null; screen = ''; history.replaceState(null, '', '/'); home(); },
  tab(d) { tab = d.t; render(); },
  pane(d) { showPane(+d.i); },
  ranking() { openSheet('ranking'); },
  move() { openSheet('move'); },
  shut: closeSheet,
  chip(d) { coin = +d.v; paintTray(); },
  undo() { act('undo'); },
  clear() { act('clear'); },
  repeat() { act('repeat'); },
  open() { closeSheet(); act('open'); },
  close() { act('close'); },
  pick(d) { picked = +d.n; paintCrupier(); },
  confirm() { act('result', { number: picked }); },
  correct() { correcting = true; picked = S.number; paintCrupier(); },
  nocorrect() { correcting = false; paintCrupier(); },
  end() { closeSheet(); act('finish'); },
  finish() { if (confirm(S.phase === 'result' ? 'Vols acabar la partida ara?' : 'Vols acabar la partida ara? Es tornaran les fitxes d’aquesta ronda.')) act('finish'); },
  newgame() { act('newgame'); },
  copy() { copy(`${base}/?sala=${S.code}`); },
  lock(d) { act('lock', { open: !!d.o }); },
  kick(d) { if (confirm(`Vols treure ${d.n} de la sala?`)) act('kick', { id: d.id }); },
  set(d) { act('settings', { [d.k]: d.k === 'playing' ? d.v === 'true' : +d.v }); },
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act](b.dataset);
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = $('button', f), v = Object.fromEntries(new FormData(f));
  btn.disabled = true;
  try {
    if (f.dataset.form === 'code') return await joinScreen(v.code.trim().toUpperCase());
    store.set('name', v.name.trim());
    const r = f.dataset.form === 'create' ? await post('/api/create', { name: v.name }) : await post('/api/join', { name: v.name, code: f.dataset.code });
    enter(r.code, r.token);
  } catch (err) { toast(err.message); } finally { btn.disabled = false; }
});

// ---------- Inici ----------
{
  const code = (new URLSearchParams(location.search).get('sala') || '').toUpperCase();
  const key = /^#clau=([0-9a-f]{32})$/.exec(location.hash);
  if (code && key) enter(code, key[1]);
  else if (code && store.get(code)) enter(code, store.get(code));
  else if (code) joinScreen(code);
  else home();
}
