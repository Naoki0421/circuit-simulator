/* 波形の図を SVG の文字列にします。単位のちがうものは、段を分けて描きます（軸は1段に1つ）。 */
"use strict";
(function (root) {
  const { fmt } = Ckt, esc = Draw.esc;
  const SCREEN = { ink: "var(--ink)", soft: "var(--soft)", grid: "var(--grid)", bg: "none", cur: "var(--accent)", col: i => `var(--s${i % 8})` };
  const PRINT_COL = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  const PRINT = { ink: "#1d1b26", soft: "#57536b", grid: "#e3e1ea", bg: "#fff", cur: "#2743d6", col: i => PRINT_COL[i % 8] };

  function ticks(lo, hi, n) {
    const raw = (hi - lo) / Math.max(1, n), p = Math.pow(10, Math.floor(Math.log10(raw))), s = [1, 2, 5, 10].find(k => k * p >= raw * .999) * p, out = [];
    for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + s * 1e-9; v += s) out.push(Math.abs(v) < s * 1e-9 ? 0 : v);
    return out;
  }
  function logTicks(lo, hi, n) { const o = [], d = Math.max(1, Math.ceil(Math.log10(hi / lo) / n)); for (let e = Math.ceil(Math.log10(lo) - 1e-9); e <= Math.log10(hi) + 1e-9; e += d) o.push(Math.pow(10, e)); if (o.length < 2) return ticks(lo, hi, n); return o; }

  function path(xs, ys, X, Y, x0, x1, w) {
    let i0 = 0, i1 = xs.length - 1; while (i0 < i1 && xs[i0 + 1] < x0) i0++; while (i1 > i0 && xs[i1 - 1] > x1) i1--;
    let d = "", pen = "M"; const f = (x, y) => { if (!isFinite(y)) { pen = "M"; return; } d += pen + X(x).toFixed(1) + " " + Y(y).toFixed(1); pen = "L"; };
    if (i1 - i0 < w * 3) { for (let i = i0; i <= i1; i++) f(xs[i], ys[i]); return d; }
    let px = null, mn, mx, imn, imx;                                   // 点が多いときは、1px ごとの最大と最小だけを結ぶ
    const flush = () => { if (px === null) return; const a = imn < imx ? [imn, imx] : [imx, imn]; f(xs[a[0]], ys[a[0]]); if (a[1] !== a[0]) f(xs[a[1]], ys[a[1]]); };
    for (let i = i0; i <= i1; i++) { const p = Math.floor(X(xs[i])); if (p !== px) { flush(); px = p; mn = mx = ys[i]; imn = imx = i; } else { if (ys[i] < mn) { mn = ys[i]; imn = i; } if (ys[i] > mx) { mx = ys[i]; imx = i; } } }
    flush(); return d;
  }

  function render(spec, w, h, T = SCREEN) {
    const L = 66, R = 14, top = 10, bot = 30, gap = 14, np = spec.panels.length, ph = (h - top - bot - gap * (np - 1)) / np, pw = w - L - R;
    const { x } = spec, lx = x.log ? Math.log10 : v => v, a = lx(x.min), b = lx(x.max), X = v => L + (lx(v) - a) / (b - a || 1) * pw, inv = p => { const v = a + (p - L) / pw * (b - a); return x.log ? Math.pow(10, v) : v; };
    const o = [], geo = []; if (T.bg !== "none") o.push(`<rect width="${w}" height="${h}" fill="${T.bg}"/>`);
    const xt = x.log ? logTicks(x.min, x.max, pw / 60) : ticks(x.min, x.max, pw / 90);
    spec.panels.forEach((p, k) => {
      const y0 = top + k * (ph + gap); let lo = Infinity, hi = -Infinity;
      for (const t of p.traces) for (let i = 0; i < t.x.length; i++) { if (t.x[i] < x.min || t.x[i] > x.max) continue; const v = t.y[i]; if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
      if (!isFinite(lo)) { lo = 0; hi = 1; }
      if (p.unit === "dB" && lo < hi - 120) lo = hi - 120;
      const tiny = Math.max(Math.abs(hi), Math.abs(lo)) * 1e-6 + (p.min || 1e-12);
      if (hi - lo < tiny) { const m = (hi + lo) / 2, r = Math.max(Math.abs(m) * .1, p.min || 1e-9); lo = m - r; hi = m + r; }
      const pad = (hi - lo) * .07; lo -= pad; hi += pad;
      const Y = v => y0 + ph - (Math.max(lo - (hi - lo), Math.min(hi + (hi - lo), v)) - lo) / (hi - lo) * ph, id = "cp" + k + (T === PRINT ? "p" : "");
      o.push(`<clipPath id="${id}"><rect x="${L}" y="${y0}" width="${pw}" height="${ph}"/></clipPath>`);
      const yt = p.unit === "°" ? [-720, -630, -540, -450, -360, -270, -180, -90, 0, 90, 180, 270, 360].filter(v => v >= lo && v <= hi) : null;
      for (const v of yt && yt.length > 1 ? yt : ticks(lo, hi, Math.max(2, ph / 34))) o.push(`<path d="M${L} ${Y(v).toFixed(1)}H${L + pw}" stroke="${T.grid}"${v === 0 ? ' stroke-width="2"' : ""}/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12.5" fill="${T.soft}">${esc(p.unit === "dB" || p.unit === "°" ? +v.toFixed(3) + (p.unit === "°" ? "°" : " dB") : fmt(v, p.unit, 4))}</text>`);
      for (const v of xt) o.push(`<path d="M${X(v).toFixed(1)} ${y0}V${y0 + ph}" stroke="${T.grid}"/>`);
      const ends = [];
      o.push(`<g clip-path="url(#${id})" fill="none" stroke-linejoin="round" stroke-linecap="round">`);
      for (const t of p.traces) o.push(`<path d="${path(t.x, t.y, X, Y, x.min, x.max, pw)}" stroke="${T.col(t.color)}" stroke-width="${t.width || 2.2}"${t.dash ? ` stroke-dasharray="${t.dash}"` : ""}${t.alpha ? ` stroke-opacity="${t.alpha}"` : ""}/>`);
      o.push("</g>");
      if (p.title) o.push(`<text x="${L + 8}" y="${y0 + 16}" font-size="12.5" font-weight="700" fill="${T.soft}" stroke="${T.bg === "none" ? "var(--dock)" : T.bg}" stroke-width="4" paint-order="stroke">${esc(p.title)}</text>`);
      for (const t of p.traces) if (t.tag) {                          // 線の右はしに、名前や値をそえる
        const at = Math.min(t.x.length - 1, t.x.findLastIndex ? t.x.findLastIndex(v => v <= x.max) : t.x.length - 1); if (at < 0) continue;
        let y = Math.max(y0 + 13, Math.min(y0 + ph - 5, Y(t.y[at]) - 6)); while (ends.some(e => Math.abs(e - y) < 14)) { y += 14; if (y > y0 + ph) { y = null; break; } } if (y === null) continue; ends.push(y);
        o.push(`<text x="${L + pw - 6}" y="${y}" text-anchor="end" font-size="12.5" font-weight="700" fill="${T.ink}" stroke="${T.bg === "none" ? "var(--dock)" : T.bg}" stroke-width="4" paint-order="stroke">${esc(t.tag)}</text>`);
      }
      geo.push({ y0, h: ph, Y, p });
    });
    for (const v of xt) o.push(`<text x="${X(v)}" y="${h - 11}" text-anchor="${X(v) > w - 30 ? "end" : "middle"}" font-size="12.5" fill="${T.soft}">${esc(fmt(v, x.unit, 4))}</text>`);
    (spec.cursors || []).forEach((c, i) => {
      if (c == null || c < x.min || c > x.max) return; const px = X(c);
      o.push(`<path d="M${px} ${top}V${h - bot}" stroke="${T.cur}" stroke-width="1.5"${i ? ' stroke-dasharray="5 4"' : ""}/><g transform="translate(${px} ${h - bot + 1})"><path d="M0 0L9 8V20H-9V8Z" fill="${T.cur}"/><text y="17" text-anchor="middle" font-size="11.5" font-weight="700" fill="${T.bg === "none" ? "var(--on-accent)" : "#fff"}">${"AB"[i]}</text></g>`);
      for (const g of geo) for (const t of g.p.traces) { if (t.dash) continue; const y = at(t.x, t.y, c); if (isFinite(y)) o.push(`<circle cx="${px}" cy="${g.Y(y)}" r="4.5" fill="${T.col(t.color)}" stroke="${T.bg === "none" ? "var(--dock)" : "#fff"}" stroke-width="2"/>`); }
    });
    return { svg: o.join(""), X, inv, L, R, pw, top, bottom: h - bot, geo };
  }

  function at(xs, ys, x) {
    let lo = 0, hi = xs.length - 1; if (hi < 0) return NaN; if (x <= xs[0]) return ys[0]; if (x >= xs[hi]) return ys[hi];
    while (hi - lo > 1) { const m = lo + hi >> 1; xs[m] <= x ? lo = m : hi = m; }
    return xs[hi] === xs[lo] ? ys[hi] : ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo]);
  }
  function measure(xs, ys, x0, x1) {                                   // 不等間隔の点でも正しくなるように、台形で積分する
    let mx = -Infinity, mn = Infinity, s = 0, s2 = 0, T = 0;
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] < x0 || xs[i] > x1) continue; const v = ys[i]; if (v > mx) mx = v; if (v < mn) mn = v;
      if (i && xs[i - 1] >= x0) { const d = xs[i] - xs[i - 1], u = ys[i - 1]; T += d; s += d * (v + u) / 2; s2 += d * (v * v + u * v + u * u) / 3; }
    }
    const mid = (mx + mn) / 2, hy = (mx - mn) * .1, up = []; let st = null;
    for (let i = 0; i < xs.length; i++) { if (xs[i] < x0 || xs[i] > x1) continue; if (ys[i] < mid - hy) st = 0; else if (ys[i] > mid + hy) { if (st === 0) up.push(xs[i]); st = 1; } }
    const gaps = up.slice(1).map((t, i) => t - up[i]).sort((a, b) => a - b), per = gaps.length > 1 && mx - mn > 1e-9 * Math.max(1, Math.abs(mx)) ? gaps[gaps.length >> 1] : 0;
    return { max: mx, min: mn, pp: mx - mn, avg: T ? s / T : ys[0], rms: T ? Math.sqrt(s2 / T) : Math.abs(ys[0]), freq: per ? 1 / per : NaN };
  }

  // スペクトル。電源の周期がわかるときは、ちょうど整数周期ぶんを切り出す
  function fft(xs, ys, f0) {
    const N = 8192, end = xs[xs.length - 1]; let T = end, win = true;
    if (f0 && end * f0 >= 1) { T = Math.max(1, Math.floor(end * f0 * .6)) / f0; win = false; }
    const re = new Float64Array(N), im = new Float64Array(N); let avg = 0;
    for (let i = 0; i < N; i++) { re[i] = at(xs, ys, end - T + T * i / N); avg += re[i] / N; }
    for (let i = 0; i < N; i++) re[i] = (re[i] - avg) * (win ? 1 - Math.cos(2 * Math.PI * i / N) : 1);
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
    for (let len = 2; len <= N; len <<= 1) { const an = -2 * Math.PI / len; for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) { const c = Math.cos(an * k), s = Math.sin(an * k), a = i + k, b = a + len / 2, r = re[b] * c - im[b] * s, m = re[b] * s + im[b] * c; re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m; } }
    const n = win ? 1000 : Math.min(1000, Math.round(f0 * T) * 60), fx = new Float64Array(n), mag = new Float64Array(n);
    for (let i = 1; i <= n; i++) { fx[i - 1] = i / T; mag[i - 1] = 2 * Math.hypot(re[i], im[i]) / N; }
    let thd = NaN;
    if (!win) { const k = Math.round(f0 * T), f = mag[k - 1]; let s = 0; for (let h = 2; h * k <= n; h++) s += mag[h * k - 1] ** 2; if (f > 1e-9) thd = Math.sqrt(s) / f * 100; }
    return { x: fx, mag, thd };
  }
  root.Plot = { ticks, render, at, measure, fft, PRINT, SCREEN };
})(self);
