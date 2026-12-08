/* 8-битный звук на WebAudio — без файлов, всё синтезируется на лету. */
(function () {
  'use strict';
  let ctx = null, master = null, sfxGain = null, musicGain = null;
  let muted = localStorage.getItem('ark_muted') === '1';
  let musicOn = false, musicTimer = null, nextNoteT = 0, step = 0;

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.8; master.connect(ctx.destination);
    sfxGain = ctx.createGain(); sfxGain.gain.value = 0.5; sfxGain.connect(master);
    musicGain = ctx.createGain(); musicGain.gain.value = 0.16; musicGain.connect(master);
  }

  function tone(freq, dur, type, vol, slideTo, when, dest) {
    if (!ctx) return;
    const t = (when || ctx.currentTime);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(dest || sfxGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  let noiseBuf = null;
  function noise(dur, vol, filterFreq, when) {
    if (!ctx) return;
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = when || ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq || 2000;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol || 0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(sfxGain);
    s.start(t); s.stop(t + dur);
  }

  const SFX = {
    click() { tone(880, 0.05, 'square', 0.12); },
    hover() { tone(1320, 0.03, 'square', 0.05); },
    dash() { tone(220, 0.14, 'sawtooth', 0.14, 660); noise(0.08, 0.08, 4000); },
    hit(p) {
      const k = Math.min(1, (p || 300) / 900);
      tone(180 - k * 80, 0.12 + k * 0.1, 'square', 0.2 + k * 0.2, 50);
      noise(0.1 + k * 0.15, 0.25 + k * 0.3, 1200 + k * 2000);
    },
    bump() { tone(523, 0.08, 'square', 0.18); tone(784, 0.1, 'square', 0.15, null, ctx && ctx.currentTime + 0.05); },
    fall() { tone(700, 0.6, 'triangle', 0.25, 60); },
    ko() {
      if (!ctx) return;
      const t = ctx.currentTime;
      [392, 523, 659, 784].forEach((f, i) => tone(f, 0.12, 'square', 0.18, null, t + i * 0.06));
      noise(0.3, 0.3, 3000);
    },
    pick() {
      if (!ctx) return;
      const t = ctx.currentTime;
      [660, 880, 1320].forEach((f, i) => tone(f, 0.08, 'square', 0.15, null, t + i * 0.05));
    },
    oneup() {
      if (!ctx) return;
      const t = ctx.currentTime;
      [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.09, 'square', 0.15, null, t + i * 0.07));
    },
    roar() { tone(90, 0.5, 'sawtooth', 0.35, 40); noise(0.5, 0.4, 800); },
    mega() { tone(110, 0.4, 'square', 0.25, 330); },
    beep() { tone(440, 0.15, 'square', 0.2); },
    go() { tone(880, 0.35, 'square', 0.25); tone(1320, 0.35, 'square', 0.12); },
    spawn() { tone(330, 0.2, 'triangle', 0.15, 990); },
    win() {
      if (!ctx) return;
      const t = ctx.currentTime;
      const mel = [523, 523, 523, 659, 784, 0, 659, 784, 1047];
      mel.forEach((f, i) => { if (f) tone(f, 0.16, 'square', 0.18, null, t + i * 0.12); });
    },
    lose() {
      if (!ctx) return;
      const t = ctx.currentTime;
      [392, 370, 349, 330].forEach((f, i) => tone(f, 0.3, 'triangle', 0.2, null, t + i * 0.25));
    },
    join() { tone(660, 0.08, 'square', 0.15); tone(990, 0.12, 'square', 0.12, null, ctx && ctx.currentTime + 0.08); },
    leave() { tone(500, 0.2, 'triangle', 0.15, 200); },
  };

  // --- простая чиптюн-петля: бас + арпеджио (минорный синтвейв) ---
  const BPM = 132, STEP = 60 / BPM / 4;
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
  const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
  function schedule() {
    if (!ctx || !musicOn) return;
    while (nextNoteT < ctx.currentTime + 0.15) {
      const bar = Math.floor(step / 16) % 4, s = step % 16, ch = CHORDS[bar];
      if (s % 4 === 0) tone(midi(ch[0] - 24), STEP * 3.5, 'triangle', 0.5, null, nextNoteT, musicGain);
      if (s % 2 === 0) tone(midi(ch[(s / 2) % 3] + 12), STEP * 1.6, 'square', 0.12, null, nextNoteT, musicGain);
      if (s === 4 || s === 12) {
        const t = nextNoteT;
        const n = ctx.createBufferSource();
        if (noiseBuf) {
          n.buffer = noiseBuf;
          const g = ctx.createGain(); g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
          n.connect(g); g.connect(musicGain); n.start(t); n.stop(t + 0.1);
        }
      }
      nextNoteT += STEP;
      step++;
    }
  }
  function startMusic() {
    init();
    if (!ctx || musicOn) return;
    if (!noiseBuf) noise(0.001, 0.0001);
    musicOn = true; nextNoteT = ctx.currentTime + 0.05; step = 0;
    musicTimer = setInterval(schedule, 50);
  }
  function stopMusic() { musicOn = false; clearInterval(musicTimer); }

  function setMuted(m) {
    muted = m;
    localStorage.setItem('ark_muted', m ? '1' : '0');
    if (master) master.gain.value = m ? 0 : 0.8;
  }

  window.Sound = {
    init, startMusic, stopMusic, setMuted,
    get muted() { return muted; },
    play(name, arg) { if (!ctx || muted) return; const f = SFX[name]; if (f) f(arg); },
  };
})();
