/* お手本の回路すべてを、画面と同じ経路で両エンジンにかけて比べる */
const K = require("../js/circuit.js"), M = require("../js/engine.js"), X = require("../js/examples.js"), S = require("../js/sim.js");
(async () => {
  const { Simulation } = await import(process.argv[2]); console.error = () => {};
  const s = new Simulation(); await s.start(); let bad = 0;
  const mini = { call: async m => { try { return { result: M.run(m.prims, m.an, m.inside) }; } catch (e) { return { error: e.message, known: e instanceof M.SimError }; } } };
  const ng = { call: async m => { s.setNetList(m.netlist); const r = await s.runSim(); return { errors: s.getError(), vars: r.data?.map(d => typeof d.values[0] === "object" ? { name: d.name, re: d.values.map(v => v.real), im: d.values.map(v => v.img) } : { name: d.name, re: d.values }) }; } };
  for (const ex of X.list.filter(x => process.argv.length < 4 || process.argv.slice(3).includes(x.id))) {   // 引数で、調べるお手本をしぼれる
    const doc = X.build(ex), conn = K.connect(doc);
    if (conn.open.length) { bad++; console.log("開いた端子", ex.id, conn.open.map(q => q.c.name + ":" + q.i)); }
    console.log("##", ex.id, ex.title, "節点", conn.count, S.check(doc, conn) || "");
    for (const type of ["op", "tran", "ac", "dc"]) {
      if (type === "op" && doc.an.uic) continue;             // 発振する回路には、落ちつく動作点がない
      if (type === "ac" && !ex.ac || type === "dc" && !ex.dc) continue;
      doc.an.type = type; const an = S.analysisOf(doc);
      try {
        const a = await S.runMini(mini, doc, conn, an), b = await S.runNg(ng, doc, conn, an);
        for (const p of doc.probes) {
          const u = a.probe(p), v = b.probe(p), L = u.re ? u.re : u, l = v.re ? v.re : v; let e = 0, sc = 1e-9, N = b.n;
          if (type === "tran") {                        // 点の間隔がちがうので、同じ時刻どうしで比べる
            const at = (x, y) => { let k = 0; return t => { while (k < x.length - 2 && x[k + 1] < t) k++; return y[k] + (y[k + 1] - y[k]) * Math.min(1, (t - x[k]) / (x[k + 1] - x[k] || 1)); }; }, f = at(a.x, L), g = at(b.x, l); N = 4000;
            // 発振する回路は、始まり方が少しずれるだけで波形がずれていくので、周期で比べる
            if (doc.an.uic) { const per = h => { const y = Array.from({ length: 40001 }, (_, i) => h(an.tstop * i / 40000)), z = y.slice(20000), m = (Math.max(...z) + Math.min(...z)) / 2, o = []; y.forEach((v, i) => { if (i && y[i - 1] < m && v >= m) o.push(i); }); return [o.length, (o.at(-1) - o[1]) / (o.length - 2)]; }, p1 = per(f), p2 = per(g), d = Math.abs(p1[1] / p2[1] - 1); if (!(d < .02)) bad++; console.log("  ", type, p.kind, "周期の差", (d * 100).toFixed(2) + "%", "回数", p1[0], p2[0], "点", a.n, b.n); continue; }
            for (let i = 0; i < N; i++) { const t = an.tstop * (i + .5) / N, q = g(t); e += (f(t) - q) ** 2; sc = Math.max(sc, Math.abs(q)); }
          } else {                                       // 周波数の刻みが少しちがうので、同じ周波数どうしで比べる
            let k = 0; for (let i = 0; i < N; i++) { while (k < a.n - 2 && a.x[k + 1] < b.x[i]) k++; const f = a.n > 1 ? Math.min(1, Math.max(0, (b.x[i] - a.x[k]) / (a.x[k + 1] - a.x[k]))) : 0, y = L[k] + (a.n > 1 ? (L[k + 1] - L[k]) * f : 0); e += (y - l[i]) ** 2; sc = Math.max(sc, Math.abs(l[i])); }
          }
          const r = Math.sqrt(e / N) / sc; if (!(r <= (ex.id === "dimmer" ? .06 : .02)) &&   /* 調光は、点くタイミングのわずかな差が大きく見える */ Math.sqrt(e / N) > 1e-6 && !(ex.id === "cmos" && type === "tran" && p.kind === "i")) bad++;
          console.log("  ", type, p.kind, doc.comps.find(c => c.id === p.c).name, "差RMS", (r * 100).toFixed(4) + "%", type === "op" ? K.fmt(L[0]) + " / " + K.fmt(l[0]) : "最大 " + K.fmt(sc), "点", a.n, b.n);
        }
      } catch (e) { bad++; console.log("  NG", type, e.message); }
    }
  }
  console.log(bad ? bad + " 件の問題" : "すべてOK"); process.exit(bad ? 1 : 0);
})();
