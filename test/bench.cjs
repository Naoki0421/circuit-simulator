/* 読みこんだモデルを小さな回路に入れて、2つのエンジンで比べる
   使い方: node test/bench.cjs <モデルのファイル…>   1つずつ別のプロセスで計算し、返事がなければ「止まる」と出します */
const K = require("../js/circuit.js"), E = require("../js/engine.js"), M = require("../js/models.js"), fs = require("fs"), { fork } = require("child_process");
const R = (id, a, b, v) => ({ t: "R", id, n: [a, b], v }), V = (id, a, b, s) => ({ t: "V", id, n: [a, b], src: typeof s === "number" ? { kind: "dc", dc: s } : s });
const I = (id, a, b, dc) => ({ t: "I", id, n: [a, b], src: { kind: "dc", dc } }), C = (id, a, b, v) => ({ t: "C", id, n: [a, b], v });
function circuits(e) {
  const t = M.typeOf(e), X = (...n) => ({ t: "EXT", id: "c9", n: M.order(e, n, j => "nc" + j), e, name: "U1" }), s = /P(NP|MOS)/.test(t) ? -1 : 1, sin = (va, vo = 0) => ({ kind: "sin", dc: vo, vo, va, freq: 1e3, td: 0, ac: 1 });
  if (/^(D|LED|ZD)$/.test(t)) return { dc: [[V("c1", "in", "0", 1), R("c2", "in", "a", 100), X("a", "0")], { type: "dc", src: "c1", start: -20, stop: 5, step: .25 }], tran: [[V("c1", "in", "0", sin(5)), R("c2", "in", "a", 100), X("a", "b"), R("c3", "b", "0", 1e3)], { type: "tran", tstop: 3e-3, tmax: 3e-6 }] };
  if (/NPN|PNP/.test(t)) return { dc: [[V("c1", "c", "0", 5), I("c2", "0", "b", s * 2e-5), X("c", "b", "0")], { type: "dc", src: "c1", start: 0, stop: s * 10, step: s * .1 }], ac: [[V("c1", "v", "0", s * 12), R("c2", "v", "c", 4700), R("c3", "v", "b", 47e3), R("c4", "b", "0", 1e4), R("c5", "e", "0", 1e3), C("c6", "e", "0", 1e-4), V("c7", "in", "0", sin(.01)), C("c8", "in", "b", 1e-5), X("c", "b", "e")], { type: "ac", f1: 10, f2: 1e8, ppd: 5 }] };
  if (/MOS/.test(t)) return { dc: [[V("c1", "g", "0", 5), V("c2", "v", "0", s * 10), R("c3", "v", "d", 10), X("d", "g", "0")], { type: "dc", src: "c1", start: 0, stop: s * 10, step: s * .1 }], tran: [[V("c1", "in", "0", { kind: "pulse", dc: 0, v1: 0, v2: s * 10, td: 0, tr: 1e-6, tf: 1e-6, pw: 5e-6, per: 1.2e-5 }), R("c4", "in", "g", 50), V("c2", "v", "0", s * 10), R("c3", "v", "d", 100), X("d", "g", "0")], { type: "tran", tstop: 2.4e-5, tmax: 2.4e-8 }] };
  if (t === "OA") { const v = 2.5, a = [V("cp", "vp", "0", v), V("cn", "vn", "0", -v), V("c1", "in", "0", sin(.1)), R("c2", "in", "m", 1e3), R("c3", "m", "o", 1e4), R("c5", "o", "0", 1e4), X("0", "m", "o", "vp", "vn")]; return { op: [a, { type: "op" }], ac: [a, { type: "ac", f1: 10, f2: 1e7, ppd: 5 }], tran: [a, { type: "tran", tstop: 2e-3, tmax: 2e-6 }] }; }
  const n = +t.slice(1); return { op: [[V("c1", "p0", "0", 5), ...Array.from({ length: n }, (_, i) => R("r" + i, "p" + i, "0", 1e4)), X(...Array.from({ length: n }, (_, i) => "p" + i))], { type: "op" }] };
}
const at = (x, y, t) => { let a = 0, b = x.length - 1; while (b - a > 1) { const m = a + b >> 1; x[m] <= t ? a = m : b = m; } return x[b] === x[a] ? y[b] : y[a] + (y[b] - y[a]) * (t - x[a]) / (x[b] - x[a]); };
async function one(ng, e) {
  const i = M.info(e), out = [];
  if (!i.ng) return { line: `ngspice不可 (${i.ngWhy}) 自作 ${i.mini}`, bad: false };
  let bad = false;
  for (const [k, [prims, an]] of Object.entries(circuits(e))) {
    const r = await ng({ netlist: K.toSpice(prims, an), compat: true }); if (!r.vars) { bad = true; out.push(`${k}: ngspice失敗 ${(r.errors || []).join(" ").replace(/\s+/g, " ").slice(0, 200)}`); if (process.env.SHOW) console.log(K.toSpice(prims, an)); continue; }
    if (i.mini === "no") { out.push(`${k}: ngspiceのみOK`); continue; }
    try {
      const t0 = performance.now(), m = E.run(K.expand(prims), an), g = new Map(r.vars.map(v => [v.name, v])); let w = 0, wn = "";
      for (const n of Object.keys(m.v)) { const b = g.get(`v(${n.toLowerCase()})`); if (!b) continue; const a = m.v[n]; let s = 0, sc = .01, N = an.type === "tran" ? 1000 : b.re.length; for (let q = 0; q < N; q++) { let d; if (an.type === "ac") { d = Math.hypot(a.re[q] - b.re[q], a.im[q] - b.im[q]); sc = Math.max(sc, Math.hypot(b.re[q], b.im[q])); } else { const T = an.tstop * q / N, y = an.type === "tran" ? at(r.vars[0].re, b.re, T) : b.re[q]; d = (an.type === "tran" ? at(m.x, a, T) : a[q]) - y; sc = Math.max(sc, Math.abs(y)); } s += d * d; } const z = Math.sqrt(s / N) / sc; if (z > w) { w = z; wn = n; } }
      out.push(`${k}: 差${(w * 100).toFixed(2)}%${w > .02 ? "(" + wn + ")" : ""} ${(performance.now() - t0).toFixed(0)}ms`); if (w > (i.mini === "ok" ? .02 : .15)) bad = true;
    } catch (x) { bad = true; out.push(`${k}: 自作失敗 ${x.message}`); }
  }
  return { line: `自作 ${i.mini}${i.why ? " (" + i.why + ")" : ""}${i.notes.length ? " [" + i.notes.join(" / ") + "]" : ""}  ${out.join(" | ")}`, bad };
}
module.exports = { circuits, one };
if (require.main === module) {
  if (process.argv[2] === "--work") require("./ng.cjs")().then(ng => { process.on("message", async e => process.send({ r: await one(ng, e).catch(x => ({ line: "例外 " + x.stack, bad: true })) })); process.send({ ready: 1 }); });
  else {
    const q = []; for (const f of process.argv.slice(2)) { const r = M.importText(M.decode(fs.readFileSync(f))); console.log("##", f.split("/").pop(), r.entries.length + "個", r.notes.join(" / ").slice(0, 200)); q.push(...r.entries.slice(0, +process.env.MAX || 12)); }
    let bad = 0, live = 0; const spawn = () => { live++; let e, t; const c = fork(__filename, ["--work"]), next = () => { clearTimeout(t); e = q.shift(); if (!e) { c.kill(); if (!--live) { console.log(bad ? bad + " 件に問題" : "すべてOK"); process.exit(bad ? 1 : 0); } return; } t = setTimeout(() => { bad++; console.log("NG", e.name, "止まる"); c.kill("SIGKILL"); live--; spawn(); }, 10000); c.send(e); }; c.on("message", m => { if (m.r) { if (m.r.bad) bad++; console.log(m.r.bad ? "NG" : "OK", e.name.padEnd(12), M.typeOf(e) + (e.sure === false ? "?" : ""), m.r.line); } next(); }); };
    for (let i = 0; i < 3; i++) spawn();
  }
}
