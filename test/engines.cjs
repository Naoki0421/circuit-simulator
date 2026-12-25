/* 同じ回路を自作エンジンと ngspice で解いて、答えを比べる */
const K = require("../js/circuit.js"), M = require("../js/engine.js");
let nid = 0;
const doc = (...prims) => prims;
const R = (a, b, v) => ({ t: "R", id: "c" + ++nid, n: [a, b], v }), C = (a, b, v) => ({ t: "C", id: "c" + ++nid, n: [a, b], v }), L = (a, b, v) => ({ t: "L", id: "c" + ++nid, n: [a, b], v });
const V = (a, b, s) => ({ t: "V", id: "c" + ++nid, n: [a, b], src: typeof s === "number" ? { kind: "dc", dc: s } : s });
const sin = (va, freq, vo = 0, ac = 1) => ({ kind: "sin", dc: vo, vo, va, freq, td: 0, ac });
const pul = (v1, v2, per, d = .5) => ({ kind: "pulse", dc: v1, v1, v2, td: 0, tr: per * 1e-4, tf: per * 1e-4, pw: per * d - per * 1e-4, per, ac: 1 });
const D = (a, b, m) => ({ t: "D", id: "c" + ++nid, n: [a, b], m: { ...K.DIODES[m || "1N4148"], note: undefined } });
const Q = (c, b, e, t = "NPN", m) => ({ t: "Q", id: "c" + ++nid, n: [c, b, e], pol: t === "NPN" ? 1 : -1, m: K.BJT[t][m || Object.keys(K.BJT[t])[0]] });
const MO = (d, g, s, pol, vto, kp) => ({ t: "M", id: "c" + ++nid, n: [d, g, s], pol, m: { vto, kp, lambda: .01 } });
const oa = (p, n, o) => { const c = { id: ++nid, type: "OA", x: 0, y: 0, rot: 0, name: "U", p: K.defaults("OA") }; return K.lower({ comps: [c], wires: [] }, { sense: false, conn: { net: new Map([[`${nid}:0`, p], [`${nid}:1`, n], [`${nid}:2`, o]]) } }); };
const tr = (tstop, uic) => ({ type: "tran", tstop, tmax: tstop / 1000, uic }), ac = { type: "ac", f1: 10, f2: 1e7, ppd: 10 };
const amp = () => [V("vcc", "0", 12), V("in", "0", sin(.01, 1e3)), C("in", "b", 1e-5), R("vcc", "b", 47e3), R("b", "0", 1e4), R("vcc", "c", 4700), Q("c", "b", "e"), R("e", "0", 1000), C("e", "0", 1e-4), C("c", "out", 1e-5), R("out", "0", 1e5)];
const inv = () => [V("in", "0", sin(1, 1e3)), R("in", "m", 1e3), R("m", "out", 1e4), ...oa("0", "m", "out")];
const T = {
  "RC tran": [[V("in", "0", pul(0, 5, 2e-3)), R("in", "out", 1e3), C("out", "0", 1e-7)], tr(5e-3)],
  "RLC tran": [[V("in", "0", pul(0, 5, 2e-3)), R("in", "a", 50), L("a", "out", 1e-2), C("out", "0", 1e-7)], tr(3e-3)],
  "RLC ac": [[V("in", "0", sin(1, 1e3)), R("in", "a", 50), L("a", "out", 1e-2), C("out", "0", 1e-7)], ac],
  "bridge": [[V("a", "b", sin(12, 50)), D("a", "p", "1N4007"), D("b", "p", "1N4007"), D("0", "a", "1N4007"), D("0", "b", "1N4007"), C("p", "0", 4.7e-4), R("p", "0", 1e3)], tr(.1)],
  "zener dc": [(z => [V("in", "0", 5), R("in", "z", 1e3), { t: "D", id: "c" + ++nid, n: ["0", "z"], m: { is: 1e-14, rs: 2, n: 1, bv: 5.1, ibv: 5e-3 } }])(), { type: "dc", start: 0, stop: 12, step: .1 }],
  "BJT op": [amp(), { type: "op" }], "BJT tran": [amp(), tr(5e-3)], "BJT ac": [amp(), ac],
  "PNP op": [[V("v", "0", 5), R("b", "0", 1e5), Q("c", "b", "v", "PNP"), R("c", "0", 1e3)], { type: "op" }],
  "astable": [[V("v", "0", 5), R("v", "c1", 1e3), R("v", "c2", 1e3), R("v", "b1", 47e3), R("v", "b2", 5e4), C("c1", "b2", 1e-8), C("c2", "b1", 1e-8), Q("c1", "b1", "0"), Q("c2", "b2", "0")], tr(4e-3, true)],
  "CMOS dc": [[V("in", "0", 0), V("v", "0", 5), MO("o", "in", "0", 1, 1, 1e-3), MO("o", "in", "v", -1, -1, 1e-3)], { type: "dc", start: 0, stop: 5, step: .05 }],
  "CMOS tran": [[V("in", "0", pul(0, 5, 1e-5)), V("v", "0", 5), MO("o", "in", "0", 1, 1, 1e-3), MO("o", "in", "v", -1, -1, 1e-3), C("o", "0", 1e-10)], tr(3e-5)],
  "OA inv tran": [inv(), tr(3e-3)], "OA inv ac": [inv(), ac],
  "OA clip": [[V("in", "0", sin(3, 1e3)), R("in", "m", 1e3), R("m", "out", 1e4), ...oa("0", "m", "out")], tr(3e-3)],
  "OA schmitt": [[V("in", "0", sin(10, 100)), R("p", "out", 2e4), R("p", "0", 1e4), ...oa("p", "in", "out")], tr(3e-2)],
  "XF": [[V("a", "0", sin(10, 1e3)), R("a", "a1", 1e-3), { t: "XF", id: "c" + ++nid, n: ["a1", "0", "s", "0"], l1: .1, l2: .025, k: .999 }, R("s", "0", 100)], tr(3e-3)],
  "SW": [[V("a", "0", 5), { t: "SW", id: "c" + ++nid, n: ["a", "b"], ron: .01, roff: 1e9, ton: 1e-3, toff: 2e-3 }, R("b", "c", 100), C("c", "0", 1e-6), R("c", "0", 1e3)], tr(4e-3)],
};
const interp = (x, y, t) => { let lo = 0, hi = x.length - 1; if (t <= x[0]) return y[0]; if (t >= x[hi]) return y[hi]; while (hi - lo > 1) { const m = lo + hi >> 1; x[m] <= t ? lo = m : hi = m; } return x[hi] === x[lo] ? y[hi] : y[lo] + (y[hi] - y[lo]) * (t - x[lo]) / (x[hi] - x[lo]); };
(async () => {
  const { Simulation } = await import(process.argv[2]);
  console.error = () => {};
  const s = new Simulation(); await s.start(); let bad = 0;
  for (const [name, [prims, an]] of Object.entries(T)) {
    if (process.argv[3] && !name.includes(process.argv[3])) continue;
    if (an.type === "dc") an.src = prims[0].id;
    let mine, t0 = performance.now(), t1;
    try { mine = M.run(prims, an); } catch (e) { console.log("NG ", name, e.message); bad++; continue; }
    t1 = performance.now();
    s.setNetList(K.toSpice(prims, an)); const r = await s.runSim(); const t2 = performance.now();
    if (!r.data?.length) { console.log("ngspice失敗", name, s.getError(), K.toSpice(prims, an)); bad++; continue; }
    const g = Object.fromEntries(r.data.map(d => [d.name, d.values]));
    let worst = 0, wn = "", rms = 0;
    for (const n of Object.keys(mine.v)) {
      const a = mine.v[n], b = g[`v(${n})`]; if (!b) { console.log("?", n); continue; }
      let e = 0, sc = 1e-3, sq = 0, N;
      if (an.type === "ac") { N = b.length; for (let i = 0; i < N; i++) { const h = Math.hypot(b[i].real, b[i].img); e = Math.max(e, Math.hypot(a.re[i] - b[i].real, a.im[i] - b[i].img)); sc = Math.max(sc, h); } }
      else if (an.type === "tran") { const x = r.data[0].values; N = 2000; for (let i = 0; i < N; i++) { const t = an.tstop * (i + .5) / N, d = interp(mine.x, a, t) - interp(x, b, t); e = Math.max(e, Math.abs(d)); sq += d * d; sc = Math.max(sc, Math.abs(interp(x, b, t))); } }
      else { N = b.length; for (let i = 0; i < N; i++) { e = Math.max(e, Math.abs(a[i] - b[i])); sc = Math.max(sc, Math.abs(b[i])); } }
      if (an.type === "tran" && process.env.EDGES) { const f = (x, y) => { const o = []; for (let i = 1; i < y.length; i++) if (y[i - 1] < 2 && y[i] >= 2) o.push((x[i] * 1e6).toFixed(2)); return o.slice(0, 9).join(" "); }; console.log("   ", n, "自作", f(mine.x, a), "| ngspice", f(r.data[0].values, b)); }
      if (e / sc > worst) { worst = e / sc; wn = n; } rms = Math.max(rms, Math.sqrt(sq / N) / sc);
    }
    if (name === "astable") {   // 発振の始まり方は偶然で決まるので、周期で比べる
      const per = (x, y) => { const o = []; for (let i = 1; i < y.length; i++) if (y[i - 1] < 2 && y[i] >= 2) o.push(x[i]); return (o.at(-1) - o[1]) / (o.length - 2); };
      rms = Math.abs(per(mine.x, mine.v.c1) / per(r.data[0].values, g["v(c1)"]) - 1);
    }
    const lim = name === "OA schmitt" ? .05 : an.type === "tran" ? .02 : 2e-3, ok = (an.type === "tran" ? rms : worst) < lim; if (!ok) bad++;
    console.log(ok ? "OK " : "NG ", name.padEnd(12), `最大差 ${(worst * 100).toFixed(4)}% (${wn})`, an.type === "tran" ? `RMS ${(rms * 100).toFixed(4)}% 点数 ${mine.x.length}/${r.numPoints}` : "", `自作 ${(t1 - t0).toFixed(0)}ms ngspice ${(t2 - t1).toFixed(0)}ms`, JSON.stringify(mine.stats));
  }
  console.log(bad ? `${bad} 件に差があります` : "すべて一致"); process.exit(bad ? 1 : 0);
})();
