/* 回路エディタ。置く・つなぐ・動かす・まわす。 */
"use strict";
(function (root) {
  const K = Ckt, { G, DEFS } = K;
  const key = p => p[0] + "," + p[1], eq = (a, b) => a[0] === b[0] && a[1] === b[1];
  const clone = o => JSON.parse(JSON.stringify(o));

  /* ---------- 配線の図形計算 ---------- */
  function simplify(pts) {
    const o = [];
    for (const p of pts) {
      if (o.length && eq(o[o.length - 1], p)) continue;
      while (o.length > 1) { const a = o[o.length - 2], b = o[o.length - 1]; if ((a[0] === b[0] && b[0] === p[0]) || (a[1] === b[1] && b[1] === p[1])) o.pop(); else break; }
      if (o.length && eq(o[o.length - 1], p)) continue;
      o.push(p);
    }
    return o;
  }
  function scorer(doc, a, b, skip) {
    const pins = new Set(), boxes = [], wires = doc.wires.filter(w => !skip || !skip.has(w.id)), ends = new Set();
    for (const c of doc.comps) { for (const p of K.pins(c)) pins.add(key(p)); boxes.push(K.bbox(c).map(v => v / G)); }
    for (const w of wires) { ends.add(key(w.pts[0])); ends.add(key(w.pts[w.pts.length - 1])); }
    [a, b].forEach(p => { pins.delete(key(p)); ends.delete(key(p)); });
    return pts => {
      let s = 0;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1], q = pts[i], x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1]);
        s += x1 - x0 + y1 - y0 + 3;
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x + "," + y; if (pins.has(k)) s += 200; if (ends.has(k)) s += 120; }
        for (const r of boxes) if (x0 < r[2] - .05 && x1 > r[0] + .05 && y0 < r[3] - .05 && y1 > r[1] + .05) s += 60;
        for (const w of wires) for (let j = 1; j < w.pts.length; j++) {
          const c = w.pts[j - 1], d = w.pts[j];
          if (x0 === x1 && c[0] === d[0] && c[0] === x0) { if (Math.min(y1, Math.max(c[1], d[1])) - Math.max(y0, Math.min(c[1], d[1])) > 0) s += 90; }
          else if (y0 === y1 && c[1] === d[1] && c[1] === y0) { if (Math.min(x1, Math.max(c[0], d[0])) - Math.max(x0, Math.min(c[0], d[0])) > 0) s += 90; }
          else if (x0 !== x1 || y0 !== y1) { if (K.onSeg([x0 === x1 ? x0 : c[0], x0 === x1 ? c[1] : y0], c, d) && K.onSeg([x0 === x1 ? x0 : c[0], x0 === x1 ? c[1] : y0], p, q)) s += 1; }
        }
      }
      return s;
    };
  }
  // 部品をよけながら、折れ曲がりの少ない道すじを選ぶ
  function route(doc, a, b, skip, prefer) {
    const sc = scorer(doc, a, b, skip), c = [];
    if (a[0] === b[0] || a[1] === b[1]) c.push([a, b]);
    c.push([a, [b[0], a[1]], b], [a, [a[0], b[1]], b]);
    const xs = new Set(), ys = new Set();
    for (let d = -5; d <= 5; d++) { xs.add(a[0] + d); xs.add(b[0] + d); ys.add(a[1] + d); ys.add(b[1] + d); }
    xs.add(Math.round((a[0] + b[0]) / 2)); ys.add(Math.round((a[1] + b[1]) / 2));
    for (const x of xs) c.push([a, [x, a[1]], [x, b[1]], b]);
    for (const y of ys) c.push([a, [a[0], y], [b[0], y], b]);
    let best = null, bs = Infinity;
    const test = p => { p = simplify(p); if (p.length < 2) return; let s = sc(p); if (prefer && p.length > 1 && (p[1][0] !== p[0][0] ? "h" : "v") === prefer) s -= 1.5; if (s < bs) { bs = s; best = p; } };
    c.forEach(test);
    if (bs > 60) for (const x of xs) for (const y of ys) { test([a, [x, a[1]], [x, y], [b[0], y], b]); test([a, [a[0], y], [x, y], [x, b[1]], b]); }
    return best || [a, b];
  }
  function stretch(doc, pts, atEnd, to, skip) {
    let p = pts.map(q => q.slice()); if (p.length === 1) p.push(p[0].slice()); if (atEnd) p.reverse();   // 長さ0に縮んだ線も、のばせるように
    let r;
    if (p.length === 2) r = p[0][0] === p[1][0] && to[0] === p[1][0] || p[0][1] === p[1][1] && to[1] === p[1][1] ? [to, p[1]] : route(doc, to, p[1], skip);
    else {
      const h = p[0][1] === p[1][1]; r = p.slice(); r[0] = to; r[1] = h ? [r[1][0], to[1]] : [to[0], r[1][1]];
      r = simplify(r);
      if (r.length > 1) { const sc = scorer(doc, to, p[p.length - 1], skip); if (sc(r) > 60) { const alt = route(doc, to, p[p.length - 1], skip); if (sc(alt) < sc(r)) r = alt; } }
    }
    if (atEnd) r = r.slice().reverse();
    return r;
  }
  function nearestOn(w, p) {
    let best = w.pts[0], bd = Infinity;
    for (let i = 1; i < w.pts.length; i++) { const a = w.pts[i - 1], b = w.pts[i], q = [Math.max(Math.min(a[0], b[0]), Math.min(Math.max(a[0], b[0]), p[0])), Math.max(Math.min(a[1], b[1]), Math.min(Math.max(a[1], b[1]), p[1]))], d = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]); if (d < bd) { bd = d; best = q; } }
    return best;
  }

  class Editor {
    constructor(svg, hooks) {
      this.svg = svg; this.hooks = hooks; this.view = { x: 40, y: 40, k: 1 }; this.sel = new Set(); this.tool = "select";
      this.undoStack = []; this.redoStack = []; this.pointers = new Map(); this.opts = {}; this.hover = null; this.clip = null;
      svg.innerHTML = `<defs><pattern id="dots" width="${G}" height="${G}" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="1.1" fill="var(--dot)"/><circle cx="${G}" cy="0" r="1.1" fill="var(--dot)"/><circle cx="0" cy="${G}" r="1.1" fill="var(--dot)"/><circle cx="${G}" cy="${G}" r="1.1" fill="var(--dot)"/></pattern></defs><rect id="gridBg" fill="url(#dots)"/><g id="world"><g id="body"></g><g id="over"></g></g>`;
      this.world = svg.querySelector("#world"); this.body = svg.querySelector("#body"); this.over = svg.querySelector("#over"); this.grid = svg.querySelector("#gridBg"); this.pat = svg.querySelector("#dots");
      svg.addEventListener("pointerdown", e => this.down(e)); svg.addEventListener("pointermove", e => this.move(e));
      svg.addEventListener("pointerup", e => this.up(e)); svg.addEventListener("pointercancel", e => this.cancelPointer(e));
      svg.addEventListener("pointerleave", () => { if (!this.drag) { this.mouse = null; this.hover = null; this.overlay(); } });
      svg.addEventListener("contextmenu", e => { e.preventDefault(); if (this.tool !== "select" || this.wire) this.escape(); });
      svg.addEventListener("wheel", e => this.wheel(e), { passive: false });
      new ResizeObserver(() => this.applyView()).observe(svg);
    }
    /* ---- 図面の出し入れ ---- */
    load(doc, keep) { this.doc = doc; this.sel.clear(); this.wire = null; this.tool = "select"; if (!keep) { this.undoStack = []; this.redoStack = []; } this.last = JSON.stringify(doc); this.refresh(); }
    refresh() { this.conn = K.connect(this.doc); this.render(); }
    commit(why) {
      const d = this.doc; d.wires = d.wires.map(w => Object.assign(w, { pts: simplify(w.pts) })).filter(w => w.pts.length > 1);
      const ids = new Set(d.comps.map(c => c.id)); d.probes = d.probes.filter(p => ids.has(p.c));
      const s = JSON.stringify(d); if (s === this.last) { this.refresh(); return; }
      if (!(why && why === this.lastWhy && Date.now() - this.lastAt < 1200)) { this.undoStack.push(this.last); if (this.undoStack.length > 200) this.undoStack.shift(); }
      this.lastWhy = why; this.lastAt = Date.now(); this.redoStack = []; this.last = s; this.refresh(); this.hooks.change();
    }
    undo(redo) { const a = redo ? this.redoStack : this.undoStack, b = redo ? this.undoStack : this.redoStack; if (!a.length) return; b.push(this.last); this.last = a.pop(); this.doc = JSON.parse(this.last); this.lastWhy = null; this.sel.clear(); this.wire = null; this.refresh(); this.hooks.change(); this.hooks.select(); }
    id() { return this.doc.nextId++; }
    freshName(type) { const p = DEFS[type].prefix; if (!p) return ""; const used = new Set(this.doc.comps.map(c => c.name)); let i = 1; while (used.has(p + i)) i++; return p + i; }

    /* ---- 表示 ---- */
    applyView() {
      const { x, y, k } = this.view, w = this.svg.clientWidth, h = this.svg.clientHeight;
      this.world.setAttribute("transform", `translate(${x} ${y}) scale(${k})`);
      this.pat.setAttribute("patternTransform", `translate(${x} ${y}) scale(${k})`);
      this.grid.setAttribute("width", w); this.grid.setAttribute("height", h); this.grid.style.opacity = k < .45 ? 0 : 1;
      this.hooks.view && this.hooks.view();
    }
    fit() {
      const e = Draw.extent(this.doc, true), w = this.svg.clientWidth, h = this.svg.clientHeight; if (!w) return;
      const padX = 36, top = 76, bot = 46, k = Math.max(.35, Math.min(1.5, (w - 2 * padX) / (e[2] - e[0]), (h - top - bot) / (e[3] - e[1])));
      this.view = { k, x: (w - (e[0] + e[2]) * k) / 2, y: top + (h - top - bot - (e[1] + e[3]) * k) / 2 }; this.applyView();
    }
    zoom(f, cx = this.svg.clientWidth / 2, cy = this.svg.clientHeight / 2) { const v = this.view, k = Math.max(.25, Math.min(4, v.k * f)), r = k / v.k; v.x = cx - (cx - v.x) * r; v.y = cy - (cy - v.y) * r; v.k = k; this.applyView(); }
    toWorld(e) { const r = this.svg.getBoundingClientRect(); return [(e.clientX - r.left - this.view.x) / this.view.k / G, (e.clientY - r.top - this.view.y) / this.view.k / G]; }
    render() { this.body.innerHTML = Draw.schematic(this.doc, this.conn, Object.assign({ sel: this.sel, editing: this.editing }, this.opts)); this.overlay(); }
    overlay() {
      const o = [], P = p => `${p[0] * G} ${p[1] * G}`;
      if (this.wire && this.mouse) {
        const pts = this.wirePreview(); this.wire.live = pts;
        o.push(`<polyline points="${pts.map(p => p[0] * G + "," + p[1] * G).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="1 7"/>`);
      }
      const h = this.hover;
      if (h && (h.kind === "pin" || h.kind === "loose") && !this.placing()) o.push(`<circle cx="${h.p[0] * G}" cy="${h.p[1] * G}" r="8" fill="var(--accent)" fill-opacity=".25" stroke="var(--accent)" stroke-width="2"/>`);
      if (this.wire && this.snap) o.push(`<circle cx="${this.snap[0] * G}" cy="${this.snap[1] * G}" r="9" fill="none" stroke="var(--accent)" stroke-width="3"/>`);
      if (this.ghost) {
        const c = this.ghost; o.push(`<g opacity=".75">${Draw.symbol(c, Object.assign({}, Draw.SCREEN, { ink: "var(--accent)" }), this.opts.box)}</g>`);
        for (const p of K.pins(c)) { const on = this.touches(p); o.push(`<circle cx="${p[0] * G}" cy="${p[1] * G}" r="${on ? 8 : 3.5}" fill="var(--accent)" fill-opacity="${on ? .35 : 1}"/>`); }
      }
      if (this.marquee) { const [a, b] = this.marquee; o.push(`<rect x="${Math.min(a[0], b[0]) * G}" y="${Math.min(a[1], b[1]) * G}" width="${Math.abs(a[0] - b[0]) * G}" height="${Math.abs(a[1] - b[1]) * G}" fill="var(--accent)" fill-opacity=".1" stroke="var(--accent)" stroke-dasharray="5 4"/>`); }
      this.over.innerHTML = o.join("");
      this.svg.style.cursor = this.placing() ? "none" : this.tool === "probe" || this.tool === "wire" || this.wire ? "crosshair" : this.drag && this.drag.kind === "pan" ? "grabbing" : h ? (h.kind === "comp" ? "move" : h.kind === "wire" ? (h.h ? "ns-resize" : "ew-resize") : "crosshair") : "default";
    }
    touches(p) { const k = key(p); return this.conn.pinList.some(q => key(q.p) === k) || this.doc.wires.some(w => K.onWire(p, w)); }
    placing() { return this.tool.place; }

    /* ---- どこを指しているか ---- */
    pick(m, touch) {
      const tol = (touch ? 16 : 9) / this.view.k / G, near = p => Math.hypot(p[0] - m[0], p[1] - m[1]);
      let best = null, bd = tol;
      for (const q of this.conn.pinList) { const d = near(q.p); if (d < bd) { bd = d; best = { kind: "pin", p: q.p, c: q.c, i: q.i }; } }
      for (const p of this.conn.loose) { const d = near(p); if (d < bd - 1e-9) { bd = d; best = { kind: "loose", p }; } }
      if (best && best.kind === "pin" && "GND LABEL".includes(best.c.type) && this.tool === "select" && m[1] !== best.p[1] && this.inBox(best.c, m, 0)) best = null;
      if (best) return best;
      for (let i = this.doc.comps.length - 1; i >= 0; i--) if (this.inBox(this.doc.comps[i], m, touch ? 8 : 3)) return { kind: "comp", c: this.doc.comps[i] };
      for (const w of this.doc.wires) for (let i = 1; i < w.pts.length; i++) {
        const a = w.pts[i - 1], b = w.pts[i], q = [Math.max(Math.min(a[0], b[0]), Math.min(Math.max(a[0], b[0]), m[0])), Math.max(Math.min(a[1], b[1]), Math.min(Math.max(a[1], b[1]), m[1]))];
        if (near(q) < tol) return { kind: "wire", w, i, h: a[1] === b[1], p: [Math.round(q[0]), Math.round(q[1])] };
      }
      return null;
    }
    inBox(c, m, pad) { const b = K.bbox(c); return m[0] * G >= b[0] - pad && m[0] * G <= b[2] + pad && m[1] * G >= b[1] - pad && m[1] * G <= b[3] + pad; }
    textAt(m) { for (const c of this.doc.comps) for (const t of this.textsOf(c)) { const w = String(t.s).length * 9 + 6, x = t.a === "middle" ? t.x - w / 2 : t.a === "end" ? t.x - w : t.x; if (m[0] * G > x - 3 && m[0] * G < x + w && m[1] * G > t.y - 14 && m[1] * G < t.y + 5) return { c, k: t.k }; } return null; }

    /* ---- ポインター ---- */
    down(e) {
      this.svg.focus({ preventScroll: true }); this.hooks.closeInline();
      this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
      try { this.svg.setPointerCapture(e.pointerId); } catch {}
      if (this.pointers.size === 2) { this.abortDrag(); const [a, b] = [...this.pointers.values()]; this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return; }
      const m = this.mouse = this.toWorld(e), touch = e.pointerType !== "mouse", start = [e.clientX, e.clientY];
      if (e.button === 1 || this.space) { this.drag = { kind: "pan", start, v: { ...this.view } }; return; }
      if (e.button !== 0) return;
      if (this.placing()) { this.updateGhost(); this.drag = { kind: "place", touch }; return; }
      if (this.wire) { this.drag = { kind: "wirePoint", start }; return; }
      const h = this.pick(m, touch);
      if (this.tool === "probe") { if (h) this.hooks.probe(h); return; }
      if (this.tool === "wire") { const p = h && h.p || m.map(Math.round); this.wire = { pts: [p] }; this.drag = { kind: "wireDrag", start }; this.move(e); return; }
      if (h && (h.kind === "pin" || h.kind === "loose")) { this.wire = { pts: [h.p] }; this.drag = { kind: "wireDrag", start, pin: h }; this.overlay(); return; }
      const add = e.shiftKey || e.ctrlKey || e.metaKey;
      if (h) {
        const id = h.kind === "comp" ? "c" + h.c.id : "w" + h.w.id;
        if (add) { this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id); } else if (!this.sel.has(id)) this.sel = new Set([id]);
        this.drag = { kind: h.kind === "wire" && this.sel.size === 1 ? "seg" : "move", h, start, m, orig: clone({ comps: this.doc.comps, wires: this.doc.wires }) };
        this.render(); this.hooks.select(); return;
      }
      if (!add && this.sel.size) { this.sel.clear(); this.render(); this.hooks.select(); }
      this.drag = touch ? { kind: "pan", start, v: { ...this.view } } : { kind: "marquee", a: m, base: new Set(this.sel) };
    }
    move(e) {
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.pinch && this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], r = this.svg.getBoundingClientRect();
        this.view.x += m[0] - this.pinch.m[0]; this.view.y += m[1] - this.pinch.m[1]; this.zoom(d / this.pinch.d, m[0] - r.left, m[1] - r.top); this.pinch = { d, m }; return;
      }
      const m = this.mouse = this.toWorld(e), g = this.drag;
      if (g && g.start && !g.moved && Math.hypot(e.clientX - g.start[0], e.clientY - g.start[1]) > 4) g.moved = true;
      if (g && g.kind === "pan") { this.view.x = g.v.x + e.clientX - g.start[0]; this.view.y = g.v.y + e.clientY - g.start[1]; this.applyView(); return; }
      if (g && g.kind === "marquee") {
        this.marquee = [g.a, m]; const x0 = Math.min(g.a[0], m[0]) * G, x1 = Math.max(g.a[0], m[0]) * G, y0 = Math.min(g.a[1], m[1]) * G, y1 = Math.max(g.a[1], m[1]) * G;
        this.sel = new Set(g.base);
        for (const c of this.doc.comps) { const b = K.bbox(c); if (b[0] < x1 && b[2] > x0 && b[1] < y1 && b[3] > y0) this.sel.add("c" + c.id); }
        for (const w of this.doc.wires) if (w.pts.every(p => p[0] * G >= x0 && p[0] * G <= x1 && p[1] * G >= y0 && p[1] * G <= y1)) this.sel.add("w" + w.id);
        this.render(); return;
      }
      if (g && g.moved && (g.kind === "move" || g.kind === "seg")) {
        const d = [Math.round(m[0] - g.m[0]), Math.round(m[1] - g.m[1])]; if (g.d && eq(g.d, d)) return; g.d = d;
        if (g.kind === "move") this.transform(g.orig, p => [p[0] + d[0], p[1] + d[1]], c => { c.x += d[0]; c.y += d[1]; }); else this.moveSegment(g.orig, g.h, d);
        this.refresh(); return;
      }
      if (this.placing()) { this.updateGhost(); this.overlay(); return; }
      if (this.wire) { const h = this.pick(m, e.pointerType !== "mouse"); this.snap = h && h.p && !(eq(h.p, this.wire.pts[0]) && this.wire.pts.length === 1) ? h.p : null; this.hover = null; this.overlay(); return; }
      if (!g && e.pointerType === "mouse") { const h = this.pick(m); const c = JSON.stringify([h && h.kind, h && h.p, h && h.c && h.c.id, h && h.w && h.w.id, h && h.i]); if (c !== this.hc) { this.hc = c; this.hover = h; this.overlay(); } }
    }
    up(e) {
      this.pointers.delete(e.pointerId); if (this.pinch) { if (!this.pointers.size) this.pinch = null; return; }
      const g = this.drag; this.drag = null;
      const now = Date.now(), l = this.lastTap, moved = g && g.moved; this.lastTap = moved ? null : { t: now, x: e.clientX, y: e.clientY };
      if (l && !moved && now - l.t < 380 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 8 && !this.placing() && this.tool === "select") { this.lastTap = null; this.marquee = null; if (this.wire || this.editable(e)) return this.dbl(e); }
      if (!g) return;
      if (g.kind === "place") { this.updateGhost(); this.place(); if (g.touch) this.setTool("select"); return; }
      if (g.kind === "marquee") { this.marquee = null; this.render(); this.hooks.select(); return; }
      if (g.kind === "move" || g.kind === "seg") {
        if (g.moved && g.d && (g.d[0] || g.d[1])) { if (this.sel.size === 1 && g.h.kind === "comp") { const c = this.doc.comps.find(c => c.id === g.h.c.id); if (c && this.freeNow(c)) this.splice(c); } this.commit(); this.hooks.select(); }
        return;
      }
      if (g.kind === "wireDrag") { if (g.moved) this.finishWire(true); else if (g.pin && e.pointerType !== "mouse" && g.pin.c) { this.wire = null; this.sel = new Set(["c" + g.pin.c.id]); this.render(); this.hooks.select(); } else this.hooks.status(); return; }
      if (g.kind === "wirePoint") {
        if (this.snap) this.finishWire(); else { const p = this.mouse.map(Math.round), live = this.wirePreview(); if (eq(p, this.wire.pts[this.wire.pts.length - 1])) return this.finishWire(); this.wire.pts = live; this.overlay(); }
      }
    }
    cancelPointer(e) { this.pointers.delete(e.pointerId); this.pinch = null; this.abortDrag(); }
    abortDrag() { const g = this.drag; this.drag = null; this.marquee = null; if (g && g.orig && g.moved) { Object.assign(this.doc, clone(g.orig)); this.refresh(); } if (g && g.kind === "wireDrag") this.wire = null; this.overlay(); }
    editable(e) { const m = this.toWorld(e), t = this.textAt(m), h = this.pick(m); return t ? t.c : h && h.kind === "comp" ? h.c : null; }
    dbl(e) { if (this.wire) { this.finishWire(); return; } const c = this.editable(e); if (c) this.hooks.editValue(c); }
    textsOf(c) { const o = this.opts; return Draw.texts(c, o.at && o.showI && c.type !== "LABEL" && c.type !== "GND" ? Draw.note(c, o.at, this.conn) : []); }
    wheel(e) {
      e.preventDefault(); const r = this.svg.getBoundingClientRect();
      const wheelMouse = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 90);
      if (e.ctrlKey || wheelMouse) this.zoom(Math.exp(-Math.sign(e.deltaY) * Math.min(.18, Math.abs(e.deltaY) * (e.ctrlKey && !wheelMouse ? .01 : .0018))), e.clientX - r.left, e.clientY - r.top);
      else { this.view.x -= e.deltaX; this.view.y -= e.deltaY; this.applyView(); }
    }

    /* ---- 部品を置く ---- */
    setTool(t) { if (t !== this.tool) this.rot = 0; this.tool = t; this.wire = null; this.snap = null; this.ghost = null; this.flip = false; if (t.place) { this.sel.clear(); if (this.mouse) this.updateGhost(); } this.render(); this.hooks.tool(); this.hooks.select(); }
    updateGhost() {
      const t = this.tool.place; if (!t || !this.mouse) return;
      const c = { id: -1, type: t, x: Math.round(this.mouse[0]), y: Math.round(this.mouse[1]), rot: this.rot || 0, flip: !!this.flip, name: "", p: this.tool.p || K.defaults(t) };
      if (DEFS[t].pins.length === 2) {                                 // 配線の上に来たら、向きを合わせてはさみこむ
        const seg = this.segUnder([c.x, c.y]);
        if (seg) { const ps = K.pins(c), h = ps[0][1] === ps[1][1]; if (h !== seg.h) c.rot = (c.rot + 1) & 3; }
      }
      this.ghost = c;
    }
    segUnder(p) { for (const w of this.doc.wires) for (let i = 1; i < w.pts.length; i++) { const a = w.pts[i - 1], b = w.pts[i], h = a[1] === b[1], q = h ? [[p[0] - 2, p[1]], [p[0] + 2, p[1]]] : [[p[0], p[1] - 2], [p[0], p[1] + 2]]; if (q.every(s => K.onSeg(s, a, b))) return { w, i, h }; } return null; }
    place() {
      const g = this.ghost; if (!g) return;
      const c = Object.assign(clone(g), { id: this.id(), name: this.freshName(g.type) }); this.doc.comps.push(c); this.splice(c);
      this.commit(); if (this.mouse) this.updateGhost(); this.overlay();
    }
    // 2端子部品が配線の上にのったら、配線を切って間に入れる
    splice(c) {
      const ps = K.pins(c); if (ps.length !== 2) return false;
      for (const w of this.doc.wires) for (let i = 1; i < w.pts.length; i++) {
        const a = w.pts[i - 1], b = w.pts[i]; if (!K.onSeg(ps[0], a, b) || !K.onSeg(ps[1], a, b)) continue;
        const d = q => Math.abs(q[0] - a[0]) + Math.abs(q[1] - a[1]), [n, f] = d(ps[0]) < d(ps[1]) ? ps : [ps[1], ps[0]];
        const l = simplify([...w.pts.slice(0, i), n]), r = simplify([f, ...w.pts.slice(i)]);
        this.doc.wires = this.doc.wires.filter(x => x !== w);
        for (const pts of [l, r]) if (pts.length > 1) this.doc.wires.push({ id: this.id(), pts });
        return true;
      }
      return false;
    }
    freeNow(c) { const own = new Set(K.pins(c).map(key)); return !this.doc.wires.some(w => own.has(key(w.pts[0])) || own.has(key(w.pts[w.pts.length - 1]))); }

    /* ---- 配線 ---- */
    wirePreview() {
      const w = this.wire, a = w.pts[w.pts.length - 1], b = this.snap || this.mouse.map(Math.round);
      if (eq(a, b)) return w.pts.slice();
      let pre; const c = this.conn.pinList.find(q => eq(q.p, a));
      if (c && w.pts.length === 1) { const b0 = K.bbox(c.c), cx = (b0[0] + b0[2]) / 2 / G, cy = (b0[1] + b0[3]) / 2 / G; pre = Math.abs(a[0] - cx) > Math.abs(a[1] - cy) ? "h" : "v"; }
      return simplify([...w.pts.slice(0, -1), ...route(this.doc, a, b, null, pre)]);
    }
    finishWire(viaDrag) {
      const pts = this.wire && this.mouse ? this.wirePreview() : null; this.wire = null; this.snap = null;
      if (pts && pts.length > 1) { this.doc.wires.push({ id: this.id(), pts }); this.commit(); } else this.overlay();
      this.hooks.status();
    }
    // 配線を引いている途中で部品のキーを押すと、線の先にそのまま付く
    placeAtWireEnd(type) {
      const pts = this.wirePreview(); if (pts.length < 2 && this.wire.pts.length < 1) return;
      const e = pts[pts.length - 1], q = pts.length > 1 ? pts[pts.length - 2] : [e[0] - 1, e[1]], dir = [Math.sign(e[0] - q[0]), Math.sign(e[1] - q[1])], d = DEFS[type];
      const pi = /NPN|PNP|MOS|OA/.test(type) ? 1 : 0, c = { id: this.id(), type, x: 0, y: 0, rot: 0, flip: false, name: this.freshName(type), p: K.defaults(type) };
      if (d.pins.length === 2) for (let r = 0; r < 4; r++) { c.rot = r; const a = K.xform(c, d.pins[0]), b = K.xform(c, d.pins[1]); if (Math.sign(b[0] - a[0]) === dir[0] && Math.sign(b[1] - a[1]) === dir[1]) break; }
      const o = K.xform(c, d.pins[pi]); c.x = e[0] - o[0]; c.y = e[1] - o[1];
      if (pts.length > 1) this.doc.wires.push({ id: this.id(), pts }); this.doc.comps.push(c); this.wire = null; this.snap = null; this.sel = new Set(["c" + c.id]); this.commit(); this.hooks.select(); this.hooks.status();
    }

    /* ---- 動かす（配線はつながったままついてくる） ---- */
    transform(orig, map, moveComp) {
      const O = clone(orig), d = this.doc, selC = new Set(O.comps.filter(c => this.sel.has("c" + c.id)).map(c => c.id));
      const moved = new Map(), fixed = new Set();
      for (const c of O.comps) for (const p of K.pins(c)) if (!selC.has(c.id)) fixed.add(key(p));
      for (const c of O.comps) if (selC.has(c.id)) { const before = K.pins(c); moveComp(c); K.pins(c).forEach((q, i) => moved.set(key(before[i]), q)); }
      d.comps = O.comps;
      const full = new Set(O.wires.filter(w => this.sel.has("w" + w.id)).map(w => w.id)), W = O.wires, ends = w => [w.pts[0], w.pts[w.pts.length - 1]];
      const goes = p => moved.has(key(p)) && !fixed.has(key(p)) || W.some(w => full.has(w.id) && K.onWire(p, w));
      for (let ch = true; ch;) { ch = false; for (const w of W) if (!full.has(w.id) && ends(w).every(goes)) { full.add(w.id); ch = true; } }
      const to = p => moved.get(key(p)) || map(p), part = [], still = [], out = [];
      for (const w of W) { if (full.has(w.id)) out.push({ id: w.id, pts: w.pts.map(map) }); else if (ends(w).some(goes)) part.push(w); else { still.push(w); out.push(w); } }
      d.wires = out;
      for (const w of part) { const a = goes(ends(w)[0]); out.push({ id: w.id, pts: stretch(d, w.pts, !a, to(ends(w)[a ? 0 : 1]), new Set([w.id])) }); }
      // 選んだ線だけを動かしたときに、固定側の端子から離れたら線を足す
      let nid = d.nextId; const link = (a, b) => { if (!eq(a, b)) out.push({ id: nid++, pts: route(d, a, b) }); };
      for (const w of W) if (full.has(w.id)) for (const p of ends(w)) if (fixed.has(key(p)) && !moved.has(key(p))) link(map(p), p);
      for (const [k, q] of moved) { const p = k.split(",").map(Number); if (fixed.has(k) || still.some(w => K.onWire(p, w))) link(q, p); }
      this.reattach(W, out, new Set([...full]));
      d.nextId = Math.max(nid, d.nextId); this.repair(orig);
    }
    // 念のための仕上げ。動かす前につながっていたものが離れていたら、いちばん近いところを線で結ぶ
    repair(orig) {
      const d = this.doc, groups = new Map(); for (const [k, g] of K.connect(orig).geo) { if (!groups.has(g)) groups.set(g, []); groups.get(g).push(k); }
      const pts = k => { if (k[0] === "p") { const [c, i] = k.slice(1).split(":").map(Number), q = d.comps.find(q => q.id === c); return [K.pinPos(q, i)]; } const w = d.wires.find(w => w.id === +k.slice(1)); return w && w.pts.length > 1 ? [w.pts[0], w.pts[w.pts.length - 1]] : []; };
      for (const g of groups.values()) for (let t = 0; t < 6; t++) {
        const geo = K.connect(d).geo, sets = new Map(); for (const k of g) { if (!pts(k).length) continue; const n = geo.get(k); if (!sets.has(n)) sets.set(n, []); sets.get(n).push(k); }
        if (sets.size < 2) break; const [A, B] = [...sets.values()].map(l => l.flatMap(pts)); let best = null, bd = Infinity;
        for (const a of A) for (const b of B) { const x = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]); if (x < bd) { bd = x; best = [a, b]; } }
        if (!bd) break; d.wires.push({ id: d.nextId++, pts: route(d, ...best) });
      }
    }
    // 途中から枝分かれしていた線を、動いた先の線につなぎ直す
    reattach(before, after, done) {
      const d = this.doc, B = new Map(before.map(w => [w.id, w]));
      for (const w of after) {
        const o = B.get(w.id); if (!o || JSON.stringify(o.pts) === JSON.stringify(w.pts)) continue;
        for (const t of after) {
          const to = B.get(t.id); if (t === w || !to) continue;
          for (const end of [0, 1]) { const op = end ? to.pts[to.pts.length - 1] : to.pts[0], p = end ? t.pts[t.pts.length - 1] : t.pts[0]; if (eq(op, p) && K.onWire(op, o) && !eq(op, o.pts[0]) && !eq(op, o.pts[o.pts.length - 1]) && !K.onWire(p, w)) t.pts = stretch(d, t.pts, !!end, nearestOn(w, p), new Set([t.id])); }
        }
        if (done.has(w.id)) continue;
        for (const c of d.comps) for (const p of K.pins(c)) if (K.onWire(p, o) && !eq(p, o.pts[0]) && !eq(p, o.pts[o.pts.length - 1]) && !after.some(x => K.onWire(p, x))) after.push({ id: d.nextId++, pts: route(d, p, nearestOn(w, p)) });
      }
    }
    moveSegment(orig, h, dl) {
      const O = clone(orig), d = this.doc, w = O.wires.find(w => w.id === h.w.id), before = clone(O.wires);
      let pts = w.pts, i = h.i; const v = pts[i - 1][1] === pts[i][1] ? [0, dl[1]] : [dl[0], 0];
      if (i === pts.length - 1) pts = [...pts, pts[i].slice()]; if (i === 1) { pts = [pts[0].slice(), ...pts]; i++; }
      pts[i - 1] = [pts[i - 1][0] + v[0], pts[i - 1][1] + v[1]]; pts[i] = [pts[i][0] + v[0], pts[i][1] + v[1]];
      w.pts = simplify(pts); d.comps = O.comps; d.wires = O.wires; this.reattach(before, d.wires, new Set()); this.repair(orig);
    }
    turn(flip) {
      if (this.placing()) { if (flip) this.flip = !this.flip; else this.rot = ((this.rot || 0) + 1) & 3; this.updateGhost(); this.overlay(); return; }
      const cs = this.doc.comps.filter(c => this.sel.has("c" + c.id)); if (!cs.length) return;
      const cx = cs.length === 1 ? cs[0].x : Math.round(cs.reduce((s, c) => s + c.x, 0) / cs.length), cy = cs.length === 1 ? cs[0].y : Math.round(cs.reduce((s, c) => s + c.y, 0) / cs.length);
      const map = flip ? p => [2 * cx - p[0], p[1]] : p => [cx - (p[1] - cy), cy + (p[0] - cx)];
      this.transform({ comps: this.doc.comps, wires: this.doc.wires }, map, c => { [c.x, c.y] = map([c.x, c.y]); if (flip) { c.flip = !c.flip; if (c.rot & 1) c.rot = (c.rot + 2) & 3; } else c.rot = (c.rot + 1) & 3; });
      this.commit();
    }
    nudge(dx, dy) { if (!this.sel.size) return; this.transform({ comps: this.doc.comps, wires: this.doc.wires }, p => [p[0] + dx, p[1] + dy], c => { c.x += dx; c.y += dy; }); this.commit("nudge"); }
    remove() { if (!this.sel.size) return; this.doc.comps = this.doc.comps.filter(c => !this.sel.has("c" + c.id)); this.doc.wires = this.doc.wires.filter(w => !this.sel.has("w" + w.id)); this.sel.clear(); this.commit(); this.hooks.select(); }
    copy() { if (!this.sel.size) return; this.clip = clone({ comps: this.doc.comps.filter(c => this.sel.has("c" + c.id)), wires: this.doc.wires.filter(w => this.sel.has("w" + w.id) || [w.pts[0], w.pts[w.pts.length - 1]].every(p => this.conn.pinList.some(q => this.sel.has("c" + q.c.id) && eq(q.p, p)))) }); this.pasteN = 0; }
    paste() {
      if (!this.clip) return; const n = ++this.pasteN * 2, C = clone(this.clip); this.sel.clear();
      for (const c of C.comps) { c.id = this.id(); c.x += n; c.y += n; if (c.name) c.name = this.freshName(c.type); this.doc.comps.push(c); this.sel.add("c" + c.id); }
      for (const w of C.wires) { w.id = this.id(); w.pts = w.pts.map(p => [p[0] + n, p[1] + n]); this.doc.wires.push(w); this.sel.add("w" + w.id); }
      this.commit(); this.hooks.select();
    }
    all() { this.sel = new Set([...this.doc.comps.map(c => "c" + c.id), ...this.doc.wires.map(w => "w" + w.id)]); this.render(); this.hooks.select(); }
    escape() { if (this.wire) { this.wire = null; this.snap = null; this.overlay(); this.hooks.status(); } else if (this.tool !== "select") this.setTool("select"); else if (this.sel.size) { this.sel.clear(); this.render(); this.hooks.select(); } }
  }
  root.Editor = Editor; root.EditorGeom = { simplify, route, stretch };
})(self);
