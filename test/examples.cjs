/* お手本の回路すべてを、画面と同じ経路で両エンジンにかけて比べる */
const K = require("../js/circuit.js"), M = require("../js/engine.js"), X = require("../js/examples.js"), S = require("../js/sim.js");
(async () => {
  const { Simulation } = await import(process.argv[2]); console.error = () => {};
  const s = new Simulation(); await s.start(); let bad = 0;
  const mini = { call: async m => { try { return { result: M.run(m.prims, m.an, m.inside) }; } catch (e) { return { error: e.message, known: e instanceof M.SimError }; } } };
  const ng = { call: async m => { s.setNetList(m.netlist); const r = await s.runSim(); return { errors: s.getError(), vars: r.data?.map(d => typeof d.values[0] === "object" ? { name: d.name, re: d.values.map(v => v.real), im: d.values.map(v => v.img) } : { name: d.name, re: d.values }) }; } };
  for (const ex of X.list) {
    const doc = X.build(ex), conn = K.connect(doc);
    if (conn.open.length) { bad++; console.log("開いた端子", ex.id, conn.open.map(q => q.c.name + ":" + q.i)); }
    console.log("##", ex.title, "節点", conn.count, S.check(doc, conn) || "");
    for (const type of ["op", "tran", "ac", "dc"]) {
      if (type === "ac" && !ex.ac || type === "dc" && !ex.dc) continue;
      doc.an.type = type; const an = S.analysisOf(doc);
      try {
        const a = await S.runMini(mini, doc, conn, an), b = await S.runNg(ng, doc, conn, an);
        for (const p of doc.probes) {
          const u = a.probe(p), v = b.probe(p), L = u.re ? u.re : u, l = v.re ? v.re : v; let e = 0, sc = 1e-9, xi = 0;
          for (let i = 0; i < b.n; i++) { let q; if (type === "tran") { while (xi < a.n - 2 && a.x[xi + 1] < b.x[i]) xi++; const f = (b.x[i] - a.x[xi]) / (a.x[xi + 1] - a.x[xi] || 1); q = L[xi] + (L[xi + 1] - L[xi]) * Math.min(1, f); } else q = L[i]; e += (q - l[i]) ** 2; sc = Math.max(sc, Math.abs(l[i])); }
          const r = Math.sqrt(e / b.n) / sc; if (r > .02 && ex.id !== "astable" && sc > 1e-9 && !(ex.id === "cmos" && type === "tran" && p.kind === "i")) bad++;
          console.log("  ", type, p.kind, doc.comps.find(c => c.id === p.c).name, "差RMS", (r * 100).toFixed(4) + "%", type === "op" ? K.fmt(L[0]) + " / " + K.fmt(l[0]) : "最大 " + K.fmt(sc), "点", a.n, b.n);
        }
      } catch (e) { bad++; console.log("  NG", type, e.message); }
    }
  }
  console.log(bad ? bad + " 件の問題" : "すべてOK"); process.exit(bad ? 1 : 0);
})();
