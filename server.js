'use strict';
// Servidor de la ruleta. Només fa servir Node.js, sense cap paquet extern.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const game = require('./game');

const PORT = Number(process.env.PORT) || 3000;
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data', 'sales.json');
const ROOM_LIFE = 24 * 3600 * 1000;
const MAX_ROOMS = 500;

const rooms = new Map();
const streams = new Map(); // id de jugador -> Set de respostes SSE obertes

// --- Desar i recuperar: si el servidor es reinicia, la partida continua ---
try {
  for (const r of JSON.parse(fs.readFileSync(DATA, 'utf8'))) rooms.set(r.code, r);
} catch (e) {
  if (e.code !== 'ENOENT') console.error('No s’han pogut recuperar les sales:', e.message);
}
let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(DATA), { recursive: true });
      fs.writeFileSync(DATA + '.tmp', JSON.stringify([...rooms.values()]));
      fs.renameSync(DATA + '.tmp', DATA);
    } catch (e) { console.error('No s’ha pogut desar:', e.message); }
  }, 400);
}

// --- Enllaç que es comparteix ---
function lanAddress() {
  const all = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) all.push({ name, ip: a.address });
  }
  const score = a => (/virtual|vethernet|wsl|docker|vpn|vmware/i.test(a.name) ? 10 : 0) + (a.ip.startsWith('192.168.') ? 0 : 1);
  all.sort((a, b) => score(a) - score(b));
  return all.length ? all[0].ip : null;
}
function baseUrl(req) {
  const fixed = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
  if (fixed) return fixed.replace(/\/$/, '');
  const host = req.headers.host || '';
  if (/^(localhost|127\.|\[::1\])/.test(host)) return `http://${lanAddress() || 'localhost'}:${PORT}`;
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

// --- Temps real ---
const online = id => streams.has(id);
function push(room) {
  room.touched = Date.now();
  for (const p of room.players) {
    const set = streams.get(p.id);
    if (!set) continue;
    const msg = `data: ${JSON.stringify(game.view(room, p, online))}\n\n`;
    for (const res of set) res.write(msg);
  }
  save();
}
function dropStreams(id) {
  for (const res of streams.get(id) || []) res.end('event: kicked\ndata: {}\n\n');
}

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.phase === 'betting' && room.closesAt && now >= room.closesAt) { game.closeBets(room); push(room); }
    if (now - room.touched > ROOM_LIFE) {
      for (const p of room.players) dropStreams(p.id);
      rooms.delete(room.code);
      save();
    }
  }
}, 250);
setInterval(() => { for (const set of streams.values()) for (const res of set) res.write(':\n\n'); }, 20000);

// --- Peticions ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const FILES = new Map(fs.readdirSync(path.join(__dirname, 'public')).map(f => ['/' + f, path.join(__dirname, 'public', f)]));
FILES.set('/', FILES.get('/index.html'));

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', c => { s += c; if (s.length > 10000) { reject(new game.GameError('Petició massa gran.')); req.destroy(); } });
    req.on('end', () => {
      try { const o = JSON.parse(s); if (!o || typeof o !== 'object') throw 0; resolve(o); } catch { reject(new game.GameError('Petició no vàlida.')); }
    });
    req.on('error', reject);
  });
}
const newId = () => crypto.randomBytes(5).toString('hex');
const newToken = () => crypto.randomBytes(16).toString('hex');
function newCode() {
  const abc = 'ABCDEFGHJKLMNPRSTUVXYZ';
  for (;;) {
    const c = Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join('');
    if (!rooms.has(c)) return c;
  }
}
const findRoom = code => rooms.get(String(code || '').toUpperCase());
const findPlayer = (room, token) => room && typeof token === 'string' && room.players.find(p => p.token === token);

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/room') {
    const room = findRoom(url.searchParams.get('code'));
    if (!room) return json(res, 404, { error: 'No trobem aquesta sala. Revisa el codi.' });
    return json(res, 200, { code: room.code, host: room.players.find(p => p.admin).name, count: room.players.filter(p => p.playing).length, open: room.open });
  }
  if (route === 'GET /api/events') {
    const room = findRoom(url.searchParams.get('code'));
    const me = findPlayer(room, url.searchParams.get('token'));
    if (!me) return json(res, 404, { error: 'Ja no ets en aquesta sala.' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 1500\nevent: base\ndata: ${JSON.stringify(baseUrl(req))}\n\n`);
    if (!streams.has(me.id)) streams.set(me.id, new Set());
    streams.get(me.id).add(res);
    push(room);
    req.on('close', () => {
      const set = streams.get(me.id);
      if (!set) return;
      set.delete(res);
      if (!set.size) { streams.delete(me.id); if (rooms.has(room.code)) push(room); }
    });
    return;
  }
  if (req.method !== 'POST') return json(res, 404, { error: 'No existeix.' });
  const body = await readBody(req);
  if (route === 'POST /api/create') {
    if (rooms.size >= MAX_ROOMS) throw new game.GameError('Hi ha massa sales obertes. Torna-ho a provar més tard.');
    const code = newCode(), token = newToken();
    const room = game.createRoom({ code, id: newId(), token, name: body.name, playing: body.playing });
    rooms.set(code, room);
    save();
    return json(res, 200, { code, token });
  }
  const room = findRoom(body.code);
  if (!room) return json(res, 404, { error: 'No trobem aquesta sala. Revisa el codi.' });
  if (route === 'POST /api/join') {
    const token = newToken();
    game.addPlayer(room, { id: newId(), token, name: body.name });
    push(room);
    return json(res, 200, { code: room.code, token });
  }
  if (route === 'POST /api/act') {
    const me = findPlayer(room, body.token);
    if (!me) return json(res, 403, { error: 'Ja no ets en aquesta sala.' });
    game.act(room, me, String(body.type), body);
    if (body.type === 'kick') dropStreams(body.id);
    push(room);
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'No existeix.' });
}

http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const file = FILES.get(url.pathname);
    if (!file) { res.writeHead(404); return res.end('No existeix'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (!(e instanceof game.GameError)) console.error(e);
    if (!res.headersSent) json(res, e instanceof game.GameError ? 400 : 500, { error: e instanceof game.GameError ? e.message : 'Hi ha hagut un error. Torna-ho a provar.' });
  }
}).listen(PORT, () => {
  const ip = lanAddress();
  console.log(`\n  Ruleta en marxa\n\n  En aquest ordinador:   http://localhost:${PORT}`);
  if (ip) console.log(`  Des dels mòbils (Wi-Fi): http://${ip}:${PORT}`);
  console.log('\n  Deixa aquesta finestra oberta mentre jugueu.\n');
}).on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `El port ${PORT} ja està en ús: potser la ruleta ja està oberta.` : e);
  process.exit(1);
});
