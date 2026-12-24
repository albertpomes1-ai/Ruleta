'use strict';
// Taulell rectangular i ruleta. Tots dos mostren les mateixes apostes.

const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const colorOf = n => (n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black');
const SECTORS = {
  voisins: { name: 'Veïns del zero', nums: [22, 18, 29, 7, 28, 12, 35, 3, 26, 0, 32, 15, 19, 4, 21, 2, 25] },
  orphelins: { name: 'Orfes', nums: [17, 34, 6, 1, 20, 14, 31, 9] },
  tiers: { name: 'Terç', nums: [27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33] },
};

const OUTSIDE = {
  low: '1–18', even: 'Parell', red: 'Vermell', black: 'Negre', odd: 'Senar', high: '19–36',
  d1: '1a dotzena', d2: '2a dotzena', d3: '3a dotzena', c1: '2 a 1', c2: '2 a 1', c3: '2 a 1',
};

function tableHtml() {
  // Posicions: v = vertical (mòbil), h = horitzontal (pantalla ampla). "fila / columna / fila fi / columna fi"
  const cell = (id, cls, label, v, h, aria) =>
    `<button type="button" class="cell ${cls}" data-s="${id}" aria-label="${aria || label}" style="--v:${v};--h:${h}"><span class="lbl">${label}</span></button>`;
  let s = cell('n0', 'num green', '0', '1/3/2/6', '1/1/4/2');
  for (let n = 1; n <= 36; n++) {
    const row = Math.ceil(n / 3), col = (n - 1) % 3; // col 0,1,2
    s += cell('n' + n, 'num ' + colorOf(n), n, `${row + 1}/${col + 3}/${row + 2}/${col + 4}`, `${3 - col}/${row + 1}/${4 - col}/${row + 2}`);
  }
  [0, 1, 2].forEach(i => {
    s += cell('c' + (i + 1), 'out col', '2 a 1', `14/${i + 3}/15/${i + 4}`, `${3 - i}/14/${4 - i}/15`, `Columna ${i + 1}, paga 2 a 1`);
    s += cell('d' + (i + 1), 'out doz', ['1a dotzena', '2a dotzena', '3a dotzena'][i], `${i * 4 + 2}/2/${i * 4 + 6}/3`, `4/${i * 4 + 2}/5/${i * 4 + 6}`);
  });
  ['low', 'even', 'red', 'black', 'odd', 'high'].forEach((id, i) => {
    const mark = id === 'red' || id === 'black' ? `<i class="dia ${id}"></i>` : OUTSIDE[id];
    s += cell(id, 'out evn', mark, `${i * 2 + 2}/1/${i * 2 + 4}/2`, `5/${i * 2 + 2}/6/${i * 2 + 4}`, OUTSIDE[id]);
  });
  return `<div class="table" role="group" aria-label="Taulell d’apostes">${s}</div>`;
}

// La ruleta. Radi 100: fusta, números, caselles verdes i torreta. Els degradats són a index.html.
function wheelSvg(win) {
  const N = 37, st = 2 * Math.PI / N, deg = 360 / N;
  const pt = (a, r) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  const slice = (a, b, r1, r2) => `M${pt(a, r1)}A${r1} ${r1} 0 0 1 ${pt(b, r1)}L${pt(b, r2)}A${r2} ${r2} 0 0 0 ${pt(a, r2)}Z`;
  const segs = WHEEL.map((n, i) => {
    const a = (i - .5) * st, b = (i + .5) * st;
    return `<g class="seg ${colorOf(n)}" data-s="n${n}"><path class="face" d="${slice(a, b, 89, 68)}"/><path class="pocket" d="${slice(a, b, 68, 46)}"/><text transform="rotate(${(i * deg).toFixed(2)}) translate(0 -78.5)">${n}</text></g>`;
  }).join('');
  // Dues alçades alternes perquè les fitxes de números veïns no es tapin
  const bets = WHEEL.map((n, i) => { const [x, y] = pt(i * st, i % 2 ? 51.8 : 61.8).split(' '); return `<g class="bet" data-b="n${n}" transform="translate(${x} ${y})"></g>`; }).join('');
  const eight = f => Array.from({ length: 8 }, (_, i) => f(i * 45 + 22.5)).join('');
  const arms = [0, 90, 180, 270].map(d => `<g transform="rotate(${d + 18})"><path d="M-2.6 -6L-1.3 -34H1.3L2.6 -6Z"/><circle cy="-36" r="4.2"/></g>`).join('');
  const to = win === undefined ? 0 : -720 - WHEEL.indexOf(win) * deg;
  return `<svg class="wheel" viewBox="-101 -101 202 202" role="img" aria-label="Ruleta amb els números en l’ordre real. Els mateixos números són al taulell.">
    <g class="deco"><image href="wood.svg" x="-100" y="-100" width="200" height="200" clip-path="url(#wRim)"/><circle r="99" fill="url(#gShade)"/>
    ${eight(d => `<path class="hair" transform="rotate(${d - 22.5})" d="M0 -98V-90"/><path class="gem" transform="rotate(${d})" d="M-3.6 -94Q0 -96.4 3.6 -94Q0 -91.6 -3.6 -94Z"/>`)}
    <circle class="ring" r="99" stroke-width="2"/></g>
    <g class="rotor" style="--to:${to.toFixed(2)}deg">${segs}
      <g class="deco"><circle r="57" fill="none" stroke="url(#gPocket)" stroke-width="22"/><circle class="ring" r="89.4" stroke-width="1.8"/><circle class="ring" r="68" stroke-width="1.2"/>
      <image href="wood.svg" x="-46" y="-46" width="92" height="92" clip-path="url(#wHub)"/><circle r="46" fill="url(#gHub)"/>${eight(d => `<path class="hair" transform="rotate(${d})" d="M0 -45V-24"/>`)}<circle class="ring" r="46" stroke-width="1.8"/>
      <g class="turret"><circle r="17"/><circle class="step" r="14"/><circle class="step" r="11"/>${arms}<circle class="knob" r="7.5"/></g></g></g>
    <g class="deco">${bets}${win === undefined ? '' : '<circle class="marble" cy="-63.5" r="4"/>'}</g></svg>`;
}

const short = n => (n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'k' : String(n));
const chipClass = v => 'c' + [100, 50, 20, 10, 5, 2, 1].find(c => v >= c);

class Board {
  // coin(): valor de la fitxa triada · afford(n): si arriba per a n caselles · onBet(caselles): fa l'aposta
  constructor(root, { coin, afford, onBet, onBlocked, onDrag, onSwipe }) {
    Object.assign(this, { root, coin, afford, onBet, onBlocked, onDrag, onSwipe });
    this.enabled = true;
    this.map = {};
    this.win = null;
    this.drag = null;
    root.innerHTML = `<div class="track"><div class="pane">${tableHtml()}</div><div class="pane round">${wheelSvg()}<div class="sectors">${Object.entries(SECTORS).map(([k, s]) => `<button type="button" data-sector="${k}"><b>${s.name}</b><span>${s.nums.length} números</span></button>`).join('')}</div></div></div><div class="loupe" hidden></div>`;
    this.track = root.firstChild;
    this.loupe = root.lastChild;
    this.bind();
  }
  show(i) {
    this.track.style.transform = `translateX(${-50 * i}%)`;
    [...this.track.children].forEach((p, k) => { p.inert = k !== i; });
  }
  bets(map, win) { this.map = map; this.win = win; this.paint(); }
  paint() {
    const live = this.drag && this.drag.spots || [], amount = this.coin();
    const value = id => (this.map[id] || 0) + (live.includes(id) ? amount : 0);
    this.root.querySelectorAll('[data-s]').forEach(el => {
      const id = el.dataset.s;
      el.classList.toggle('sel', live.includes(id));
      el.classList.toggle('win', this.win !== null && id === 'n' + this.win);
      if (el.tagName !== 'BUTTON') return;
      const v = value(id);
      let b = el.querySelector('.bet');
      if (!v) { if (b) b.remove(); return; }
      if (!b) { b = document.createElement('b'); el.append(b); }
      b.className = 'bet ' + chipClass(v);
      b.textContent = short(v);
    });
    this.root.querySelectorAll('[data-b]').forEach(el => {
      const v = value(el.dataset.b);
      el.innerHTML = v ? `<g class="${chipClass(v)}"><circle r="5.7"/><text>${short(v)}</text></g>` : '';
    });
  }
  cancel() { this.drag = null; this.loupe.hidden = true; this.paint(); this.onDrag(0); }
  bind() {
    const r = this.root;
    const hit = (x, y) => { const e = document.elementFromPoint(x, y); return e && r.contains(e) ? e.closest('[data-s]') : null; };
    const isNum = id => id[0] === 'n';
    const mark = id => {
      const d = this.drag;
      if (d.spots.includes(id) || isNum(id) !== d.num) return;
      if (!this.afford(d.spots.length + 1)) { if (!d.warned) { d.warned = true; this.onBlocked(d.spots.length + 1); } return; }
      d.spots.push(id);
      if (navigator.vibrate) navigator.vibrate(6);
      this.paint();
      this.onDrag(d.spots.length);
    };
    const magnify = e => { // el dit tapa el número: es mostra a sobre
      const el = this.drag && this.drag.wheel && hit(e.clientX, e.clientY), l = this.loupe;
      l.hidden = !el;
      if (!el) return;
      const n = +el.dataset.s.slice(1), box = r.getBoundingClientRect();
      l.className = 'loupe ' + colorOf(n);
      l.textContent = n;
      l.style.left = Math.min(Math.max(e.clientX - box.left, 34), box.width - 34) + 'px';
      l.style.top = Math.max(e.clientY - box.top - 64, 34) + 'px';
    };
    r.addEventListener('pointerdown', e => {
      if (this.drag || e.button > 0 || e.target.closest('[data-sector]')) return;
      const el = e.target.closest('[data-s]');
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
      try { r.setPointerCapture(e.pointerId); } catch {}
      if (!el || !this.enabled) return;
      if (!this.afford(1)) { this.onBlocked(1); return; }
      Object.assign(this.drag, { spots: [], num: isNum(el.dataset.s), wheel: el.tagName !== 'BUTTON' });
      mark(el.dataset.s);
      magnify(e);
    });
    r.addEventListener('pointermove', e => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id || !d.spots) return;
      // Amb un gest ràpid el navegador se salta punts: es recorre la línia sencera.
      const dx = e.clientX - d.x, dy = e.clientY - d.y, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
      for (let i = 1; i <= steps; i++) { const el = hit(d.x + dx * i / steps, d.y + dy * i / steps); if (el) mark(el.dataset.s); }
      d.x = e.clientX; d.y = e.clientY;
      magnify(e);
    });
    const end = e => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      this.cancel();
      if (e.type === 'pointercancel') return;
      if (d.spots) this.onBet(d.spots);
      else if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) this.onSwipe(dx < 0 ? 1 : 0);
    };
    r.addEventListener('pointerup', end);
    r.addEventListener('pointercancel', end);
    r.addEventListener('click', e => {
      if (!this.enabled) return;
      const sector = e.target.closest('[data-sector]'), el = e.target.closest('button[data-s]');
      const spots = sector ? SECTORS[sector.dataset.sector].nums.map(n => 'n' + n) : el && e.detail === 0 ? [el.dataset.s] : null; // detail 0 = teclat
      if (!spots) return;
      if (this.afford(spots.length)) this.onBet(spots); else this.onBlocked(spots.length);
    });
  }
}