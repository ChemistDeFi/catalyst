// The fan: every past release is one thread. They run together up to the release
// and take their own way after it. Drawn on a canvas; colours come from the page's CSS variables.
// The threads are alive: they are drawn on in order, sway a little at rest, settle when one is
// being read, and the one under the pointer is plucked. All of it stops for reduced motion.

import { WIDE_T, CLOSE_T, stats } from './data.js?v=20261213d';

const SCALE = {
  wide: [[-120, 0], [0, 0.13], [240, 0.56], [1440, 1]],
  close: [[-60, 0], [0, 0.17], [60, 0.6], [240, 1]],
};
const TICKS = {
  wide: [[-120, '2h before'], [60, '1h'], [240, '4h'], [720, '12h'], [1440, '24h after']],
  close: [[-60, '1h before'], [15, '15 min'], [60, '1h'], [120, '2h'], [240, '4h after']],
};
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeOut = (p) => 1 - Math.pow(1 - p, 3);
const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const span = (age, start, dur) => clamp01((age - start) / dur);
const frac = (v) => v - Math.floor(v);

function xf(scale, t) {
  for (let i = 1; i < scale.length; i++) {
    const [t0, f0] = scale[i - 1], [t1, f1] = scale[i];
    if (t <= t1 || i === scale.length - 1) return f0 + ((f1 - f0) * (t - t0)) / (t1 - t0);
  }
  return 1;
}
function xinv(scale, f) {
  for (let i = 1; i < scale.length; i++) {
    const [t0, f0] = scale[i - 1], [t1, f1] = scale[i];
    if (f <= f1 || i === scale.length - 1) return t0 + ((t1 - t0) * (f - f0)) / (f1 - f0);
  }
  return scale[scale.length - 1][0];
}

// How far along the line each hour after the release lies, from 0 to 1, on the chart's own time scale.
export const WARP = Array.from({ length: 25 }, (_, i) => (xf(SCALE.wide, i * 60) - xf(SCALE.wide, 0)) / (1 - xf(SCALE.wide, 0)));

// What a chart showed when it was last taken off the page, so the next one can start from there.
const ghosts = new Map();

export function setup(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cs = getComputedStyle(canvas);
  const v = (n) => cs.getPropertyValue(n).trim();
  return {
    ctx, w, h,
    c: { bg: v('--bg'), ink: v('--ink'), ink2: v('--ink2'), gold: v('--gold'), up: v('--up'), down: v('--down'), rule: v('--rule') },
    font: (px, italic) => `${italic ? 'italic ' : ''}${px}px "EB Garamond", Georgia, serif`,
  };
}

const niceStep = (max) => [0.25, 0.5, 1, 2, 5, 10, 20].find((s) => max / s <= 3.2) ?? 25;
export const pct = (v, d = 2) => (Number.isFinite(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%` : 'n/a');
export const shortDate = (id) => new Date(id + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export function whenLabel(t) {
  const m = Math.round(Math.abs(t));
  if (m === 0) return 'the release';
  const text = m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}m` : ''}` : `${m} min`;
  return `${text} ${t < 0 ? 'before' : 'after'}`;
}

export class Fan {
  constructor(canvas, { compact = false, alive = !compact, delay = 0, onHover, onPick } = {}) {
    Object.assign(this, { canvas, compact, alive, delay, onHover, onPick });
    canvas.fan = this; this.leavers = []; this.morph = null;
    this.series = []; this.layer = 'wide'; this.highlight = null; this.hover = null; this.pointer = null; this.pluck = null;
    this.born = -1e9; this.waiting = false; this.visible = false; this.raf = 0; this.calm = 0; this.last = 0; this.speed = 1;
    if (!compact) {
      canvas.addEventListener('pointermove', (e) => this.point(e));
      canvas.addEventListener('pointerleave', () => { this.hover = null; this.pointer = null; this.onHover?.(null); this.kick(true); });
      canvas.addEventListener('click', (e) => { this.point(e); if (this.hover) this.onPick?.(this.hover.e); });
    }
    this.ro = new ResizeObserver(() => { this.measured = false; this.kick(true); });
    this.ro.observe(canvas);
    this.io = new IntersectionObserver(([en]) => {
      this.visible = en.isIntersecting;
      if (this.visible && this.waiting) { this.waiting = false; this.born = performance.now() + this.delay; }
      this.kick(true);
    }, { threshold: 0.12 });
    this.io.observe(canvas);
    this.onVisibility = () => this.kick(true);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  set({ events, layer = 'wide', highlight = null, animate = false, morph = false, speed = 1, name = 'SOL', knot = 'the release' }) {
    this.name = name; this.knotLabel = knot;
    this.layer = layer; this.highlight = highlight; this.hover = null; this.pointer = null; this.speed = speed;
    this.times = layer === 'close' ? CLOSE_T : WIDE_T;
    this.series = events.filter((e) => (layer === 'close' ? e.close : true)).map((e, i) => {
      const r = frac(Math.sin((i + 1) * 12.9898) * 43758.5453);
      return { e, ys: layer === 'close' ? e.close : e.wide, d: r, w: 0.55 + frac(r * 7.13) * 0.5, ph: r * 6.283 };
    });
    const n = this.times.length;
    this.med = []; this.lo = []; this.hi = [];
    for (let i = 0; i < n; i++) {
      const col = this.series.map((s) => s.ys[i]);
      this.med.push(stats.median(col)); this.lo.push(stats.quantile(col, 0.25)); this.hi.push(stats.quantile(col, 0.75));
    }
    // the scale fits nearly every release; the rare extreme day runs off the edge and is named there
    const reach = this.series.map((s) => Math.max(...s.ys.map(Math.abs)));
    let m = Math.max(0.5, this.series.length > 12 ? stats.quantile(reach, 0.94) : Math.max(...reach));
    const lit = this.series.find((s) => s.e.id === highlight);
    if (lit) m = Math.max(m, Math.max(...lit.ys.map(Math.abs)));
    this.ym = m * 1.1; this.measured = false;
    // a control was used: lines that stay run over to their new places, the others fade or are drawn in
    const ghost = morph && !still() && ghosts.get(this.canvas.id);
    this.morph = null; this.leavers = [];
    if (ghost && ghost.layer === layer && performance.now() - ghost.at < 800) {
      const fit = this.ym / ghost.ym, move = (ys) => ys.map((v) => v * fit), key = (e) => `${e.kind}|${e.id}`, now = new Set(this.series.map((s) => key(s.e)));
      let kept = 0;
      for (const s of this.series) { const was = ghost.rows.get(key(s.e)); if (was) { s.was = move(was.ys); kept++; } }
      this.leavers = [...ghost.rows].filter(([k]) => !now.has(k)).map(([, v]) => ({ ys: move(v.ys), up: v.up }));
      if (kept) { this.morph = { at: performance.now(), med: move(ghost.med), lo: move(ghost.lo), hi: move(ghost.hi) }; animate = false; }
      else this.morph = { at: performance.now(), only: true };
    }
    if (animate && !still()) {
      const r = this.canvas.getBoundingClientRect();
      const onScreen = r.width > 0 && r.top < window.innerHeight * 0.92 && r.bottom > 0;
      this.waiting = !onScreen;
      this.born = onScreen ? performance.now() + this.delay : Infinity;
    } else { this.born = -1e9; this.waiting = false; }
    this.kick(true);
  }

  replay(speed = 1.5) {
    if (still()) return;
    this.born = performance.now(); this.waiting = false; this.speed = speed; this.kick(true);
  }

  // 2: something is moving, 1: only the idle sway, 0: at rest
  busy(now) {
    if (still() || document.hidden) return 0;
    const age = (now - this.born) * this.speed;
    if (age > -6000 && age < 2400) return 2;
    if (this.pluck && now - this.pluck.at < 1500) return 2;
    if (this.settling || (this.morph && now - this.morph.at < 1250)) return 2;
    return this.alive && this.visible ? 1 : 0;
  }

  kick(force) {
    if (force) this.dirty = true;
    if (this.raf) return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      const busy = this.busy(now);
      if (this.dirty || busy === 2 || (busy === 1 && now - this.last > 30)) { this.dirty = false; this.last = now; this.draw(now); }
      if (this.busy(now)) this.kick();
    });
  }

  geometry() {
    const g = setup(this.canvas);
    const pad = this.compact ? { l: 2, r: 2, t: 3, b: 3 } : { l: 44, r: g.w < 620 ? 12 : 142, t: 30, b: 34 };
    const scale = SCALE[this.layer];
    const X = (t) => pad.l + xf(scale, t) * (g.w - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - (v + this.ym) / (2 * this.ym)) * (g.h - pad.t - pad.b);
    return { ...g, pad, scale, X, Y };
  }

  // where the threads of this chart lie in the window, for the figure that carries them to the next page
  frames() {
    const { w, h, pad, X, Y } = this.geometry(), r = this.canvas.getBoundingClientRect(), last = this.times[this.times.length - 1];
    const gain = (h - pad.t - pad.b) / 2 / this.ym, kx = r.left + X(0), ky = r.top + Y(0), len = (X(Math.min(last, 1440)) - X(0));
    return { kx, ky, len, gain, cap: (h - pad.t - pad.b) / 2, warp: 1, px: kx + len / 2, py: ky, width: this.compact ? 0.8 : 1, alpha: this.compact ? 0.4 : 0.5 };
  }

  // lengths and positions that only change with the data or the size
  measure(X, Y) {
    const t = this.times, last = t.length - 1, zero = t.indexOf(0);
    const x0 = X(t[0]), xk = X(0), x1 = X(t[last]);
    this.after = t.map((tt) => (tt <= 0 ? 0 : (X(tt) - xk) / (x1 - xk)));
    this.across = t.map((tt) => (X(tt) - x0) / (x1 - x0));
    const length = (ys, a, b) => { let s = 0; for (let i = a + 1; i <= b; i++) s += Math.hypot(X(t[i]) - X(t[i - 1]), Y(ys[i]) - Y(ys[i - 1])); return s; };
    for (const s of this.series) s.len = length(s.ys, zero, last);
    this.medLen = length(this.med, 0, last);
    this.measured = true;
  }

  trace(ctx, ys, from, to, X, Y, off) {
    const t = this.times, step = this.layer === 'close' ? 2 : 1;
    const y = off ? (i) => Y(ys[i]) + off(i) : (i) => Y(ys[i]);
    ctx.beginPath();
    ctx.moveTo(X(t[from]), y(from));
    if (this.layer === 'close') {
      for (let i = from + step; i < to; i += step) ctx.lineTo(X(t[i]), y(i));
      ctx.lineTo(X(t[to]), y(to));
    } else {
      for (let i = from + 1; i < to; i++) ctx.quadraticCurveTo(X(t[i]), y(i), (X(t[i]) + X(t[i + 1])) / 2, (y(i) + y(i + 1)) / 2);
      ctx.lineTo(X(t[to]), y(to));
    }
  }

  draw(now = performance.now()) {
    if (!this.series.length || !this.canvas.clientWidth) return;
    const { ctx, w, h, c, font, pad, X, Y } = this.geometry();
    if (!this.measured) this.measure(X, Y);
    const t = this.times, last = t.length - 1, zero = t.indexOf(0);
    const quiet = still(), age = quiet ? 1e9 : (now - this.born) * this.speed;
    const focus = this.hover?.e.id ?? this.highlight;

    const q = this.morph ? easeInOut(span(now - this.morph.at, 0, 1150)) : 1;
    if (q >= 1 && this.morph) { this.morph = null; this.leavers = []; for (const s of this.series) s.was = null; }
    const blend = (was, ys) => (was && q < 1 ? ys.map((v, i) => was[i] + (v - was[i]) * q) : ys), m = this.morph?.only ? null : this.morph;
    const med = blend(m?.med, this.med), lo = blend(m?.lo, this.lo), hi = blend(m?.hi, this.hi);

    // the sway settles while a thread is being read
    const want = this.alive && !quiet && !this.hover ? 1 : 0;
    this.calm += (want - this.calm) * 0.07;
    this.settling = Math.abs(want - this.calm) > 0.01;
    const amp = 1.5 * this.calm;
    const sway = (s) => (amp > 0.02 ? (i) => amp * Math.sin(now * 0.0011 * s.w + s.ph + this.after[i] * 2.6) * this.after[i] : null);

    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    if (!this.compact) {
      const step = niceStep(this.ym);
      ctx.font = font(13, true); ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
      for (let v = -Math.floor(this.ym / step) * step; v <= this.ym; v += step) {
        ctx.strokeStyle = c.rule; ctx.lineWidth = 1; ctx.setLineDash(v === 0 ? [] : [1, 5]);
        ctx.beginPath(); ctx.moveTo(pad.l, Math.round(Y(v)) + 0.5); ctx.lineTo(w - pad.r, Math.round(Y(v)) + 0.5); ctx.stroke();
        ctx.fillStyle = c.ink2; ctx.fillText(v === 0 ? '0' : pct(v, step < 1 ? 1 : 0), pad.l - 8, Y(v));
      }
      ctx.setLineDash([]);
      ctx.textBaseline = 'top';
      for (const [tt, label] of TICKS[this.layer]) {
        const x = X(tt);
        ctx.strokeStyle = c.rule; ctx.beginPath(); ctx.moveTo(x + 0.5, h - pad.b); ctx.lineTo(x + 0.5, h - pad.b + 5); ctx.stroke();
        ctx.textAlign = tt === t[0] ? 'left' : tt === t[last] ? 'right' : 'center';
        ctx.fillText(label, tt === t[0] ? pad.l : tt === t[last] ? w - pad.r : x, h - pad.b + 9);
      }
    }

    // the middle half of all releases, as a wash that comes up once the threads are out
    const wash = span(age, 900, 800);
    if (wash > 0) {
      ctx.beginPath();
      for (let i = zero; i <= last; i++) ctx.lineTo(X(t[i]), Y(hi[i]));
      for (let i = last; i >= zero; i--) ctx.lineTo(X(t[i]), Y(lo[i]));
      ctx.closePath(); ctx.globalAlpha = (focus ? 0.07 : 0.13) * wash; ctx.fillStyle = c.gold; ctx.fill();
    }

    ctx.save();
    ctx.beginPath(); ctx.rect(0, pad.t - 3, w, h - pad.t - pad.b + 6); ctx.clip();
    const dim = focus ? 0.28 : 1, thin = this.compact ? 0.7 : 1;
    // the lines that were here before the control was used
    if (this.leavers.length && q < 1) {
      ctx.lineWidth = thin; ctx.globalAlpha = 0.46 * Math.max(0, 1 - q * 1.8);
      for (const s of this.leavers) { ctx.strokeStyle = s.up ? c.up : c.down; this.trace(ctx, s.ys, zero, last, X, Y); ctx.stroke(); }
    }
    // before the release: one bundle, drawn in from the left
    const pre = easeOut(span(age, 0, 420));
    if (pre > 0) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, X(t[0]) + (X(0) - X(t[0])) * pre + 0.5, h); ctx.clip();
      ctx.lineWidth = thin; ctx.globalAlpha = 0.34 * dim; ctx.strokeStyle = c.ink2;
      for (const s of this.series) if (s.e.id !== focus) { this.trace(ctx, blend(s.was, s.ys), 0, zero, X, Y); ctx.stroke(); }
      ctx.restore();
    }
    // after it: each thread leaves the knot in its own time
    ctx.lineWidth = thin;
    for (const s of this.series) {
      if (s.e.id === focus) continue;
      const p = easeOut(span(age, 380 + s.d * 560, 950));
      if (p <= 0) continue;
      ctx.setLineDash(p < 1 ? [s.len * p, s.len + 40] : []);
      ctx.globalAlpha = (this.compact && this.series.length > 12 ? 0.3 : 0.46) * dim * (m && !s.was ? q : 1);
      ctx.strokeStyle = s.ys[last] >= 0 ? c.up : c.down;
      this.trace(ctx, blend(s.was, s.ys), zero, last, X, Y, sway(s)); ctx.stroke();
    }

    // the median thread
    const pm = easeInOut(span(age, 250, 1500));
    ctx.globalAlpha = 1;
    if (pm > 0) {
      ctx.setLineDash(pm < 1 ? [this.medLen * pm, this.medLen + 40] : []);
      if (!this.compact) { ctx.strokeStyle = c.bg; ctx.lineWidth = 5.5; this.trace(ctx, med, 0, last, X, Y); ctx.stroke(); }
      ctx.strokeStyle = c.gold; ctx.lineWidth = this.compact ? 1.4 : 2.4;
      this.trace(ctx, med, 0, last, X, Y); ctx.stroke();
    }
    ctx.setLineDash([]);

    const f = focus && this.series.find((s) => s.e.id === focus);
    if (f) {
      const pf = easeOut(span(age, 300, 1300));
      let off = null;
      if (this.pluck && this.pluck.id === f.e.id && !quiet) {
        const dt = now - this.pluck.at, k = 5.5 * Math.exp(-dt / 340) * Math.sin(dt * 0.052);
        if (Math.abs(k) > 0.05) off = (i) => k * Math.sin(Math.PI * this.across[i]);
      }
      if (pf > 0) {
        const total = f.len * 1.25, ys = blend(f.was, f.ys);
        ctx.setLineDash(pf < 1 ? [total * pf, total + 40] : []);
        ctx.strokeStyle = c.bg; ctx.lineWidth = 5; this.trace(ctx, ys, 0, last, X, Y, off); ctx.stroke();
        ctx.strokeStyle = c.ink; ctx.lineWidth = 2; this.trace(ctx, ys, 0, last, X, Y, off); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    ctx.restore();
    ctx.globalAlpha = 1;   // the wash's faintness was saved with the clip; the knot and its label are drawn in full
    const kx = X(0), ky = Y(0), tied = span(age, 360, 260);
    if (this.compact) {
      if (tied > 0) { ctx.globalAlpha = tied; ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(kx, ky, 2.2 * easeOut(tied), 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
      return;
    }

    // the knot: the minute of release
    ctx.strokeStyle = c.gold; ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
    ctx.beginPath(); ctx.moveTo(kx + 0.5, pad.t - 6); ctx.lineTo(kx + 0.5, h - pad.b); ctx.stroke(); ctx.setLineDash([]);
    if (!quiet) {
      // a ring when the knot is tied, then a slow pulse
      const ring = span(age, 380, 800), beat = age > 2600 ? ((age - 2600) % 3800) / 1400 : 2;
      const pulse = ring > 0 && ring < 1 ? [easeOut(ring), 0.7, 24] : beat < 1 ? [easeOut(beat), 0.42, 15] : null;
      if (pulse) {
        ctx.globalAlpha = pulse[1] * (1 - pulse[0]); ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(kx, ky, 5.5 + pulse[2] * pulse[0], 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
      }
    }
    if (tied > 0) {
      const r = 5.5 * easeOut(tied);
      ctx.fillStyle = c.bg; ctx.beginPath(); ctx.arc(kx, ky, r, 0, 7); ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = c.gold; ctx.stroke();
      ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(kx, ky, r / 3, 0, 7); ctx.fill();
    }
    ctx.font = font(14, true); ctx.fillStyle = c.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(this.knotLabel, kx + 7, pad.t - 8);

    // which way is up, said in the plot itself
    const told = span(age, 1300, 500);
    if (told > 0) {
      const long = w >= 620 ? ' than at the release' : '';
      const say = (text, y, base, color) => {
        ctx.textBaseline = base; ctx.globalAlpha = told; ctx.lineJoin = 'round';
        ctx.strokeStyle = c.bg; ctx.lineWidth = 4; ctx.strokeText(text, kx + 12, y);
        ctx.fillStyle = color; ctx.fillText(text, kx + 12, y);
      };
      ctx.font = font(13.5, true); ctx.textAlign = 'left';
      say(`${this.name} higher${long}`, pad.t + 5, 'top', c.up);
      if (!this.pointer || this.pointer.x > kx + 230) say(`${this.name} lower${long}`, h - pad.b - 5, 'bottom', c.down);
      ctx.globalAlpha = 1;
    }

    // a bead runs out along the median now and then
    if (this.alive && !quiet && !this.hover && age > 2600) {
      const q = ((age - 2600) % 7600) / 3200;
      if (q < 1) {
        const u = easeInOut(q), x = kx + u * (X(t[last]) - kx);
        let i = zero + 1; while (i < last && X(t[i]) < x) i++;
        const k = (x - X(t[i - 1])) / (X(t[i]) - X(t[i - 1])), y = Y(this.med[i - 1] + (this.med[i] - this.med[i - 1]) * k);
        const fade = Math.sin(Math.PI * q);
        ctx.fillStyle = c.gold; ctx.globalAlpha = 0.22 * fade; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill();
        ctx.globalAlpha = fade; ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      }
    }

    // where the pointer is in time
    if (this.pointer) {
      const { x, t: pt } = this.pointer, right = x > w - pad.r - 120;
      ctx.strokeStyle = c.ink; ctx.globalAlpha = 0.3; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + 0.5, pad.t); ctx.lineTo(x + 0.5, h - pad.b); ctx.stroke();
      ctx.globalAlpha = 0.85; ctx.font = font(13.5, true); ctx.fillStyle = c.ink; ctx.textBaseline = 'bottom'; ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(whenLabel(pt), x + (right ? -7 : 7), h - pad.b - 6); ctx.globalAlpha = 1;
    }

    const named = span(age, 1750, 450) * (m ? span(q, 0.75, 0.25) : 1);
    if (named > 0 && w >= 620) {
      // name the ends: what each one is, then its figure
      const labels = [], endWord = this.layer === 'close' ? 'after 4 hours' : 'a day later';
      const end = (s, head) => ({ y: Y(s.ys[last]), head, text: `${shortDate(s.e.id)} ${pct(s.ys[last], 1)}`, color: s.ys[last] >= 0 ? c.up : c.down });
      if (f) labels.push({ ...end(f, f.e.id === this.highlight ? 'this release' : 'the line you are on'), color: c.ink, strong: true });
      else {
        const sorted = [...this.series].sort((a, b) => b.ys[last] - a.ys[last]);
        labels.push(end(sorted[0], `highest ${endWord}`), end(sorted[sorted.length - 1], `lowest ${endWord}`));
      }
      labels.push({ y: Y(this.med[last]), head: 'the typical release', text: `${pct(this.med[last], 1)} ${endWord}`, color: c.gold, strong: true });
      labels.sort((a, b) => a.y - b.y);
      const top = pad.t + 14, bottom = h - pad.b - 14, gap = 35;
      for (const l of labels) l.y = Math.min(bottom, Math.max(top, l.y));
      for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < gap) labels[i].y = labels[i - 1].y + gap;
      for (let i = labels.length - 1; i >= 0; i--) { const max = i === labels.length - 1 ? bottom : labels[i + 1].y - gap; if (labels[i].y > max) labels[i].y = max; }
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.globalAlpha = named;
      for (const l of labels) {
        ctx.font = font(12.5, true); ctx.fillStyle = c.ink2; ctx.fillText(l.head, w - pad.r + 9, l.y - 8);
        ctx.font = font(13.5, false); ctx.fillStyle = l.color; ctx.fillText(l.text, w - pad.r + 9, l.y + 8);
      }
      ctx.globalAlpha = 1;
    }

    if (this.hover) {
      const { x, y } = this.hover;
      ctx.fillStyle = c.bg; ctx.strokeStyle = c.ink; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); ctx.stroke();
    }
  }

  point(ev) {
    if (!this.series.length) return;
    const { w, pad, scale, Y } = this.geometry();
    const r = this.canvas.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const f = (mx - pad.l) / (w - pad.l - pad.r);
    if (f < 0 || f > 1) { this.pointer = null; if (this.hover) { this.hover = null; this.onHover?.(null); } this.kick(true); return; }
    const tt = xinv(scale, f), t = this.times;
    let i = t.findIndex((v) => v >= tt); if (i < 1) i = 1;
    const k = (tt - t[i - 1]) / (t[i] - t[i - 1]);
    let best = null, bd = 18;
    for (const s of this.series) {
      const v = s.ys[i - 1] + (s.ys[i] - s.ys[i - 1]) * k, y = Y(v), d = Math.abs(y - my);
      if (d < bd) { bd = d; best = { e: s.e, x: mx, y, t: tt, v }; }
    }
    if (best && best.e.id !== this.hover?.e.id) this.pluck = { id: best.e.id, at: performance.now() };
    this.hover = best; this.pointer = { x: mx, t: tt };
    this.canvas.style.cursor = best ? 'pointer' : 'crosshair';
    this.onHover?.(best, r.left + mx, r.top + (best ? best.y : my));
    this.kick(true);
  }

  destroy() {
    if (!this.compact && this.series.length) ghosts.set(this.canvas.id, { at: performance.now(), layer: this.layer, ym: this.ym, med: this.med, lo: this.lo, hi: this.hi, rows: new Map(this.series.map((s) => [`${s.e.kind}|${s.e.id}`, { ys: s.ys, up: s.ys[s.ys.length - 1] >= 0 }])) });
    this.ro.disconnect(); this.io.disconnect(); cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}

// Runs a painter from 0 to 1 the first time its canvas is seen, and again on request.
export function play(canvas, paint, { dur = 1400 } = {}) {
  let raf = 0, start = 0, seen = false, length = dur, done = still();
  const frame = (now) => {
    if (!start) start = now;
    const p = clamp01((now - start) / length);
    paint(p); done = p >= 1;
    raf = p < 1 ? requestAnimationFrame(frame) : 0;
  };
  const go = (ms) => {
    cancelAnimationFrame(raf); raf = 0; start = 0; length = ms || dur;
    if (still()) { done = true; paint(1); return; }
    done = false; raf = requestAnimationFrame(frame);
  };
  const io = new IntersectionObserver(([en]) => { if (en.isIntersecting && !seen) { seen = true; go(); } }, { threshold: 0.2 });
  const repaint = () => { if (!raf) paint(done ? 1 : 0); };
  const ro = new ResizeObserver(repaint);
  paint(done ? 1 : 0); io.observe(canvas); ro.observe(canvas);
  return { replay: (ms) => { seen = true; go(ms); }, repaint, stop: () => { cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); } };
}

// One release by the minute: the price as a thread, traded volume as bars beneath it.
// p runs the clock from an hour before the release (0) to four hours after (1).
export function drawTrace(canvas, ev, p = 1, name = 'SOL') {
  const { ctx, w, h, c, font } = setup(canvas);
  const pad = { l: 44, r: 14, t: 26, b: 34 }, volH = 64, scale = SCALE.close;
  const X = (t) => pad.l + xf(scale, t) * (w - pad.l - pad.r);
  let m = 0.3; for (const y of ev.close) m = Math.max(m, Math.abs(y)); m *= 1.1;
  const top = pad.t, bottom = h - pad.b - volH - 44;
  const Y = (v) => top + (1 - (v + m) / (2 * m)) * (bottom - top);
  const now = -60 + 300 * p, at = Math.min(300, Math.floor(300 * p));
  ctx.clearRect(0, 0, w, h);

  const step = niceStep(m);
  ctx.font = font(13, true); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let v = -Math.floor(m / step) * step; v <= m; v += step) {
    ctx.strokeStyle = c.rule; ctx.setLineDash(v === 0 ? [] : [1, 5]);
    ctx.beginPath(); ctx.moveTo(pad.l, Math.round(Y(v)) + 0.5); ctx.lineTo(w - pad.r, Math.round(Y(v)) + 0.5); ctx.stroke();
    ctx.fillStyle = c.ink2; ctx.fillText(v === 0 ? '0' : pct(v, step < 1 ? 1 : 0), pad.l - 8, Y(v));
  }
  ctx.setLineDash([]);

  // volume in five-minute bars; each rises as the clock passes it
  let vmax = 0; const bars = [];
  for (let b = 0; b < 60; b++) { let s = 0; for (let i = b * 5; i < b * 5 + 5; i++) s += ev.vol[i]; bars.push(s); vmax = Math.max(vmax, s); }
  const vy = h - pad.b;
  bars.forEach((s, b) => {
    const t0 = b * 5 - 60, grown = easeOut(clamp01((now - t0) / 9));
    if (grown <= 0) return;
    const x0 = X(t0) + 1, x1 = X(t0 + 5) - 1, bh = (s / vmax) * volH * grown;
    ctx.globalAlpha = t0 < 0 ? 0.3 : 0.75; ctx.fillStyle = t0 < 0 ? c.ink2 : c.gold;
    ctx.fillRect(x0, vy - bh, Math.max(1, x1 - x0), bh);
  });
  ctx.globalAlpha = 1;
  ctx.strokeStyle = c.rule; ctx.beginPath(); ctx.moveTo(pad.l, vy + 0.5); ctx.lineTo(w - pad.r, vy + 0.5); ctx.stroke();

  ctx.lineJoin = 'round';
  if (at > 0) {
    ctx.strokeStyle = c.ink2; ctx.globalAlpha = 0.7; ctx.lineWidth = 1.4;
    ctx.beginPath(); for (let i = 0; i <= Math.min(60, at); i++) ctx.lineTo(X(i - 60), Y(ev.close[i])); ctx.stroke();
    if (at > 60) {
      ctx.globalAlpha = 1; ctx.strokeStyle = ev.close[300] >= 0 ? c.up : c.down; ctx.lineWidth = 1.8;
      ctx.beginPath(); for (let i = 60; i <= at; i++) ctx.lineTo(X(i - 60), Y(ev.close[i])); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  const kx = X(0);
  ctx.strokeStyle = c.gold; ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
  ctx.beginPath(); ctx.moveTo(kx + 0.5, top - 6); ctx.lineTo(kx + 0.5, vy); ctx.stroke(); ctx.setLineDash([]);
  if (now >= 0) {
    const ring = clamp01(now / 26);
    if (ring < 1 && p < 1) { ctx.globalAlpha = 0.7 * (1 - ring); ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(kx, Y(0), 5.5 + 24 * easeOut(ring), 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
    ctx.fillStyle = c.bg; ctx.beginPath(); ctx.arc(kx, Y(0), 5.5, 0, 7); ctx.fill(); ctx.lineWidth = 1.6; ctx.stroke();
    ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(kx, Y(0), 1.8, 0, 7); ctx.fill();
  }

  // the clock hand while it runs
  if (p > 0 && p < 1) {
    const x = X(now), y = Y(ev.close[at]), right = x > w - 150;
    ctx.strokeStyle = c.ink; ctx.globalAlpha = 0.28; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 0.5, top); ctx.lineTo(x + 0.5, vy); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.fillStyle = c.bg; ctx.strokeStyle = c.ink; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); ctx.stroke();
    ctx.font = font(14, true); ctx.fillStyle = c.ink; ctx.textBaseline = 'bottom'; ctx.textAlign = right ? 'right' : 'left';
    ctx.fillText(`${whenLabel(now)}  ${pct(ev.close[at])}`, x + (right ? -9 : 9), y - 8);
  }

  ctx.font = font(14, true); ctx.fillStyle = c.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText('the release', kx + 7, top - 8);
  const long = w >= 620 ? ' than at the release' : '';
  const say = (text, y, base, color) => {
    ctx.textBaseline = base; ctx.lineJoin = 'round';
    ctx.strokeStyle = c.bg; ctx.lineWidth = 4; ctx.strokeText(text, kx + 12, y);
    ctx.fillStyle = color; ctx.fillText(text, kx + 12, y);
  };
  ctx.font = font(13.5, true);
  say(`${name} higher${long}`, top + 4, 'top', c.up);
  say(`${name} lower${long}`, bottom - 3, 'bottom', c.down);
  ctx.font = font(13, true); ctx.fillStyle = c.ink2; ctx.textBaseline = 'top';
  ctx.fillText('dollars traded on Solana, five minutes a bar', pad.l, vy - volH - 22);
  for (const [tt, label] of TICKS.close) {
    ctx.textAlign = tt === -60 ? 'left' : tt === 240 ? 'right' : 'center';
    ctx.fillText(label, tt === -60 ? pad.l : tt === 240 ? w - pad.r : X(tt), vy + 9);
  }
}

// How much more was traded than in the hour before, for the typical release.
export function drawProfile(canvas, profile, p = 1) {
  const { ctx, w, h, c, font } = setup(canvas);
  const pad = { l: 44, r: 14, t: 18, b: 34 }, scale = SCALE.close;
  const X = (t) => pad.l + xf(scale, t) * (w - pad.l - pad.r);
  // the scale follows the typical release; a line for the middle half may run off the top
  const top = Math.max(2, ...profile.map((b) => b.med)) * 1.3;
  const Y = (v) => pad.t + (1 - Math.min(v, top) / top) * (h - pad.t - pad.b);
  ctx.clearRect(0, 0, w, h);
  ctx.font = font(13, true); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const step = [1, 2, 5, 10, 20, 50].find((x) => top / x <= 5) ?? 100;
  for (let v = 0; v <= top; v += step) {
    ctx.strokeStyle = c.rule; ctx.setLineDash(v === 0 ? [] : [1, 5]);
    ctx.beginPath(); ctx.moveTo(pad.l, Math.round(Y(v)) + 0.5); ctx.lineTo(w - pad.r, Math.round(Y(v)) + 0.5); ctx.stroke();
    ctx.fillStyle = c.ink2; if (v > 0) ctx.fillText(`${v}×`, pad.l - 8, Y(v));
  }
  ctx.setLineDash([]);
  profile.forEach((b, i) => {
    const grown = easeOut(clamp01((p - (i / profile.length) * 0.6) / 0.4));
    if (grown <= 0) return;
    const x0 = X(b.t) + 1, x1 = X(b.t + 5) - 1, xm = (x0 + x1) / 2, bh = (Y(0) - Y(b.med)) * grown;
    ctx.globalAlpha = b.t < 0 ? 0.3 : 0.8; ctx.fillStyle = b.t < 0 ? c.ink2 : c.gold;
    ctx.fillRect(x0, Y(0) - bh, Math.max(1, x1 - x0), bh);
    ctx.globalAlpha = 0.55 * clamp01(grown * 2 - 1); ctx.strokeStyle = c.ink2; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xm + 0.5, Y(b.hi)); ctx.lineTo(xm + 0.5, Y(b.lo)); ctx.stroke();
  });
  ctx.globalAlpha = 1;
  const line = easeOut(clamp01(p / 0.5));
  ctx.strokeStyle = c.ink; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(pad.l, Y(1) + 0.5); ctx.lineTo(pad.l + (w - pad.r - pad.l) * line, Y(1) + 0.5); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = c.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.lineJoin = 'round'; ctx.strokeStyle = c.bg; ctx.lineWidth = 4; ctx.strokeText('1× is the pace of the hour before', pad.l + 4, Y(1) - 5);
  ctx.fillText('1× is the pace of the hour before', pad.l + 4, Y(1) - 5);
  ctx.fillStyle = c.ink2; ctx.textBaseline = 'top';
  for (const [tt, label] of TICKS.close) {
    ctx.textAlign = tt === -60 ? 'left' : tt === 240 ? 'right' : 'center';
    ctx.fillText(label, tt === -60 ? pad.l : tt === 240 ? w - pad.r : X(tt), h - pad.b + 9);
  }
  ctx.textAlign = 'center'; ctx.fillStyle = c.ink; ctx.fillText('the release', X(0), h - pad.b + 9);
}

// A tiny thread for a table row.
export function sparkPath(ys, w = 96, h = 26) {
  let m = 0.5; for (const y of ys) m = Math.max(m, Math.abs(y));
  const x = (i) => (xf(SCALE.wide, WIDE_T[i]) * w).toFixed(1), y = (v) => (h / 2 - (v / m) * (h / 2 - 2)).toFixed(1);
  return ys.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join('');
}
export const sparkKnotX = (w = 96) => (xf(SCALE.wide, 0) * w).toFixed(1);

// A release as a ring: the day after it, drawn clockwise from the knot at the top.
// Further out than the circle is above the release price, further in is below it.
export function ringSvg(ev, { size = 72, scale = 5, detail = false } = {}) {
  const c = size / 2, R = size * (detail ? 0.27 : 0.3), A = size * (detail ? 0.15 : 0.17), turn = Math.PI * 2 * 0.955;
  const n = (v) => v.toFixed(2);
  const at = (hours, r) => { const a = -Math.PI / 2 + (hours / 24) * turn; return [c + r * Math.cos(a), c + r * Math.sin(a)]; };
  const pts = ev.wide.slice(2).map((v, i) => at(i, R + Math.max(-1, Math.min(1, v / scale)) * A));
  let line = `M${n(pts[0][0])} ${n(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    line += `C${n(p1[0] + (p2[0] - p0[0]) / 6)} ${n(p1[1] + (p2[1] - p0[1]) / 6)} ${n(p2[0] - (p3[0] - p1[0]) / 6)} ${n(p2[1] - (p3[1] - p1[1]) / 6)} ${n(p2[0])} ${n(p2[1])}`;
  }
  const end = at(24, R), start = at(0, R);
  const wash = `${line}L${n(end[0])} ${n(end[1])}A${n(R)} ${n(R)} 0 1 0 ${n(start[0])} ${n(start[1])}Z`;
  let marks = '';
  if (detail) {
    for (const [hours, label] of [[1, '1h'], [4, '4h'], [12, '12h'], [24, 'a day']]) {
      const a = at(hours, R - 4), b = at(hours, R + 4), t = at(hours, R + A + size * 0.07);
      marks += `<line class="tick" x1="${n(a[0])}" y1="${n(a[1])}" x2="${n(b[0])}" y2="${n(b[1])}"/><text x="${n(t[0])}" y="${n(t[1])}" text-anchor="middle" dominant-baseline="middle">${label}</text>`;
    }
  }
  return `<svg class="ring ${ev.h24 >= 0 ? 'up' : 'down'}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><circle class="base" cx="${c}" cy="${c}" r="${n(R)}"/><path class="wash" d="${wash}"/>${marks}<path class="line" d="${line}" pathLength="1"/><circle class="knot" cx="${n(start[0])}" cy="${n(start[1])}" r="${detail ? 4.2 : 2.4}"/></svg>`;
}

// Where a table row's small line lies in the window.
export function sparkFrame(svg, ys) {
  const r = svg.getBoundingClientRect(), k = r.width / 96; let m = 0.5; for (const y of ys) m = Math.max(m, Math.abs(y));
  const x0 = xf(SCALE.wide, 0) * 96 * k, len = 96 * k - x0;
  return { kx: r.left + x0, ky: r.top + r.height / 2, len, gain: (11 / m) * k, cap: r.height, warp: 1, px: r.left + r.width / 2, py: r.top + r.height / 2, width: 1.2 };
}
