/* Отрисовка: синтвейв-фон, неоновая арена, Аркаврики, частицы, вспышки, тряска. */
(function () {
  'use strict';
  const { C, ST } = GameShared;

  const PK_STYLE = {
    mega: { color: '#ff4fd8', label: 'M' },
    turbo: { color: '#3bf0ff', label: 'T' },
    roar: { color: '#ffd23b', label: 'R' },
    oneup: { color: '#b6ff3b', label: '1UP' },
  };

  class Renderer {
    constructor(canvas) {
      this.cv = canvas;
      this.g = canvas.getContext('2d');
      this.parts = [];
      this.rings = [];
      this.texts = [];
      this.trails = new Map();
      this.shakeAmt = 0;
      this.flashA = 0; this.flashColor = '#fff';
      this.scale = 1; this.camScale = 0;
      this.t = 0;
      this.stars = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random() * 0.62, s: Math.random() * 2 + 1, p: Math.random() * 6 }));
      this.invaders = [];
      this.bumperHit = [0, 0, 0];
      this.resize();
      addEventListener('resize', () => this.resize());
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.dpr = dpr;
      this.w = innerWidth; this.h = innerHeight;
      this.cv.width = Math.round(this.w * dpr);
      this.cv.height = Math.round(this.h * dpr);
    }

    // ---------------- эффекты ----------------
    burst(x, y, color, n, speed, size) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, s = (0.3 + Math.random()) * (speed || 300);
        this.parts.push({
          x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
          life: 0.4 + Math.random() * 0.5, max: 0.9, color, size: (size || 4) * (0.6 + Math.random() * 0.8),
        });
      }
    }
    sparkTrail(x, y, color) {
      this.parts.push({ x: x + (Math.random() - 0.5) * 16, y: y + (Math.random() - 0.5) * 16, vx: 0, vy: 0, life: 0.35, max: 0.35, color, size: 5 });
    }
    ring(x, y, color, maxR, width, life) {
      this.rings.push({ x, y, color, r: 4, maxR: maxR || 80, width: width || 6, life: life || 0.45, max: life || 0.45 });
    }
    text(x, y, str, color, size) {
      this.texts.push({ x, y, str, color, size: size || 22, life: 1.1, max: 1.1 });
    }
    shake(a) { this.shakeAmt = Math.min(28, this.shakeAmt + a); }
    flash(color, a) { this.flashColor = color; this.flashA = Math.max(this.flashA, a || 0.35); }
    bump(i) { this.bumperHit[i] = this.t; }
    confetti() {
      const cols = C.COLORS;
      for (let i = 0; i < 160; i++) {
        this.parts.push({
          x: (Math.random() - 0.5) * 900, y: -500 - Math.random() * 300, vx: (Math.random() - 0.5) * 120, vy: 150 + Math.random() * 250,
          life: 3 + Math.random() * 2, max: 5, color: cols[i % 4], size: 6, conf: true, rot: Math.random() * 6,
        });
      }
    }

    // ---------------- фон ----------------
    drawBackground(g, w, h) {
      const grd = g.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, '#0b0316');
      grd.addColorStop(0.55, '#24093f');
      grd.addColorStop(1, '#12061f');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);

      // звёзды
      for (const s of this.stars) {
        const a = 0.35 + 0.65 * Math.abs(Math.sin(this.t * 1.3 + s.p));
        g.fillStyle = `rgba(242,233,255,${a})`;
        g.fillRect(Math.floor(s.x * w), Math.floor(s.y * h), s.s, s.s);
      }

      // синтвейв-сетка у горизонта
      const hy = h * 0.62;
      g.save();
      g.strokeStyle = 'rgba(255,79,216,0.35)';
      g.lineWidth = 2;
      g.shadowColor = '#ff4fd8'; g.shadowBlur = 8;
      g.beginPath();
      g.moveTo(0, hy); g.lineTo(w, hy);
      const off = (this.t * 0.6) % 1;
      for (let i = 0; i < 14; i++) {
        const k = (i + off) / 14;
        const y = hy + (h - hy) * k * k;
        g.moveTo(0, y); g.lineTo(w, y);
      }
      for (let i = -12; i <= 12; i++) {
        g.moveTo(w / 2 + i * 30, hy);
        g.lineTo(w / 2 + i * w * 0.18, h);
      }
      g.stroke();
      g.restore();

      // пасхалка: пиксельные «пришельцы» дрейфуют в небе
      if (Math.random() < 0.004 && this.invaders.length < 3) {
        this.invaders.push({ x: -40, y: 30 + Math.random() * h * 0.4, v: 30 + Math.random() * 40, c: C.COLORS[Math.floor(Math.random() * 4)] });
      }
      for (const inv of this.invaders) {
        inv.x += inv.v * this.dt;
        drawInvader(g, inv.x, inv.y, 3, inv.c, Math.floor(this.t * 2) % 2);
      }
      this.invaders = this.invaders.filter((i) => i.x < w + 60);
    }

    // ---------------- кадр ----------------
    frame(dt, view) {
      this.dt = dt; this.t += dt;
      const g = this.g, dpr = this.dpr, w = this.w, h = this.h;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.imageSmoothingEnabled = false;
      this.drawBackground(g, w, h);

      if (!view) { this.updateFx(dt); return; }

      // камера: арена влезает в экран, при сжатии немного приближаем
      const R = view.R;
      const target = Math.min(w, h - 70) / (2 * Math.max(R, 300) + 120);
      this.camScale = this.camScale ? this.camScale + (target - this.camScale) * Math.min(1, dt * 2) : target;
      const sc = this.camScale;
      let sx = 0, sy = 0;
      if (this.shakeAmt > 0.3) { sx = (Math.random() - 0.5) * this.shakeAmt; sy = (Math.random() - 0.5) * this.shakeAmt; }
      this.shakeAmt *= Math.exp(-dt * 9);
      g.save();
      g.translate(w / 2 + sx, h / 2 + 30 + sy);
      g.scale(sc, sc);

      this.drawArena(g, view);
      this.drawPickups(g, view.pickups || []);
      this.drawBumpers(g, view.bumpers);
      this.drawPlayers(g, view);
      this.updateFx(dt);
      this.drawFx(g);
      g.restore();

      if (this.flashA > 0.01) {
        g.globalAlpha = this.flashA;
        g.fillStyle = this.flashColor;
        g.fillRect(0, 0, w, h);
        g.globalAlpha = 1;
        this.flashA *= Math.exp(-dt * 7);
      }
    }

    drawArena(g, view) {
      const R = view.R, t = this.t;
      // «бездна» за краем
      g.save();
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath(); g.arc(0, 18, R + 6, 0, Math.PI * 2); g.fill();

      // платформа
      const grd = g.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
      grd.addColorStop(0, '#2c1257');
      grd.addColorStop(1, '#170834');
      g.fillStyle = grd;
      g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fill();

      // сетка пола
      g.save();
      g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.clip();
      g.strokeStyle = 'rgba(123,44,255,0.28)'; g.lineWidth = 2;
      g.beginPath();
      for (let x = -440; x <= 440; x += 55) { g.moveTo(x, -440); g.lineTo(x, 440); g.moveTo(-440, x); g.lineTo(440, x); }
      g.stroke();
      // концентрические кольца
      g.strokeStyle = 'rgba(59,240,255,0.12)';
      for (let r = 80; r < R; r += 80) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
      // надпись на полу — брендинг
      g.fillStyle = 'rgba(176,107,255,0.16)';
      g.font = '28px "Press Start 2P", monospace';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('АРКАДИУМ', 0, 0);
      g.restore();

      // будущая граница (куда сожмётся через 6 с)
      if (view.time !== undefined) {
        const Rn = GameShared.arenaRadius(view.time + 6);
        if (Rn < R - 2) {
          g.setLineDash([14, 12]);
          g.lineDashOffset = -t * 40;
          g.strokeStyle = `rgba(255,79,216,${0.35 + 0.25 * Math.sin(t * 6)})`;
          g.lineWidth = 3;
          g.beginPath(); g.arc(0, 0, Rn, 0, Math.PI * 2); g.stroke();
          g.setLineDash([]);
        }
      }

      // неоновый край
      const pulse = 0.5 + 0.5 * Math.sin(t * 3);
      const shrinking = view.time !== undefined && view.time > C.SHRINK_START && R > C.ARENA_R_MIN + 1;
      const edge = shrinking ? '#ff4fd8' : '#b6ff3b';
      g.shadowColor = edge; g.shadowBlur = 22 + pulse * 14;
      g.strokeStyle = edge; g.lineWidth = 7;
      g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.stroke();
      g.shadowBlur = 0;
      g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 2;
      g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.stroke();
      // бегущие огоньки по краю
      g.fillStyle = '#fff';
      for (let i = 0; i < 24; i++) {
        const a = i / 24 * Math.PI * 2 + t * 0.6;
        const on = (i + Math.floor(t * 8)) % 3 === 0;
        g.globalAlpha = on ? 1 : 0.25;
        g.fillRect(Math.cos(a) * R - 3, Math.sin(a) * R - 3, 6, 6);
      }
      g.globalAlpha = 1;
      g.restore();
    }

    drawBumpers(g, bl) {
      if (!bl) return;
      g.save();
      bl.forEach((b, i) => {
        const since = this.t - this.bumperHit[i];
        const k = since < 0.25 ? 1 + (0.25 - since) * 1.6 : 1;
        const r = b.r * k;
        g.shadowColor = '#3bf0ff'; g.shadowBlur = since < 0.25 ? 40 : 18;
        g.fillStyle = since < 0.12 ? '#ffffff' : '#0e2a3a';
        g.beginPath(); g.arc(b.x, b.y, r, 0, Math.PI * 2); g.fill();
        g.lineWidth = 5; g.strokeStyle = '#3bf0ff';
        g.stroke();
        g.shadowBlur = 0;
        g.lineWidth = 3; g.strokeStyle = '#ff4fd8';
        g.beginPath(); g.arc(b.x, b.y, r * 0.55, 0, Math.PI * 2); g.stroke();
        g.fillStyle = '#ffd23b';
        g.fillRect(b.x - 4, b.y - 4, 8, 8);
      });
      g.restore();
    }

    drawPickups(g, list) {
      g.save();
      g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const k of list) {
        const st = PK_STYLE[k.type] || PK_STYLE.mega;
        const bob = Math.sin(this.t * 4 + k.id) * 4;
        const s = C.PICKUP_R;
        g.save();
        g.translate(k.x, k.y + bob);
        g.rotate(Math.sin(this.t * 2 + k.id) * 0.15);
        g.shadowColor = st.color; g.shadowBlur = 20 + 8 * Math.sin(this.t * 6);
        g.fillStyle = '#12061f';
        g.fillRect(-s, -s, s * 2, s * 2);
        g.lineWidth = 4; g.strokeStyle = st.color;
        g.strokeRect(-s, -s, s * 2, s * 2);
        g.shadowBlur = 0;
        g.fillStyle = st.color;
        g.font = (st.label.length > 1 ? 10 : 16) + 'px "Press Start 2P", monospace';
        g.fillText(st.label, 1, 2);
        g.restore();
        if (Math.random() < 0.15) this.sparkTrail(k.x, k.y, st.color);
      }
      g.restore();
    }

    drawPlayers(g, view) {
      const list = view.players.filter((p) => p.st === ST.ALIVE || p.st === ST.FALLING).sort((a, b) => a.y - b.y);
      for (const p of list) {
        const col = C.COLORS[p.slot % 4], acc = C.COLORS[(p.slot + 1) % 4];
        const r = GameShared.radius(p);
        let scale = 1, alpha = 1, rot = 0;
        if (p.st === ST.FALLING) {
          const k = Math.max(0, (p.ft || 0) / C.FALL_TIME);
          scale = 0.2 + 0.8 * k; alpha = k; rot = (1 - k) * 8 * (p.face || 1);
        }
        if (p.iv && Math.floor(this.t * 12) % 2 === 0) alpha *= 0.35;
        if (!p.c) alpha *= 0.55;

        // турбо-шлейф
        let tr = this.trails.get(p.id);
        if (!tr) { tr = []; this.trails.set(p.id, tr); }
        tr.push({ x: p.x, y: p.y });
        if (tr.length > 8) tr.shift();
        if ((p.tb > 0 || p.da) && p.st === ST.ALIVE) {
          for (let i = 0; i < tr.length - 1; i += 2) {
            g.globalAlpha = (i / tr.length) * 0.35;
            g.fillStyle = col;
            g.beginPath(); g.arc(tr[i].x, tr[i].y, r * 0.9, 0, Math.PI * 2); g.fill();
          }
          g.globalAlpha = 1;
          if (p.da) this.sparkTrail(p.x, p.y + r * 0.4, col);
        }

        g.save();
        g.translate(p.x, p.y);
        g.globalAlpha = alpha;

        // тень и цветное кольцо игрока
        g.fillStyle = 'rgba(0,0,0,0.45)';
        g.beginPath(); g.ellipse(0, r * 0.75, r * scale, r * 0.38 * scale, 0, 0, Math.PI * 2); g.fill();
        g.strokeStyle = col; g.lineWidth = 3; g.shadowColor = col; g.shadowBlur = 12;
        g.beginPath(); g.ellipse(0, r * 0.75, r * 1.05 * scale, r * 0.42 * scale, 0, 0, Math.PI * 2); g.stroke();
        g.shadowBlur = 0;

        // индикатор рывка (свой игрок)
        if (p.me && p.st === ST.ALIVE) {
          const cdMax = p.tb > 0 ? C.TURBO_CD : C.DASH_CD;
          const k = 1 - Math.min(1, (p.dc || 0) / cdMax);
          g.strokeStyle = k >= 1 ? '#ffffff' : 'rgba(255,255,255,0.35)';
          g.lineWidth = 3;
          g.beginPath(); g.ellipse(0, r * 0.75, r * 1.3, r * 0.55, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k); g.stroke();
        }

        // спрайт
        const speed = Math.hypot(p.vx || 0, p.vy || 0);
        const frame = p.da ? 2 : (speed > 40 ? Math.floor(this.t * 10) % 2 : 0);
        const bob = speed > 40 ? Math.abs(Math.sin(this.t * 20)) * 3 : Math.sin(this.t * 3) * 1.2;
        const blink = Math.floor(this.t * 10 + p.id * 7) % 37 === 0;
        const spr = Sprites.dino(col, acc, frame, blink);
        const size = r * 2.6 * scale;
        g.rotate(rot);
        g.scale(p.face < 0 ? -1 : 1, 1);
        g.shadowColor = col; g.shadowBlur = p.mg > 0 ? 34 : 16;
        g.drawImage(spr, -size / 2, -size * 0.62 - bob, size, size);
        g.shadowBlur = 0;
        g.restore();

        // имя, жизни, метка «ТЫ»
        if (p.st === ST.ALIVE) {
          g.save();
          g.globalAlpha = alpha < 0.5 ? 0.6 : 1;
          g.font = '11px "Press Start 2P", monospace';
          g.textAlign = 'center';
          const ny = p.y - r * 1.9 - 8;
          g.fillStyle = 'rgba(11,3,22,0.7)';
          const tw = g.measureText(p.name).width;
          g.fillRect(p.x - tw / 2 - 5, ny - 13, tw + 10, 17);
          g.fillStyle = col;
          g.fillText(p.name, p.x, ny);
          for (let i = 0; i < p.l; i++) drawHeart(g, p.x - (p.l * 12) / 2 + i * 12 + 1, ny + 7, 2, col);
          if (p.me) {
            const ay = ny - 26 + Math.sin(this.t * 6) * 3;
            g.fillStyle = '#ffffff';
            g.beginPath(); g.moveTo(p.x - 7, ay); g.lineTo(p.x + 7, ay); g.lineTo(p.x, ay + 8); g.fill();
          }
          if (!p.c) { g.fillStyle = '#ffd23b'; g.fillText('НЕТ СВЯЗИ', p.x, ny - 18); }
          g.restore();
        }
      }
    }

    updateFx(dt) {
      for (const p of this.parts) {
        p.life -= dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.conf) { p.rot += dt * 6; p.vx += Math.sin(p.rot) * 30 * dt; } else { p.vx *= 0.92; p.vy *= 0.92; }
      }
      this.parts = this.parts.filter((p) => p.life > 0);
      if (this.parts.length > 900) this.parts.splice(0, this.parts.length - 900);
      for (const r of this.rings) { r.life -= dt; r.r = r.maxR * (1 - r.life / r.max); }
      this.rings = this.rings.filter((r) => r.life > 0);
      for (const t of this.texts) { t.life -= dt; t.y -= 40 * dt; }
      this.texts = this.texts.filter((t) => t.life > 0);
    }

    drawFx(g) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (const p of this.parts) {
        g.globalAlpha = Math.min(1, p.life / p.max * 1.5);
        g.fillStyle = p.color;
        const s = p.size;
        g.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      }
      for (const r of this.rings) {
        g.globalAlpha = r.life / r.max;
        g.strokeStyle = r.color; g.lineWidth = r.width * (r.life / r.max) + 1;
        g.beginPath(); g.arc(r.x, r.y, r.r, 0, Math.PI * 2); g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const t of this.texts) {
        const k = t.life / t.max;
        g.globalAlpha = Math.min(1, k * 2);
        const sz = t.size * (k > 0.85 ? 1 + (k - 0.85) * 4 : 1);
        g.font = `${Math.round(sz)}px "Press Start 2P", monospace`;
        g.fillStyle = '#12061f';
        g.fillText(t.str, t.x + 3, t.y + 3);
        g.shadowColor = t.color; g.shadowBlur = 14;
        g.fillStyle = t.color;
        g.fillText(t.str, t.x, t.y);
        g.shadowBlur = 0;
      }
      g.restore();
    }
  }

  function drawHeart(g, x, y, s, color) {
    const rows = ['.x.x.', 'xxxxx', '.xxx.', '..x..'];
    g.fillStyle = color;
    for (let r = 0; r < 4; r++) for (let i = 0; i < 5; i++) if (rows[r][i] === 'x') g.fillRect(x - 5 + i * s, y + r * s, s, s);
  }

  function drawInvader(g, x, y, s, color, frame) {
    const A = ['..x.....x..', '...x...x...', '..xxxxxxx..', '.xx.xxx.xx.', 'xxxxxxxxxxx', 'x.xxxxxxx.x', 'x.x.....x.x', '...xx.xx...'];
    const B = ['..x.....x..', 'x..x...x..x', 'x.xxxxxxx.x', 'xxx.xxx.xxx', 'xxxxxxxxxxx', '.xxxxxxxxx.', '..x.....x..', '.x.......x.'];
    const rows = frame ? B : A;
    g.save();
    g.globalAlpha = 0.5;
    g.fillStyle = color;
    g.shadowColor = color; g.shadowBlur = 8;
    for (let r = 0; r < rows.length; r++) for (let i = 0; i < 11; i++) if (rows[r][i] === 'x') g.fillRect(x + i * s, y + r * s, s, s);
    g.restore();
  }

  window.Renderer = Renderer;
  window.PK_STYLE = PK_STYLE;
})();
