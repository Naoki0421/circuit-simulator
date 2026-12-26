/* 回路図を SVG にする部分と、電圧・電流の重ね表示。画面にも書き出しにも同じものを使います。 */
"use strict";
(function (root) {
  const K = root.Ckt || require("./circuit.js"), { G, DEFS, fmt } = K;
  const esc = s => String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  const SCREEN = { ink: "var(--ink)", wire: "var(--wire)", soft: "var(--soft)", paper: "var(--paper)", sel: "var(--accent)", hot: "var(--hot)", tag: "var(--tag)", tagInk: "var(--tag-ink)", cur: "var(--cur)" };
  const PRINT = { ink: "#1d1b26", wire: "#1d1b26", soft: "#57536b", paper: "#ffffff", sel: "#2743d6", hot: "#d63a2f", tag: "#ffffff", tagInk: "#1d1b26", cur: "#c2371f" };
  const FONT = "'IBM Plex Sans JP','Hiragino Sans','Yu Gothic UI',Meiryo,sans-serif";

  function symbol(c, T, box, at, conn) {
    const d = DEFS[c.type], st = { box }; let live = "";
    if (at) {                                                          // 光る・動く・数字が出る部品
      const v = i => at.v(conn.net.get(`${c.id}:${i}`)), I = i => at.i(c.id, i); st.on = d.on && d.on(v, c.p);
      if (d.live) { const l = d.live(v, I, c.p); if (l.k > .02) live = `<circle cx="${l.x}" cy="${l.y}" r="${l.r}" fill="#ffc400" fill-opacity="${(.75 * l.k).toFixed(3)}"/>`; }
      if (d.seg) live = `<path d="${d.seg(v, c.p)}" transform="translate(12 0)" stroke="${T.hot}" stroke-width="6" stroke-linecap="round" fill="none"/>`;
    }
    if (d.segAll) live = `<path d="${d.segAll}" transform="translate(12 0)" stroke="${T.soft}" stroke-opacity=".18" stroke-width="6" stroke-linecap="round" fill="none"/>` + live;
    const t = `translate(${c.x * G} ${c.y * G}) rotate(${90 * c.rot})${c.flip ? " scale(-1 1)" : ""}`;
    return `<g transform="${t}">${live}<path d="${d.draw(st, c.p)}" fill="none" stroke="${T.ink}" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter"/>${d.fill ? `<path d="${d.fill}" fill="${T.ink}"/>` : ""}</g>${d.marks ? marks(c, d.marks(c.p), T) : ""}`;
  }

  // 部品の中の文字。部品を回しても、文字は横向きのまま
  function marks(c, list, T) {
    return list.map(([x, y, s, dir, over, size = 13]) => {
      const [px, py] = K.xform(c, [x, y]), [dx] = K.xform(c, dir === "r" ? [1, 0] : dir === "l" ? [-1, 0] : [0, 1]), side = dir === "r" || dir === "l";
      const a = side && dx ? (dx > 0 ? "start" : "end") : "middle";
      return `<text x="${c.x * G + px}" y="${c.y * G + py + size * .36}" text-anchor="${a}" font-size="${size}" font-weight="${size < 12 ? 500 : 700}" fill="${size < 12 ? T.soft : T.ink}"${over ? ' text-decoration="overline"' : ""}>${esc(s)}</text>`;
    }).join("");
  }

  // 名前と値を、本体や端子に重ならない場所に並べる（回転しても文字は横向きのまま）
  function texts(c, extra = []) {
    if (c.type === "GND") return [];
    const [x0, y0, x1, y1] = K.bbox(c), d = DEFS[c.type], val = K.valueText(c), cx = (x0 + x1) / 2;
    if (c.type === "LABEL") {
      const o = K.xform(c, [0, -18]); 
      return [{ x: c.x * G + o[0], y: c.y * G + o[1] + (o[1] > 0 ? 10 : 2), a: o[0] > 4 ? "start" : o[0] < -4 ? "end" : "middle", s: c.p.v, b: 1, k: "value" }];
    }
    const ps = K.pins(c), horiz = !d.chip && ps.length === 2 && ps[0][1] === ps[1][1];
    if (horiz) return [{ x: cx, y: y0 - 6, a: "middle", s: c.name, b: 1, k: "name" }, { x: cx, y: y1 + 15, a: "middle", s: val, k: "value" }, ...extra.map((s, i) => ({ x: cx, y: y1 + 31 + i * 16, a: "middle", s, cur: 1 }))];
    if (d.lab === "in") return [{ x: cx, y: (y0 + y1) / 2 - 14, a: "middle", s: c.name, b: 1, k: "name" }, { x: cx, y: (y0 + y1) / 2 + 26, a: "middle", s: val, k: "value" }];
    if (d.lab === "left") return [c.name, val, ...extra].filter((s, i) => s || i === 1).map((s, i) => ({ x: x0 - 6, y: (y0 + y1) / 2 - 4 + (i > 1 ? i - 1 : i) * 16, a: "end", s, b: i === 0, cur: i > 1, k: ["name", "value"][i] })).filter(t => t.s);
    if (d.lab === "coil") { const o = K.xform(c, [-60, -26]), x = c.x * G + o[0], y = c.y * G + o[1]; return [{ x, y, a: "start", s: c.name, b: 1, k: "name" }, { x, y: y + 15, a: "start", s: val, k: "value" }, ...extra.map(s => ({ x, y: y + 46, a: "start", s, cur: 1 }))]; }
    if (d.lab === "above" && (!(c.rot & 1) || ps.some(p => p[0] * G > x1))) {           // 回した部品は、右に端子がなければ右に書く
      const o = d.labX || 0, a = o ? "start" : "middle", low = [...(val || !d.chip ? [{ s: val, k: "value" }] : []), ...extra.map(s => ({ s, cur: 1 }))];
      return [{ x: cx + o, y: y0 - 6, a, s: c.name, b: 1, k: "name" }, ...low.map((t, i) => Object.assign({ x: cx + o, y: y1 + 13 + i * 16, a }, t))];
    }
    const n = 2 + extra.length, y = (y0 + y1) / 2 - (n - 1) * 8 + 5, left = c.flip && "NPN PNP NMOS PMOS".includes(c.type);
    return [c.name, val, ...extra].map((s, i) => ({ x: left ? x0 - 7 : x1 + 7, y: y + i * 16, a: left ? "end" : "start", s, b: i === 0, cur: i > 1, k: ["name", "value"][i] }));
  }
  const width = s => [...String(s)].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 13 : 7.6), 0);
  const rectOf = t => { const w = width(t.s), x = t.a === "middle" ? t.x - w / 2 : t.a === "end" ? t.x - w : t.x; return [x, t.y - 12, x + w, t.y + 3]; };
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

  /* ---------- 動作点・ある時刻の値をまとめる ---------- */
  // at: { v(net), i(cid, pin) }
  function region(c, at, conn) {
    const v = i => at.v(conn.net.get(`${c.id}:${i}`));
    if (c.type === "NPN" || c.type === "PNP") {
      const s = c.type === "NPN" ? 1 : -1, vbe = s * (v(1) - v(2)), vbc = s * (v(1) - v(0));
      return vbe < 0.5 && vbc < 0.5 ? "遮断" : vbe < 0.5 ? "逆活性" : vbc > 0.4 ? "飽和" : "活性";
    }
    if (c.type === "NMOS" || c.type === "PMOS") {
      const s = c.type === "NMOS" ? 1 : -1, ov = s * (v(1) - v(2) - K.parseNum(c.p.vto)), vds = s * (v(0) - v(2));
      return ov <= 0 ? "遮断" : vds >= ov ? "飽和" : "線形";
    }
    return "";
  }
  const f3 = (v, u) => fmt(Math.abs(v) < (u === "V" ? 5e-6 : 1e-10) ? 0 : v, u, 3);
  function note(c, at, conn) {                                       // 部品のそばに出す文字
    const ps = K.pins(c), v = i => at.v(conn.net.get(`${c.id}:${i}`));
    const d = DEFS[c.type];
    if (d.note) return d.note(v, k => at.i(c.id, k), c.p, at, c);
    if (d.lab === "in") return [];
    if (d.state) return [(d.stateName || "") + (d.state(v) > (d.high ? d.high(v) : K.parseNum(c.p.vdd) / 2) ? "H" : "L")];
    if (d.own || d.chip && d.out != null) return [`出力 ${f3(-at.i(c.id, d.out), "A")}`];
    if (d.chip) return [f3(at.i(c.id, 0), "A")];
    if (ps.length === 2) {
      const i = at.i(c.id, 0), [a, b] = i >= 0 ? ps : [ps[1], ps[0]], dx = b[0] - a[0], dy = b[1] - a[1];
      const ar = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "→" : "←") : dy > 0 ? "↓" : "↑";
      return [Math.abs(i) < 1e-10 ? "0 A" : `${ar} ${f3(Math.abs(i), "A")}`];
    }
    if ("NPN PNP".includes(c.type)) return [`Ic ${f3(Math.abs(at.i(c.id, 0)), "A")}`, `Vce ${f3(v(0) - v(2), "V")}`, `${region(c, at, conn)}領域`];
    if ("NMOS PMOS".includes(c.type)) return [`Id ${f3(Math.abs(at.i(c.id, 0)), "A")}`, `Vds ${f3(v(0) - v(2), "V")}`, `${region(c, at, conn)}領域`];
    return [];
  }

  // 配線のどこを、どれだけ電流が流れるか（キルヒホッフの電流則で、枝先からたどる）
  function flows(doc, conn, at) {
    const shared = new Set(), out = [];
    for (const q of conn.pinList) shared.add(q.p.join());
    for (const w of doc.wires) { shared.add(w.pts[0].join()); shared.add(w.pts[w.pts.length - 1].join()); }
    const sp = [...shared].map(s => s.split(",").map(Number)), adj = new Map(), seen = new Set(), pos = new Map();
    const node = (k, p) => { if (!adj.has(k)) { adj.set(k, []); pos.set(k, p); } };
    for (const w of doc.wires) for (let i = 1; i < w.pts.length; i++) {
      const a = w.pts[i - 1], b = w.pts[i], ax = a[0] === b[0] ? 1 : 0;
      const pts = [a, b, ...sp.filter(p => K.onSeg(p, a, b))].sort((p, q) => (p[ax] - q[ax]));
      let prev = null;
      for (const p of pts) {
        const k = shared.has(p.join()) ? p.join() : w.id + "@" + p.join(); node(k, p);
        if (prev && prev !== k) { const e = [prev, k].sort().join("|"); if (!seen.has(e)) { seen.add(e); adj.get(prev).push(k); adj.get(k).push(prev); } }
        prev = k;
      }
    }
    const inj = new Map(), unk = new Map();
    for (const q of conn.pinList) {
      const k = q.p.join(); if (!adj.has(k)) continue;
      if (q.c.type === "GND" || q.c.type === "LABEL") unk.set(k, (unk.get(k) || 0) + 1);
      else inj.set(k, (inj.get(k) || 0) - at.i(q.c.id, q.i));
    }
    const done = new Set();
    for (const r of adj.keys()) {
      if (done.has(r)) continue;
      const order = [], par = new Map([[r, null]]); done.add(r);
      for (let st = [r]; st.length;) { const k = st.shift(); order.push(k); for (const n of adj.get(k)) if (!done.has(n)) { done.add(n); par.set(n, k); st.push(n); } }
      let sum = 0, u = 0; for (const k of order) { sum += inj.get(k) || 0; u += unk.get(k) || 0; }
      const acc = new Map(order.map(k => [k, (inj.get(k) || 0) - (u ? sum / u * (unk.get(k) || 0) : 0)]));
      for (let i = order.length - 1; i > 0; i--) { const k = order[i], p = par.get(k), f = acc.get(k); acc.set(p, acc.get(p) + f); out.push({ a: pos.get(k), b: pos.get(p), i: f }); }
    }
    for (const c of doc.comps) { const ps = K.pins(c); if (ps.length === 2 && !DEFS[c.type].chip && c.type !== "SW" && (ps[0][0] === ps[1][0] || ps[0][1] === ps[1][1])) out.push({ a: ps[0], b: ps[1], i: at.i(c.id, 0), comp: 1 }); }
    return out;
  }

  function heat(v, lo, hi) {                                         // 0V は青、高いほど赤に近づく
    const t = hi - lo > 1e-5 ? (v - lo) / (hi - lo) : 0, stops = [[47, 84, 235], [150, 70, 205], [226, 58, 110], [240, 90, 30]];
    const x = Math.max(0, Math.min(1, t)) * 3, i = Math.min(2, Math.floor(x)), f = x - i;
    return "rgb(" + stops[i].map((c, j) => Math.round(c + (stops[i + 1][j] - c) * f)).join() + ")";
  }

  function schematic(doc, conn, o = {}) {
    const T = o.theme || SCREEN, sel = o.sel || new Set(), at = o.at, out = [];
    const notes = new Map(at && o.showI ? doc.comps.map(c => [c.id, c.type === "GND" || c.type === "LABEL" ? [] : note(c, at, conn)]) : []);
    let lo = 0, hi = 0; const nets = [...new Set(conn.net.values())];
    if (at && o.showV) for (const n of nets) { const v = at.v(n); if (v < lo) lo = v; if (v > hi) hi = v; }
    const arrows = [];
    const tone = v => { const c = heat(v, lo, hi); return T === SCREEN ? `light-dark(${c}, color-mix(in srgb, ${c}, #fff 28%))` : c; };   // 暗い画面では、少し明るくする
    const col = w => at && o.showV ? tone(at.v(conn.wireNet.get(w.id))) : T.wire;
    for (const w of doc.wires) {
      const pts = w.pts.map(p => `${p[0] * G},${p[1] * G}`).join(" "), s = sel.has("w" + w.id);
      if (s) out.push(`<polyline points="${pts}" fill="none" stroke="${T.sel}" stroke-opacity=".3" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"/>`);
      out.push(`<polyline points="${pts}" fill="none" stroke="${col(w)}" stroke-width="2" stroke-linejoin="miter" stroke-linecap="square"/>`);
    }
    if (at && o.showI) {
      const fl = flows(doc, conn, at), max = Math.max(1e-12, ...fl.map(f => Math.abs(f.i)));
      for (const f of fl) {
        const r = Math.abs(f.i) / max; if (r < 1e-3 || Math.abs(f.i) < 1e-10) continue;
        const [a, b] = f.i > 0 ? [f.a, f.b] : [f.b, f.a], dur = 16 / (10 + 55 * Math.sqrt(r));
        if (o.still) { if (f.comp) continue; const L = Math.hypot(b[0] - a[0], b[1] - a[1]) * G; if (L < 36) continue; const mx = (a[0] + b[0]) / 2 * G, my = (a[1] + b[1]) / 2 * G, an = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI; out.push(`<path d="M-5-5L5 0L-5 5Z" transform="translate(${mx} ${my}) rotate(${an})" fill="${T.cur}"/>`); arrows.push([mx - 5, my - 5, mx + 5, my + 5]); }
        else out.push(`<path class="flow" style="animation-duration:${dur.toFixed(2)}s" d="M${a[0] * G} ${a[1] * G}L${b[0] * G} ${b[1] * G}" stroke="${T.cur}"/>`);
      }
    }
    for (const [x, y] of conn.dots) { const w = doc.wires.find(w => K.onWire([x, y], w)); out.push(`<circle cx="${x * G}" cy="${y * G}" r="3.5" fill="${w ? col(w) : T.wire}"/>`); }
    const busy = [];
    for (const c of doc.comps) {
      const s = sel.has("c" + c.id), b = K.bbox(c); busy.push(b);
      if (s) out.push(`<rect x="${b[0] - 5}" y="${b[1] - 5}" width="${b[2] - b[0] + 10}" height="${b[3] - b[1] + 10}" rx="2" fill="${T.sel}" fill-opacity=".1" stroke="${T.sel}" stroke-opacity=".55"/>`);
      out.push(symbol(c, T, o.box, at, conn));
      for (const t of texts(c, notes.get(c.id))) {
        busy.push(rectOf(t));
        if (o.editing === c.id && t.k === "value") continue;
        out.push(`<text x="${t.x}" y="${t.y}" text-anchor="${t.a}" font-size="${t.b ? 13 : 12.5}" font-weight="${t.b || t.cur ? 600 : 400}" fill="${t.cur ? T.cur : t.b ? T.ink : T.soft}">${esc(t.s)}</text>`);
      }
    }
    if (!o.clean) for (const [x, y] of conn.loose) out.push(`<circle cx="${x * G}" cy="${y * G}" r="5" fill="${T.paper}" stroke="${T.hot}" stroke-width="2"/>`);
    if (o.probes) for (const p of o.probes) {                        // 測定している場所の旗
      const c = doc.comps.find(c => c.id === p.c); if (!c) continue;
      const b = K.bbox(c);
      const [x, y] = p.kind === "v" ? K.pinPos(c, p.pin).map(v => v * G) : [b[0] + 2, b[1] + 2];
      out.push(p.kind === "v" ? `<g transform="translate(${x} ${y})"><path d="M0 0L-7-13" stroke="${p.color}" stroke-width="2.5"/><circle cx="-9" cy="-18" r="6.5" fill="${p.color}" stroke="${T.paper}" stroke-width="1.5"/></g>`
        : `<circle cx="${x}" cy="${y}" r="6.5" fill="none" stroke="${p.color}" stroke-width="3"/>`);
      busy.push([x - 17, y - 26, x + 2, y]);
    }
    busy.push(...arrows);
    if (at && o.showV) {                                              // 節点の電圧の札
      const groups = new Map();
      for (const w of doc.wires) { const g = conn.geo.get("w" + w.id); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(w); }
      for (const ws of groups.values()) {
        const net = conn.wireNet.get(ws[0].id); if (net === "0") continue;
        const v = at.v(net), s = f3(v, "V"), wd = width(s) + 12, cand = [];
        for (const w of ws) for (let i = 1; i < w.pts.length; i++) {
          const a = w.pts[i - 1], b = w.pts[i], L = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
          for (const t of [.5, .25, .75]) { const x = (a[0] + (b[0] - a[0]) * t) * G, y = (a[1] + (b[1] - a[1]) * t) * G; if (a[1] === b[1]) cand.push([L * 2, x, y - 14], [L * 2 - 1, x, y + 14]); else cand.push([L, x + wd / 2 + 6, y], [L - 1, x - wd / 2 - 6, y]); }
        }
        cand.sort((p, q) => q[0] - p[0]);
        const R = p => [p[1] - wd / 2, p[2] - 10, p[1] + wd / 2, p[2] + 10], cross = p => { const r = R(p); let n = busy.filter(b => hit(r, b)).length * 10; for (const w of doc.wires) for (let i = 1; i < w.pts.length; i++) { const a = w.pts[i - 1], b = w.pts[i]; if (hit(r, [Math.min(a[0], b[0]) * G - 1, Math.min(a[1], b[1]) * G - 1, Math.max(a[0], b[0]) * G + 1, Math.max(a[1], b[1]) * G + 1])) n++; } return n; };
        let best = cand[0], bs = Infinity; for (const p of cand) { const n = cross(p); if (n < bs) { bs = n; best = p; } if (!n) break; }
        busy.push(R(best));
        out.push(`<g><rect x="${best[1] - wd / 2}" y="${best[2] - 10}" width="${wd}" height="20" rx="2" fill="${T.tag}" stroke="${tone(v)}" stroke-width="1.5"/><text x="${best[1]}" y="${best[2] + 4.5}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${T.tagInk}">${esc(s)}</text></g>`);
      }
    }
    if (o.busy) o.busy.push(...busy);                                 // 書き出しのとき、図の広さを知るため
    return out.join("");
  }

  function extent(doc, notes) {
    let r = [Infinity, Infinity, -Infinity, -Infinity]; const inc = b => { r = [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])]; };
    for (const c of doc.comps) { inc(K.bbox(c, true)); texts(c, notes ? ["", "", ""].slice(0, K.pins(c).length === 2 ? 1 : 3) : []).forEach(t => inc(rectOf(t.s ? t : { ...t, s: "Vce 00.0 V" }))); }
    for (const w of doc.wires) for (const p of w.pts) inc([p[0] * G, p[1] * G, p[0] * G, p[1] * G]);
    return isFinite(r[0]) ? r : [0, 0, 400, 300];
  }

  function standalone(doc, conn, o = {}) {                            // 書き出し用の1枚の SVG
    const busy = [], body = schematic(doc, conn, Object.assign({ theme: PRINT, clean: true, still: true }, o, { busy }));
    const e = busy.reduce((r, b) => [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])], extent(doc, o.at && o.showI)), m = 28, w = e[2] - e[0] + 2 * m, h = e[3] - e[1] + 2 * m;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${e[0] - m} ${e[1] - m} ${w} ${h}" width="${w}" height="${h}" font-family="${esc(FONT)}"><rect x="${e[0] - m}" y="${e[1] - m}" width="${w}" height="${h}" fill="#fff"/>${body}</svg>`;
  }

  const api = { schematic, symbol, standalone, extent, flows, region, note, texts, esc, SCREEN, PRINT, FONT, f3, heat };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Draw = api;
})(typeof self !== "undefined" ? self : globalThis);
