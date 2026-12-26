/* 画面のとりまとめ */
"use strict";
{
const { DEFS, parseNum, fmt } = Ckt, $ = id => document.getElementById(id), esc = Draw.esc, STORE = "ckt-sim-v1";
const S = { eng: "mini", showV: true, showI: true, box: false, cursors: [null, null], zoom: null, runs: [], op: null, tab: "tran", fft: false };
let ed, token = 0, spec = null, geo = null, playing = 0;

/* ---------- 計算エンジン ---------- */
const mini = new Sim.Engine("js/engine.js");
const NG_SIZE = 8253273;
const ng = new Sim.Engine("vendor/ngspice-worker.js", got => { if (S.waitNg) say(`ngspice を読みこんでいます… ${Math.min(99, Math.round(got / NG_SIZE * 100))}%（はじめの1回だけです）`); });

/* ---------- 保存 ---------- */
const save = () => { try { localStorage.setItem(STORE, JSON.stringify({ doc: ed.doc, ui: { eng: S.eng, showV: S.showV, showI: S.showI, box: S.box, dockH: S.dockH } })); } catch {} };
function clean(d) {                                                  // 読みこんだファイルを、使える形だけに整える
  const b = Examples.blank(), int = v => Math.round(Number(v)) || 0, str = v => String(v ?? "").slice(0, 200);
  if (!d || !Array.isArray(d.comps) || !Array.isArray(d.wires)) throw new Error("このアプリの回路ファイルではないようです。");
  let max = 0; const ids = new Set(), id = v => { v = int(v); if (v < 1 || ids.has(v)) throw new Error("ファイルの番号がこわれています。"); ids.add(v); max = Math.max(max, v); return v; };
  b.title = str(d.title) || b.title; b.note = str(d.note);
  b.comps = d.comps.filter(c => Object.hasOwn(DEFS, c.type)).map(c => ({ id: id(c.id), type: c.type, x: int(c.x), y: int(c.y), rot: int(c.rot) & 3, flip: !!c.flip, name: str(c.name), p: Object.fromEntries(DEFS[c.type].params.map(p => [p.k, c.p && c.p[p.k] != null ? str(c.p[p.k]) : p.def])) }));
  b.wires = d.wires.map(w => ({ id: id(w.id), pts: w.pts.map(p => [int(p[0]), int(p[1])]) })).filter(w => w.pts.length > 1);
  b.probes = (d.probes || []).filter(p => ["v", "i", "vd", "p"].includes(p.kind)).map(p => { const c = b.comps.find(c => c.id === int(p.c)); return c && { kind: p.kind, c: c.id, pin: Math.min(DEFS[c.type].pins.length - 1, Math.max(0, int(p.pin))), color: int(p.color) & 7 }; }).filter(Boolean);
  const a = d.an || {}; if (["tran", "ac", "dc", "op"].includes(a.type)) b.an.type = a.type; for (const k of ["tstop", "f1", "f2", "start", "stop"]) if (a[k] != null) b.an[k] = str(a[k]); b.an.uic = !!a.uic; b.an.src = a.src ? int(a.src) : null;
  const w = d.sweep || {}; b.sweep = { on: !!w.on, c: w.c ? int(w.c) : null, k: str(w.k), values: str(w.values) };
  b.nextId = max + 1; return b;
}

/* ---------- 計算 ---------- */
let timer = 0;
function changed() { save(); clearTimeout(timer); timer = setTimeout(run, 40); $("title").value = ed.doc.title; undoState(); }
function variants(doc) {
  const w = doc.sweep, c = doc.comps.find(c => c.id === w.c);
  if (!w.on || !c || doc.an.type === "op") return [{ doc, run: "" }];
  const p = DEFS[c.type].params.find(p => p.k === w.k), vals = w.values.split(/[,、\s]+/).filter(Boolean).slice(0, 8), bad = vals.find(v => !isFinite(parseNum(v)));
  if (bad) throw new Ckt.CircuitError(`値をふるところの「${bad}」が読めませんでした。1k, 2.2k, 10k のように、カンマで区切ってみてください。`);
  if (!vals.length || !p) return [{ doc, run: "" }];
  return vals.map(v => ({ run: `${c.name}=${fmt(parseNum(v), p.unit)}`, doc: Object.assign({}, doc, { comps: doc.comps.map(q => q === c ? Object.assign({}, q, { p: Object.assign({}, q.p, { [w.k]: v }) }) : q) }) }));
}
async function run() {
  const my = ++token, doc = JSON.parse(JSON.stringify(ed.doc)), conn = Ckt.connect(doc);
  const stop = Sim.check(doc, conn);
  if (stop) { S.runs = []; S.load = null; S.op = null; S.opNg = null; say(stop); bias(); drawAll(); return; }
  if (mini.jobs.size && S.busySince && Date.now() - S.busySince > 400) mini.failAll("中止");
  S.busySince = Date.now();
  try {
    const op = await Sim.runMini(mini, doc, conn, { type: "op" }).catch(e => { if (doc.an.type === "op") throw e; return null; }); if (my !== token) return;
    S.op = op; S.opNg = null; bias();
    if (S.tab === "inside") { S.inside = await Sim.runMini(mini, doc, conn, { type: "op" }, true); if (my !== token) return; }
    const load = S.tab === "load", an = Sim.analysisOf(doc), vs = load ? [{ doc, run: "" }] : variants(doc), runs = [], useNg = S.eng !== "mini" && !load;
    if (useNg && !ng.w) { S.waitNg = true; say("ngspice を読みこんでいます…（はじめの1回だけです）"); try { await ng.start(); } catch (e) { S.eng = "mini"; marks(); throw new Error("ngspice を読みこめませんでした。自作エンジンにもどしました。（" + e.message + "）"); } finally { S.waitNg = false; } if (my !== token) return; }
    if (an.type === "op") { if (useNg) S.opNg = await Sim.runNg(ng, doc, conn, an); }
    else for (const v of vs) {
      if (S.eng !== "ng" || load) runs.push({ res: await Sim.runMini(mini, v.doc, conn, an), run: v.run }); if (my !== token) return;
      if (useNg) runs.push({ res: await Sim.runNg(ng, v.doc, conn, an), run: v.run }); if (my !== token) return;
    }
    if (my !== token) return;
    if (load) { const r = await loadLine(doc, conn, op, runs[0].res); if (my !== token) return; S.load = r; if (S.loadNew) { S.loadNew = false; settings(); } }
    const key = JSON.stringify([an.type, runs[0] && runs[0].res.x[0], runs[0] && runs[0].res.x.at(-1), an.src]); if (key !== S.key) { S.zoom = null; S.cursors = [an.type === "tran" && !load && op && [...new Set(conn.net.values())].every(n => Math.abs(op.net(n)[0]) < 1e-3) ? an.tstop * .32 : null, null]; S.key = key; }
    S.an = an; S.runs = runs; say(load && S.load.error || null); drawAll(); bias();
  } catch (e) { if (my !== token || e.message === "中止") return; S.runs = []; S.load = null; S.opNg = null; say(e.message); drawAll(); bias(); }
  finally { if (my === token) S.busySince = 0; }
}

/* ---------- 負荷線 ---------- */
function loadPart(doc = ed.doc) { const l = doc.comps.filter(LoadLine.can); return l.find(c => c.id === S.loadC) || l[0]; }
async function loadLine(doc, conn, op, tr) {
  const c = loadPart(doc), n = (c, i) => conn.net.get(`${c.id}:${i}`); if (!c) return { error: "トランジスタかMOSFETを置くと、ここに負荷線が出ます。「お手本を開く」のエミッタ接地アンプでも試せます。" };
  if (!op) return { error: "動作点が見つからなかったので、負荷線が引けませんでした。" };
  const call = async (prims, an) => { const r = await mini.call({ prims, an }); if (r.error) throw new Error(r.error); return r.result; };
  // まだ選ばれていないときは、線が引ける部品をさがす（ダイオードのようにつないだものは後まわし）
  const l = c.id === S.loadC ? [c] : doc.comps.filter(LoadLine.can).sort((a, b) => (n(a, 0) === n(a, 1)) - (n(b, 0) === n(b, 1))); let err = null;
  for (const q of l) try { const L = await LoadLine.compute(call, doc, conn, q.id, op, tr); if (S.loadC !== q.id) { S.loadC = q.id; S.tuneC = null; S.loadNew = true; } return L; } catch (e) { if (e.message === "中止") throw e; err ||= e; }
  return { error: err.message };
}
function drawLoad() {
  const w = $("loadWrap").clientWidth, h = $("loadWrap").clientHeight, L = S.load, no = !L || L.error || !w || h < 60; $("loadTip").hidden = true; if (no) { $("load").innerHTML = ""; return; }
  $("load").setAttribute("viewBox", `0 0 ${w} ${h}`); $("load").innerHTML = LoadLine.render(L, w, h, Object.assign({ cur: "var(--accent)" }, Plot.SCREEN), S.cursors[0]);
}
function drawLoadSide() {
  const L = S.load; $("side").innerHTML = !L || L.error ? "" : LoadLine.explain(L).map(s => `<p class="words">${esc(s)}</p>`).join("") + `<dl class="read">${LoadLine.rows(L).map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join("")}</dl>${L.traj ? `<p class="words" style="color:var(--soft)">右の波形をクリックすると、その瞬間の点が出て、回路図の値も変わります。</p>` : ""}`;
}
// 負荷線を見ながら動かす部品。はじめは、ベースとGNDのあいだの抵抗を選ぶ
const tunable = () => ed.doc.comps.filter(c => mainOf(c) && (parseNum(c.p[mainOf(c)]) > 0 || c.type === "POT"));
function tunePart() {
  const l = tunable(), was = l.find(c => c.id === S.tuneC); if (was) return was; const q = loadPart(), n = (c, i) => ed.conn.net.get(`${c.id}:${i}`), rs = l.filter(c => c.type === "R" || c.type === "POT"); if (!q) return rs[0] || l[0];
  const b = n(q, 1), on = rs.filter(c => n(c, 0) === b || n(c, 1) === b); return on.find(c => n(c, 0) === "0" || n(c, 1) === "0") || on[0] || rs[0] || l.find(c => c.type === "V" && n(c, 0) === b) || l[0];
}
{
  const el = $("load"); let down = false;
  const time = e => { const T = S.load && !S.load.error && S.load.time, x = e.clientX - el.getBoundingClientRect().left; return T && x >= T.x2 - 6 ? T.t0 + Math.max(0, Math.min(1, (x - T.x2) / T.w2)) * (T.t1 - T.t0) : null; }, set = t => { S.cursors[0] = t; drawLoad(); bias(); };
  el.addEventListener("pointerdown", e => { if (e.button) return; const t = time(e); stopPlay(); if (t == null) { if (S.cursors[0] != null) set(null); return; } down = true; el.setPointerCapture(e.pointerId); set(t); });
  el.addEventListener("pointermove", e => {
    if (down) { const t = time(e); if (t != null) set(t); return; } const L = S.load, g = L && L.geo, tip = $("loadTip"), r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; if (!g || e.pointerType !== "mouse" || y < g.top || y > g.bot) { tip.hidden = true; return; }
    const t = time(e), s = t != null ? [`時間 ${fmt(t, "s", 4)}`, `${L.nm.v} ${fmt(Plot.at(L.traj.t, L.traj.v, t), "V", 3)}`, `${L.nm.i} ${fmt(Plot.at(L.traj.t, L.traj.i, t), "A", 3)}`] : x >= g.left && x <= g.left + g.pw ? (v => [`${L.nm.v} ${fmt(v, "V", 3)}`, `負荷線の${L.nm.i} ${v <= L.voc ? fmt(Plot.at(L.line.x, L.line.y, v), "A", 3) : "–"}`, `いまの曲線の${L.nm.i} ${fmt(Plot.at(L.now.x, L.now.y, v), "A", 3)}`])(g.invX(x)) : null;
    tip.hidden = !s; if (!s) return; tip.innerHTML = s.map(v => `<div>${esc(v)}</div>`).join(""); tip.style.left = (x + 18 + tip.offsetWidth > r.width ? x - 18 - tip.offsetWidth : x + 18) + "px"; tip.style.top = Math.max(0, Math.min(r.height - tip.offsetHeight, y - tip.offsetHeight / 2)) + "px";
  });
  el.addEventListener("pointerup", () => { down = false; }); el.addEventListener("pointercancel", () => { down = false; }); el.addEventListener("pointerleave", () => { $("loadTip").hidden = true; });
}

/* ---------- 図への重ね表示 ---------- */
// 計算が追いつくまでの間も表示が乱れないように、節点の名前ではなく「どの端子か」で値を引く
function reader(r, g) {
  let conn = null, map; const same = c => { const a = r.comps.get(c.id); return a && a.type === c.type; };
  const net = n => { if (n === "0") return 0; if (conn !== ed.conn) { conn = ed.conn; map = new Map(); for (const q of conn.pinList) { const k = conn.net.get(`${q.c.id}:${q.i}`); if (!map.has(k) && same(q.c)) map.set(k, q); } } const q = map.get(n); return q ? g(r.pinV(q.c.id, q.i)) : 0; };
  return { run: S.runs[0] && S.runs[0].res.kind === "tran" ? S.runs[0].res : null, v: net, i: (c, p) => { const q = ed.doc.comps.find(q => q.id === c); return q && same(q) && DEFS[q.type].prefix ? g(r.pinI(c, p)) : 0; } };
}
function atNow() {
  const w = ed.doc.sweep, wc = w.on && ed.doc.comps.find(c => c.id === w.c), same = q => { const c = q.res.comps.get(w.c); return c && Math.abs(parseNum(c.p[w.k]) - parseNum(wc.p[w.k])) <= 1e-9 * Math.abs(parseNum(wc.p[w.k])); };   // 値をふっているときは、図と同じ値の回を使う
  const t = S.cursors[0], hit = wc && S.runs.find(same), R = hit || S.runs[0], r = R && R.res, extra = R && wc && !hit ? `（${R.run} のとき）` : "";
  if (r && (r.kind === "tran" || r.kind === "dc") && t != null && (S.tab === "tran" || S.tab === "dc" || S.tab === "load")) {
    let i = 0, j = r.n - 1; while (j - i > 1) { const m = i + j >> 1; r.x[m] <= t ? i = m : j = m; } const f = r.x[j] > r.x[i] ? Math.min(1, Math.max(0, (t - r.x[i]) / (r.x[j] - r.x[i]))) : 0, g = a => a[i] + (a[j] - a[i]) * f;
    return { ...reader(r, g), src: r.kind === "tran" ? `カーソルAの時刻 ${fmt(t, "s")}${extra}` : `${S.an.srcName} = ${fmt(t, S.an.unit)} のとき${extra}` };
  }
  const o = S.op; return o && { ...reader(o, a => a[0]), op: true, src: "動作点（信号がないとき）" };
}
function bias() {
  const at = atNow();
  ed.opts = { at, showV: S.showV, showI: S.showI, box: S.box, probes: ed.doc.probes.map(p => Object.assign({}, p, { color: `var(--s${p.color || 0})` })) };
  $("biasSrc").textContent = at && (S.showV || S.showI) ? at.src : ""; ed.render(); readout();
}

/* ---------- 波形 ---------- */
function pname(p) {
  const c = ed.doc.comps.find(c => c.id === p.c); if (!c) return "?"; const d = DEFS[c.type];
  if (p.kind === "vd") return `V(${c.name}の両端)`; if (p.kind === "p") return `P(${c.name})`;
  if (p.kind === "i") return /NPN|PNP|MOS/.test(c.type) ? `I${d.pinNames[p.pin].toLowerCase()}(${c.name})` : `I(${c.name})`;
  const l = ed.conn.labels.get(ed.conn.net.get(`${c.id}:${p.pin}`)); if (l) return `V(${l})`;
  const o = d.pins.length === 2 && ed.conn.net.get(`${c.id}:${1 - p.pin}`) === "0"; return o ? `V(${c.name})` : `V(${c.name}:${d.pinNames[p.pin] || ""})`;
}
function build() {
  spec = null; if (!S.runs.length || !ed.doc.probes.length) return;
  const type = S.runs[0].res.kind, panels = new Map(), panel = (id, unit, title, min) => { if (!panels.has(id)) panels.set(id, { unit, title, min, traces: [] }); return panels.get(id).traces; };
  const labels = [...new Set(S.runs.map(r => r.run))], both = S.eng === "both";
  const fft = S.fft && type === "tran";
  // デジタルの信号が3本以上あるときは、重ねずに1本ずつ段を分ける（タイミング図）
  const dig = new Set(ed.conn.pinList.filter(q => DEFS[q.c.type].self).map(q => ed.conn.net.get(`${q.c.id}:${q.i}`))), isDig = p => p.kind === "v" && dig.has(ed.conn.net.get(`${p.c}:${p.pin}`)), split = type === "tran" && ed.doc.probes.filter(isDig).length > 2;
  ed.doc.probes.forEach((p, k) => {
    const unit = p.kind === "i" ? "A" : p.kind === "p" ? "W" : "V", name = pname(p); if (type === "ac" && p.kind === "p") return;
    for (const r of S.runs) {
      if (!r.res.comps.has(p.c)) continue;
      const isNg = r.res.engine === "ng", li = labels.indexOf(r.run), base = { color: p.color || 0, k, name, run: r.run + (both ? (r.run ? " " : "") + (isNg ? "ngspice" : "自作") : ""), tag: (both && !isNg) || (r.run && k) ? "" : r.run || (S.runs.length <= 2 && ed.doc.probes.length > 1 ? name : ""), alpha: labels.length > 1 ? .35 + .65 * li / (labels.length - 1) : 0, res: r.res };
      if (both) { if (isNg) Object.assign(base, { width: 5, alpha: .35 }); else Object.assign(base, { width: 1.8, alpha: 0 }); }
      const y = r.res.probe(p), x = r.res.x;
      if (type === "ac") {
        const n = x.length, db = new Float64Array(n), ph = new Float64Array(n); let off = 0;
        for (let i = 0; i < n; i++) { db[i] = 20 * Math.log10(Math.max(1e-15, Math.hypot(y.re[i], y.im[i]))); let a = Math.atan2(y.im[i], y.re[i]) * 180 / Math.PI + off; if (i) { while (a - ph[i - 1] > 180) { a -= 360; off -= 360; } while (a - ph[i - 1] < -180) { a += 360; off += 360; } } ph[i] = a; }
        panel("m" + unit, "dB", unit === "A" ? "電流の大きさ（1Aを0dB）" : "大きさ（1Vを0dB）").push(Object.assign({}, base, { x, y: db })); panel("ph", "°", "位相").push(Object.assign({}, base, { x, y: ph }));
      } else if (fft) {
        const src = ed.doc.comps.filter(c => (c.type === "V" || c.type === "I") && /sin|square|tri/.test(c.p.kind)).map(c => parseNum(c.p.freq)), f0 = src.length ? Math.min(...src) : 0, F = Plot.fft(x, y, f0);
        panel("f" + unit, "dB", "周波数ごとの大きさ").push(Object.assign({}, base, { thd: F.thd, x: F.x, y: F.mag.map(v => 20 * Math.log10(Math.max(1e-9, v))) }));
      } else if (split && isDig(p)) panel("d" + k, "V", name, 1e-6).push(Object.assign({}, base, { x, y, tag: r.run ? base.tag : "" }));
      else panel(unit, unit, "", unit === "V" ? 1e-6 : 1e-9).push(Object.assign({}, base, { x, y }));
    }
  });
  const all = [...panels.values()]; if (!all.length || !all[0].traces.length) return; const x = all[0].traces[0].x;
  const full = { log: type === "ac" || fft, unit: type === "tran" && !fft ? "s" : type === "dc" ? S.an.unit : "Hz", name: type === "tran" && !fft ? "時間" : type === "dc" ? S.an.srcName : "周波数", min: Math.min(x[0], x[x.length - 1]), max: Math.max(x[0], x[x.length - 1]) };
  if (type === "dc" && x[0] > x[x.length - 1]) all.forEach(p => p.traces.forEach(t => { t.x = t.x.slice().reverse(); t.y = t.y.slice().reverse(); }));
  S.full = full; spec = { x: Object.assign({}, full, S.zoom ? { min: S.zoom[0], max: S.zoom[1] } : {}), panels: all, cursors: fft ? [] : S.cursors };
}
function drawPlot() {
  if (S.tab === "load") return drawLoad();
  const w = $("plotWrap").clientWidth, h = $("plotWrap").clientHeight; if (!spec || !w || h < 40) { $("plot").innerHTML = ""; geo = null; return; }
  spec.cursors = S.fft && S.tab === "tran" ? [] : S.cursors; geo = Plot.render(spec, w, h); $("plot").setAttribute("viewBox", `0 0 ${w} ${h}`); $("plot").innerHTML = geo.svg;
}
const uv = (v, u) => u === "dB" ? v.toFixed(2) + " dB" : u === "°" ? v.toFixed(1) + "°" : fmt(v, u, 4);
function measureRows() {
  if (!spec) return null; const kind = S.runs[0].res.kind, [a, b] = spec.cursors, fft = S.fft && kind === "tran", h = ["波形"], x0 = spec.x.min, x1 = spec.x.max;
  if (a != null) h.push("A"); if (b != null) h.push("B", "B−A");
  if (kind === "tran" && !fft) h.push("最大", "最小", "振れ幅", "平均", "実効値", "周波数"); else if (kind === "dc") h.push("最小", "最大"); else if (fft) h.push("いちばん大きい成分", "ひずみ率"); else h.push("いちばん大きいところ", "−3dBの周波数");
  if (S.eng === "both") h.push("2つの差");
  const rows = [h];
  for (const p of spec.panels) for (const t of p.traces) {
    if (p.unit === "°" && a == null) continue; const r = [{ t }], u = p.unit; r[0].name = t.name + (p.unit === "°" ? " 位相" : "") + (t.run ? " " + t.run : "");
    if (a != null) r.push(uv(Plot.at(t.x, t.y, a), u)); if (b != null) r.push(uv(Plot.at(t.x, t.y, b), u), a != null ? uv(Plot.at(t.x, t.y, b) - Plot.at(t.x, t.y, a), u) : "–");
    if (kind === "tran" && !fft) { const m = Plot.measure(t.x, t.y, x0, x1); r.push(...[m.max, m.min, m.pp, m.avg, m.rms].map(v => fmt(v, u)), isFinite(m.freq) ? fmt(m.freq, "Hz") : "–"); }
    else if (kind === "dc") r.push(fmt(Math.min(...t.y), u), fmt(Math.max(...t.y), u));
    else if (u === "°") r.push("", "");
    else { let k = 0; t.y.forEach((v, i) => { if (v > t.y[k]) k = i; }); r.push(`${uv(t.y[k], u)}（${fmt(t.x[k], "Hz", 3)}）`);
      if (fft) { const d = t.thd; r.push(isFinite(d) ? d.toFixed(2) + " %" : "–"); }
      else { const lim = t.y[k] - 3.0103, cr = []; for (let i = 1; i < t.y.length; i++) if ((t.y[i - 1] - lim) * (t.y[i] - lim) < 0) cr.push(t.x[i - 1] * Math.pow(t.x[i] / t.x[i - 1], (lim - t.y[i - 1]) / (t.y[i] - t.y[i - 1]))); r.push(cr.slice(0, 2).map(f => fmt(f, "Hz", 3)).join(" / ") || "–"); } }
    if (S.eng === "both") {
      if (t.res.engine === "ng") r.push(""); else { const o = p.traces.find(q => q.k === t.k && q.res.engine === "ng" && q.run.replace("ngspice", "") === t.run.replace("自作", "")); let s = 0, N = 600; if (o) for (let i = 0; i < N; i++) { const f = i / (N - 1), x = spec.x.log ? S.full.min * Math.pow(S.full.max / S.full.min, f) : S.full.min + (S.full.max - S.full.min) * f; s += (Plot.at(t.x, t.y, x) - Plot.at(o.x, o.y, x)) ** 2; } r.push(o ? "平均 " + uv(Math.sqrt(s / N), u) : "–"); }
    }
    rows.push(r);
  }
  return rows;
}
function drawSide() {
  if (S.tab === "load") return drawLoadSide();
  const el = $("side"), rows = measureRows();
  if (!rows) { el.innerHTML = ed.doc.probes.length || !S.runs.length ? "" : `<p>「測る」を選んで、線や部品をクリックしてみてください。線なら電圧、部品なら電流の波形が出ます。</p>`; return; }
  const [a, b] = spec.cursors, u = spec.x.unit;
  let head = a == null ? "図をクリックするとカーソルAが出ます。Shift＋クリックでB。" : `A ${fmt(a, u, 5)}` + (b != null ? `　B ${fmt(b, u, 5)}　間隔 ${fmt(b - a, u, 4)}${u === "s" && b !== a ? `（${fmt(1 / Math.abs(b - a), "Hz")}）` : ""}` : "");
  if (S.fft && S.tab === "tran") head = "正弦波の電源があるときは、そのちょうど整数周期ぶんを分析します。";
  el.innerHTML = `<p style="margin:2px 0 4px;font-size:13.5px;color:var(--soft)">${esc(head)}</p><table><tr>${rows[0].map(c => `<th>${esc(c)}</th>`).join("")}<th></th></tr>${rows.slice(1).map(r => `<tr><td><span class="sw" style="border-color:var(--s${r[0].t.color});${r[0].t.res.engine === "ng" && S.eng === "both" ? "opacity:.4;" : ""}"></span>${esc(r[0].name)}</td>${r.slice(1).map(c => `<td>${esc(c)}</td>`).join("")}<td><button class="x" data-del="${r[0].t.k}" aria-label="${esc(r[0].name)}を消す">×</button></td></tr>`).join("")}</table>`;
}
function opRows(cur) {                                               // cur: カーソルの時刻などの値。なければ動作点
  const o = S.op, n = cur ? null : S.opNg, d = ed.doc; if (!o) return null; const names = new Map();
  for (const q of ed.conn.pinList) { const k = ed.conn.net.get(`${q.c.id}:${q.i}`); if (!names.has(k)) names.set(k, []); if (DEFS[q.c.type].prefix) names.get(k).push(q.c.name + (DEFS[q.c.type].pinNames[q.i] ? ":" + DEFS[q.c.type].pinNames[q.i] : "")); }
  const at = cur || reader(o, a => a[0]), pv = (c, i) => at.v(ed.conn.net.get(`${c.id}:${i}`));
  const nets = [["場所", "電圧", ...(n ? ["ngspice"] : [])]], parts = [["部品", "電圧", "電流", "電力", "状態", ...(n ? ["電流 (ngspice)"] : [])]], f = Draw.f3;
  for (const [k, l] of names) if (k !== "0") nets.push([(ed.conn.labels.get(k) ? ed.conn.labels.get(k) + "　" : "") + l.slice(0, 4).join(" ") + (l.length > 4 ? " …" : ""), fmt(Math.abs(at.v(k)) < 1e-7 ? 0 : at.v(k), "V"), ...(n ? [fmt(n.net(k)[0], "V")] : [])]);
  for (const c of d.comps) {
    if (!DEFS[c.type].prefix || !o.comps.has(c.id)) continue; const tr = /NPN|PNP|MOS/.test(c.type), v = tr ? pv(c, 0) - pv(c, 2) : DEFS[c.type].out != null ? pv(c, DEFS[c.type].out) : pv(c, 0) - pv(c, 1), ip = DEFS[c.type].out || 0;
    parts.push([c.name, (tr ? (/MOS/.test(c.type) ? "Vds " : "Vce ") : "") + f(v, "V"), f(at.i(c.id, ip), "A"), DEFS[c.type].own ? "–" : f(DEFS[c.type].pins.reduce((s, _, k) => s + pv(c, k) * at.i(c.id, k), 0), "W"), Draw.region(c, at, ed.conn) + (tr && !/MOS/.test(c.type) && Math.abs(at.i(c.id, 1)) > 1e-9 ? `　hFE ${Math.abs(at.i(c.id, 0) / at.i(c.id, 1)).toFixed(0)}` : ""), ...(n ? [f(n.pinI(c.id, ip)[0], "A")] : [])]);
  }
  return { nets, parts };
}
const tbl = r => `<table><tr>${r[0].map(c => `<th>${esc(c)}</th>`).join("")}</tr>${r.slice(1).map(l => `<tr>${l.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;
function insideHtml() {
  const r = S.inside && S.inside.inside; if (!r) return ""; const n = r.labels.length;
  const nm = l => l.kind === "v" ? "V" + l.name.replace(/^n/, "").replace(/^c(\d+)#.*/, (m, i) => { const c = ed.doc.comps.find(c => c.id === +i); return "(" + (c ? c.name : "") + "の内部)"; }) : "I(" + (() => { const m = l.name.match(/^c(\d+)/), c = m && ed.doc.comps.find(c => c.id === +m[1]); return c ? c.name : l.name; })() + ")";
  const g = v => v === 0 ? "·" : Math.abs(v) < 1e-9 ? "≈0" : String(+v.toPrecision(3)), L = r.labels.map(nm);
  let h = `<div class="cols"><div style="flex:1 1 460px"><h3>回路が、連立方程式になったところ</h3><p>V は節点の電圧、I は電源などに流れる電流です。はじめの行たちは「節点に出入りする電流の合計は0」、残りの行は「電源の両端は決まった電圧」という式です。${n > 14 ? "（大きいので、はじめの14行だけ表示しています）" : ""}</p><div class="scroll"><table class="mat"><tr>${L.slice(0, 14).map(l => `<th>${esc(l)}</th>`).join("")}<th></th><th>答え</th><th></th><th>右辺</th></tr>`;
  for (let i = 0; i < Math.min(14, n); i++) h += `<tr>${L.slice(0, 14).map((_, j) => `<td${j ? "" : ' class="eq"'}>${g(r.A[i * n + j])}</td>`).join("")}<td class="eq">×</td><td>${esc(L[i])} = <b>${esc(fmt(r.sol[i], r.labels[i].kind === "v" ? "V" : "A"))}</b></td><td>=</td><td>${g(r.b[i])}</td></tr>`;
  h += `</table></div></div><div style="flex:1 1 320px"><h3>答えにたどりつくまで（ニュートン法）</h3>`;
  if (!r.nonlinear) h += `<p>この回路は、抵抗や電源のような「まっすぐな」部品だけなので、1回解くだけで答えが出ました。ダイオードやトランジスタを入れると、ここに途中経過が並びます。</p>`;
  else { h += `<p>ダイオードなどの曲がった特性を直線に置きかえて解き、ずれが小さくなるまでくり返します。棒は、1回ごとの動きの大きさです。</p><table><tr><th>回</th><th>動いた大きさ</th><th style="width:180px"></th></tr>`; r.iters.slice(0, 24).forEach((t, i) => { const e = Math.max(0, (Math.log10(Math.max(t.delta, 1e-9)) + 9) / 11 * 100); h += `<tr><td>${i + 1}</td><td>${esc(fmt(t.delta, "", 3))}</td><td><div style="height:8px;background:var(--accent);width:${Math.min(100, e).toFixed(0)}%"></div></td></tr>`; }); h += "</table>"; if (r.method !== "direct") h += `<p>まっすぐ解くのが難しかったので、やさしい条件から少しずつ近づける方法に切りかえています。</p>`; }
  return h + `</div></div>`;
}
function drawAll() {
  const page = S.tab === "op" || S.tab === "inside"; $("page").hidden = !page; $("side").hidden = page; $("plotWrap").hidden = page || S.tab === "load"; $("loadWrap").hidden = S.tab !== "load";
  if (page) {
    if (S.tab === "inside") $("page").innerHTML = insideHtml();
    else { const o = opRows(); $("page").innerHTML = o ? `<div class="cols"><div><h3>それぞれの場所の電圧</h3><div class="scroll">${tbl(o.nets)}</div></div><div><h3>それぞれの部品</h3><div class="scroll">${tbl(o.parts)}</div></div></div>` : ""; }
    return;
  }
  build(); drawPlot(); drawSide();
}
function say(m) { $("msg").hidden = !m; $("msg").textContent = m || ""; }

/* ---------- 解析の設定 ---------- */
const TABS = [["tran", "時間で見る（過渡）"], ["ac", "周波数で見る（AC）"], ["dc", "電圧をふる（DC）"], ["op", "動作点"], ["load", "負荷線"], ["inside", "エンジンのしくみ"]];
function settings() {
  const a = ed.doc.an, w = ed.doc.sweep, f = (k, l, u) => `<label>${l}<input id="an-${k}" data-an="${k}" value="${esc(a[k])}" autocomplete="off">${u}</label>`;
  const srcs = ed.doc.comps.filter(c => c.type === "V" || c.type === "I");
  $("tabs").innerHTML = TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${S.tab === k}">${l}</button>`).join("");
  let h = S.tab === "tran" ? f("tstop", "見る時間", "秒") + `<label title="コンデンサなどが空っぽの状態から計算します"><input type="checkbox" id="an-uic" ${a.uic ? "checked" : ""}>0から始める</label>`
    : S.tab === "ac" ? f("f1", "はじめ", "Hz") + f("f2", "おわり", "Hz")
    : S.tab === "dc" ? `<label>動かす電源<select id="an-src">${srcs.map(c => `<option value="${c.id}" ${c.id === a.src ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>` + f("start", "はじめ", "") + f("stop", "おわり", "") : "";
  if ("tran ac dc".includes(S.tab)) {
    h += `<label><input type="checkbox" id="sw-on" ${w.on ? "checked" : ""}>部品の値をふってくらべる</label>`;
    if (w.on) h += `<label><select id="sw-c" aria-label="値をふる部品">${ed.doc.comps.flatMap(c => DEFS[c.type].params.filter(p => p.type !== "select" && p.type !== "text" && (!p.when || p.when(c.p))).map((p, i) => `<option value="${c.id}:${p.k}" ${c.id === w.c && p.k === w.k ? "selected" : ""}>${esc(c.name)}${i ? " " + esc(p.label) : ""}</option>`)).join("")}</select><input id="sw-v" class="wide" value="${esc(w.values)}" placeholder="1k, 2.2k, 10k" autocomplete="off" aria-label="ふる値"></label>`;
    if (S.tab === "tran") h += `<button type="button" class="chip" id="fft" aria-pressed="${S.fft}">スペクトル</button><button type="button" class="chip" id="play">時間を動かす</button>`;
    h += `<button type="button" class="chip" id="zoomAll" ${S.zoom ? "" : "hidden"}>拡大をもどす</button>`;
  }
  if (S.tab === "load") {
    const l = ed.doc.comps.filter(LoadLine.can), q = loadPart(), t = tunePart(), k = t && mainOf(t), opt = (l, on) => l.map(c => `<option value="${c.id}" ${c === on ? "selected" : ""}>${esc(c.name)}</option>`).join(""); S.tuneC = t && t.id;
    if (l.length) h = `<label>見る部品<select id="ld-c">${opt(l, q)}</select></label>` + f("tstop", "信号を見る時間", "秒") + (t ? `<label>動かす部品<select id="ld-p">${opt(tunable(), t)}</select></label><label><input type="range" id="ld-t" ${t.type === "POT" ? `min="0" max="100" value="${esc(t.p.pos)}"` : `min="-100" max="100" value="0"`} data-base="${parseNum(t.p[k])}" aria-label="${esc(t.name)}の値を動かす"><b id="ld-v">${esc(Ckt.valueText(t))}</b></label>` : "") + `<button type="button" class="chip" id="play">時間を動かす</button>`;
  }
  if (S.tab === "inside") h = `<span>答え合わせ</span><button type="button" class="chip" data-use="ng">ngspice で計算する</button><button type="button" class="chip" data-use="both">2つの答えをくらべる</button>`;   // ふだんは使わないので、ここに置く
  $("settings").innerHTML = h; $("settings").hidden = !h; marks();
}
function marks() {
  document.querySelectorAll("[data-eng]").forEach(b => { b.setAttribute("aria-pressed", b.dataset.eng === S.eng); if (b.dataset.eng === "both") b.hidden = S.eng !== "both"; }); $("engines").hidden = S.eng === "mini" || S.tab === "inside" || S.tab === "load";
  $("showV").setAttribute("aria-pressed", S.showV); $("showI").setAttribute("aria-pressed", S.showI);
  const t = ed.tool; document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", b.dataset.tool === t)); document.querySelectorAll("[data-part]").forEach(b => b.setAttribute("aria-pressed", !!t.place && b.dataset.part === t.place));
}
function undoState() { $("undo").disabled = !ed.undoStack.length; $("redo").disabled = !ed.redoStack.length; }
function setTab(t) { stopPlay(); S.tab = t; S.fft = false; S.key = null; if (t !== "inside") ed.doc.an.type = t === "load" ? "tran" : t; S.zoom = null; S.cursors = [null, null]; ed.last = JSON.stringify(ed.doc); S.runs = []; settings(); drawAll(); changed(); }
function defaultSweep() { const w = ed.doc.sweep; if (ed.doc.comps.some(c => c.id === w.c && DEFS[c.type].params.some(p => p.k === w.k))) return; const id = [...ed.sel].find(s => s[0] === "c"), c = ed.doc.comps.find(c => "c" + c.id === id && mainOf(c)) || ed.doc.comps.find(c => c.type === "R") || ed.doc.comps.find(c => mainOf(c)); if (c) { const k = mainOf(c), v = parseNum(c.p[k]); Object.assign(w, { c: c.id, k, values: [.5, 1, 2].map(m => short(v * m)).join(", ") }); } }
const short = v => fmt(v, "", 3).replace(" ", "").replace("µ", "u");
$("tabs").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) setTab(b.dataset.tab); };
$("engines").onclick = e => { const b = e.target.closest("[data-eng]"); if (b) { S.eng = b.dataset.eng; marks(); save(); run(); } };
$("settings").onsubmit = e => e.preventDefault();
$("settings").addEventListener("input", e => { const k = e.target.dataset.an; if (k) { e.target.setAttribute("aria-invalid", !isFinite(parseNum(e.target.value))); if (isFinite(parseNum(e.target.value))) { ed.doc.an[k] = e.target.value; ed.commit("an" + k); } } if (e.target.id === "ld-t") tuneLoad(e.target); if (e.target.id === "sw-v") { ed.doc.sweep.values = e.target.value; ed.commit("sweep"); } });
$("settings").addEventListener("change", e => {
  const t = e.target; if (t.id === "ld-c" || t.id === "ld-p") { S[t.id === "ld-c" ? "loadC" : "tuneC"] = +t.value; settings(); if (t.id === "ld-c") run(); return; } if (t.id === "ld-t") { settings(); inspector(); return; }
  if (t.id === "an-uic") ed.doc.an.uic = t.checked; else if (t.id === "an-src") ed.doc.an.src = +t.value;
  else if (t.id === "sw-on") { ed.doc.sweep.on = t.checked; if (t.checked) defaultSweep(); }
  else if (t.id === "sw-c") { const [c, k] = t.value.split(":"), q = ed.doc.comps.find(q => q.id === +c), v = parseNum(q.p[k]); Object.assign(ed.doc.sweep, { c: +c, k, values: [.5, 1, 2].map(m => short(v * m)).join(", ") }); } else return;
  ed.commit(); settings();
});
$("settings").addEventListener("click", e => { const id = e.target.id; if (e.target.dataset.use) { S.eng = e.target.dataset.use; save(); setTab(ed.doc.an.type); } if (id === "fft") { S.fft = !S.fft; S.zoom = null; settings(); drawAll(); } if (id === "zoomAll") { S.zoom = null; settings(); drawAll(); } if (id === "play") playing ? stopPlay() : startPlay(); });

/* ---------- 時間を動かす ---------- */
function startPlay() {
  if (!S.runs.length || S.runs[0].res.kind !== "tran") return; if (S.fft) { S.fft = false; settings(); drawAll(); }
  const x0 = spec ? spec.x.min : 0, x1 = spec ? spec.x.max : S.runs[0].res.x.at(-1); let t0 = null, from = S.cursors[0] != null && S.cursors[0] < x1 * .98 ? (S.cursors[0] - x0) / (x1 - x0) : 0, lastT = 0; $("play").textContent = "止める";
  const step = t => { if (!S.runs.length) return stopPlay(); t0 ??= t; if (t - lastT > 45) { lastT = t; const f = (from + (t - t0) / 9000) % 1; S.cursors[0] = x0 + (x1 - x0) * f; drawPlot(); bias(); } playing = requestAnimationFrame(step); };
  playing = requestAnimationFrame(step);
}
function tuneLoad(t) {
  const c = ed.doc.comps.find(c => c.id === S.tuneC); if (!c) return; if (c.type === "POT") c.p.pos = t.value;
  else { const v = +t.dataset.base * Math.pow(10, t.value / 100); c.p[mainOf(c)] = short("R C L".includes(c.type) ? snap(v) : +v.toPrecision(3)); }
  $("ld-v").textContent = Ckt.valueText(c); ed.commit("ldtune" + c.id);
}
function stopPlay() { if (!playing) return; cancelAnimationFrame(playing); playing = 0; if ($("play")) $("play").textContent = "時間を動かす"; drawSide(); }

/* ---------- 波形の操作 ---------- */
{
  const el = $("plot"); let d = null; const X = e => e.clientX - el.getBoundingClientRect().left, lim = v => Math.max(spec.x.min, Math.min(spec.x.max, v));
  el.addEventListener("pointerdown", e => { if (!geo || e.button) return; stopPlay(); el.setPointerCapture(e.pointerId); const x = X(e), near = S.cursors.findIndex(c => c != null && Math.abs(geo.X(c) - x) < 9); d = { x, near: near >= 0 ? near : e.pointerType !== "mouse" ? 0 : -1, shift: e.shiftKey, touch: e.pointerType !== "mouse" }; });
  el.addEventListener("pointermove", e => {
    if (!geo) return; const x = X(e);
    if (d && (d.near >= 0 || d.shift)) { if (Math.abs(x - d.x) > 2 || d.moved) { d.moved = true; S.cursors[d.shift ? 1 : d.near] = lim(geo.inv(x)); drawPlot(); drawSide(); bias(); } return; }
    if (d && Math.abs(x - d.x) > 5) { d.box = true; let r = el.querySelector("#zb"); if (!r) { r = document.createElementNS("http://www.w3.org/2000/svg", "rect"); r.id = "zb"; r.setAttribute("fill", "var(--accent)"); r.setAttribute("fill-opacity", ".15"); r.setAttribute("y", geo.top); r.setAttribute("height", geo.bottom - geo.top); el.append(r); } r.setAttribute("x", Math.min(x, d.x)); r.setAttribute("width", Math.abs(x - d.x)); }
    if (e.pointerType === "mouse") tip(x);
  });
  el.addEventListener("pointerup", e => { if (!d || !geo) return; const x = X(e), g = d; d = null; if (g.box) { const a = lim(geo.inv(Math.min(x, g.x))), b = lim(geo.inv(Math.max(x, g.x))); if (b > a) { S.zoom = [a, b]; settings(); drawAll(); } return; } if (g.moved || (S.fft && S.tab === "tran")) return; S.cursors[g.shift ? 1 : 0] = lim(geo.inv(x)); drawPlot(); drawSide(); bias(); });
  el.addEventListener("pointercancel", () => { d = null; }); el.addEventListener("pointerleave", () => { $("tip").hidden = true; }); el.addEventListener("dblclick", () => { S.zoom = null; settings(); drawAll(); });
  el.addEventListener("wheel", e => { if (!geo) return; e.preventDefault(); const lx = S.full.log ? Math.log : v => v, ix = S.full.log ? Math.exp : v => v, c = lx(geo.inv(X(e))), k = Math.exp(Math.sign(e.deltaY) * .16), a = Math.max(lx(S.full.min), c + (lx(spec.x.min) - c) * k), b = Math.min(lx(S.full.max), c + (lx(spec.x.max) - c) * k), was = !!S.zoom; S.zoom = a <= lx(S.full.min) && b >= lx(S.full.max) ? null : [ix(a), ix(b)]; if (was !== !!S.zoom) settings(); build(); drawPlot(); drawSide(); }, { passive: false });
  function tip(px) { const t = $("tip"); if (px < geo.L || px > geo.L + geo.pw) { t.hidden = true; return; } const x = geo.inv(px); t.textContent = ""; const add = s => { const r = document.createElement("div"); r.textContent = s; t.append(r); }; add(`${spec.x.name} ${fmt(x, spec.x.unit, 4)}`); spec.panels.flatMap(p => p.traces.map(q => [p, q])).slice(0, 9).forEach(([p, q]) => add(`${q.name}${q.run ? " " + q.run : ""}　${uv(Plot.at(q.x, q.y, x), p.unit)}`)); t.hidden = false; const w = t.offsetWidth; t.style.left = (px + 16 + w > geo.L + geo.pw ? px - 16 - w : px + 16) + "px"; t.style.top = "14px"; }
}

/* ---------- 部品の設定 ---------- */
const mainOf = c => { const m = DEFS[c.type].main; const k = typeof m === "function" ? m(c.p) : m; return k && DEFS[c.type].params.find(p => p.k === k && p.type !== "select") ? k : null; };
const E24 = [1, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
const snap = v => { const p = Math.pow(10, Math.floor(Math.log10(v) + 1e-9)), m = v / p; return p * [...E24, 10].reduce((a, b) => Math.abs(Math.log(b / m)) < Math.abs(Math.log(a / m)) ? b : a); };
const stepE = (v, dir) => { if (!(v > 0)) return v + dir; let p = Math.pow(10, Math.floor(Math.log10(v) + 1e-9)), i = E24.findIndex(e => Math.abs(e - v / p) < .01); if (i < 0) return snap(v * (dir > 0 ? 1.06 : .94)); i += dir * 2; if (i < 0) { i += 24; p /= 10; } if (i > 23) { i -= 24; p *= 10; } return p * E24[i]; };
const selected = () => ed.sel.size === 1 && [...ed.sel][0][0] === "c" ? ed.doc.comps.find(c => "c" + c.id === [...ed.sel][0]) : null;
let base = 1;
function inspector() {
  const el = $("inspector"), c = selected(); if (S.tab === "load" && c && LoadLine.can(c) && c !== loadPart()) { S.loadC = c.id; settings(); run(); }
  el.hidden = !ed.sel.size || !!ed.tool.place; if (el.hidden) return;
  const acts = `<div class="row"><button class="chip" data-act="rot" title="スペース">回す</button><button class="chip" data-act="flip" title="X">反転</button><button class="chip" data-act="dup" title="Ctrl+D">複製</button><button class="chip danger" data-act="del" title="Delete">消す</button></div>`;
  if (!c) { const n = [...ed.sel].filter(s => s[0] === "c").length; el.innerHTML = `<h2>${n ? `部品 ${n}個を選択中` : "配線を選択中"}</h2>${n ? acts : `<div class="row"><button class="chip" data-act="probeWire">電圧の波形を見る</button><button class="chip danger" data-act="del">消す</button></div>`}`; return; }
  const d = DEFS[c.type], mk = mainOf(c), mv = mk ? parseNum(c.p[mk]) : 0; base = mv;
  let h = `<h2>${d.prefix ? `<input id="cname" value="${esc(c.name)}" aria-label="部品の名前" autocomplete="off">` : ""}${esc(d.name)}</h2>`;
  for (const p of d.params) {
    if (p.when && !p.when(c.p)) continue; const v = c.p[p.k];
    h += `<label for="p-${p.k}">${esc(p.label)}</label>`;
    if (p.type === "select") h += `<select id="p-${p.k}" data-p="${p.k}">${p.opts.map(([o, l]) => `<option value="${esc(o)}" ${o === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
    else if (p.type === "range") h += `<div class="unit"><input type="range" min="0" max="100" id="p-${p.k}" data-p="${p.k}" value="${esc(v)}"><span>${esc(v)}${p.unit}</span></div>`;
    else h += `<div class="unit"><input id="p-${p.k}" data-p="${p.k}" value="${esc(v)}" autocomplete="off" spellcheck="false">${p.unit ? `<span>${esc(p.unit)}</span>` : ""}</div>`;
    if (p.k === mk && p.type !== "range" && mv > 0) h += `<input type="range" id="tune" min="-100" max="100" value="0" aria-label="${esc(p.label)}をなめらかに変える" title="動かすと、すぐに計算し直します">`;
  }
  h += acts;
  if (d.prefix) { const tr = /NPN|PNP|MOS/.test(c.type), on = (k, pin) => ed.doc.probes.some(p => p.c === c.id && p.kind === k && (pin == null || p.pin === pin)), b = (k, pin, l) => `<button class="chip" data-pr="${k}:${pin ?? 0}" aria-pressed="${on(k, pin)}">${l}</button>`;
    h += `<label>波形を見る</label><div class="row" style="margin-top:4px">${tr ? b("i", 0, /MOS/.test(c.type) ? "Id" : "Ic") + (/MOS/.test(c.type) ? "" : b("i", 1, "Ib")) : d.out != null ? b("i", d.out, "出力電流") : b("i", 0, "電流")}${tr || d.out != null ? "" : b("vd", null, "両端の電圧")}${d.own ? "" : b("p", null, "電力")}</div><dl class="read" id="read"></dl>`; }
  el.innerHTML = h; readout();
}
function readout() {
  const el = $("read"), c = selected(); if (!el || !c) return; const at = ed.opts.at; if (!at) { el.innerHTML = ""; return; }
  const v = i => at.v(ed.conn.net.get(`${c.id}:${i}`)), i = k => at.i(c.id, k), f = Draw.f3, r = [];
  if (c.type === "NPN" || c.type === "PNP") r.push(["Vbe", f(v(1) - v(2), "V")], ["Vce", f(v(0) - v(2), "V")], ["Ib", f(i(1), "A")], ["Ic", f(i(0), "A")], ["Ic ÷ Ib", Math.abs(i(1)) > 1e-10 ? (i(0) / i(1)).toFixed(0) : "–"], ["状態", Draw.region(c, at, ed.conn) + "領域"]);
  else if (/MOS/.test(c.type)) r.push(["Vgs", f(v(1) - v(2), "V")], ["Vds", f(v(0) - v(2), "V")], ["Id", f(i(0), "A")], ["状態", Draw.region(c, at, ed.conn) + "領域"]);
  else if (c.type === "OA") r.push(["＋入力", f(v(0), "V")], ["−入力", f(v(1), "V")], ["出力", f(v(2), "V")], ["出力電流", f(-i(2), "A")]);
  else if (DEFS[c.type].chip) { const d = DEFS[c.type]; d.pinNames.forEach((n, k) => r.push([n || "出力", f(v(k), "V")])); r.push([d.out != null ? "出力電流" : "電流", f(d.out != null ? -i(d.out) : i(0), "A")]); }
  else r.push(["両端の電圧", f(v(0) - v(1), "V")], ["電流", f(i(0), "A")]);
  if (!DEFS[c.type].own) r.push(["電力", f(DEFS[c.type].pins.reduce((s, _, k) => s + v(k) * i(k), 0), "W")]);
  el.innerHTML = r.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join("");
}
const setParam = (c, k, v, why) => { c.p[k] = v; ed.commit(why || "p" + c.id + k); };
$("inspector").addEventListener("input", e => {
  const c = selected(), t = e.target; if (!c) return;
  if (t.id === "tune") { const k = mainOf(c); let v = base * Math.pow(10, t.value / 100); v = "R C L".includes(c.type) || c.type === "POT" ? snap(v) : +v.toPrecision(2); const s = short(v); $("p-" + k).value = s; setParam(c, k, s, "tune"); return; }
  const k = t.dataset.p; if (!k) return; const p = DEFS[c.type].params.find(p => p.k === k);
  if (p.type === "range") { t.nextElementSibling.textContent = t.value + p.unit; setParam(c, k, t.value); return; }
  if (p.type === "select") { setParam(c, k, t.value); inspector(); return; }
  const ok = p.type === "text" || isFinite(parseNum(t.value)) || (p.optional && !t.value.trim()); t.setAttribute("aria-invalid", !ok); if (ok) setParam(c, k, t.value);
});
$("inspector").addEventListener("change", e => { const c = selected(); if (!c) return; if (e.target.id === "cname") { const v = e.target.value.trim(); if (v && !ed.doc.comps.some(q => q !== c && q.name === v)) { c.name = v; ed.commit(); settings(); } else { if (v !== c.name) toast("その名前は、もう使われています"); e.target.value = c.name; } } else if (e.target.id !== "tune" && e.target.dataset.p) inspector(); });
$("inspector").addEventListener("keydown", e => { const c = selected(), k = e.target.dataset.p; if (e.key === "Enter") { e.target.blur(); $("canvas").focus(); } if (!c || !k || e.target.type === "range" || e.target.tagName === "SELECT" || !/Arrow(Up|Down)/.test(e.key)) return; const p = DEFS[c.type].params.find(p => p.k === k), v = parseNum(e.target.value); if (p.type === "text" || !isFinite(v)) return; e.preventDefault(); e.target.value = short(stepE(v, e.key === "ArrowUp" ? 1 : -1)); setParam(c, k, e.target.value); });
const act = a => { ({ rot: () => ed.turn(), flip: () => ed.turn(true), dup: () => { ed.copy(); ed.paste(); }, del: () => ed.remove(), probeWire: () => { const w = ed.doc.wires.find(w => ed.sel.has("w" + w.id)); if (w) probe({ kind: "wire", w, p: w.pts[0] }); } })[a](); };
$("inspector").addEventListener("click", e => { const a = e.target.dataset.act, r = e.target.dataset.pr, c = selected(); if (a) act(a); if (r && c) { const [kind, pin] = r.split(":"); toggle({ kind, c: c.id, pin: +pin }); inspector(); } });

/* ---------- 測る ---------- */
function toggle(p) {
  const P = ed.doc.probes, net = q => q.kind === "v" ? "v" + ed.conn.net.get(`${q.c}:${q.pin}`) : `${q.kind}${q.c}:${q.kind === "i" ? q.pin : 0}`, i = P.findIndex(q => net(q) === net(p));
  if (i >= 0) P.splice(i, 1); else { if (P.length >= 8) return toast("波形は8本までにしています。どれか消してみてください"); const used = new Set(P.map(q => q.color)); let k = 0; while (used.has(k)) k++; P.push(Object.assign(p, { color: k })); }
  ed.commit(); if (S.tab === "op" || S.tab === "inside") toast("波形は「時間で見る」などのタブに出ます");
}
function probe(h) {
  if (h.kind === "comp") { const t = h.c.type; if (t === "GND" || t === "LABEL") return; return toggle({ kind: "i", c: h.c.id, pin: DEFS[t].out || 0 }); }
  let q = h.kind === "pin" ? { c: h.c, i: h.i } : null;
  if (!q || q.c.type === "GND") { const geoId = h.w ? ed.conn.geo.get("w" + h.w.id) : null, net = h.w ? ed.conn.wireNet.get(h.w.id) : q ? "0" : null; if (net === "0") return toast("ここはGND（いつも0V）です"); const cs = ed.conn.pinList.filter(x => geoId ? ed.conn.geo.get(x.k) === geoId : false).sort((a, b) => ("GND LABEL".includes(a.c.type) ? 1 : 0) - ("GND LABEL".includes(b.c.type) ? 1 : 0) || Math.hypot(a.p[0] - h.p[0], a.p[1] - h.p[1]) - Math.hypot(b.p[0] - h.p[0], b.p[1] - h.p[1])); q = cs[0]; }
  if (!q) return toast("ここは、まだどの部品にもつながっていません"); if (ed.conn.net.get(`${q.c.id}:${q.i}`) === "0") return toast("ここはGND（いつも0V）です");
  toggle({ kind: "v", c: q.c.id, pin: q.i });
}
$("side").addEventListener("click", e => { const k = e.target.dataset.del; if (k != null) { ed.doc.probes.splice(+k, 1); ed.commit(); } });

/* ---------- 図の上で値を書きかえる ---------- */
let inl = null;
function editValue(c) {
  const k = mainOf(c); if (!k) return; const t = ed.textsOf(c).find(t => t.k === "value"), v = ed.view, el = $("inline"); inl = { c, k }; ed.editing = c.id; ed.sel = new Set(["c" + c.id]); ed.render(); inspector(); const off = t.a === "middle" ? -60 : t.a === "end" ? -120 : 0;
  el.style.left = t.x * v.k + v.x + off + "px"; el.style.top = t.y * v.k + v.y - 22 + "px"; el.value = c.p[k]; el.hidden = false; el.focus(); el.select();
}
function closeInline(keep) { if (!inl) return; const { c, k } = inl, v = $("inline").value.trim(), p = DEFS[c.type].params.find(p => p.k === k); inl = null; ed.editing = null; $("inline").hidden = true; const cur = ed.doc.comps.find(q => q.id === c.id); if (keep !== false && cur && v && v !== cur.p[k]) { if (p.type === "text" || isFinite(parseNum(v))) { cur.p[k] = v; ed.commit(); } else toast(`「${v}」が読めませんでした。10k や 4.7u のように書いてみてください`); } ed.render(); inspector(); }
$("inline").addEventListener("keydown", e => { e.stopPropagation(); if (e.isComposing) return; if (e.key === "Enter") { closeInline(); $("canvas").focus(); } if (e.key === "Escape") { closeInline(false); $("canvas").focus(); } if (e.key === "Tab" && inl) { e.preventDefault(); const l = ed.doc.comps.filter(mainOf), i = l.findIndex(c => c.id === inl.c.id), n = l[(i + (e.shiftKey ? -1 : 1) + l.length) % l.length]; closeInline(); editValue(ed.doc.comps.find(c => c.id === n.id)); } });
$("inline").addEventListener("blur", () => closeInline());

/* ---------- 部品のならび ---------- */
const GROUPS = [["よく使う", "R C L V BAT GND SW D LED NPN OA LABEL"], ["電源・計器", "V BAT ACV AC3 I SOLAR VM AM WM GND LABEL"], ["R・C・L・トランス", "R POT C CP VC L XF XFC XTAL FUSE"], ["スイッチ・リレー", "SW PBA PBB SPDT SW4 RELAY TLR"], ["ランプ・モーター", "LAMP MOTOR BUZ SP"], ["ダイオード・サイリスタ", "D LED ZD BRIDGE VARI VAR DIAC SCR TRIAC"], ["トランジスタ", "NPN PNP NMOS PMOS NJF PJF IGBT"], ["光・温度のセンサ", "CDS PD PT PC THERM"], ["アナログIC", "OA CMP T555 REG MUL VCVS VCCS"], ["デジタル", "LIN NOT BUF AND OR NAND NOR XOR XNOR RSFF JKFF DFF SEG7"]].map(([g, l]) => [g, l.split(" ")]), PARTS = [...new Set(GROUPS.flatMap(g => g[1]))];
// 名前とちがう呼び方でも見つかるように
const ALSO = { R: "抵抗器 resistor", C: "キャパシタ セラミック", CP: "ケミコン キャパシタ", L: "インダクタ リアクトル", POT: "ボリューム 可変抵抗", XF: "変圧器 トランス", XFC: "変圧器 中間タップ", GND: "接地 アース グランド 0V", LABEL: "ネット名", V: "直流電源 信号源 発振器 方形波 正弦波", BAT: "直流電源 乾電池", ACV: "コンセント 商用電源", FUSE: "保護", LAMP: "ランプ 負荷", MOTOR: "モータ 電動機", NPN: "バイポーラ", PNP: "バイポーラ", NMOS: "FET 電界効果", PMOS: "FET 電界効果", NJF: "JFET 電界効果", PJF: "JFET 電界効果", OA: "増幅", CMP: "比較器", T555: "タイマ", REG: "7805 レギュレータ 安定化", MUL: "乗算器 AM変調", CDS: "光センサ フォトレジスタ 光導電セル", PD: "フォトダイオード 光センサ", PT: "フォトトランジスタ 光センサ", PC: "フォトカプラ 絶縁", THERM: "温度センサ", ZD: "定電圧ダイオード", VARI: "バリキャップ", VAR: "サージ", SCR: "シリコン制御整流", BRIDGE: "整流", SPDT: "三路 切換", SW4: "四路", TLR: "限時", RELAY: "電磁継電器 接点", PBA: "メーク ボタン", PBB: "ブレーク ボタン", LIN: "入力 クロック HL", NOT: "インバータ 否定", AND: "論理積", OR: "論理和", XOR: "排他的論理和", DFF: "FF ラッチ", JKFF: "FF", RSFF: "FF ラッチ", SEG7: "LED 数字 デコーダ", XTAL: "クリスタル", SOLAR: "ソーラー" };
const plain = s => s.normalize("NFKC").toLowerCase().replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/[\sー・]/g, "");
const partButton = t => {
  const c = { type: t, x: 0, y: 0, rot: 0, p: Ckt.defaults(t) }, [cx, cy, w, h] = DEFS[t].view || [0, t === "GND" ? 10 : t === "LABEL" ? -6 : 0, 124, 86];
  return `<button data-part="${t}" aria-pressed="false" title="クリックか、図の上へドラッグ"><svg viewBox="${cx - w / 2} ${cy - h / 2} ${w} ${h}" aria-hidden="true">${Draw.symbol(c, Draw.SCREEN, false)}</svg>${esc(DEFS[t].name.replace(" トランジスタ", ""))}${DEFS[t].key ? `<kbd>${DEFS[t].key.toUpperCase()}</kbd>` : ""}</button>`;
};
$("palette").innerHTML = `<input id="find" type="search" placeholder="部品をさがす" aria-label="部品をさがす" autocomplete="off" spellcheck="false"><p id="none" hidden>見つかりませんでした。別の名前でも試してみてください</p>` + GROUPS.map(([g, l], i) => `<h3><button data-group aria-expanded="${!i}">${g}</button></h3><div class="parts"${i ? " hidden" : ""}>${l.map(partButton).join("")}</div>`).join("");
{
  const el = $("palette"), find = $("find"), heads = [...el.querySelectorAll("[data-group]")], show = (h, on) => { h.setAttribute("aria-expanded", on); h.parentNode.nextElementSibling.hidden = !on; }; let was = null;
  const search = () => {                                               // さがしている間は、同じ部品を1つだけ出す
    const q = plain(find.value), seen = new Set(); if (q && !was) was = heads.map(h => h.getAttribute("aria-expanded") === "true");
    heads.forEach((h, i) => { const bs = [...h.parentNode.nextElementSibling.children]; let n = 0; bs.forEach(b => { const t = b.dataset.part, ok = !q || !seen.has(t) && plain(`${DEFS[t].name} ${DEFS[t].prefix} ${ALSO[t] || ""}`).includes(q); if (q && ok) seen.add(t); b.hidden = !ok; n += ok; }); h.parentNode.hidden = !n; if (q || was) show(h, q ? n > 0 : was[i]); });
    if (!q) was = null; $("none").hidden = !q || seen.size > 0;
  };
  find.addEventListener("input", search);
  find.addEventListener("keydown", e => { e.stopPropagation(); if (e.isComposing) return; if (e.key === "Escape") { find.value = ""; search(); $("canvas").focus(); } if (e.key === "Enter") { const b = [...el.querySelectorAll("[data-part]")].find(b => !b.hidden && !b.parentNode.hidden); if (b && find.value.trim()) b.click(); } });
  el.addEventListener("click", e => { const h = e.target.closest("[data-group]"); if (h) show(h, h.getAttribute("aria-expanded") !== "true"); });
}
{
  let d = null; const el = $("palette");
  el.addEventListener("pointerdown", e => { const b = e.target.closest("[data-part]"); if (b && !e.button) d = { t: b.dataset.part, x: e.clientX, y: e.clientY }; });
  window.addEventListener("pointermove", e => { if (!d) return; if (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) { d.on = true; ed.setTool({ place: d.t }); } if (d.on) { ed.mouse = ed.toWorld(e); ed.updateGhost(); ed.overlay(); } });
  window.addEventListener("pointerup", e => { if (!d) return; const g = d; d = null; if (!g.on) return; const r = $("canvas").getBoundingClientRect(); if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) { ed.mouse = ed.toWorld(e); ed.updateGhost(); ed.place(); const c = ed.doc.comps.at(-1); ed.setTool("select"); ed.sel = new Set(["c" + c.id]); ed.render(); inspector(); } else ed.setTool("select"); $("canvas").focus(); S.dragged = Date.now(); });
  window.addEventListener("pointercancel", () => { if (d && d.on) ed.setTool("select"); d = null; });
  el.addEventListener("click", e => { const b = e.target.closest("[data-part]"); if (!b || Date.now() - (S.dragged || 0) < 300) return; ed.mouse = null; ed.setTool(ed.tool.place === b.dataset.part ? "select" : { place: b.dataset.part }); $("canvas").focus({ preventScroll: true }); });
}

/* ---------- 案内の文 ---------- */
function status() {
  const t = ed.tool; $("hint").textContent = ed.wire ? "クリックで曲がり角、端子でつながります。部品のキーを押すと、線の先に付きます。Esc でやめる" : t.place ? "クリックで置く。スペースで回す、X で反転。線の上に置くと、あいだに入ります。Esc でおわり"
    : t === "probe" ? "線をクリックで電圧、部品をクリックで電流の波形を出します。もう一度で消えます" : t === "wire" ? "つなぎたいところから、ドラッグかクリックで線を引きます" : ed.doc.comps.length ? "端子からドラッグで配線。ダブルクリックで値を変更" : "左から部品を選んで、置いてみましょう";
}

/* ---------- キーボード ---------- */
document.addEventListener("keydown", e => {
  if ($("dlg").open || e.isComposing || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return; const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey;
  const go = f => { e.preventDefault(); f(); };
  if (m) { if (k === "z") return go(() => { ed.undo(e.shiftKey); settings(); }); if (k === "y") return go(() => { ed.undo(true); settings(); }); if (k === "c" && ed.sel.size && !String(getSelection())) return go(() => ed.copy()); if (k === "x" && ed.sel.size) return go(() => { ed.copy(); ed.remove(); }); if (k === "v") return go(() => ed.paste()); if (k === "d") return go(() => { ed.copy(); ed.paste(); }); if (k === "a") return go(() => ed.all()); if (k === "s") return go(openExport); if (k === "r" && (ed.sel.size || ed.tool.place)) return go(() => ed.turn()); return; }
  if (e.altKey) return; if (k === "escape") { if (ed.drag && ed.drag.orig) ed.abortDrag(); else ed.escape(); return; } if (k === "delete" || k === "backspace") return go(() => ed.remove());
  const btn = document.activeElement.tagName === "BUTTON"; if (k === " " && !btn) return go(() => { if (ed.sel.size || ed.tool.place) ed.turn(); else ed.space = true; }); if (k === "enter" && ed.wire) return go(() => ed.finishWire());
  if (k === "x") return ed.turn(true); if (k === "w") return ed.setTool("wire"); if (k === "p") return ed.setTool("probe"); if (k === "0") return ed.fit(); if (k === "+" || k === ";") return ed.zoom(1.2); if (k === "-") return ed.zoom(1 / 1.2);
  if (k.startsWith("arrow") && ed.sel.size && !btn && document.activeElement !== $("split")) return go(() => ed.nudge(...{ arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] }[k]));
  const t = PARTS.find(t => DEFS[t].key === k); if (t) { if (ed.wire && ed.mouse) ed.placeAtWireEnd(t); else ed.setTool({ place: t }); }
});
document.addEventListener("keyup", e => { if (e.key === " ") ed.space = false; });

/* ---------- ダイアログ ---------- */
const dlg = $("dlg"); dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
const open = h => { $("dlgBody").innerHTML = h; if (!dlg.open) dlg.showModal(); $("dlgBody").querySelector("[data-close]").onclick = () => dlg.close(); };
const head = t => `<div class="head"><h2>${t}</h2><button class="chip" data-close>閉じる</button></div>`;
function loadDoc(d) { d.probes.forEach((p, i) => { if (p.color == null) p.color = i; }); S.tab = d.an.type; S.key = null; S.zoom = null; S.cursors = [null, null]; S.fft = false; S.loadC = S.tuneC = S.load = null; S.op = null; S.runs = []; ed.opts = {}; ed.load(d); requestAnimationFrame(() => ed.fit()); settings(); inspector(); status(); changed(); }
let thumbs = null;
$("btnExamples").onclick = () => {
  thumbs ||= Examples.list.map(x => { const d = Examples.build(x); return Draw.standalone(d, Ckt.connect(d)).replace(/ width="[\d.]+" height="[\d.]+" font/, " font"); });
  open(head("お手本の回路") + `<p>開いてから、自由に書きかえて大丈夫です。いま描いている回路は、開いたあとに「戻す」で取りもどせます。</p><div class="pick"><input id="exFind" type="search" placeholder="お手本をさがす" aria-label="お手本をさがす" autocomplete="off"><button class="chip" data-field="" aria-pressed="true">すべて</button>${Examples.groups.map(g => `<button class="chip" data-field="${esc(g)}" aria-pressed="false">${esc(g)}</button>`).join("")}</div><p id="exNone" hidden>見つかりませんでした。別のことばでも試してみてください</p>` + Examples.groups.map(g => `<section data-sec="${esc(g)}"><h3>${esc(g)}</h3><div class="cards">${Examples.list.map((x, i) => x.group === g ? `<button data-ex="${i}">${thumbs[i]}<b>${esc(x.title)}</b><small>${esc(x.note)}</small></button>` : "").join("")}</div></section>`).join(""));
  let field = "";
  const pick = () => { const q = plain($("exFind").value); let all = 0; $("dlgBody").querySelectorAll("[data-sec]").forEach(s => { let n = 0; s.querySelectorAll("[data-ex]").forEach(b => { const x = Examples.list[+b.dataset.ex], ok = plain(x.title + x.note + x.group).includes(q); b.hidden = !ok; n += ok; }); s.hidden = !n || !!field && s.dataset.sec !== field; if (!s.hidden) all += n; }); $("exNone").hidden = all > 0; };
  $("exFind").oninput = pick; $("dlgBody").querySelectorAll("[data-field]").forEach(b => { b.onclick = () => { field = b.dataset.field; $("dlgBody").querySelectorAll("[data-field]").forEach(o => o.setAttribute("aria-pressed", o === b)); pick(); }; });
  $("dlgBody").onclick = e => { const b = e.target.closest("[data-ex]"); if (b) { replaceDoc(Examples.build(Examples.list[+b.dataset.ex])); dlg.close(); toast(Examples.list[+b.dataset.ex].title + " を開きました"); } };
};
function replaceDoc(d) { const prev = ed.last, st = ed.undoStack; loadDoc(d); ed.undoStack = [...st, prev]; undoState(); }
$("btnNew").onclick = () => { replaceDoc(Examples.blank()); toast("まっさらにしました。「戻す」で、前の回路にもどれます"); };
$("btnOpen").onclick = () => $("file").click();
async function readFile(f) { try { replaceDoc(clean(JSON.parse(await f.text()))); toast("開きました"); } catch (e) { toast(e instanceof SyntaxError ? "このアプリの回路ファイル（.json）を選んでください" : e.message); } }
$("file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) readFile(f); };
document.addEventListener("dragover", e => e.preventDefault()); document.addEventListener("drop", e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) readFile(f); });
const osDark = matchMedia("(prefers-color-scheme: dark)"), isDark = () => (document.documentElement.dataset.theme || (osDark.matches ? "dark" : "light")) === "dark";
function themeButton() { const d = isDark(), b = $("btnTheme"), n = d ? "ホワイト" : "ダーク"; b.dataset.to = d ? "light" : "dark"; b.lastElementChild.textContent = n; b.title = n + "モードに切りかえる"; b.setAttribute("aria-label", b.title); }
$("btnTheme").onclick = () => { const t = isDark() ? "light" : "dark"; document.documentElement.dataset.theme = t; try { localStorage.setItem("circuit-theme", t); } catch {} themeButton(); };
osDark.addEventListener("change", themeButton); themeButton();
$("btnHelp").onclick = () => open(head("使い方") + `<p>部品を置いて、線でつなぐと、すぐに計算が始まります。GND（0Vの基準）を1つ置くのを忘れずに。</p><h3>描く</h3><div class="keys">${[["R C L", "R・C・L・トランス"], ["V I G", "電圧源・電流源・GND"], ["D E Z", "ダイオード・LED・ツェナー"], ["Q M O", "NPN・NMOS・オペアンプ"], ["S T N", "スイッチ・トランス・ラベル"], ["スペース", "回す"], ["X", "左右に反転"], ["W", "配線"], ["P", "測る"], ["0", "全体を表示"], ["Ctrl+Z / Y", "戻す・やり直す"], ["Ctrl+C / V / D", "コピー・貼りつけ・複製"], ["Delete", "消す"], ["矢印", "1マス動かす"]].map(([k, t]) => `<div><kbd>${k}</kbd>${t}</div>`).join("")}</div>
<h3>知っていると楽なこと</h3><ul><li>抵抗などを線の上に置くと、線のあいだに自動で入ります。</li><li>線を引いている途中で部品のキーを押すと、線の先にその部品が付きます。</li><li>部品を動かしても、線はつながったままついてきます。線そのものもドラッグで動かせます。</li><li>値は、図の上でダブルクリックすると書きかえられます。Tab で次の部品へ移ります。</li><li>値は 4.7k、4k7、100n、10u、1M のように書けます。m はミリ、M はメガです。</li><li>値の下のつまみを動かすと、波形や電圧がその場で変わります。</li><li>波形の図をクリックするとカーソルAが出て、その瞬間の電圧と電流が回路図に重なります。</li></ul>
<h3>負荷線の見かた</h3><p>「負荷線」のタブでは、トランジスタの特性曲線に、まわりの回路が決める線を重ねます。2つの交わるところが動作点です。つまみで抵抗を動かすと、点も動きます。点が左上や右下に寄りすぎると、波形がつぶれる様子が赤く出ます。この画面は、いつも自作エンジンで計算します。</p><h3>計算について</h3><p>ふだんは、このアプリのために書いた計算エンジンが、自動で計算します。答えが合っているか確かめたいときは、「エンジンのしくみ」のタブから、オープンソースの定番「ngspice」でも計算できます。トランジスタなどのモデルは、学習用に簡略化しています。型番は目安で、メーカーの公式モデルではありません。</p><p><label><input type="checkbox" id="boxR" ${S.box ? "checked" : ""}> 抵抗を箱の形で描く（JIS・IECの記号）</label></p><p style="font-size:13px;color:var(--soft)">ngspice 45.2（BSD-3-Clause ほか）と EEcircuit-engine 1.9.0（MIT）を使っています。ライセンスの全文は vendor/LICENSES.txt にあります。</p>`);
dlg.addEventListener("change", e => { if (e.target.id === "boxR") { S.box = e.target.checked; save(); bias(); } });

/* ---------- 書き出し ---------- */
let downloads = null; if (window.claude && claude.use) claude.use("downloads").then(d => { downloads = d; }).catch(() => {});
async function saveFile(name, data, framedName) {
  if (window.claude && claude.use) {
    downloads ||= await claude.use("downloads").catch(() => null); if (!downloads) return toast("この画面ではファイルを保存できないようです。コピーを使ってみてください");
    try { await downloads.save({ filename: framedName || name, data }); toast("保存しました"); } catch (e) { if (e && e.code !== "declined") toast("保存できませんでした。少し待って、もう一度試してみてください"); } return;
  }
  const a = document.createElement("a"), u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); toast("保存しました");
}
async function copyText(s) { try { await navigator.clipboard.writeText(s); toast("コピーしました"); } catch { toast("コピーできませんでした"); } }
function condText() { const a = ed.doc.an, w = ed.doc.sweep, c = ed.doc.comps.find(c => c.id === a.src); return ({ tran: `過渡解析　0〜${fmt(parseNum(a.tstop), "s")}${a.uic ? "（0から始める）" : ""}`, ac: `AC解析　${fmt(parseNum(a.f1), "Hz")}〜${fmt(parseNum(a.f2), "Hz")}`, dc: `DC掃引　${c ? c.name : ""} ${fmt(parseNum(a.start), c && c.type === "I" ? "A" : "V")}〜${fmt(parseNum(a.stop), c && c.type === "I" ? "A" : "V")}`, op: "動作点" })[a.type] + (w.on && a.type !== "op" ? `　値をふる: ${(ed.doc.comps.find(c => c.id === w.c) || { name: "" }).name} ${w.values}` : "") + `　計算: ${{ mini: "自作エンジン", ng: "ngspice", both: "自作エンジンと ngspice" }[S.tab === "load" ? "mini" : S.eng]}`; }
async function copyPng(make) {
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": make() })]); toast("画像をコピーしました。レポートやメモに貼りつけられます"); } catch { toast("このブラウザでは画像をコピーできませんでした。「保存」を使ってみてください"); }
}
const SHEET = [["cond", "解析の条件"], ["circuit", "回路図"], ["wave", "波形と測定値"], ["nets", "各場所の電圧"], ["parts", "部品の値・電流・電力"]], sheetOn = Object.fromEntries(SHEET.map(([k]) => [k, true]));
function sheetSvg(circuit, wave, measure) {
  const d = ed.doc, on = sheetOn, load = S.tab === "load" && S.load && !S.load.error ? S.load : null, now0 = ed.opts.at, cur = now0 && !now0.op ? now0 : null, o = opRows(cur), when = cur ? cur.src : "動作点", at = $("exBias").checked && now0, now = new Date(), live = new Map(o ? o.parts.slice(1).map(r => [r[0], r.slice(1)]) : []), cols = o ? o.parts[0].slice(1) : [];
  const parts = [["記号", "部品", "値・型番", ...cols], ...d.comps.filter(c => DEFS[c.type].prefix).map(c => [c.name, DEFS[c.type].name, Ckt.valueText(c), ...(live.get(c.name) || cols.map(() => "–"))])];
  const [kind, ...rest] = condText().split("　"), cond = [["解析", [kind, ...rest.filter(s => !/^(値をふる|計算): /.test(s))].join("　")], ...rest.filter(s => /^(値をふる|計算): /.test(s)).map(s => s.split(": "))];
  if (wave && S.zoom) cond.push(["波形の範囲", `${fmt(spec.x.min, spec.x.unit, 4)}〜${fmt(spec.x.max, spec.x.unit, 4)}`]);
  if (wave) spec.cursors.forEach((c, i) => { if (c != null) cond.push([`カーソル${"AB"[i]}`, fmt(c, spec.x.unit, 5)]); });
  return Sheet.build({ title: d.title, note: d.note, cond: on.cond && cond, circuit: on.circuit && circuit(on.wave && wave), caption: at ? `図の中の電圧・電流: ${at.src}` : "", plots: [on.wave && load && ["負荷線", w => LoadLine.svg(load, w, Math.round(w / 2))], on.wave && wave && ["波形", w => Export.plotSvg(spec, w)]].filter(Boolean),
    tables: [on.wave && load && { title: "負荷線の読みとり", rows: [["項目", "値"], ...LoadLine.rows(load)] }, on.wave && { title: "波形の測定値", rows: measure }, on.nets && o && { title: `各場所の電圧（${when}）`, rows: o.nets }, on.parts && { title: o ? `部品の値と電圧・電流（${when}）` : "部品の値", rows: parts }].filter(Boolean),
    foot: `電子回路シミュレーター　${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}` });
}
function openExport() {
  const d = ed.doc, name = d.title.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60) || "circuit", hasV = !!ed.opts.at, wave = spec && S.runs.length;
  const circ = marks => Draw.standalone(d, ed.conn, { box: S.box, at: $("exBias") && $("exBias").checked ? ed.opts.at : null, showV: S.showV || !S.showI, showI: S.showI || !S.showV, probes: marks || $("exProbe") && $("exProbe").checked ? d.probes.map(p => Object.assign({}, p, { color: Plot.PRINT.col(p.color || 0) })) : null });
  const netl = () => { let an; try { an = Sim.analysisOf(d); } catch { an = { type: "op" }; } return Export.netlist(d, ed.conn, an); };
  const measures = () => { const r = wave && measureRows(); return r && [r[0], ...r.slice(1).map(l => [l[0].name, ...l.slice(1)])]; };
  const sheet = () => sheetSvg(circ, wave, measures());
  const items = {
    all: ["", "", async () => saveFile(name + "_まとめ.png", await Export.png(sheet(), 2), name + "_sheet.png")], allsvg: ["", "", () => saveFile(name + "_まとめ.svg", sheet(), name + "_sheet.svg")],
    cpng: ["回路図の画像", "PNG。スライドやメモに貼るとき", async () => saveFile(name + ".png", await Export.png(circ(), 3))], csvg: ["回路図の図形データ", "SVG。拡大してもぼやけません", () => saveFile(name + ".svg", circ()), circ],
    wpng: ["波形の画像", "PNG", async () => saveFile(name + "_wave.png", await Export.png(Export.plotSvg(spec), 2)), null, !wave], wsvg: ["波形の図形データ", "SVG", () => saveFile(name + "_wave.svg", Export.plotSvg(spec)), null, !wave],
    csv: ["波形の数値", "CSV。Excelで開けます", () => saveFile(name + ".csv", Export.csv(Export.waveRows(spec))), null, !wave],
    ...(S.tab === "load" && S.load && !S.load.error ? { lpng: ["負荷線の画像", "PNG", async () => saveFile(name + "_loadline.png", await Export.png(LoadLine.svg(S.load), 2))], lsvg: ["負荷線の図形データ", "SVG", () => saveFile(name + "_loadline.svg", LoadLine.svg(S.load))] } : {}),
    rep: ["レポート", "HTML。回路図・条件・波形・動作点・部品表を1枚に", () => { const o = opRows(); saveFile(name + "_report.html", Export.report({ doc: d, circuit: circ(), plot: wave ? Export.plotSvg(spec) : "", cond: condText(), op: o && o.parts, measure: measures(), net: netl() })); }],
    net: ["SPICEネットリスト", "ngspice や LTspice で計算の続きができます", () => saveFile(name + ".cir", netl(), name + "_cir.txt"), netl], tex: ["TeXの回路図", "CircuiTikZ。レポートや論文に", () => saveFile(name + ".tex", Export.tikz(d, ed.conn), name + "_tex.txt"), () => Export.tikz(d, ed.conn)],
    bom: ["部品表", "CSV", () => saveFile(name + "_parts.csv", Export.csv(Export.bomRows(d)))], json: ["回路ファイル", "JSON。あとで「ファイルを開く」から続きを描けます", () => saveFile(name + ".json", JSON.stringify(d, null, 1))],
  };
  open(head("書き出す") + (d.comps.length ? `<div class="row"><label><input type="checkbox" id="exBias" ${hasV && (S.showV || S.showI) ? "checked" : ""} ${hasV ? "" : "disabled"}> 回路図に電圧・電流を重ねる</label></div><section class="sheet"><h3>1枚の画像にまとめる</h3><div class="row">${SHEET.map(([k, l]) => `<label><input type="checkbox" data-sheet="${k}" ${sheetOn[k] && (k !== "wave" || wave) ? "checked" : ""} ${k === "wave" && !wave ? "disabled" : ""}> ${l}</label>`).join("")}</div><div class="pre" tabindex="0" aria-label="できあがりの見本"><img id="exPre" alt="書き出す画像の見本"></div><div class="row"><button class="solid" data-save="all">画像を保存（PNG）</button><button class="chip" data-img="all">画像をコピー</button><button class="chip" data-save="allsvg">SVGで保存</button></div></section><h3>ひとつずつ書き出す</h3><div class="row"><label><input type="checkbox" id="exProbe"> 回路図に測定の印を入れる</label></div><br>` + Object.entries(items).filter(([, i]) => i[0]).map(([k, [t, s, , c, off]]) => `<div class="exp"><div><b>${t}</b><small>${off ? "波形が出ているときに使えます" : s}</small></div><div>${c ? `<button class="chip" data-copy="${k}">コピー</button>` : k === "cpng" || k === "wpng" ? `<button class="chip" data-img="${k}" ${off ? "disabled" : ""}>コピー</button>` : ""}<button class="chip" data-save="${k}" ${off ? "disabled" : ""}>保存</button></div></div>`).join("") : "<p>まだ部品がありません。回路を描いてから、もう一度開いてみてください。</p>"));
  const preview = () => { if ($("exPre")) $("exPre").src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(sheet()); }; preview();
  $("dlgBody").onchange = e => { const k = e.target.dataset.sheet; if (k) sheetOn[k] = e.target.checked; if (k || e.target.id === "exBias") preview(); };
  const pics = { all: () => Export.png(sheet(), 2), cpng: () => Export.png(circ(), 3), wpng: () => Export.png(Export.plotSvg(spec), 2) };
  $("dlgBody").onclick = async e => { const s = e.target.dataset.save, c = e.target.dataset.copy, g = e.target.dataset.img; try { if (g) await copyPng(pics[g]); if (s) await items[s][2](); if (c) copyText(items[c][3]()); } catch (err) { toast(err.message); } };
}
$("btnExport").onclick = openExport;
let tt = 0; function toast(m) { const t = $("toast"); (dlg.open ? dlg : document.body).append(t); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 3200); }

/* ---------- 高さの調整など ---------- */
{
  const s = $("split"); let d = null; const set = p => { S.dockH = Math.max(16, Math.min(78, p)); document.body.style.setProperty("--dockH", S.dockH + "%"); };
  s.addEventListener("pointerdown", e => { d = 1; s.setPointerCapture(e.pointerId); }); s.addEventListener("pointermove", e => { if (d) set((innerHeight - e.clientY - 6) / innerHeight * 100); }); s.addEventListener("pointerup", () => { d = null; save(); });
  s.addEventListener("keydown", e => { if (/Arrow(Up|Down)/.test(e.key)) { e.preventDefault(); set((S.dockH || 40) + (e.key === "ArrowUp" ? 4 : -4)); save(); } }); S.setDock = set;
}
$("title").onchange = e => { ed.doc.title = e.target.value.trim() || "無題の回路"; ed.commit(); }; $("title").onkeydown = e => { if (e.key === "Enter") e.target.blur(); };
document.querySelectorAll("[data-tool]").forEach(b => b.onclick = () => ed.setTool(b.dataset.tool));
$("showV").onclick = () => { S.showV = !S.showV; marks(); bias(); save(); }; $("showI").onclick = () => { S.showI = !S.showI; marks(); bias(); save(); };
$("undo").onclick = () => { ed.undo(); settings(); }; $("redo").onclick = () => { ed.undo(true); settings(); };
$("zin").onclick = () => ed.zoom(1.25); $("zout").onclick = () => ed.zoom(.8); $("zfit").onclick = () => ed.fit();

/* ---------- はじめ ---------- */
ed = new Editor($("canvas"), {
  change: () => { if (ed.doc.an.type !== (S.tab === "load" ? "tran" : S.tab) && S.tab !== "inside") { S.tab = ed.doc.an.type; settings(); } changed(); status(); }, select: () => { inspector(); status(); }, tool: () => { marks(); status(); }, status, probe, editValue, closeInline,
});
let saved = null; try { saved = JSON.parse(localStorage.getItem(STORE)); } catch {}
if (saved && saved.ui) { Object.assign(S, { showV: saved.ui.showV !== false, showI: saved.ui.showI !== false, box: !!saved.ui.box, eng: ["mini", "ng"].includes(saved.ui.eng) ? saved.ui.eng : "mini" }); if (saved.ui.dockH) S.setDock(+saved.ui.dockH || 40); }
let first; try { first = clean(saved.doc); } catch { first = Examples.build(Examples.list.find(x => x.id === "bias")); }
loadDoc(first);
{ const ro = new ResizeObserver(() => { drawPlot(); }); ro.observe($("plotWrap")); ro.observe($("loadWrap")); }
window.App = { S, ed, run, loadDoc };
}
