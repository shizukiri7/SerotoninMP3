/* ═══════════════ Аудио-движок ═══════════════
   Два «дека» (audio-элемента) → шина → предусилитель → 10-полосный эквалайзер →
   анализатор спектра → затухание сна → громкость → выход.
   Файлы читаются Rust-бэкендом и отдаются как Blob (поэтому Web Audio работает без CORS).
*/
const MIME = { mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac' };
const mimeOf = (p) => MIME[(String(p).split('.').pop() || '').toLowerCase()] || 'audio/mpeg';

const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
const EQ_PRESETS = {
  'Плоский': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Бас+': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Вокал': [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  'Высокие+': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  'Рок': [4, 3, 1, -1, -2, 0, 2, 3, 4, 4],
  'Электроника': [5, 4, 1, 0, -2, 2, 1, 2, 4, 5],
  'Ночь': [3, 2, 1, 0, -1, -1, 0, -2, -3, -4],
};

const CURVE_UP = new Float32Array(48).map((_, i) => Math.sin((i / 47) * Math.PI / 2));
const CURVE_DOWN = new Float32Array(48).map((_, i) => Math.cos((i / 47) * Math.PI / 2));

class Engine {
  constructor() {
    this.ctx = null;
    this.decks = [];
    this.active = 0;
    this.token = 0;
    this.volume = 0.8;
    this.muted = false;
    this.crossfade = 0;
    this.gap = 1;           // пауза тишины между треками (сек)
    this.tailing = false;   // идёт плавное затухание хвоста трека
    this.speed = 1;         // скорость воспроизведения
    this.normalize = false; // выравнивание громкости
    this.loudCache = {};    // path -> поправка в дБ (хранится в настройках)
    this.canAnalyze = () => true;
    this.onLoud = null;
    this.eqGains = new Array(10).fill(0);
    this.pre = 0;
    this.current = null;
    this.fading = false;
    this.lastTick = performance.now();
    // колбэки (назначаются плеером)
    this.onEnded = null; this.onTick = null; this.getNext = null; this.onAutoAdvance = null; this.onError = null;
  }

  init() {
    if (this.ctx) return;
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    this.bus = ctx.createGain();
    this.preNode = ctx.createGain();
    this.filters = EQ_FREQS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1.05; b.gain.value = 0;
      return b;
    });
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.7;
    this.sleepGain = ctx.createGain();
    this.volGain = ctx.createGain();

    let node = this.bus;
    node.connect(this.preNode); node = this.preNode;
    for (const f of this.filters) { node.connect(f); node = f; }
    node.connect(this.analyser);
    this.analyser.connect(this.sleepGain);
    this.sleepGain.connect(this.volGain);
    this.volGain.connect(ctx.destination);

    for (let i = 0; i < 2; i++) {
      const audio = new Audio();
      audio.preload = 'auto';
      const src = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      const norm = ctx.createGain();
      gain.gain.value = i === 0 ? 1 : 0;
      src.connect(norm); norm.connect(gain); gain.connect(this.bus);
      audio.defaultPlaybackRate = this.speed; audio.playbackRate = this.speed;
      const deck = { audio, gain, norm, path: null, url: null, ready: false, lt: 0, stopTimer: 0, idx: i };
      audio.addEventListener('ended', () => { if (this.decks[this.active] === deck) this.onEnded && this.onEnded(); });
      this.decks.push(deck);
    }
    this.applyEq(); this.applyVolume();
    setInterval(() => this.tick(), 250);
  }

  // ───── загрузка ─────
  async load(deck, path) {
    if (deck.path === path && deck.ready) return true;
    const my = ++deck.lt;
    deck.ready = false; deck.path = path;
    let url;
    const buf = await invoke('read_audio', { path });
    url = URL.createObjectURL(new Blob([buf], { type: mimeOf(path) }));
    if (my === deck.lt) {
      this.applyNorm(deck, true);
      if (this.normalize && this.loudCache[path] == null && this.canAnalyze(path)) this.analyze(buf, path);
    }
    if (my !== deck.lt) { URL.revokeObjectURL(url); return false; }
    const old = deck.url;
    deck.url = url;
    const a = deck.audio;
    await new Promise((res, rej) => {
      const ok = () => { clean(); res(); };
      const bad = () => { clean(); rej(new Error('Не удалось декодировать файл')); };
      const clean = () => { a.removeEventListener('loadedmetadata', ok); a.removeEventListener('error', bad); };
      a.addEventListener('loadedmetadata', ok);
      a.addEventListener('error', bad);
      a.src = url;
      a.load();
    });
    if (old) URL.revokeObjectURL(old);
    if (my !== deck.lt) return false;
    a.defaultPlaybackRate = this.speed; a.playbackRate = this.speed;
    deck.ready = true;
    return true;
  }

  preload(path) {
    if (!this.ctx || this.preloading === path) return;
    const other = this.decks[1 - this.active];
    if (other.path === path && other.ready) return;
    if (other.stopTimer && !other.audio.paused) return; // ещё затухает прошлый трек
    this.preloading = path;
    this.load(other, path).catch(() => { }).finally(() => { if (this.preloading === path) this.preloading = null; });
  }

  /** Воспроизвести трек. fade — длительность перекрёстного затухания в секундах. */
  async playTrack(path, opts = {}) {
    this.init();
    const token = ++this.token;
    const fade = opts.fade ?? 0.2;
    const fadeIn = opts.fadeIn || 0;
    this.tailing = false;
    const position = opts.position || 0;
    const cur = this.decks[this.active];
    const nxt = this.decks[1 - this.active];
    if (this.ctx.state === 'suspended') { try { await this.ctx.resume(); } catch (e) { } }
    this.sleepGain.gain.cancelScheduledValues(0); this.sleepGain.gain.value = 1;
    try {
      const ok = await this.load(nxt, path);
      if (!ok && token !== this.token) return false;
    } catch (e) {
      if (token === this.token) { this.fading = false; this.onError && this.onError(path, e); }
      return false;
    }
    if (token !== this.token) return false;

    const t = this.ctx.currentTime;
    const doFade = fade > 0.01 && !cur.audio.paused && cur.path !== path;
    nxt.gain.gain.cancelScheduledValues(t);
    cur.gain.gain.cancelScheduledValues(t);
    try { nxt.audio.currentTime = position; } catch (e) { }
    if (doFade) {
      nxt.gain.gain.setValueAtTime(0, t);
      nxt.gain.gain.setValueCurveAtTime(CURVE_UP, t, fade);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.setValueCurveAtTime(CURVE_DOWN, t, fade);
    } else {
      if (fadeIn > 0.01) {
        nxt.gain.gain.setValueAtTime(0.0001, t);
        nxt.gain.gain.linearRampToValueAtTime(1, t + fadeIn);
      } else nxt.gain.gain.setValueAtTime(1, t);
      cur.gain.gain.setValueAtTime(0, t);
    }
    nxt.audio.playbackRate = this.speed;
    try { await nxt.audio.play(); } catch (e) {
      if (token === this.token) { this.fading = false; this.onError && this.onError(path, e); }
      return false;
    }
    if (token !== this.token) { nxt.audio.pause(); return false; }
    const old = cur;
    this.active = 1 - this.active;
    this.current = path;
    this.fading = false;
    clearTimeout(old.stopTimer);
    old.stopTimer = setTimeout(() => {
      old.stopTimer = 0;
      if (this.decks[this.active] !== old) { old.audio.pause(); old.gain.gain.cancelScheduledValues(0); old.gain.gain.value = 0; }
    }, (doFade ? fade : 0) * 1000 + 80);
    return true;
  }

  /** Подготовить трек без воспроизведения (восстановление после запуска) */
  async prepare(path, position = 0) {
    this.init();
    const deck = this.decks[this.active];
    await this.load(deck, path);
    deck.gain.gain.cancelScheduledValues(0); deck.gain.gain.value = 1;
    try { deck.audio.currentTime = position; } catch (e) { }
    this.current = path;
  }

  restoreDeckGain() {
    const d = this.decks[this.active];
    if (!d) return;
    d.gain.gain.cancelScheduledValues(0); d.gain.gain.value = 1;
    this.tailing = false;
  }

  async resume() {
    this.init();
    this.restoreDeckGain();
    if (this.ctx.state === 'suspended') { try { await this.ctx.resume(); } catch (e) { } }
    this.sleepGain.gain.cancelScheduledValues(0); this.sleepGain.gain.value = 1;
    const d = this.decks[this.active];
    if (!d.path) return false;
    try { await d.audio.play(); return true; } catch (e) { return false; }
  }
  pause() {
    if (!this.ctx) return;
    this.decks.forEach((d) => d.audio.pause());
  }
  seek(sec) { const d = this.decks[this.active]; if (d && d.audio) { this.restoreDeckGain(); try { d.audio.currentTime = clamp(sec, 0, d.audio.duration || sec); } catch (e) { } } }
  stopAll() { if (!this.ctx) return; this.decks.forEach((d) => { d.audio.pause(); }); }

  get deck() { return this.decks[this.active]; }
  get position() { return this.ctx ? this.deck.audio.currentTime || 0 : 0; }
  get duration() { const d = this.ctx ? this.deck.audio.duration : 0; return isFinite(d) ? d : 0; }
  get playing() { return !!this.ctx && !this.deck.audio.paused && !this.deck.audio.ended; }

  // ───── скорость и выравнивание громкости ─────
  setSpeed(r) {
    this.speed = r;
    this.decks.forEach((d) => { d.audio.defaultPlaybackRate = r; d.audio.playbackRate = r; });
  }

  applyNorm(deck, instant) {
    if (!this.ctx || !deck || !deck.norm) return;
    const db = this.normalize && deck.path && this.loudCache[deck.path] != null ? this.loudCache[deck.path] : 0;
    const v = Math.pow(10, db / 20), t = this.ctx.currentTime;
    deck.norm.gain.cancelScheduledValues(t);
    if (instant) deck.norm.gain.setValueAtTime(v, t); else deck.norm.gain.setTargetAtTime(v, t, 0.25);
  }
  setNormalize(on) {
    this.normalize = !!on;
    this.decks.forEach((d) => this.applyNorm(d, false));
    if (on && this.current && this.loudCache[this.current] == null && this.canAnalyze(this.current)) {
      // для играющего трека посчитаем в фоне
      invoke('read_audio', { path: this.current }).then((buf) => this.analyze(buf, this.current)).catch(() => { });
    }
  }
  /** Оценка громкости (RMS без тишины) и пика; цель — около -16 дБ RMS, без клиппинга */
  async analyze(buf, path) {
    if (!this.ctx || this.loudCache[path] != null) return;
    try {
      const ab = await this.ctx.decodeAudioData(buf.slice(0));
      const c0 = ab.getChannelData(0), c1 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : c0;
      let sum = 0, n = 0, peak = 0;
      for (let i = 0; i < c0.length; i += 3) {
        const a = c0[i], b = c1[i];
        const p = (a * a + b * b) / 2;
        if (p > 1e-5) { sum += p; n++; }
        const m = Math.max(Math.abs(a), Math.abs(b)); if (m > peak) peak = m;
      }
      if (!n) { this.loudCache[path] = 0; return; }
      const rms = 10 * Math.log10(sum / n);
      let g = clamp(-16 - rms, -12, 6);
      if (peak > 0) g = Math.min(g, 20 * Math.log10(0.97 / peak));
      g = Math.round(g * 10) / 10;
      this.loudCache[path] = g;
      this.onLoud && this.onLoud(path, g);
      this.decks.forEach((d) => { if (d.path === path) this.applyNorm(d, false); });
    } catch (e) { /* формат не декодируется — пропускаем */ }
  }

  // ───── громкость / эквалайзер / сон ─────
  applyVolume() {
    if (!this.ctx) return;
    const v = this.muted ? 0 : this.volume * this.volume;
    this.volGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }
  setVolume(v) { this.volume = clamp(v, 0, 1); this.applyVolume(); }
  setMuted(m) { this.muted = m; this.applyVolume(); }

  applyEq() {
    if (!this.ctx) return;
    this.filters.forEach((f, i) => { f.gain.setTargetAtTime(this.eqGains[i] || 0, this.ctx.currentTime, 0.03); });
    const maxPos = Math.max(0, ...this.eqGains);
    const db = this.pre - maxPos * 0.5;
    this.preNode.gain.setTargetAtTime(Math.pow(10, db / 20), this.ctx.currentTime, 0.03);
  }
  setEq(gains, pre) {
    this.eqGains = gains.slice(0, 10);
    if (typeof pre === 'number') this.pre = pre;
    this.applyEq();
  }

  fadeOutSleep(sec) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sleepGain.gain.cancelScheduledValues(t);
    this.sleepGain.gain.setValueAtTime(this.sleepGain.gain.value, t);
    this.sleepGain.gain.linearRampToValueAtTime(0.0001, t + sec);
  }
  restoreSleep() {
    if (!this.ctx) return;
    this.sleepGain.gain.cancelScheduledValues(0);
    this.sleepGain.gain.value = 1;
  }

  // ───── тик: статистика, предзагрузка, перекрытие ─────
  tick() {
    const now = performance.now();
    const dt = Math.min(1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (!this.ctx) return;
    const a = this.deck.audio;
    if (a.paused || a.ended) return;
    this.onTick && this.onTick(dt);
    const dur = a.duration;
    if (!isFinite(dur) || dur <= 0 || !this.getNext) return;
    const rem = dur - a.currentTime;
    // плавное затухание последних секунд, если дальше будет пауза тишины
    if (this.crossfade <= 0 && this.gap > 0 && !this.tailing && rem <= 1.3 && rem > 0.05 && this.getNext && this.getNext()) {
      this.tailing = true;
      const g = this.deck.gain.gain, t = this.ctx.currentTime;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0.0001, t + Math.max(0.05, rem - 0.02));
    }
    if (rem < Math.max(this.crossfade, 0) + 10 && rem > 0.1) {
      const nx = this.getNext();
      if (nx && nx !== this.current) this.preload(nx);
      if (this.crossfade > 0 && !this.fading && dur > this.crossfade * 2.5 && rem <= this.crossfade + 0.25 && nx && nx !== this.current) {
        this.fading = true;
        this.onAutoAdvance && this.onAutoAdvance();
      }
    }
  }
}
