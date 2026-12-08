/* Сетевой слой: WebSocket, пинг, автоматическое переподключение по токену. */
(function () {
  'use strict';

  function serverUrl() {
    const cfg = (window.ARK_CONFIG && window.ARK_CONFIG.SERVER_URL) || '';
    if (cfg) return cfg.replace(/\/+$/, '');
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
    }
    return 'ws://localhost:8080';
  }
  const httpUrl = (ws) => ws.replace(/^ws/, 'http');

  class Net {
    constructor() {
      this.ws = null;
      this.handlers = {};
      this.rtt = 80;
      this.token = sessionStorage.getItem('ark_token') || null;
      this.wantOnline = false;
      this.reconnecting = false;
      this.reconnectStart = 0;
      this.pingTimer = null;
    }
    on(t, fn) { this.handlers[t] = fn; }
    emit(t, d) { const f = this.handlers[t]; if (f) f(d); }

    /** Будит сервер (бесплатный хостинг засыпает) и открывает сокет. */
    async open() {
      const url = serverUrl();
      if (this.ws && this.ws.readyState <= 1) return this.ready;
      this.ready = new Promise((resolve, reject) => {
        let woke = false;
        const tSlow = setTimeout(() => { if (!woke) this.emit('slow'); }, 2500);
        const tryOpen = (attempt) => {
          let ws;
          try { ws = new WebSocket(url); } catch (e) { clearTimeout(tSlow); reject(e); return; }
          this.ws = ws;
          let opened = false;
          ws.onopen = () => {
            opened = true; woke = true; clearTimeout(tSlow);
            this.startPing();
            resolve();
          };
          ws.onmessage = (e) => {
            let m; try { m = JSON.parse(e.data); } catch { return; }
            if (m.t === 'pong') { const r = performance.now() - m.c; this.rtt = this.rtt * 0.8 + r * 0.2; return; }
            this.emit(m.t, m);
          };
          ws.onclose = (ev) => {
            this.stopPing();
            if (!opened) {
              // сервер ещё просыпается — пробуем снова (до ~70 c)
              if (attempt < 35) { setTimeout(() => tryOpen(attempt + 1), 2000); return; }
              clearTimeout(tSlow); reject(new Error('unreachable'));
              return;
            }
            this.ws = null;
            if (ev.code === 4000) return; // заменено новым подключением
            this.emit('lost');
          };
          ws.onerror = () => { /* обработка в onclose */ };
        };
        // параллельно стучимся в /health, чтобы разбудить сервер
        fetch(httpUrl(url) + '/health', { mode: 'cors', cache: 'no-store' }).catch(() => {});
        tryOpen(0);
      });
      return this.ready;
    }

    send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }

    startPing() {
      this.stopPing();
      this.pingTimer = setInterval(() => this.send({ t: 'ping', c: performance.now() }), 1000);
      this.send({ t: 'ping', c: performance.now() });
    }
    stopPing() { clearInterval(this.pingTimer); }

    setToken(t) { this.token = t; if (t) sessionStorage.setItem('ark_token', t); else sessionStorage.removeItem('ark_token'); }

    close() {
      this.setToken(null);
      if (this.ws) { this.ws.onclose = null; try { this.ws.close(); } catch { /* */ } }
      this.ws = null;
      this.stopPing();
    }
  }

  window.Net = Net;
  window.serverUrl = serverUrl;
})();
