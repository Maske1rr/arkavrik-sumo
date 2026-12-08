'use strict';
/*
 * Авторитетный игровой сервер «Аркаврик: Неон-Сумо».
 * HTTP раздаёт клиент (для локальной игры и как запасная ссылка),
 * WebSocket — комнаты, лобби и симуляция матча 60 Гц.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const G = require('../client/shared/game.js');

const { C, ST } = G;
const PORT = process.env.PORT || 8080;
const CLIENT_DIR = path.resolve(__dirname, '..', 'client');
const RECONNECT_GRACE = 15;   // сек: столько ждём переподключения игрока
const ROOM_IDLE_TTL = 120;    // сек: удаляем пустую комнату
const PING_TIMEOUT = 12000;   // мс: «мёртвое» соединение без признаков жизни

// ---------------------------------------------------------------- HTTP
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

const httpServer = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end('ok ' + rooms.size);
    return;
  }
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = '/'; }
  let file = path.resolve(CLIENT_DIR, '.' + rel);
  if (!file.startsWith(CLIENT_DIR)) { res.writeHead(403); res.end(); return; }
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err2, data) => {
      if (err2) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(data);
    });
  });
});

// ---------------------------------------------------------------- комнаты
const rooms = new Map();   // code -> Room
const tokens = new Map();  // token -> { code, id }
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode() {
  for (let n = 0; n < 1000; n++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += CODE_ABC[crypto.randomInt(CODE_ABC.length)];
    if (!rooms.has(s)) return s;
  }
  throw new Error('no codes left');
}

function cleanName(n) {
  n = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
  return n || 'АРКАВРИК';
}

const r1 = (v) => Math.round(v * 10) / 10;

class Room {
  constructor(code) {
    this.code = code;
    this.players = new Map();   // id -> player
    this.nextId = 1;
    this.phase = 'lobby';       // lobby | countdown | playing | results
    this.countdown = 0;
    this.hostId = null;
    this.tick = 0;
    this.match = null;
    this.results = null;
    this.events = [];
    this.dirty = true;
    this.lastRoomSend = 0;
    this.emptyFor = 0;
    this.matchNo = 0;
  }

  freeSlot() {
    const used = new Set([...this.players.values()].map((p) => p.slot));
    for (let i = 0; i < C.MAX_PLAYERS; i++) if (!used.has(i)) return i;
    return -1;
  }

  addPlayer(ws, name) {
    const slot = this.freeSlot();
    if (slot < 0) return null;
    const id = this.nextId++;
    const token = crypto.randomBytes(12).toString('hex');
    const p = Object.assign(G.newPlayerState(), {
      id, slot, token, name: cleanName(name), ws,
      connected: true, discT: 0, ready: false,
      input: { x: 0, y: 0, d: 0, s: 0 }, ack: 0,
      st: ST.OUT, inMatch: false, lives: 0, kos: 0, falls: 0, place: 0,
      fallT: 0, respawnT: 0, hitBy: 0, hitT: -99, bumpT: 0, left: false,
    });
    this.players.set(id, p);
    tokens.set(token, { code: this.code, id });
    if (this.hostId == null) this.hostId = id;
    this.dirty = true;
    this.toast(`${p.name} в игре!`, p.slot);
    return p;
  }

  removePlayer(p, reason) {
    if (!this.players.has(p.id)) return;
    tokens.delete(p.token);
    if (this.match && p.inMatch && p.st !== ST.OUT) this.eliminate(p, true);
    this.players.delete(p.id);
    if (this.hostId === p.id) {
      const next = [...this.players.values()].find((q) => q.connected) || [...this.players.values()][0];
      this.hostId = next ? next.id : null;
      if (next) this.toast(`Хост ушёл — теперь хост ${next.name}`, next.slot);
    }
    if (reason) this.toast(`${p.name} ${reason}`, p.slot);
    this.dirty = true;
  }

  connectedPlayers() { return [...this.players.values()].filter((p) => p.connected); }

  toast(text, slot) { this.events.push({ e: 'toast', text, slot: slot ?? -1 }); }

  send(p, msg) {
    if (p.connected && p.ws && p.ws.readyState === 1) p.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) this.send(p, s);
  }

  roomMsg() {
    return {
      t: 'room', code: this.code, phase: this.phase, host: this.hostId,
      countdown: this.countdown, matchNo: this.matchNo,
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, slot: p.slot, ready: p.ready, conn: p.connected, inMatch: p.inMatch,
      })),
      results: this.results,
    };
  }

  // ------------------------------------------------ матч
  startCountdown() {
    const parts = this.connectedPlayers();
    this.matchNo++;
    // игроки, ушедшие из прошлого матча, окончательно удаляются
    for (const p of [...this.players.values()]) if (!p.connected) this.removePlayer(p);
    this.phase = 'countdown';
    this.countdown = C.COUNTDOWN;
    this.results = null;
    this.match = { time: 0, pickups: [], nextPickup: C.PICKUP_FIRST, pickupId: 1, startCount: parts.length };
    const n = parts.length;
    parts.forEach((p, i) => {
      Object.assign(p, G.newPlayerState());
      const a = (i / n) * Math.PI * 2 + Math.PI / 4;
      p.x = Math.cos(a) * C.ARENA_R0 * 0.55;
      p.y = Math.sin(a) * C.ARENA_R0 * 0.55;
      p.face = p.x > 0 ? -1 : 1;
      p.dirX = -Math.cos(a); p.dirY = -Math.sin(a);
      p.lastDash = p.input.d;
      p.inMatch = true; p.st = ST.ALIVE; p.lives = C.LIVES; p.kos = 0; p.falls = 0; p.place = 0;
      p.hitBy = 0; p.hitT = -99; p.ready = false; p.left = false;
    });
    for (const p of this.players.values()) if (!parts.includes(p)) { p.inMatch = false; p.st = ST.OUT; }
    this.events.push({ e: 'countdown' });
    this.dirty = true;
  }

  matchPlayers() { return [...this.players.values()].filter((p) => p.inMatch); }

  eliminate(p, left) {
    if (p.st === ST.OUT) return;
    const aliveBefore = this.matchPlayers().filter((q) => q.st !== ST.OUT).length;
    p.st = ST.OUT;
    p.place = aliveBefore;
    p.left = !!left;
    if (left) p.lives = 0;
    this.events.push({ e: 'out', id: p.id, left: !!left });
  }

  creditKO(victim) {
    const m = this.match;
    if (victim.hitBy && m.time - victim.hitT < C.KO_CREDIT_TIME) {
      const k = this.players.get(victim.hitBy);
      if (k && k !== victim) {
        k.kos++;
        this.events.push({ e: 'ko', by: k.id, victim: victim.id });
        return;
      }
    }
    this.events.push({ e: 'selfko', victim: victim.id });
  }

  spawnPoint(R) {
    const ps = this.matchPlayers().filter((q) => q.st === ST.ALIVE);
    let best = null, bestD = -1;
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * R * 0.45;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      let dmin = 1e9;
      for (const q of ps) dmin = Math.min(dmin, Math.hypot(q.x - x, q.y - y));
      for (const b of G.bumpers(this.match.time)) dmin = Math.min(dmin, Math.hypot(b.x - x, b.y - y) + 20);
      if (dmin > bestD) { bestD = dmin; best = { x, y }; }
    }
    return best;
  }

  stepMatch(dt) {
    const m = this.match;
    m.time += dt;
    const R = G.arenaRadius(m.time);
    const bl = G.bumpers(m.time);
    const ps = this.matchPlayers();

    // ввод + движение
    for (const p of ps) {
      G.tickTimers(p, dt);
      if (p.bumpT > 0) p.bumpT -= dt;
      if (p.st === ST.ALIVE) {
        const inp = p.connected ? p.input : { x: 0, y: 0, d: p.lastDash };
        if (G.applyControl(p, inp, dt)) this.events.push({ e: 'dash', id: p.id });
        G.integrate(p, dt);
      } else if (p.st === ST.FALLING) {
        p.vx *= 0.9; p.vy *= 0.9;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      p.ack = p.input.s;
    }

    // столкновения игроков
    const alive = ps.filter((p) => p.st === ST.ALIVE && p.invuln <= 0);
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) this.collide(alive[i], alive[j]);
    }

    // бамперы
    for (const p of ps) {
      if (p.st !== ST.ALIVE) continue;
      const hit = G.collideBumpers(p, bl);
      if (hit >= 0 && p.bumpT <= 0) {
        p.bumpT = 0.15;
        this.events.push({ e: 'bump', i: hit, x: r1(p.x), y: r1(p.y) });
      }
    }

    // бонусы
    m.nextPickup -= dt;
    m.pickups = m.pickups.filter((k) => Math.hypot(k.x, k.y) < R - 20);
    if (m.nextPickup <= 0) {
      m.nextPickup = C.PICKUP_EVERY;
      if (m.pickups.length < C.PICKUP_MAX) {
        const needLife = ps.some((p) => p.st !== ST.OUT && p.lives < C.LIVES);
        const bag = ['mega', 'mega', 'turbo', 'turbo', 'roar', 'roar', 'roar'];
        if (needLife) bag.push('oneup');
        const type = bag[Math.floor(Math.random() * bag.length)];
        const pt = this.spawnPoint(R * 1.2);
        m.pickups.push({ id: m.pickupId++, type, x: r1(pt.x), y: r1(pt.y) });
        this.events.push({ e: 'pspawn', x: r1(pt.x), y: r1(pt.y) });
      }
    }
    for (const p of ps) {
      if (p.st !== ST.ALIVE) continue;
      const pr = G.radius(p);
      for (let i = m.pickups.length - 1; i >= 0; i--) {
        const k = m.pickups[i];
        if (Math.hypot(p.x - k.x, p.y - k.y) < pr + C.PICKUP_R) {
          m.pickups.splice(i, 1);
          this.applyPickup(p, k.type, ps);
        }
      }
    }

    // падения
    for (const p of ps) {
      if (p.st === ST.ALIVE) {
        if (Math.hypot(p.x, p.y) > R) {
          p.st = ST.FALLING;
          p.fallT = C.FALL_TIME;
          p.mega = 0; p.turbo = 0;
          this.events.push({ e: 'fall', id: p.id, x: r1(p.x), y: r1(p.y) });
        }
      } else if (p.st === ST.FALLING) {
        p.fallT -= dt;
        if (p.fallT <= 0) {
          p.lives--; p.falls++;
          this.creditKO(p);
          p.hitBy = 0;
          if (p.lives > 0) { p.st = ST.DEAD; p.respawnT = C.RESPAWN_TIME; }
          else this.eliminate(p, false);
        }
      } else if (p.st === ST.DEAD) {
        p.respawnT -= dt;
        if (p.respawnT <= 0) {
          const pt = this.spawnPoint(R);
          p.x = pt.x; p.y = pt.y; p.vx = 0; p.vy = 0;
          p.st = ST.ALIVE; p.invuln = C.INVULN; p.dashCd = 0;
          this.events.push({ e: 'spawn', id: p.id, x: r1(p.x), y: r1(p.y) });
        }
      }
    }

    // ушедшие без переподключения
    for (const p of ps) {
      if (!p.connected && p.st !== ST.OUT && p.discT > RECONNECT_GRACE) {
        this.eliminate(p, true);
        this.toast(`${p.name} не вернулся и выбывает`, p.slot);
      }
    }

    // конец матча
    const left = ps.filter((p) => p.st !== ST.OUT);
    if (left.length <= 1 || m.time >= C.MATCH_TIME) this.endMatch(m.time >= C.MATCH_TIME && left.length > 1);
  }

  collide(a, b) {
    const ra = G.radius(a), rb = G.radius(b);
    const dx = b.x - a.x, dy = b.y - a.y;
    let d = Math.hypot(dx, dy);
    const min = ra + rb;
    if (d >= min) return;
    let nx, ny;
    if (d < 1e-4) { nx = 1; ny = 0; d = 0; } else { nx = dx / d; ny = dy / d; }
    const ima = 1 / G.mass(a), imb = 1 / G.mass(b), sum = ima + imb;
    const overlap = min - d;
    a.x -= nx * overlap * ima / sum; a.y -= ny * overlap * ima / sum;
    b.x += nx * overlap * imb / sum; b.y += ny * overlap * imb / sum;
    const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (rv >= -20) return;
    const j = -(1 + C.RESTITUTION) * rv / sum;
    const ka = C.HIT_BASE + (b.dashT > 0 ? C.DASH_HIT_EXTRA : 0);
    const kb = C.HIT_BASE + (a.dashT > 0 ? C.DASH_HIT_EXTRA : 0);
    a.vx -= nx * (j * ima + ka * ima); a.vy -= ny * (j * ima + ka * ima);
    b.vx += nx * (j * imb + kb * imb); b.vy += ny * (j * imb + kb * imb);
    const t = this.match.time;
    a.hitBy = b.id; a.hitT = t;
    b.hitBy = a.id; b.hitT = t;
    const power = Math.round(-rv + Math.max(ka, kb));
    this.events.push({
      e: 'hit', x: r1(a.x + nx * ra), y: r1(a.y + ny * ra), p: power,
      a: a.id, b: b.id, dash: a.dashT > 0 || b.dashT > 0,
    });
  }

  applyPickup(p, type, ps) {
    if (type === 'mega') p.mega = C.MEGA_TIME;
    else if (type === 'turbo') { p.turbo = C.TURBO_TIME; p.dashCd = 0; }
    else if (type === 'oneup') p.lives = Math.min(C.MAX_LIVES, p.lives + 1);
    else if (type === 'roar') {
      for (const q of ps) {
        if (q === p || q.st !== ST.ALIVE || q.invuln > 0) continue;
        const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
        if (d < C.ROAR_R && d > 1e-3) {
          const f = C.ROAR_POWER * (1 - 0.5 * d / C.ROAR_R) / G.mass(q);
          q.vx += dx / d * f; q.vy += dy / d * f;
          q.hitBy = p.id; q.hitT = this.match.time;
        }
      }
    }
    this.events.push({ e: 'pick', id: p.id, type, x: r1(p.x), y: r1(p.y) });
  }

  endMatch(timeUp) {
    const ps = this.matchPlayers();
    const remaining = ps.filter((p) => p.st !== ST.OUT)
      .sort((a, b) => b.lives - a.lives || b.kos - a.kos || a.falls - b.falls);
    remaining.forEach((p, i) => { p.place = i + 1; });
    this.results = ps
      .map((p) => ({
        id: p.id, name: p.name, slot: p.slot, place: p.place, kos: p.kos, falls: p.falls,
        lives: Math.max(0, p.lives), left: p.left, perfect: p.place === 1 && p.falls === 0,
      }))
      .sort((a, b) => a.place - b.place);
    this.results.timeUp = timeUp;
    const res = { list: this.results, timeUp, time: Math.round(this.match.time) };
    this.results = res;
    this.phase = 'results';
    for (const p of this.players.values()) { p.ready = false; p.inMatch = false; }
    this.match = null;
    this.events.push({ e: 'end' });
    this.dirty = true;
  }

  // ------------------------------------------------ общий шаг комнаты
  step(dt) {
    this.tick++;
    for (const p of this.players.values()) if (!p.connected) p.discT += dt;

    if (this.phase === 'lobby' || this.phase === 'results') {
      for (const p of [...this.players.values()]) {
        if (!p.connected && p.discT > RECONNECT_GRACE) this.removePlayer(p, 'отключился');
      }
      const conn = this.connectedPlayers();
      if (conn.length >= C.MIN_PLAYERS && conn.every((p) => p.ready)) this.startCountdown();
    } else if (this.phase === 'countdown') {
      this.countdown -= dt;
      const conn = this.matchPlayers().filter((p) => p.connected);
      if (conn.length < C.MIN_PLAYERS) {
        this.phase = 'lobby';
        for (const p of this.players.values()) { p.inMatch = false; p.ready = false; }
        this.match = null;
        this.toast('Не хватает игроков — возвращаемся в лобби');
        this.dirty = true;
      } else if (this.countdown <= 0) {
        this.phase = 'playing';
        this.events.push({ e: 'go' });
        this.dirty = true;
      }
    } else if (this.phase === 'playing') {
      this.stepMatch(dt);
    }

    const conn = this.connectedPlayers().length;
    this.emptyFor = conn === 0 ? this.emptyFor + dt : 0;

    if (this.dirty || this.tick - this.lastRoomSend > C.TICK) {
      this.dirty = false;
      this.lastRoomSend = this.tick;
      this.broadcast(this.roomMsg());
    }

    if ((this.phase === 'playing' || this.phase === 'countdown') && this.tick % C.SNAP_EVERY === 0) {
      this.sendSnapshot();
    } else if (this.events.length && this.tick % C.SNAP_EVERY === 0) {
      this.broadcast({ t: 'ev', ev: this.events });
      this.events = [];
    }
  }

  sendSnapshot() {
    const m = this.match;
    if (!m) return;
    const ps = this.matchPlayers().map((p) => ({
      id: p.id, x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy), st: p.st, f: p.face,
      l: p.lives, k: p.kos, dc: r1(p.dashCd), da: p.dashT > 0 ? 1 : 0,
      mg: r1(p.mega), tb: r1(p.turbo), iv: p.invuln > 0 ? 1 : 0, c: p.connected ? 1 : 0,
      ft: r1(Math.max(0, p.fallT)), rt: r1(Math.max(0, p.respawnT)), ld: p.lastDash,
    }));
    const base = {
      t: 's', tk: this.tick, tm: Math.round(m.time * 1000) / 1000, ph: this.phase, cd: r1(this.countdown),
      R: r1(G.arenaRadius(m.time)), pk: m.pickups, ps, ev: this.events,
    };
    this.events = [];
    for (const p of this.players.values()) {
      base.ack = p.input.s;
      this.send(p, base);
    }
  }
}

// ---------------------------------------------------------------- WebSocket
const wss = new WebSocketServer({ server: httpServer, maxPayload: 4096 });

wss.on('connection', (ws) => {
  ws.alive = Date.now();
  ws.player = null;
  ws.room = null;

  ws.on('message', (raw) => {
    ws.alive = Date.now();
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    try { handle(ws, msg); } catch (e) { console.error('handle error', e); }
  });

  ws.on('close', () => onDisconnect(ws));
  ws.on('error', () => onDisconnect(ws));
});

function attach(ws, room, p) {
  if (p.ws && p.ws !== ws) {
    try { p.ws.player = null; p.ws.close(4000, 'replaced'); } catch { /* ignore */ }
  }
  p.ws = ws; p.connected = true; p.discT = 0;
  ws.player = p; ws.room = room;
  room.dirty = true;
  room.send(p, { t: 'joined', code: room.code, you: p.id, token: p.token, slot: p.slot });
}

function handle(ws, msg) {
  const p = ws.player, room = ws.room;
  switch (msg.t) {
    case 'ping':
      ws.send(JSON.stringify({ t: 'pong', c: msg.c }));
      return;
    case 'create': {
      if (p) return;
      const r = new Room(makeCode());
      rooms.set(r.code, r);
      const np = r.addPlayer(ws, msg.name);
      attach(ws, r, np);
      console.log(`room ${r.code} created`);
      return;
    }
    case 'join': {
      if (p) return;
      const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const r = rooms.get(code);
      if (!r) return ws.send(JSON.stringify({ t: 'err', code: 'noroom', msg: `Комната ${code || '????'} не найдена` }));
      const np = r.addPlayer(ws, msg.name);
      if (!np) return ws.send(JSON.stringify({ t: 'err', code: 'full', msg: 'Комната заполнена (максимум 4)' }));
      attach(ws, r, np);
      return;
    }
    case 'rejoin': {
      if (p) return;
      const t = tokens.get(String(msg.token || ''));
      const r = t && rooms.get(t.code);
      const rp = r && r.players.get(t.id);
      if (!rp) return ws.send(JSON.stringify({ t: 'err', code: 'norejoin', msg: 'Сессия устарела' }));
      const wasOff = !rp.connected;
      attach(ws, r, rp);
      if (wasOff) r.toast(`${rp.name} вернулся!`, rp.slot);
      return;
    }
    default: break;
  }
  if (!p || !room) return;
  switch (msg.t) {
    case 'in': {
      const s = +msg.s || 0;
      if (s < p.input.s && p.input.s - s < 1e6) return; // устаревший пакет
      const x = Math.max(-1, Math.min(1, +msg.x || 0));
      const y = Math.max(-1, Math.min(1, +msg.y || 0));
      p.input = { x, y, d: (msg.d | 0), s };
      return;
    }
    case 'ready':
      if (room.phase === 'lobby' || room.phase === 'results') { p.ready = !!msg.v; room.dirty = true; }
      return;
    case 'name':
      p.name = cleanName(msg.name); room.dirty = true;
      return;
    case 'leave':
      ws.player = null; ws.room = null;
      room.removePlayer(p, 'вышел из комнаты');
      return;
    default:
  }
}

function onDisconnect(ws) {
  const p = ws.player, room = ws.room;
  ws.player = null;
  if (!p || !room || p.ws !== ws) return;
  p.connected = false;
  p.discT = 0;
  p.input = { x: 0, y: 0, d: p.input.d, s: p.input.s };
  room.dirty = true;
  room.toast(`${p.name} потерял связь…`, p.slot);
  if (room.hostId === p.id) {
    const next = room.connectedPlayers()[0];
    if (next) { room.hostId = next.id; room.toast(`Хост сменился: ${next.name}`, next.slot); }
  }
}

// ---------------------------------------------------------------- главный цикл
const DT = 1 / C.TICK;
let last = process.hrtime.bigint();
let acc = 0;
setInterval(() => {
  const now = process.hrtime.bigint();
  acc += Number(now - last) / 1e9;
  last = now;
  if (acc > 0.25) acc = 0.25; // защита от «спирали смерти»
  while (acc >= DT) {
    acc -= DT;
    for (const [code, r] of rooms) {
      r.step(DT);
      if (r.emptyFor > ROOM_IDLE_TTL || r.players.size === 0) {
        for (const p of r.players.values()) tokens.delete(p.token);
        rooms.delete(code);
        console.log(`room ${code} closed`);
      }
    }
  }
}, 1000 / C.TICK / 2);

// пинг «мёртвых» сокетов (мобильные часто рвут связь без close)
setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) {
    if (now - ws.alive > PING_TIMEOUT) { ws.terminate(); onDisconnect(ws); }
  }
}, 2000);

httpServer.listen(PORT, () => console.log(`Arkavrik Neon-Sumo server on :${PORT}`));
