// The figure: every release day is one thread, and a thread bent round is a ring. This draws the days that
// belong to the page as one rose, and carries them from page to page: the overview holds all of them, an
// announcement keeps its own, a release keeps one. A line picked on a chart bends into its ring on the way.
// Nothing here is decoration with made-up shapes: each thread is the 24 hours after one release.

import { stats } from './data.js?v=20261213d';
import { WARP, setup, still } from './fan.js?v=20261213d';

const HOURS = 25, TURN = Math.PI * 2 * 0.955;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const easeOut = (p) => 1 - Math.pow(1 - p, 3);
const ZERO = new Array(HOURS).fill(0);

// Where a thread lies, as plain numbers, so that any place can be blended into any other.
//   kx ky   the knot (the minute of release)     len   length of the base line
//   bend    0 a straight line, 1 a closed ring   gain  pixels per percent      cap  the furthest it may stray
//   soft    1 eases into the cap                 warp  1 the chart's time scale, 0 an even one
//   deep    spread along the axis                yaw, pitch  the turn of the whole, around px py
const F = ['kx', 'ky', 'len', 'bend', 'gain', 'cap', 'soft', 'warp', 'deep', 'yaw', 'pitch', 'px', 'py', 'drawn', 'alpha', 'width'];
const frame = (o) => F.map((k) => o[k] ?? (k === 'drawn' || k === 'alpha' || k === 'width' ? 1 : 0));
const at = Object.fromEntries(F.map((k, i) => [k, i]));

export const ringFrame = (cx, cy, R, cap, scale, more) => ({ kx: cx, ky: cy - R, len: TURN * R, bend: 1, gain: cap / scale, cap, px: cx, py: cy, ...more });
export const lineFrame = (kx, ky, len, gain, cap, more) => ({ kx, ky, len, gain, cap, warp: 1, px: kx + len / 2, py: ky, ...more });

// The outline of one thread in a frame, as x, y pairs; returns how deep it lies.
const out = new Float32Array(HOURS * 2);
function shape(f, ys, ord, tilt) {
  const bend = f[at.bend] * TURN, len = f[at.len], gain = f[at.gain], cap = f[at.cap] || 1, soft = f[at.soft], warp = f[at.warp];
  const z0 = f[at.deep] * (ord - 0.5), turned = f[at.deep] > 0.5;
  const yaw = f[at.yaw] + (turned ? tilt.x : 0), pitch = f[at.pitch] + (turned ? tilt.y : 0);
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), px = f[at.px], py = f[at.py];
  let depth = 0;
  for (let i = 0; i < HOURS; i++) {
    const s = (i / 24) * (1 - warp) + WARP[i] * warp, a = bend * s;
    let x = bend > 1e-3 ? (len * Math.sin(a)) / bend : len * s, y = bend > 1e-3 ? (len * (1 - Math.cos(a))) / bend : (len * bend * s * s) / 2;
    const v = ys[i] * gain, hard = clamp(v, -cap, cap), off = soft ? hard * (1 - soft) + cap * Math.tanh(v / cap) * soft : hard;
    x += f[at.kx] + Math.sin(a) * off; y += f[at.ky] - Math.cos(a) * off;
    if (turned) {
      const rx = x - px, ry = y - py, x1 = rx * cy + z0 * sy, z1 = -rx * sy + z0 * cy;
      const y1 = ry * cp - z1 * sp, z2 = ry * sp + z1 * cp, k = 1500 / (1500 + z2);
      x = px + x1 * k; y = py + y1 * k; depth += z2 / HOURS;
    }
    out[i * 2] = x; out[i * 2 + 1] = y;
  }
  return depth;
}
// Lays the outline on a path as far as `drawn`, and returns where the tip is.
function lay(ctx, drawn = 1) {
  const end = clamp(drawn, 0, 1) * 24, n = Math.floor(end), X = (i) => out[i * 2], Y = (i) => out[i * 2 + 1];
  ctx.beginPath(); ctx.moveTo(X(0), Y(0));
  for (let i = 1; i < Math.min(n, 24); i++) ctx.quadraticCurveTo(X(i), Y(i), (X(i) + X(i + 1)) / 2, (Y(i) + Y(i + 1)) / 2);
  const r = end - n, j = Math.min(24, n + 1), tip = n >= 24 ? [X(24), Y(24)] : [X(n) + (X(j) - X(n)) * r, Y(n) + (Y(j) - Y(n)) * r];
  ctx.lineTo(tip[0], tip[1]);
  return tip;
}

export class Figure {
  constructor(canvas) {
    this.canvas = canvas; this.actors = new Map(); this.spec = null; this.host = null;
    this.raf = 0; this.last = 0; this.tilt = { x: 0, y: 0 }; this.aim = { x: 0, y: 0 }; this.lit = null; this.until = 0;
    this.flying = false; this.box = null;
    addEventListener('resize', () => this.settle());
    addEventListener('scroll', () => this.kick(), { passive: true });
    document.addEventListener('visibilitychange', () => this.kick());
  }

  // ---------- what is on it ----------

  // spec: { rows: [{ key, e, ys, up }], place: (rect) => frame, host, alpha, width, tour, tell, pick, solo }
  // from: true when the threads come from something that was picked (see leave)
  show(spec, { from = false, cut = false, dur = 1250, stagger = 320 } = {}) {
    const now = performance.now(), quiet = still() || cut;
    if (this.spec?.solo && !this.flying) for (const a of this.actors.values()) a.cur[at.alpha] = 1;   // taken back from the drawing on the page
    this.unhost(); this.pinned = false; this.held = false; this.spec = spec; this.lit = null; this.tourAt = now + (spec?.tourAfter ?? dur + 900);
    const goal = spec ? this.goals(spec) : new Map();
    const source = from && [...this.actors.values()].find((a) => a.row && !a.gone)?.cur;   // the circle and the typical day set out from there too
    const lone = spec?.solo && !from && this.alone();   // one day gives way to the next: the line itself changes
    goal.forEach((g, key) => {
      let a = this.actors.get(key);
      if (a?.gone && from) a = null;
      const heir = !a && lone && g.row ? lone : null;
      if (heir) { this.actors.delete(heir.key); a = { ...heir, key }; }
      const fresh = !a, cur = a ? a.cur : !g.row && source ? Object.assign([...source], { [at.alpha]: 0, [at.deep]: 0, [at.width]: g.frame[at.width] }) : Object.assign([...g.frame], g.bare ? { [at.alpha]: 0 } : { [at.drawn]: 0 });
      const wait = quiet ? 0 : (fresh && from && g.row ? dur * 0.45 : 0) + (g.row ? stagger * g.ord : 0);
      this.actors.set(key, {
        key, ord: g.ord, up: g.up, row: g.row, ink: g.ink, from: [...cur], cur: [...cur], to: g.frame,
        ysFrom: a?.ys ?? g.ys, ysTo: g.ys, ys: a?.ys ?? g.ys, t0: now + wait, dur: quiet ? 0 : fresh && (g.row || !source) ? 1500 : dur,
      });
    });
    for (const [key, a] of this.actors) {
      if (goal.has(key)) continue;
      if (quiet) { this.actors.delete(key); continue; }
      a.from = [...a.cur]; a.to = [...a.cur]; a.to[at.alpha] = 0; a.ysFrom = a.ysTo = a.ys; a.t0 = now; a.dur = 520; a.gone = true;
    }
    this.until = now + (quiet ? 0 : dur + stagger + 400); this.flying = !quiet;
    this.enhost(); this.size(); this.kick(true);
    if (quiet) this.land();
  }

  goals(spec) {
    const r = spec.host.getBoundingClientRect(), rect = { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
    this.rect = rect;
    const g = new Map(), n = spec.rows.length, base = spec.place(rect);
    const add = (key, ord, o, more) => g.set(key, { key, ord, frame: frame({ ...base, ...o }), ...more });
    if (!spec.noBase) add('base', 0, { alpha: 1, width: 1, deep: 0 }, { ys: ZERO, ink: 'rule', bare: true });
    spec.rows.forEach((row, i) => add(row.key, n > 1 ? i / (n - 1) : 0.5, { alpha: spec.alpha, width: spec.width }, { ys: row.ys, up: row.up, row }));
    if (n > 2) add('typical', 1, { alpha: 1, width: spec.typical ?? 2, deep: 0 }, { ys: ZERO.map((_, i) => stats.median(spec.rows.map((x) => x.ys[i]))), ink: 'gold' });
    return g;
  }
  alone() { const rows = [...this.actors.values()].filter((a) => a.row && !a.gone); return rows.length === 1 ? rows[0] : null; }
  has(key) { return this.actors.has(key) && !this.actors.get(key).gone; }
  frameOf(key) { const a = this.actors.get(key); return a ? Object.fromEntries(F.map((k, i) => [k, a.to[i]])) : null; }

  // The page is about to change. Threads are pinned to the window. If some were picked elsewhere on the page,
  // from holds them, [{ key, row, frame }], and they take the place of what was here.
  leave(from) {
    const now = performance.now(), dy = this.pinned ? 0 : scrollY;
    this.unhost(); this.lit = null;
    if (!from && !this.inSight) this.actors.clear();
    for (const a of this.actors.values()) {
      a.cur[at.ky] -= dy; a.cur[at.py] -= dy;
      if (this.spec?.solo) a.cur[at.alpha] = 1;   // it was handed to the drawing on the page
      a.from = [...a.cur]; a.to = [...a.cur]; a.ysFrom = a.ysTo = a.ys; a.t0 = now; a.dur = 1;
      if (from) { a.to[at.alpha] = 0; a.dur = 160; a.gone = true; }
    }
    from?.forEach(({ key, row, frame: o }, i) => {
      const f = frame(o); this.actors.set(key, { key, ord: from.length > 1 ? i / (from.length - 1) : 0.5, up: row.up, row, from: f, cur: [...f], to: f, ysFrom: row.ys, ysTo: row.ys, ys: row.ys, t0: now, dur: 1 });
    });
    if (this.spec) this.spec = { ...this.spec, solo: null, tour: false };
    this.pinned = true; this.flying = true; this.until = now + 4000; this.size(); this.kick(true);
  }
  get inSight() { const r = this.rect; return !!r && scrollY < r.y + r.h * 0.8; }

  // after a resize, or when fonts move the page: the same threads, where they now belong
  settle() {
    if (!this.spec?.host?.isConnected || this.held || (this.spec.solo && !this.flying)) return;
    const g = this.goals(this.spec);
    for (const [key, a] of this.actors) { const to = g.get(key); if (to) { a.to = to.frame; if (!this.flying) { a.from = [...to.frame]; a.cur = [...to.frame]; } } }
    this.size(); this.kick(true);
  }

  // Any set of places, for the opening: each thread goes to place(i, n, row).
  send(place, { dur, delay = () => 0, curve }) {
    const now = performance.now(), rows = [...this.actors.values()];
    rows.forEach((a) => {
      const to = place(a); if (!to) return;
      a.from = [...a.cur]; a.to = frame(to); a.ysFrom = a.ysTo = a.ys; a.t0 = now + delay(a); a.dur = dur; a.curve = curve;
    });
    this.flying = true; this.until = now + 1e6; this.kick(true);
  }

  land() {
    this.flying = false; this.pinned = false;
    for (const [key, a] of this.actors) if (a.gone) this.actors.delete(key);
    if (this.spec?.solo) { this.spec.solo.classList.add('landed'); for (const a of this.actors.values()) { a.to = [...a.to]; a.to[at.alpha] = 0; a.from = [...a.cur]; a.t0 = performance.now() + 260; a.dur = still() ? 0 : 320; } this.until = performance.now() + 700; }
    this.size(); this.kick(true);
  }

  // ---------- drawing ----------

  // At rest the canvas is only as large as the rose; while threads travel it is the whole window.
  size() {
    const c = this.canvas, full = this.flying || !this.rect, r = this.rect, m = full ? 0 : r.w * 0.12;
    const b = full ? { x: 0, y: 0, w: document.documentElement.clientWidth, h: Math.max(innerHeight, r && !this.pinned ? r.y + r.h + 40 : 0) } : { x: Math.max(0, r.x - m), y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 };
    if (!full) b.w = Math.min(b.w, document.documentElement.clientWidth - b.x);
    c.style.cssText = `position:${this.pinned ? 'fixed' : 'absolute'};left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
    this.box = b;
  }

  kick(force) {
    if (force) this.dirty = true;
    if (this.raf) return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      const moving = now < this.until || (this.lit && now - this.lit.at < 2600), idle = this.idle();
      if (this.flying && now > this.until) this.land();
      if (this.dirty || moving || (idle && now - this.last > 30)) { this.dirty = false; this.draw(now); this.last = now; }
      if (moving || idle || this.flying) this.kick();
    });
  }
  idle() { return !still() && !document.hidden && !!this.spec && !this.spec.solo && this.inSight && this.actors.size > 0; }

  draw(now = performance.now()) {
    const { ctx, c, w, h } = setup(this.canvas), quiet = still();
    ctx.clearRect(0, 0, w, h); ctx.translate(-this.box.x, -this.box.y);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (!quiet) {
      const t = now * 0.00042;
      this.tilt.x += (this.aim.x + Math.sin(t) * 0.07 - this.tilt.x) * 0.045; this.tilt.y += (this.aim.y + Math.cos(t * 0.8) * 0.055 - this.tilt.y) * 0.045;
      if (this.spec?.tour && !this.hovered && now > this.tourAt) this.remember(now);
    }
    const faint = this.lit ? 1 - 0.45 * clamp((now - this.lit.at) / 500, 0, 1) * (1 - clamp((now - this.lit.at - 3300) / 600, 0, this.hovered ? 0 : 1)) : 1;
    let knot = null, begun = 0, newest = null;
    const order = [...this.actors.values()].sort((a, b) => (a.ink === 'gold') - (b.ink === 'gold'));
    for (const a of order) {
      const p = a.dur ? clamp((now - a.t0) / a.dur, 0, 1) : 1, q = (a.curve ?? ease)(p);
      for (let i = 0; i < F.length; i++) a.cur[i] = a.from[i] + (a.to[i] - a.from[i]) * q;
      a.ys = a.ysFrom === a.ysTo ? a.ysTo : a.ysTo.map((v, i) => a.ysFrom[i] + (v - a.ysFrom[i]) * q);
      const f = a.cur;
      if (f[at.drawn] > 0.004 && a.row) { begun++; newest = a; }
      if (f[at.alpha] < 0.004 || f[at.drawn] < 0.004) continue;
      const deep = shape(f, a.ys, a.ord, this.tilt);
      const tip = lay(ctx, f[at.drawn]);
      const near = f[at.deep] > 60 ? clamp(0.92 - deep / (f[at.deep] * 1.1), 0.28, 1.35) : 1;
      ctx.globalAlpha = clamp(f[at.alpha] * near * (a.row ? faint : 1), 0, 1);
      if (a.ink === 'gold') { ctx.strokeStyle = c.bg; ctx.lineWidth = f[at.width] + 2.6; ctx.stroke(); }
      ctx.strokeStyle = a.ink ? c[a.ink] : a.up ? c.up : c.down; ctx.lineWidth = f[at.width]; ctx.stroke();
      if (a.row && f[at.drawn] < 0.995 && this.spec?.sparks) { ctx.fillStyle = c.gold; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(tip[0], tip[1], 1.7, 0, 7); ctx.fill(); }
      if (a.row && f[at.deep] > 1) {   // in depth every day shows its own knot: six years of them, one behind the other
        const size = clamp(f[at.deep] / 420, 0.35, 1.3); ctx.globalAlpha = clamp(0.75 * near, 0, 1); ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(out[0], out[1], size, 0, 7); ctx.fill();
      }
      if (a.ink === 'gold' ? f[at.alpha] > 0.05 : a.row && !knot) knot = { f };
    }
    this.begun = begun; this.newest = newest;

    // the day being remembered is wound on again, with a bead at its head
    const L = this.lit && this.actors.get(this.lit.key);
    if (L) {
      const age = now - this.lit.at, drawn = this.lit.whole ? 1 : easeOut(clamp(age / 2200, 0, 1)), gone = this.hovered ? 0 : clamp((age - 3300) / 600, 0, 1);
      shape(L.cur, L.ys, L.ord, this.tilt); const tip = lay(ctx, drawn);
      ctx.globalAlpha = 1 - gone; ctx.strokeStyle = c.bg; ctx.lineWidth = 4.6; ctx.stroke(); ctx.strokeStyle = c.ink; ctx.lineWidth = 1.9; ctx.stroke();
      ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(tip[0], tip[1], 3.1, 0, 7); ctx.fill();
      if (gone >= 1) this.lit = null;
    }
    if (knot) {
      const f = knot.f, r = this.spec?.knot ?? 5;
      ctx.globalAlpha = clamp(f[at.alpha] * 1.6, 0, 1); ctx.fillStyle = c.bg; ctx.strokeStyle = c.gold; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(f[at.kx], f[at.ky], r, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(f[at.kx], f[at.ky], r / 2.8, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---------- the rose at rest ----------

  remember(now) {
    const rows = this.spec.rows; if (!rows.length) return;
    this.turn = ((this.turn ?? 17) + 83) % rows.length;   // wanders through the years rather than along them
    const row = rows[this.turn];
    this.lit = { key: row.key, at: now }; this.tourAt = now + 5200; this.spec.tell?.(row.e);
  }
  enhost() {
    const host = this.spec?.host; if (!host || !this.spec.pick) return;
    const aim = (ev) => {
      const r = this.rect, x = ev.clientX + scrollX - r.x - r.w / 2, y = ev.clientY + scrollY - r.y - r.h / 2;
      this.aim = { x: clamp(x / r.w, -0.5, 0.5) * 0.5, y: clamp(-y / r.h, -0.5, 0.5) * 0.4 };
      if (this.flying) return;
      const any = this.actors.get('base')?.cur; if (!any) return;
      const R = any[at.len] / TURN, s = ((Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2)) / TURN, off = Math.hypot(x, y) - R;
      let best = null, bd = 9;
      if (s <= 1) for (const a of this.actors.values()) {
        if (!a.row) continue;
        const i = Math.min(23, Math.floor(s * 24)), k = s * 24 - i, v = (a.ys[i] + (a.ys[i + 1] - a.ys[i]) * k) * a.cur[at.gain], cap = a.cur[at.cap];
        const d = Math.abs(cap * Math.tanh(v / cap) - off); if (d < bd) { bd = d; best = a; }
      }
      if (best?.key !== this.hovered) {
        this.hovered = best?.key ?? null; host.style.cursor = best ? 'pointer' : '';
        if (best) { this.lit = { key: best.key, at: performance.now() - 600, whole: true }; this.spec.tell?.(best.row.e); } else { this.lit = null; this.tourAt = performance.now() + 1500; }
        this.kick(true);
      }
    };
    const off = () => { this.aim = { x: 0, y: 0 }; if (this.hovered) { this.hovered = null; this.lit = null; this.tourAt = performance.now() + 1500; } this.kick(true); };
    const pick = (ev) => { if (ev.target.closest('a, button')) return; aim(ev); const a = this.hovered && this.actors.get(this.hovered); if (a) this.spec.pick(a.row.e, this.frameOf(a.key)); };
    host.addEventListener('pointermove', aim); host.addEventListener('pointerleave', off); host.addEventListener('click', pick);
    this.host = { host, aim, off, pick };
  }
  unhost() {
    this.hovered = null; this.aim = { x: 0, y: 0 };
    if (!this.host) return;
    const { host, aim, off, pick } = this.host; this.host = null;
    host.removeEventListener('pointermove', aim); host.removeEventListener('pointerleave', off); host.removeEventListener('click', pick);
  }
}

// ---------- the opening ----------
// One gold thread runs in and is tied. Then every release since 2021 leaves the knot, in the order they happened.
// The threads are wound into a spool, a ring a day; it turns to face the reader and becomes the rose on the page.
export function opening(fig, spec, { label, done }) {
  const root = document.documentElement, rows = spec.rows, n = rows.length;
  const W = root.clientWidth, H = innerHeight, small = W < 700;
  const peak = rows.map((r) => Math.max(...r.ys.map(Math.abs))), ym = stats.quantile(peak, 0.96);
  const kx = W * (small ? 0.1 : 0.15), ky = H * 0.47, len = W * (small ? 0.84 : 0.76);
  const fan = { kx, ky, len, gain: (H * 0.36) / ym, cap: H * 0.4, soft: 1, warp: 1, px: W / 2, py: H / 2, width: 1, alpha: 0.5 };
  const R = Math.min(W * 0.27, H * 0.25), spool = { ...ringFrame(W / 2, H * 0.47, R, R * 0.3, ym * 0.7), soft: 1, deep: Math.min(W * 0.95, R * 4.6), yaw: -1.02, pitch: 0.3, width: 0.9, alpha: 0.62 };

  const told = document.createElement('div'); told.className = 'opening';
  told.innerHTML = '<p class="line">Every release starts at the same minute.</p><p class="count" aria-hidden="true"><b>0</b><span></span></p><button type="button">Skip</button>';
  document.body.append(told);
  const num = told.querySelector('b'), when = told.querySelector('span');

  fig.spec = { ...spec, sparks: true, tour: false }; fig.rect = null; fig.flying = true; fig.held = true; fig.actors.clear();
  const now = performance.now(), put = (key, ord, o, more) => { const f = frame(o); fig.actors.set(key, { key, ord, from: [...f], cur: [...f], to: [...f], ysFrom: more.ys, ysTo: more.ys, t0: now, dur: 1, ...more }); };
  put('base', 0, { ...fan, alpha: 0, drawn: 1 }, { ys: ZERO, ink: 'rule' });
  rows.forEach((r, i) => put(r.key, i / (n - 1), { ...fan, drawn: 0 }, { ys: r.ys, up: r.up, row: r }));
  put('typical', 1, { ...fan, drawn: 0, width: 2.2, alpha: 1 }, { ys: ZERO.map((_, i) => stats.median(rows.map((x) => x.ys[i]))), ink: 'gold' });
  fig.size(); fig.until = now + 1e6; fig.kick(true);
  fig.canvas.classList.add('above');

  const timers = [], after = (ms, fn) => timers.push(setTimeout(fn, ms));
  let over = false;
  const count = () => {
    if (over) return;
    if (fig.newest && fig.begun !== count.was) { count.was = fig.begun; num.textContent = fig.begun; when.textContent = label(fig.begun, fig.newest.row.e); }
    requestAnimationFrame(count);
  };
  requestAnimationFrame(count);
  const all = 2700;
  after(350, () => told.classList.add('on'));
  after(700, () => fig.send((a) => (a.row ? fan : a.key === 'typical' ? { ...fan, width: 2.2, alpha: 1 } : { ...fan, alpha: 1 }), { dur: 1000, curve: easeOut, delay: (a) => (a.row ? all * Math.pow(a.ord, 0.46) : a.key === 'typical' ? all * 0.8 : 0) }));
  after(700 + all + 1000, () => { told.classList.add('off'); fig.send((a) => (a.row ? spool : a.key === 'typical' ? { ...spool, deep: 0, yaw: 0, pitch: 0, width: 2, alpha: 0 } : { ...spool, deep: 0, yaw: 0, pitch: 0, alpha: 0 }), { dur: 1500, delay: (a) => a.ord * 520 }); });
  after(700 + all + 1000 + 2150, () => finish());

  const skip = (ev) => { if (ev.type === 'keydown' && ['Tab', 'Shift', 'Meta', 'Control', 'Alt'].includes(ev.key)) return; if (ev.cancelable && ev.type !== 'pointerdown') ev.preventDefault(); finish(true); };   // the key that skips does not also scroll the page
  const inputs = ['pointerdown', 'keydown', 'wheel', 'touchmove'];
  function finish(fast) {
    if (over) return; over = true;
    timers.forEach(clearTimeout); inputs.forEach((t) => removeEventListener(t, skip));
    told.classList.add('off'); setTimeout(() => told.remove(), 600);
    for (const a of fig.actors.values()) a.curve = null;
    fig.show(done(fast), { dur: fast ? 700 : 1700, stagger: fast ? 0 : 220 });
    setTimeout(() => fig.canvas.classList.remove('above'), fast ? 300 : 900);
  }
  inputs.forEach((t) => addEventListener(t, skip, { passive: false }));
}

// ---------- one line becomes one ring ----------
// The picture beside the explanation of the rings: p bends a day from a line (0) into its ring (1).
export function drawBend(canvas, e, scale, p = 1) {
  const { ctx, w, h, c, font } = setup(canvas), ys = e.wide.slice(2);
  ctx.clearRect(0, 0, w, h); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const R = h * 0.275, cap = h * 0.135, b = ease(clamp((p - 0.42) / 0.46, 0, 1)), line = Math.min(w - 26, TURN * R), still1 = { x: 0, y: 0 };
  const mix = (u, v) => u + (v - u) * b;
  const f = frame({ kx: mix((w - line) / 2, w / 2), ky: mix(h / 2, h / 2 - R), len: mix(line, TURN * R), bend: b, gain: cap / scale, cap });
  const drawn = easeOut(clamp(p / 0.36, 0, 1));
  shape(f, ZERO, 0, still1); lay(ctx, 1); ctx.strokeStyle = c.rule; ctx.lineWidth = 1; ctx.stroke();
  // the hours ride along, so the reader can follow them round
  ctx.font = font(13, true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [hour, text] of [[4, '4h'], [12, '12h'], [24, 'a day']]) {
    const show = clamp(drawn * 24 - hour + 1, 0, 1); if (!show) continue;
    shape(f, ZERO, 0, still1); const x = out[hour * 2], y = out[hour * 2 + 1], a = (f[at.bend] * TURN * hour) / 24, d = cap + 8;
    const below = 1 - b;   // under the line at first, outside the ring at the end
    const tx = x + Math.sin(a) * d * (b - below), ty = y - Math.cos(a) * d * (b - below);
    ctx.globalAlpha = 0.75 * show; ctx.strokeStyle = c.ink2; ctx.beginPath(); ctx.moveTo(x - Math.sin(a) * 4, y + Math.cos(a) * 4); ctx.lineTo(x + Math.sin(a) * 4, y - Math.cos(a) * 4); ctx.stroke();
    ctx.globalAlpha = show; ctx.fillStyle = c.ink2; ctx.fillText(text, tx - (hour === 24 ? 16 * b : 0), ty);
  }
  shape(f, ys, 0, still1);
  const wash = clamp((p - 0.86) / 0.14, 0, 1);
  if (wash) {
    lay(ctx, 1); ctx.arc(w / 2, h / 2, R, -Math.PI / 2 + TURN, -Math.PI / 2, true); ctx.closePath();
    ctx.globalAlpha = 0.15 * wash; ctx.fillStyle = c.gold; ctx.fill();
  }
  const tip = lay(ctx, drawn);
  ctx.globalAlpha = 1; ctx.strokeStyle = e.h24 >= 0 ? c.up : c.down; ctx.lineWidth = 2; ctx.stroke();
  if (drawn < 1) { ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(tip[0], tip[1], 3, 0, 7); ctx.fill(); }
  ctx.fillStyle = c.bg; ctx.strokeStyle = c.gold; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(f[at.kx], f[at.ky], 4.2, 0, 7); ctx.fill(); ctx.stroke();
}

// ---------- the whole record on one thread ----------
// A row a year. The thread runs along it, takes the shape of the day at every release, and turns into the next year.
// It is drawn by scrolling: the further down the page, the closer to today.
export class LongThread {
  constructor(canvas, events, { scaleOf, onHover, onPick }) {
    Object.assign(this, { canvas, events, scaleOf, onHover, onPick }); this.p = still() ? 1 : 0; this.raf = 0; this.hover = null;
    this.fit();
    this.onScroll = () => this.kick(); addEventListener('scroll', this.onScroll, { passive: true });
    this.ro = new ResizeObserver(() => { if (canvas.clientWidth !== this.w) this.fit(); this.draw(); }); this.ro.observe(canvas);
    const near = (ev) => {
      const r = canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      let best = null, bd = 26; for (const m of this.marks) { if (m.s > this.p * this.total) continue; const d = Math.hypot(m.cx - x, (m.y - y) * 0.8); if (d < bd) { bd = d; best = m; } }
      if (best !== this.hover) { this.hover = best; canvas.style.cursor = best ? 'pointer' : ''; this.draw(); }
      this.onHover(best && { e: best.e }, r.left + (best?.cx ?? 0), r.top + (best?.y ?? 0) - 14);
      return best;
    };
    canvas.addEventListener('pointermove', near);
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.onHover(null); this.draw(); });
    canvas.addEventListener('click', (ev) => { const m = near(ev); if (m) { const r = canvas.getBoundingClientRect(); this.onPick(m.e, ringFrame(r.left + m.cx, r.top + m.y, 7, 2, 1)); } });
    this.kick();
  }
  fit() {
    const w = (this.w = this.canvas.clientWidth), half = w < 640, rowH = half ? 46 : 68, l = half ? 34 : 64, r = half ? 24 : 40, amp = half ? 13 : 21;
    const rows = new Map();
    for (const e of this.events) { const d = new Date(e.id + 'T12:00:00Z'), m = d.getUTCMonth(), k = `${e.id.slice(0, 4)}${half ? (m < 6 ? 'a' : 'b') : ''}`; const f = half ? ((m % 6) + d.getUTCDate() / 31) / 6 : (m + d.getUTCDate() / 31) / 12; (rows.get(k) ?? rows.set(k, []).get(k)).push({ e, f }); }
    this.h = rows.size * rowH + 16; this.canvas.style.height = `${this.h}px`;
    this.segs = []; this.marks = []; this.labels = [];
    let s = 0, px = null, py = null, i = 0; const seg = { pts: null };
    const open = (ink) => { seg.pts = { ink, pts: px === null ? [] : [[px, py, s]] }; this.segs.push(seg.pts); };
    const to = (x, y) => { if (px !== null) s += Math.hypot(x - px, (y - py) * 0.35); seg.pts.pts.push([x, y, s]); px = x; py = y; };
    const last = rows.size - 1;
    for (const [key, es] of rows) {
      const y = 12 + rowH * (i + 0.5), dir = i % 2 ? -1 : 1, X = (f) => (dir > 0 ? l + f * (w - l - r) : w - r - f * (w - l - r));
      const pw = Math.min(half ? 12 : 25, ((w - l - r) / Math.max(es.length, 12)) * 0.8);
      open('gold'); to(X(0), y);
      // days that stand close are moved apart, and the last of them stays clear of the turn
      const gap = (pw + 3.5) / (w - l - r); let free = 0, limit = 1 - gap;
      for (const d of es) { d.f = Math.max(d.f, free); free = d.f + gap; }
      for (const d of [...es].reverse()) { d.f = Math.min(d.f, limit); limit = d.f - gap; }
      for (const { e, f } of es) {
        const x0 = X(f), scale = this.scaleOf(e);
        to(x0, y); this.marks.push({ e, x: x0, y, cx: x0 + (dir * pw) / 2, s });
        open(e.h24 >= 0 ? 'up' : 'down');
        e.wide.slice(2).forEach((v, j) => to(x0 + (dir * pw * j) / 24, y - Math.tanh(v / scale) * amp));
        open('gold'); const yEnd = py; for (let j = 1; j <= 4; j++) to(x0 + dir * (pw + (j / 4) * 3), yEnd + (y - yEnd) * easeOut(j / 4));
      }
      if (!half || key.endsWith('a')) this.labels.push({ text: key.slice(0, 4), y, s: this.marks.find((m) => m.y === y)?.s ?? 0 });
      if (i < last) { to(X(1), y); const cx = X(1), cy = y + rowH / 2; for (let j = 1; j <= 16; j++) { const a = -Math.PI / 2 + (Math.PI * j) / 16; to(cx + dir * Math.cos(a) * Math.min(rowH / 2, r - 6, l - 22), cy + (Math.sin(a) * rowH) / 2); } }
      i++;
    }
    this.total = s;
  }
  goal() { const r = this.canvas.getBoundingClientRect(); return innerHeight + scrollY > document.documentElement.scrollHeight - 6 ? 1 : clamp((innerHeight * 0.82 - r.top) / r.height, 0, 1); }
  kick() {
    if (this.raf || still()) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0; const want = Math.max(this.p, this.goal());   // what has been wound on stays
      if (want - this.p < 0.0004) return; this.p += (want - this.p) * 0.07; if (want - this.p < 0.0008) this.p = want; this.draw(); this.kick();
    });
  }
  draw() {
    const { ctx, w, h, c, font } = setup(this.canvas), end = this.p * this.total; let tip = null;
    ctx.clearRect(0, 0, w, h); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const { ink, pts } of this.segs) {
      if (!pts.length || pts[0][2] > end) break;
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); tip = pts[0];
      for (let i = 1; i < pts.length; i++) {
        const [x, y, s] = pts[i], [x0, y0, s0] = pts[i - 1];
        if (s > end) { const k = (end - s0) / (s - s0 || 1); tip = [x0 + (x - x0) * k, y0 + (y - y0) * k]; ctx.lineTo(tip[0], tip[1]); break; }
        ctx.lineTo(x, y); tip = pts[i];
      }
      ctx.strokeStyle = c[ink]; ctx.globalAlpha = ink === 'gold' ? 0.75 : 0.95; ctx.lineWidth = ink === 'gold' ? 1.1 : 1.35; ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.fillStyle = c.gold;
    for (const m of this.marks) if (m.s <= end) { ctx.beginPath(); ctx.arc(m.x, m.y, m === this.hover ? 4 : 1.9, 0, 7); ctx.fill(); }
    ctx.font = font(w < 640 ? 13 : 17, false); ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = c.ink2;
    for (const l of this.labels) { ctx.globalAlpha = clamp((end - l.s) / 60 + 0.15, 0, 1); ctx.fillText(l.text, 0, l.y); }
    ctx.globalAlpha = 1;
    if (tip && this.p > 0) { ctx.fillStyle = c.bg; ctx.strokeStyle = c.gold; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(tip[0], tip[1], 4.6, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = c.gold; ctx.beginPath(); ctx.arc(tip[0], tip[1], 1.7, 0, 7); ctx.fill(); }
  }
  destroy() { cancelAnimationFrame(this.raf); this.raf = 1; removeEventListener('scroll', this.onScroll); this.ro.disconnect(); }
}
