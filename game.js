'use strict';
// Regles del joc. Sense xarxa ni temporitzadors: tot el que hi ha aquí es pot provar sol.

const START_CHIPS = 100;
const CHIPS = [1, 2, 5, 10, 20, 50, 100];
const MAX_PLAYERS = 40;
const COLORS = ['#e0665a', '#5aa7e0', '#e0b04a', '#7cc47f', '#b98ae0', '#e58fb4', '#4fc0b5', '#e08a4a', '#a9b665', '#8f9be8'];
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

// Cada aposta: quins números cobreix i quantes vegades es torna l'import (aposta inclosa).
const SPOTS = {
  red: [n => RED.has(n), 2],
  black: [n => n > 0 && !RED.has(n), 2],
  even: [n => n > 0 && n % 2 === 0, 2],
  odd: [n => n % 2 === 1, 2],
  low: [n => n >= 1 && n <= 18, 2],
  high: [n => n >= 19, 2],
  d1: [n => n >= 1 && n <= 12, 3],
  d2: [n => n >= 13 && n <= 24, 3],
  d3: [n => n >= 25, 3],
  c1: [n => n > 0 && n % 3 === 1, 3],
  c2: [n => n > 0 && n % 3 === 2, 3],
  c3: [n => n > 0 && n % 3 === 0, 3],
};
for (let i = 0; i <= 36; i++) SPOTS['n' + i] = [n => n === i, 36];

class GameError extends Error {}
const fail = msg => { throw new GameError(msg); };

const staked = p => p.actions.reduce((t, a) => t + a.amount * a.spots.length, 0);

function payout(actions, number) {
  let total = 0;
  for (const a of actions) {
    for (const s of a.spots) if (SPOTS[s][0](number)) total += a.amount * SPOTS[s][1];
  }
  return total;
}

function cleanName(name) {
  const n = String(name == null ? '' : name).replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 16);
  return n || fail('Escriu el teu nom.');
}

function createRoom({ code, id, token, name, playing }) {
  const room = {
    code, phase: 'lobby', round: 0, maxRounds: 10, seconds: 60, open: true,
    closesAt: null, number: null, players: [], history: [], touched: Date.now(),
  };
  addPlayer(room, { id, token, name, admin: true, playing: playing !== false });
  return room;
}

function addPlayer(room, { id, token, name, admin = false, playing = true }) {
  if (!admin && !room.open) fail('La sala està tancada. Demana a l’organitzador que l’obri.');
  if (!admin && room.phase === 'final') fail('La partida ja ha acabat. Espera la següent.');
  if (room.players.length >= MAX_PLAYERS) fail('La sala és plena.');
  name = cleanName(name);
  if (room.players.some(p => p.name.toLowerCase() === name.toLowerCase())) fail('Aquest nom ja hi és. Tria’n un altre.');
  const used = new Set(room.players.map(p => p.color));
  const color = COLORS.find(c => !used.has(c)) || COLORS[room.players.length % COLORS.length];
  const p = { id, token, name, color, admin, playing, chips: START_CHIPS, actions: [], last: [], delta: 0 };
  room.players.push(p);
  return p;
}

function settle(room, number) {
  if (!Number.isInteger(number) || number < 0 || number > 36) fail('Número no vàlid.');
  const deltas = {};
  for (const p of room.players) {
    if (!p.playing) continue;
    // p.before = fitxes que li quedaven un cop posades les apostes; així es pot corregir el número.
    if (p.before === undefined) p.before = p.chips; // ha entrat amb la ronda ja resolta
    const back = payout(p.actions, number);
    p.chips = p.before + back;
    p.delta = back - staked(p);
    deltas[p.id] = p.delta;
  }
  const best = Math.max(0, ...Object.values(deltas));
  const winners = best > 0 ? room.players.filter(p => deltas[p.id] === best).map(p => p.name) : [];
  room.number = number;
  room.history = room.history.filter(h => h.round !== room.round);
  room.history.push({ round: room.round, number, winners, best });
}

function closeBets(room) {
  if (room.phase !== 'betting') fail('Les apostes no estan obertes.');
  room.phase = 'closed';
  room.closesAt = null;
}

function resetGame(room) {
  Object.assign(room, { phase: 'lobby', round: 0, number: null, closesAt: null, history: [] });
  for (const p of room.players) Object.assign(p, { chips: START_CHIPS, actions: [], last: [], delta: 0 });
}

const playerActs = {
  bet(room, p, { spots, amount, key }) {
    if (!CHIPS.includes(amount)) fail('Fitxa no vàlida.');
    if (!Array.isArray(spots) || !spots.length || spots.length > 49) fail('Marca primer algun número.');
    if (new Set(spots).size !== spots.length || !spots.every(s => typeof s === 'string' && Object.hasOwn(SPOTS, s))) fail('Aposta no vàlida.');
    const cost = amount * spots.length;
    if (cost > p.chips) fail(`No t’arriba: ${spots.length} × ${amount} = ${cost} i tens ${p.chips}.`);
    p.chips -= cost;
    // la clau permet al mòbil saber que aquesta aposta ja és al servidor
    p.actions.push({ spots, amount, key: typeof key === 'string' ? key.slice(0, 12) : undefined });
  },
  undo(room, p) {
    const a = p.actions.pop();
    if (a) p.chips += a.amount * a.spots.length;
  },
  clear(room, p) {
    p.chips += staked(p);
    p.actions = [];
  },
  repeat(room, p) {
    if (!p.last.length) fail('Encara no tens cap aposta anterior.');
    const cost = staked({ actions: p.last });
    if (cost > p.chips) fail(`Repetir costa ${cost} i tens ${p.chips}.`);
    p.chips -= cost;
    p.actions.push(...p.last.map(({ spots, amount }) => ({ spots, amount })));
  },
};

const adminActs = {
  open(room) {
    if (room.phase === 'closed') { // reobrir la mateixa ronda
      room.phase = 'betting';
    } else if (room.phase === 'lobby' || room.phase === 'result') {
      if (!room.players.some(p => p.playing)) fail('Encara no hi ha cap jugador.');
      if (room.maxRounds && room.round >= room.maxRounds) fail('Ja s’han jugat totes les rondes.');
      room.round++;
      room.number = null;
      room.phase = 'betting';
      for (const p of room.players) {
        if (p.actions.length) p.last = p.actions;
        p.actions = [];
        p.delta = 0;
      }
    } else fail('Ara no es poden obrir les apostes.');
    room.closesAt = room.seconds ? Date.now() + room.seconds * 1000 : null;
  },
  close(room) { closeBets(room); },
  result(room, _, { number }) {
    if (room.phase === 'closed') for (const p of room.players) p.before = p.chips;
    else if (room.phase !== 'result') fail('Tanca primer les apostes.');
    settle(room, number);
    room.phase = 'result';
  },
  finish(room) {
    if (room.phase === 'betting' || room.phase === 'closed') {
      for (const p of room.players) playerActs.clear(room, p); // ronda a mitges: es tornen les fitxes
      room.round--;
    }
    room.closesAt = null;
    room.phase = 'final';
  },
  newgame(room) { resetGame(room); },
  lock(room, _, { open }) { room.open = !!open; },
  settings(room, me, { maxRounds, seconds, playing }) {
    if (room.phase !== 'lobby') fail('Això només es pot canviar abans de començar.');
    if ([0, 5, 10, 15, 20].includes(maxRounds)) room.maxRounds = maxRounds;
    if ([0, 30, 60, 90].includes(seconds)) room.seconds = seconds;
    if (typeof playing === 'boolean') me.playing = playing;
  },
  kick(room, me, { id }) {
    const p = room.players.find(x => x.id === id);
    if (!p || p.admin) fail('No es pot treure aquest jugador.');
    room.players = room.players.filter(x => x !== p);
  },
};

function act(room, player, type, data) {
  if (Object.hasOwn(playerActs, type)) {
    if (!player.playing) fail('En aquesta partida no jugues.');
    if (room.phase !== 'betting' || (room.closesAt && Date.now() > room.closesAt)) fail('No va més: les apostes estan tancades.');
    playerActs[type](room, player, data);
  } else if (Object.hasOwn(adminActs, type)) {
    if (!player.admin) fail('Només ho pot fer l’organitzador.');
    adminActs[type](room, player, data);
  } else fail('Acció desconeguda.');
}

// El que veu cada jugador: mai els codis secrets ni les apostes dels altres.
function view(room, me, online) {
  return {
    code: room.code, phase: room.phase, round: room.round, maxRounds: room.maxRounds, seconds: room.seconds,
    open: room.open, number: room.number, history: room.history,
    closesIn: room.closesAt ? Math.max(0, room.closesAt - Date.now()) : null,
    players: room.players.map(p => {
      const st = staked(p);
      const pending = room.phase === 'betting' || room.phase === 'closed';
      return {
        id: p.id, name: p.name, color: p.color, admin: p.admin, playing: p.playing,
        staked: st, total: p.chips + (pending ? st : 0), delta: p.delta, online: online(p.id),
      };
    }),
    me: { id: me.id, admin: me.admin, playing: me.playing, chips: me.chips, actions: me.actions, canRepeat: me.last.length > 0 },
  };
}

module.exports = { createRoom, addPlayer, act, view, closeBets, payout, staked, GameError, SPOTS, RED };
