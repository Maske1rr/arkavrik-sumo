/*
 * Общие константы и физика «Аркаврик: Неон-Сумо».
 * Один и тот же файл используется сервером (авторитетная симуляция)
 * и клиентом (предсказание движения своего Аркаврика).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GameShared = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const C = {
    TICK: 60,              // шагов симуляции в секунду
    SNAP_EVERY: 2,         // снапшот каждые N тиков (30 Гц)
    MAX_PLAYERS: 4,
    MIN_PLAYERS: 2,

    MATCH_TIME: 120,       // секунд на матч
    COUNTDOWN: 3,
    LIVES: 3,
    MAX_LIVES: 5,

    ARENA_R0: 430,         // стартовый радиус арены
    ARENA_R_MIN: 200,      // минимальный радиус
    SHRINK_START: 20,      // когда арена начинает сжиматься
    SHRINK_DUR: 85,        // за сколько секунд сжимается до минимума

    P_RADIUS: 24,
    ACCEL: 1500,
    DAMP: 4.2,
    DASH_DAMP: 1.4,
    DASH_IMPULSE: 640,
    DASH_TIME: 0.22,
    DASH_CD: 1.25,

    RESTITUTION: 0.85,
    HIT_BASE: 140,         // базовый «отскок» при любом столкновении
    DASH_HIT_EXTRA: 520,   // доп. отброс, если тебя таранят рывком
    KO_CREDIT_TIME: 3.5,   // сколько секунд после удара засчитывается K.O.

    FALL_TIME: 0.6,
    RESPAWN_TIME: 1.5,
    INVULN: 1.6,

    BUMPER_R: 30,
    BUMPER_ORBIT: 150,
    BUMPER_SPIN: 0.22,     // рад/с
    BUMPER_KICK: 480,

    PICKUP_R: 20,
    PICKUP_FIRST: 5,
    PICKUP_EVERY: 6.5,
    PICKUP_MAX: 2,

    MEGA_TIME: 6,
    MEGA_SCALE: 1.6,
    MEGA_MASS: 3.2,
    TURBO_TIME: 6,
    TURBO_ACCEL: 1.35,
    TURBO_CD: 0.45,
    ROAR_R: 250,
    ROAR_POWER: 820,

    COLORS: ['#b6ff3b', '#ff4fd8', '#3bf0ff', '#ffd23b'],
    COLOR_NAMES: ['КИСЛОТНЫЙ', 'НЕОН-РОЗОВЫЙ', 'ЦИАН', 'ЗОЛОТОЙ'],
  };

  // Состояния игрока на арене
  const ST = { ALIVE: 0, FALLING: 1, DEAD: 2, OUT: 3 };

  const PICKUPS = ['mega', 'turbo', 'roar', 'oneup'];

  function arenaRadius(t) {
    if (t <= C.SHRINK_START) return C.ARENA_R0;
    const k = Math.min(1, (t - C.SHRINK_START) / C.SHRINK_DUR);
    // плавное сжатие (ease-in-out)
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    return C.ARENA_R0 + (C.ARENA_R_MIN - C.ARENA_R0) * e;
  }

  function bumpers(t) {
    const out = [];
    for (let i = 0; i < 3; i++) {
      const a = t * C.BUMPER_SPIN + i * (Math.PI * 2 / 3) - Math.PI / 2;
      out.push({ x: Math.cos(a) * C.BUMPER_ORBIT, y: Math.sin(a) * C.BUMPER_ORBIT, r: C.BUMPER_R });
    }
    return out;
  }

  function radius(p) { return C.P_RADIUS * (p.mega > 0 ? C.MEGA_SCALE : 1); }
  function mass(p) { return p.mega > 0 ? C.MEGA_MASS : 1; }

  /**
   * Управление: ускорение по вводу + рывок.
   * inp = { x, y, d } — d — счётчик нажатий рывка (рывок срабатывает при его изменении).
   * Возвращает true, если в этом шаге начался рывок.
   */
  function applyControl(p, inp, dt) {
    let ix = +inp.x || 0, iy = +inp.y || 0;
    const len = Math.hypot(ix, iy);
    if (len > 1) { ix /= len; iy /= len; }
    if (len > 0.15) {
      const l = Math.hypot(ix, iy);
      p.dirX = ix / l;
      p.dirY = iy / l;
      if (Math.abs(ix) > 0.1) p.face = ix < 0 ? -1 : 1;
    }
    let accel = C.ACCEL;
    if (p.turbo > 0) accel *= C.TURBO_ACCEL;
    if (p.mega > 0) accel *= 0.92;
    p.vx += ix * accel * dt;
    p.vy += iy * accel * dt;

    let dashed = false;
    if (inp.d !== undefined && inp.d !== p.lastDash) {
      p.lastDash = inp.d;
      if (p.dashCd <= 0) {
        const dx = p.dirX || p.face || 1, dy = p.dirY || 0;
        const l = Math.hypot(dx, dy) || 1;
        const imp = C.DASH_IMPULSE * (p.mega > 0 ? 0.85 : 1);
        p.vx += dx / l * imp;
        p.vy += dy / l * imp;
        p.dashT = C.DASH_TIME;
        p.dashCd = p.turbo > 0 ? C.TURBO_CD : C.DASH_CD;
        dashed = true;
      }
    }
    return dashed;
  }

  function integrate(p, dt) {
    const damp = Math.exp(-(p.dashT > 0 ? C.DASH_DAMP : C.DAMP) * dt);
    p.vx *= damp;
    p.vy *= damp;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }

  function tickTimers(p, dt) {
    if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);
    if (p.dashT > 0) p.dashT = Math.max(0, p.dashT - dt);
    if (p.mega > 0) p.mega = Math.max(0, p.mega - dt);
    if (p.turbo > 0) p.turbo = Math.max(0, p.turbo - dt);
    if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
  }

  /** Отталкивание от бамперов. Возвращает индекс бампера при ударе, иначе -1. */
  function collideBumpers(p, bl) {
    const r = radius(p);
    for (let i = 0; i < bl.length; i++) {
      const b = bl[i];
      const dx = p.x - b.x, dy = p.y - b.y;
      const d = Math.hypot(dx, dy);
      const min = r + b.r;
      if (d < min && d > 1e-6) {
        const nx = dx / d, ny = dy / d;
        p.x = b.x + nx * min;
        p.y = b.y + ny * min;
        const vn = p.vx * nx + p.vy * ny;
        if (vn < 0) { p.vx -= 2 * vn * nx; p.vy -= 2 * vn * ny; }
        const kick = C.BUMPER_KICK / Math.sqrt(mass(p));
        p.vx += nx * kick;
        p.vy += ny * kick;
        return i;
      }
    }
    return -1;
  }

  function newPlayerState() {
    return {
      x: 0, y: 0, vx: 0, vy: 0,
      dirX: 1, dirY: 0, face: 1,
      dashCd: 0, dashT: 0, lastDash: 0,
      mega: 0, turbo: 0, invuln: 0,
    };
  }

  return { C, ST, PICKUPS, arenaRadius, bumpers, radius, mass, applyControl, integrate, tickTimers, collideBumpers, newPlayerState };
});
