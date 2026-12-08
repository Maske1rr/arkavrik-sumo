/* Пиксельный Аркаврик: спрайты рисуются из ASCII-сетки и перекрашиваются под цвет игрока. */
(function () {
  'use strict';

  // b — тело, l — светлое брюшко, o — контур, w — белок глаза, k — зрачок, p — гребень (акцент), c — румянец
  const BODY = [
    '................',
    '......p.p.p.....',
    '.....oooooooo...',
    '....obbbbbbbbo..',
    '...obbbbbbbwwbo.',
    '...obbbbbbbwkbo.',
    '.o.obbbbbbbbbbbo',
    'obooobbbbbbbcbbo',
    'obbbbllllbbbbbo.',
    '.oobbllllllbbo..',
    '...obllllllbbo..',
    '...obllllllbo...',
    '....obbbbbbbo...',
  ];
  const LEGS = [
    ['....obo...obo...', '....ooo...ooo...', '................'],
    ['...obo.....obo..', '...ooo.....ooo..', '................'],
    ['..obo......obo..', '..oo........oo..', '................'],
  ];
  const BLINK_ROW = { 4: '...obbbbbbbbbbo.', 5: '...obbbbbbboobo.' };

  const W = 16, H = 16;
  const cache = new Map();

  function hexToRgb(h) {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
  }

  /** frame: 0,1 — ходьба, 2 — рывок; blink — моргание */
  function dino(color, accent, frame, blink) {
    const key = color + accent + frame + (blink ? 'b' : '');
    let c = cache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const rows = BODY.slice().concat(LEGS[frame] || LEGS[0]);
    if (blink) { rows[4] = BLINK_ROW[4]; rows[5] = BLINK_ROW[5]; }
    const pal = {
      b: color, l: mix(color, '#ffffff', 0.55), o: '#12061f', w: '#ffffff', k: '#12061f',
      p: accent, c: '#ff8fc8',
    };
    for (let y = 0; y < H; y++) {
      const row = rows[y] || '';
      for (let x = 0; x < W; x++) {
        const ch = row[x];
        if (!ch || ch === '.') continue;
        g.fillStyle = pal[ch];
        g.fillRect(x, y, 1, 1);
      }
    }
    cache.set(key, c);
    return c;
  }

  /** Крупная светящаяся версия (для портретов в лобби/результатах). */
  function portrait(canvas, slot, opts) {
    opts = opts || {};
    const C = GameShared.C;
    const col = C.COLORS[slot % 4], acc = C.COLORS[(slot + 1) % 4];
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingEnabled = false;
    const s = Math.floor(Math.min(canvas.width, canvas.height) / (W + 2));
    const ox = (canvas.width - W * s) / 2, oy = (canvas.height - H * s) / 2;
    g.save();
    if (opts.glow !== false) { g.shadowColor = col; g.shadowBlur = s * 3; }
    g.drawImage(dino(col, acc, opts.frame || 0, opts.blink), ox, oy, W * s, H * s);
    g.restore();
    if (opts.crown) drawCrown(g, ox + 7 * s, oy - s * 1, s);
  }

  function drawCrown(g, x, y, s) {
    const rows = ['y.y.y', 'yyyyy', 'yryry'];
    for (let r = 0; r < rows.length; r++) for (let i = 0; i < 5; i++) {
      const ch = rows[r][i];
      if (ch === '.') continue;
      g.fillStyle = ch === 'y' ? '#ffd23b' : '#ff4fd8';
      g.fillRect(x + i * s, y + r * s, s, s);
    }
  }

  window.Sprites = { dino, portrait, drawCrown, W, H };
})();
