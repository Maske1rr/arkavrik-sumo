/* Ввод: клавиатура + сенсорный джойстик. */
(function () {
  'use strict';
  const keys = new Set();
  const state = { x: 0, y: 0, dash: 0, touch: false };
  let tx = 0, ty = 0, stickId = null;
  const konami = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'KeyB', 'KeyA'];
  let kpos = 0;

  function isTyping(e) { return e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA'); }

  addEventListener('keydown', (e) => {
    if (e.code === konami[kpos]) { kpos++; if (kpos === konami.length) { kpos = 0; window.dispatchEvent(new Event('konami')); } }
    else kpos = e.code === konami[0] ? 1 : 0;
    if (isTyping(e)) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyJ') && !e.repeat) state.dash++;
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  function read() {
    let x = 0, y = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) y -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) y += 1;
    if (x && y) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
    if (stickId !== null) { x = tx; y = ty; }
    // геймпад — бонусом
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      if (Math.hypot(ax, ay) > 0.2) { x = ax; y = ay; }
      const b = p.buttons[0] && p.buttons[0].pressed;
      if (b && !read.padDown) state.dash++;
      read.padDown = b;
      break;
    }
    state.x = x; state.y = y;
    return state;
  }

  function setupTouch() {
    const stick = document.getElementById('stick');
    const knob = document.getElementById('stick-knob');
    const dashBtn = document.getElementById('btn-dash');
    const R = 55;
    function move(t) {
      const r = stick.getBoundingClientRect();
      let dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy);
      if (d > R) { dx = dx / d * R; dy = dy / d * R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      tx = dx / R; ty = dy / R;
      if (Math.hypot(tx, ty) < 0.15) { tx = 0; ty = 0; }
    }
    stick.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; stickId = t.identifier; move(t); }, { passive: false });
    stick.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === stickId) move(t);
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) if (t.identifier === stickId) {
        stickId = null; tx = 0; ty = 0; knob.style.transform = '';
      }
    };
    stick.addEventListener('touchend', end);
    stick.addEventListener('touchcancel', end);
    dashBtn.addEventListener('touchstart', (e) => { e.preventDefault(); state.dash++; }, { passive: false });
    dashBtn.addEventListener('mousedown', () => state.dash++);
  }

  state.touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  window.Input = { read, setupTouch, state };
})();
