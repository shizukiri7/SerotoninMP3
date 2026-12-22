/* ═══════════════ Лёд: фон-иней, трещина, визуализатор ═══════════════ */
const Ice = (() => {
  const cache = new Map();
  let noisePattern = null;

  function accent() {
    const v = getComputedStyle(document.body).getPropertyValue('--ac').trim() || '120,205,255';
    const p = v.split(',').map((n) => parseInt(n, 10));
    return p.length === 3 ? p : [120, 205, 255];
  }
  function accent2() {
    const v = getComputedStyle(document.body).getPropertyValue('--ac2').trim() || '60,130,255';
    const p = v.split(',').map((n) => parseInt(n, 10));
    return p.length === 3 ? p : [60, 130, 255];
  }
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  /** Шум для «инея» (рисуется один раз) */
  function makeNoise() {
    const n = document.createElement('canvas');
    n.width = n.height = 192;
    const g = n.getContext('2d');
    const img = g.createImageData(192, 192);
    const r = mulberry32(777);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 120 + Math.floor(r() * 135);
      img.data[i] = v; img.data[i + 1] = v + 8; img.data[i + 2] = v + 16;
      img.data[i + 3] = Math.floor(r() * r() * 255);
    }
    g.putImageData(img, 0, 0);
    return n;
  }

  function paintFrostBg(canvas) {
    canvas.width = canvas.height = 256;
    const g = canvas.getContext('2d');
    const img = g.createImageData(256, 256);
    const r = mulberry32(4242);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(r() * 255);
      img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = Math.floor(r() * 46);
    }
    g.putImageData(img, 0, 0);
  }

  // ───── генерация трещин ─────

  /** Смещение средней точки: превращает прямую в естественно изломанную линию */
  function jag(a, b, rough, depth, rnd) {
    let pts = [a, b];
    let amp = rough;
    for (let d = 0; d < depth; d++) {
      const out = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i], q = pts[i + 1];
        const dx = q.x - p.x, dy = q.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const off = (rnd() - 0.5) * 2 * amp * Math.min(1, len / 14);
        out.push({ x: (p.x + q.x) / 2 + nx * off, y: (p.y + q.y) / 2 + ny * off });
        out.push(q);
      }
      pts = out;
      amp *= 0.55;
    }
    return pts;
  }

  function polyline(g, pts, ox = 0, oy = 0) {
    g.beginPath();
    g.moveTo(pts[0].x + ox, pts[0].y + oy);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x + ox, pts[i].y + oy);
  }

  /** Трещина в стекле: мягкое свечение, тень скола, светлое ядро, тонкая жилка и хроматическая аберрация */
  function strokeCrack(g, pts, w, ac, strong) {
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.globalCompositeOperation = 'source-over';
    polyline(g, pts); g.strokeStyle = rgba(ac, strong ? 0.16 : 0.09); g.lineWidth = w * 5.5; g.stroke();
    polyline(g, pts, 1.1, 1.4); g.strokeStyle = 'rgba(0,3,8,.5)'; g.lineWidth = w * 1.5; g.stroke();
    polyline(g, pts); g.strokeStyle = strong ? 'rgba(244,252,255,.92)' : 'rgba(225,244,255,.7)'; g.lineWidth = Math.max(.5, w * 0.5); g.stroke();
    polyline(g, pts, w * 0.75, w * 0.8); g.strokeStyle = 'rgba(3,10,18,.5)'; g.lineWidth = Math.max(.4, w * 0.3); g.stroke();
    // хроматическая аберрация — у всех трещин, у главных сильнее
    const k = strong ? 1 : 0.6, d = strong ? 2 : 1.3;
    g.globalCompositeOperation = 'screen';
    polyline(g, pts, -d, 0); g.strokeStyle = `rgba(255,56,100,${0.5 * k})`; g.lineWidth = Math.max(.6, w * 0.55); g.stroke();
    polyline(g, pts, d, 0.3); g.strokeStyle = `rgba(52,214,255,${0.62 * k})`; g.lineWidth = Math.max(.6, w * 0.55); g.stroke();
    g.globalCompositeOperation = 'source-over';
  }

  function growCrack(g, rnd, x, y, ang, len, w, depth, ac, sc, out) {
    const steps = Math.max(2, Math.round(len / (22 * sc)));
    let px = x, py = y, a = ang;
    const pts = [{ x: px, y: py }];
    for (let i = 0; i < steps; i++) {
      a += (rnd() - 0.5) * 0.5;
      const l = (len / steps) * (0.7 + rnd() * 0.6);
      px += Math.cos(a) * l; py += Math.sin(a) * l;
      pts.push({ x: px, y: py });
    }
    // изломы
    const rough = 5 * sc;
    let full = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) full = full.concat(jag(pts[i], pts[i + 1], rough, 3, rnd).slice(1));
    out.push({ pts: full, w: Math.max(.55, w), strong: w > 1.35 });
    if (depth > 0) {
      for (let i = 2; i < pts.length - 1; i++) {
        if (rnd() < 0.5) {
          const side = rnd() < 0.5 ? -1 : 1;
          growCrack(g, rnd, pts[i].x, pts[i].y, a + side * (0.4 + rnd() * 0.8), len * (0.25 + rnd() * 0.3), w * 0.62, depth - 1, ac, sc, out);
        }
      }
    }
  }

  /** Баннер: стекло с радиальной трещиной от точки удара. Фон прозрачный — просвечивает размытая подложка. */
  function render(w, h, dpr, seed, impactX = 0.76, impactY = 0.5) {
    const ac = accent(), ac2 = accent2();
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(w * dpr)); c.height = Math.max(2, Math.round(h * dpr));
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    const rnd = mulberry32(seed);
    const sc = Math.max(0.6, h / 230);
    const ix = w * impactX, iy = h * impactY;

    // 1. световая дымка вокруг точки удара
    let grad = g.createRadialGradient(ix, iy, 0, ix, iy, h * 1.4);
    grad.addColorStop(0, rgba(ac, 0.30)); grad.addColorStop(0.5, rgba(ac2, 0.08)); grad.addColorStop(1, 'transparent');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);

    // 2. каркас: лучи от точки удара
    const N = 12;
    const rings = [0, 14, 36, 66, 106, 160, 232, 340, 500].map((r) => r * sc);
    const rays = [];
    const baseA = rnd() * Math.PI * 2;
    for (let i = 0; i < N; i++) {
      const ang = baseA + (i / N) * Math.PI * 2 + (rnd() - 0.5) * 0.34;
      const maxK = 3 + Math.floor(rnd() * 6);
      const pts = [{ x: ix, y: iy }];
      let a = ang;
      for (let k = 1; k <= maxK; k++) {
        a += (rnd() - 0.5) * 0.22;
        const r = rings[k] * (0.9 + rnd() * 0.2);
        pts.push({ x: ix + Math.cos(a) * r, y: iy + Math.sin(a) * r * 0.93 });
      }
      rays.push({ ang, pts, maxK });
    }
    rays.sort((p, q) => p.ang - q.ang);

    // 3. осколки: каждая ячейка преломляет по-своему, с дисперсией цвета (красный/голубой сдвиг)
    for (let i = 0; i < N; i++) {
      const A = rays[i], B = rays[(i + 1) % N];
      const kmax = Math.min(A.maxK, B.maxK);
      for (let k = 0; k < kmax; k++) {
        const p1 = A.pts[k], p2 = A.pts[k + 1], p3 = B.pts[k + 1], p4 = B.pts[k];
        const lum = rnd();
        const quad = (ox) => { g.beginPath(); g.moveTo(p1.x + ox, p1.y); g.lineTo(p2.x + ox, p2.y); g.lineTo(p3.x + ox, p3.y); g.lineTo(p4.x + ox, p4.y); g.closePath(); };
        const fill = g.createLinearGradient(p1.x, p1.y, p3.x, p3.y);
        if (lum < 0.5) { fill.addColorStop(0, `rgba(235,248,255,${0.05 + rnd() * 0.10})`); fill.addColorStop(1, rgba(ac, 0.02)); }
        else if (lum < 0.82) { fill.addColorStop(0, rgba(ac, 0.08 + rnd() * 0.10)); fill.addColorStop(1, 'rgba(255,255,255,.01)'); }
        else { fill.addColorStop(0, 'rgba(0,8,16,.20)'); fill.addColorStop(1, 'rgba(0,8,16,.04)'); }
        g.fillStyle = fill; quad(0); g.fill();
        if (lum < 0.82) {
          g.globalCompositeOperation = 'screen';
          g.fillStyle = 'rgba(255,50,96,.05)'; quad(-1.8); g.fill();
          g.fillStyle = 'rgba(50,210,255,.06)'; quad(1.8); g.fill();
          g.globalCompositeOperation = 'source-over';
        }
      }
    }

    // 4. трещины: кольца, лучи, ответвления
    const cracks = [];
    for (let k = 1; k <= 5; k++) {
      for (let i = 0; i < N; i++) {
        const A = rays[i], B = rays[(i + 1) % N];
        if (k > Math.min(A.maxK, B.maxK)) continue;
        if (rnd() < 0.18) continue;
        cracks.push({ pts: jag(A.pts[k], B.pts[k], 6 * sc, 3, rnd), w: Math.max(.5, 1.1 - k * 0.12), strong: false });
      }
    }
    for (let i = 0; i < N; i++) {
      const R = rays[i];
      let full = [R.pts[0]];
      for (let k = 0; k < R.pts.length - 1; k++) full = full.concat(jag(R.pts[k], R.pts[k + 1], 4.5 * sc, 3, rnd).slice(1));
      cracks.push({ pts: full, w: 2.1 * (0.8 + rnd() * 0.5), strong: true });
      for (let k = 2; k < R.pts.length - 1; k++) {
        if (rnd() < 0.62) {
          const side = rnd() < 0.5 ? -1 : 1;
          growCrack(g, rnd, R.pts[k].x, R.pts[k].y, R.ang + side * (0.45 + rnd() * 0.7), (26 + rnd() * 100) * sc, 1.2, 2, ac, sc, cracks);
        }
      }
      const last = R.pts[R.pts.length - 1];
      if (rnd() < 0.8) growCrack(g, rnd, last.x, last.y, R.ang + (rnd() - 0.5) * 0.3, (60 + rnd() * 150) * sc, 1.15, 2, ac, sc, cracks);
    }
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2, r = (150 + rnd() * 230) * sc;
      growCrack(g, rnd, ix + Math.cos(a) * r, iy + Math.sin(a) * r * 0.8, a + Math.PI + (rnd() - 0.5), (40 + rnd() * 90) * sc, 0.8, 1, ac, sc, cracks);
    }
    cracks.sort((p, q) => p.w - q.w);
    for (const cr of cracks) strokeCrack(g, cr.pts, cr.w, ac, cr.strong);

    // 5. точка удара: белая вспышка, звезда и мелкая стеклянная пыль
    grad = g.createRadialGradient(ix, iy, 0, ix, iy, 30 * sc);
    grad.addColorStop(0, 'rgba(255,255,255,.95)'); grad.addColorStop(0.2, rgba(ac, 0.6)); grad.addColorStop(1, 'transparent');
    g.fillStyle = grad; g.beginPath(); g.arc(ix, iy, 30 * sc, 0, Math.PI * 2); g.fill();
    g.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, r = (i % 2 ? 3.5 : 11) * sc * (0.7 + rnd() * 0.6);
      const x = ix + Math.cos(a) * r, y = iy + Math.sin(a) * r;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath(); g.fillStyle = 'rgba(2,8,14,.85)'; g.fill();
    g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = .8; g.stroke();
    for (let i = 0; i < 80; i++) {
      const a = rnd() * Math.PI * 2, r = (8 + rnd() * rnd() * 150) * sc;
      g.fillStyle = `rgba(235,250,255,${0.15 + rnd() * 0.55})`;
      g.fillRect(ix + Math.cos(a) * r, iy + Math.sin(a) * r, 0.8 + rnd() * 1.6, 0.8 + rnd() * 1.6);
    }

    // 6. отражения на поверхности стекла
    for (let i = 0; i < 3; i++) {
      const x0 = rnd() * w * 0.9, bw = 18 + rnd() * 60 * sc;
      const lg = g.createLinearGradient(x0, 0, x0 + bw, 0);
      lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.5, `rgba(255,255,255,${0.04 + rnd() * 0.05})`); lg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = lg;
      g.beginPath(); g.moveTo(x0, 0); g.lineTo(x0 + bw, 0); g.lineTo(x0 + bw - h * 0.5, h); g.lineTo(x0 - h * 0.5, h); g.closePath(); g.fill();
    }
    const gl = g.createLinearGradient(0, 0, w * 0.5, h);
    gl.addColorStop(0, 'rgba(255,255,255,.14)'); gl.addColorStop(0.3, 'rgba(255,255,255,.02)'); gl.addColorStop(0.5, 'transparent');
    g.fillStyle = gl; g.fillRect(0, 0, w, h);
    // читаемость текста слева
    const tx = g.createLinearGradient(0, 0, w * 0.6, 0);
    tx.addColorStop(0, 'rgba(2,7,12,.42)'); tx.addColorStop(1, 'rgba(2,7,12,0)');
    g.fillStyle = tx; g.fillRect(0, 0, w, h);
    return c;
  }

  /** Возвращает (и кэширует) отрисованный баннер нужного размера */
  function hero(w, h, seed, impactX) {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const ac = accent().join(',');
    const ix = impactX || 0.78;
    const key = `${Math.round(w)}x${Math.round(h)}:${ac}:${seed}:${ix.toFixed(2)}`;
    let c = cache.get(key);
    if (!c) {
      c = render(Math.round(w), Math.round(h), dpr, seed, ix, 0.5);
      cache.set(key, c);
      if (cache.size > 6) cache.delete(cache.keys().next().value);
    }
    return c;
  }

  return { accent, accent2, hero, paintFrostBg, clearCache: () => cache.clear() };
})();

/* ═══════════════ Визуализатор спектра («ледяные кристаллы») ═══════════════ */
const Viz = (() => {
  let canvas = null, g = null, analyser = null, running = false, raf = 0, skip = 0;
  let bins = null;
  const N = 52;
  const vals = new Float32Array(N);
  const peaks = new Float32Array(N);
  let lite = false, enabled = true, W = 0, H = 0;

  function resize() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const r = canvas.getBoundingClientRect();
    W = Math.max(2, Math.round(r.width * dpr)); H = Math.max(2, Math.round(r.height * dpr));
    canvas.width = W; canvas.height = H;
  }

  function attach(c, an) {
    canvas = c; analyser = an; g = canvas ? canvas.getContext('2d') : null;
    if (canvas) { resize(); bins = analyser ? new Uint8Array(analyser.frequencyBinCount) : null; }
  }

  function setAnalyser(an) { analyser = an; bins = an ? new Uint8Array(an.frequencyBinCount) : null; }

  function frame() {
    raf = 0;
    if (!running || !canvas || !g) return;
    raf = requestAnimationFrame(frame);
    if (lite && (skip ^= 1)) return;
    if (document.hidden) return;
    if (!analyser || !bins) return;
    analyser.getByteFrequencyData(bins);
    const ac = Ice.accent(), ac2 = Ice.accent2();
    const total = bins.length * 0.62;
    let allZero = true;
    for (let i = 0; i < N; i++) {
      const a = Math.pow(i / N, 1.75) * total + 1;
      const b = Math.pow((i + 1) / N, 1.75) * total + 1;
      let s = 0, c = 0;
      for (let j = Math.floor(a); j <= Math.max(Math.floor(a), Math.floor(b)); j++) { s += bins[j] || 0; c++; }
      let v = (s / c) / 255;
      v = Math.pow(v, 1.35) * (0.8 + (i / N) * 0.55);
      if (v > 0.01) allZero = false;
      vals[i] = v > vals[i] ? v : vals[i] * 0.88 + v * 0.12;
      if (vals[i] > peaks[i]) peaks[i] = vals[i]; else peaks[i] = Math.max(0, peaks[i] - 0.006);
    }
    g.clearRect(0, 0, W, H);
    const gap = W / N, bw = gap * 0.58, base = H;
    for (let pass = 0; pass < (lite ? 1 : 3); pass++) {
      // проход 0 — красная смещённая копия, 1 — голубая, 2 — основной кристалл
      const final = lite || pass === 2;
      g.globalCompositeOperation = final ? 'source-over' : 'lighter';
      const ox = final ? 0 : (pass === 0 ? -1.6 : 1.6);
      for (let i = 0; i < N; i++) {
        const hh = Math.min(1, vals[i]) * H * 0.92;
        if (hh < 2) continue;
        const x = i * gap + (gap - bw) / 2 + ox;
        const tip = bw * 0.55;
        g.beginPath();
        g.moveTo(x, base); g.lineTo(x, base - hh + tip); g.lineTo(x + bw / 2, base - hh); g.lineTo(x + bw, base - hh + tip); g.lineTo(x + bw, base);
        g.closePath();
        if (final) {
          const lg = g.createLinearGradient(0, base, 0, base - hh);
          lg.addColorStop(0, `rgba(${ac2[0]},${ac2[1]},${ac2[2]},.0)`);
          lg.addColorStop(0.45, `rgba(${ac[0]},${ac[1]},${ac[2]},.35)`);
          lg.addColorStop(1, 'rgba(240,252,255,.9)');
          g.fillStyle = lg; g.fill();
          g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 1; g.stroke();
        } else {
          g.fillStyle = pass === 0 ? 'rgba(255,50,90,.18)' : 'rgba(40,200,255,.2)';
          g.fill();
        }
      }
    }
    // пиковые «капли»
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(235,250,255,.85)';
    for (let i = 0; i < N; i++) {
      const py = base - Math.min(1, peaks[i]) * H * 0.92 - 5;
      if (peaks[i] > 0.04) g.fillRect(i * gap + (gap - bw) / 2, py, bw, 1.6);
    }
    if (allZero && !running) { /* затухание */ }
  }

  function start() {
    if (!enabled) return;
    running = true;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf); raf = 0;
    if (g && canvas) {
      // плавное затухание
      let n = 0;
      const fade = () => {
        if (running || !g || !canvas) return;
        let any = false;
        for (let i = 0; i < N; i++) { vals[i] *= 0.8; peaks[i] *= 0.85; if (vals[i] > 0.01) any = true; }
        g.clearRect(0, 0, W, H);
        if (any && n++ < 40) {
          const ac = Ice.accent();
          const gap = W / N, bw = gap * 0.58;
          for (let i = 0; i < N; i++) {
            const hh = vals[i] * H * 0.92; if (hh < 2) continue;
            g.fillStyle = `rgba(${ac[0]},${ac[1]},${ac[2]},.35)`; g.fillRect(i * gap + (gap - bw) / 2, H - hh, bw, hh);
          }
          requestAnimationFrame(fade);
        }
      };
      requestAnimationFrame(fade);
    }
  }
  function configure(o) { if ('lite' in o) lite = o.lite; if ('enabled' in o) { enabled = o.enabled; if (!enabled) { running = false; if (g) g.clearRect(0, 0, W, H); } } }
  return { attach, setAnalyser, start, stop, resize, configure, get running() { return running; } };
})();
