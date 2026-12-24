'use strict';
// Codi QR mínim: mode byte, correcció L, versions 1 a 5 (fins a 106 caràcters).
function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  const DATA = [0, 19, 34, 55, 80, 108], ECC = [0, 7, 10, 15, 20, 26];
  let v = 1;
  while (v <= 5 && bytes.length > DATA[v] - 2) v++;
  if (v > 5) return null;

  // Dades: mode (4 bits), longitud (8 bits), contingut, terminador i farciment
  const bits = [];
  const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  put(4, 4); put(bytes.length, 8); bytes.forEach(b => put(b, 8));
  put(0, Math.min(4, DATA[v] * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const cw = [];
  for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0xec; cw.length < DATA[v]; p ^= 0xec ^ 0x11) cw.push(p);

  // Reed-Solomon
  const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
  const gen = new Array(ECC[v]).fill(0); gen[ECC[v] - 1] = 1;
  for (let i = 0, root = 1; i < ECC[v]; i++, root = mul(root, 2)) {
    for (let j = 0; j < gen.length; j++) { gen[j] = mul(gen[j], root); if (j + 1 < gen.length) gen[j] ^= gen[j + 1]; }
  }
  const rem = new Array(ECC[v]).fill(0);
  for (const b of cw) { const f = b ^ rem.shift(); rem.push(0); gen.forEach((g, i) => { rem[i] ^= mul(g, f); }); }
  const all = cw.concat(rem);

  const size = 17 + 4 * v;
  const m = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, d) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = !!d; fixed[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  }
  if (v > 1) { const c = size - 7; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
  const format = mask => {
    const data = (1 << 3) | mask; // 01 = nivell L
    let r = data;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = ((data << 10) | r) ^ 0x5412, bit = i => (b >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, 1);
  };
  format(0);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (!fixed[y][x] && i < all.length * 8) { m[y][x] = !!((all[i >>> 3] >>> (7 - (i & 7))) & 1); i++; }
    }
  }
  // Màscara: es prova cada una i es queda la més fàcil de llegir
  const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => (x * y) % 2 + (x * y) % 3, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2];
  const flip = k => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[k](x, y) === 0) m[y][x] = !m[y][x]; };
  const penalty = () => {
    let p = 0, dark = 0;
    for (const get of [(a, b) => m[a][b], (a, b) => m[b][a]]) for (let a = 0; a < size; a++) {
      let run = 0, prev = null, s = '';
      for (let b = 0; b < size; b++) { const c = get(a, b); s += c ? 1 : 0; if (c === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { run = 1; prev = c; } }
      for (let b = 0; b + 11 <= size; b++) { const t = s.substr(b, 11); if (t === '10111010000' || t === '00001011101') p += 40; }
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { if (m[y][x]) dark++; if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3; }
    return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
  };
  let best = 0, low = Infinity;
  for (let k = 0; k < 8; k++) { format(k); flip(k); const p = penalty(); if (p < low) { low = p; best = k; } flip(k); }
  format(best); flip(best);
  return m;
}

function qrSvg(text) {
  const m = qrMatrix(text);
  if (!m) return '';
  let d = '';
  m.forEach((row, y) => row.forEach((c, x) => { if (c) d += `M${x + 3} ${y + 3}h1v1h-1z`; }));
  const s = m.length + 6;
  return `<svg class="qr" viewBox="0 0 ${s} ${s}" role="img" aria-label="Codi QR amb l’enllaç" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${s}v${s}H0z"/><path fill="#0b1c20" d="${d}"/></svg>`;
}
if (typeof module !== 'undefined') module.exports = { qrMatrix };
