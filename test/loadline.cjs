/* 負荷線の計算を、手計算できる回路や動作点とくらべる。追加の道具はいりません: node test/loadline.cjs */
const K = require("../js/circuit.js"), M = require("../js/engine.js"), X = require("../js/examples.js"), S = require("../js/sim.js"), L = require("../js/loadline.js");
let bad = 0; const ok = (c, m, x = "") => { console.log(c ? "OK " : "NG ", m, x); if (!c) bad++; }, near = (a, b, r = .01) => Math.abs(a - b) <= r * Math.abs(b);
const mini = { call: async m => ({ result: M.run(m.prims, m.an, m.inside) }) }, call = async (p, an) => M.run(p, an);
const interp = (xs, ys, x) => { let k = xs.findIndex(v => v >= x); k = k < 1 ? k < 0 ? xs.length - 1 : 1 : k; return ys[k - 1] + (ys[k] - ys[k - 1]) * (x - xs[k - 1]) / (xs[k] - xs[k - 1]); };
async function go(doc, name) { const conn = K.connect(doc), op = await S.runMini(mini, doc, conn, { type: "op" }), an = S.analysisOf(Object.assign({}, doc, { an: Object.assign({}, doc.an, { type: "tran" }) })), tr = await S.runMini(mini, doc, conn, an); return L.compute(call, doc, conn, doc.comps.find(c => c.name === name).id, op, tr); }
const ex = id => X.build(X.list.find(x => x.id === id)), set = (d, n, p) => { Object.assign(d.comps.find(c => c.name === n).p, p); return d; };
// 動作点が、負荷線と「いまの曲線」の両方に乗っているか
const onBoth = (r, m) => { const a = interp(r.line.x, r.line.y, r.q.v), b = interp(r.now.x, r.now.y, r.q.v), t = r.isc * .01; ok(Math.abs(a - r.q.i) < t && Math.abs(b - r.q.i) < t, m + ": 動作点が2つの線の交点にある", [r.q.i, a, b].map(v => K.fmt(v, "A")).join(" / ")); };
// NPN の回路を、上下さかさまの PNP の回路にする
const mirror = d => { for (const c of d.comps) { if (c.type === "NPN") Object.assign(c, { type: "PNP", y: c.y, p: Object.assign(K.defaults("PNP"), { model: "2SA1015" }) }); if (c.name === "V2") c.p.dc = "-12"; } return d; };
(async () => {
  let r = await go(ex("bias"), "Q1");
  ok(near(r.voc, 12, .001), "電流0のときの電圧は電源電圧", r.voc); ok(near(r.isc, 12 / (4700 + 1000 * (1 + r.q.ib / r.q.i))), "電圧0のときの電流は Vcc/(Rc+Re)", K.fmt(r.isc, "A"));
  ok(near(r.ac.z, 1 / (1 / 4700 + 1 / 1e5), .01), "信号の負荷は Rc と R5 の並列", K.fmt(r.ac.z, "Ω")); onBoth(r, "エミッタ接地");
  ok(r.traj && r.family.length >= 4, "特性曲線と信号の道すじ", `${r.family.length}本`); console.log("   ", L.explain(r).join(" "));
  for (const [v, st] of [["1k", "遮断"], ["22k", "飽和"]]) { r = await go(set(ex("bias"), "R2", { v }), "Q1"); ok(r.state === st, `R2=${v} で${st}`, L.explain(r).join(" ")); onBoth(r, "R2=" + v); }
  r = await go(set(ex("bias"), "R2", { v: "13k" }), "Q1"); ok(r.traj.hot.includes(1), "動作点が左に寄ると、飽和でつぶれる", L.explain(r).join(" "));
  r = await go(set(ex("bias"), "V1", { amp: "150m" }), "Q1"); ok(r.traj.hot.includes(1) && r.traj.hot.includes(2), "大きな信号は両側でつぶれる", L.explain(r).join(" "));
  r = await go(ex("mirror"), "Q2"); ok(near(r.isc, 12 / 2200) && !r.traj && !r.ac, "カレントミラー", K.fmt(r.isc, "A")); onBoth(r, "ミラー");
  r = await go(ex("mirror"), "Q1"); onBoth(r, "ダイオード接続");
  const p = mirror(ex("bias")), q = p.comps.find(c => c.name === "Q1"); q.rot = 2; q.flip = !q.flip;   // 端子の場所をそろえる
  r = await go(p, "Q1"); ok(near(r.voc, 12, .001) && r.q.i > 0 && r.state === "活性", "PNP でも同じ向きに読める", [K.fmt(r.q.v, "V"), K.fmt(r.q.i, "A")].join()); onBoth(r, "PNP");
  r = await go(ex("cmos"), "M1"); ok(near(r.voc, 5) && near(r.isc, .5e-3 * 16 * 1.05, .03), "相手がPMOSなら、負荷線は曲がる", K.fmt(r.isc, "A")); console.log("   曲線", r.family.map(c => c.g).join(" "));
  r = await go(set(ex("cmos"), "V1", { kind: "dc", dc: "2.4" }), "M2"); ok(r.q.i > 1e-5 && r.family.length >= 3, "PMOS", K.fmt(r.q.v, "V") + " " + r.family.map(c => c.g).join(" ")); onBoth(r, "PMOS");
  r = await go(ex("astable"), "Q1"); onBoth(r, "マルチバイブレーター");
  const l = set(ex("bias"), "R3", { v: "4.7k" }), c = l.comps.find(c => c.name === "R3"); c.type = "L"; c.p = { v: "10" }; r = await go(l, "Q1"); ok(r.steep === false || r.xmax < 60, "コイル負荷", `xmax ${r.xmax} ymax ${K.fmt(r.ymax, "A")} Z ${K.fmt(r.ac.z, "Ω")}`); onBoth(r, "コイル負荷");
  const e = ex("bias"); e.wires = e.wires.filter(w => !(w.pts[0].join() === "15,5" && w.pts[1].join() === "15,6")); let m = ""; try { await go(ex("cmos"), "M2"); } catch (x) { m = x.message; } ok(m.includes("電流がほとんど流れない"), "相手がオフのとき", m); m = ""; try { await go(e, "Q1"); } catch (x) { m = x.message; } ok(m.includes("電圧がかかっていない"), "コレクタが切れているとき", m);
  console.log(bad ? bad + " 件の問題" : "すべてOK"); process.exit(bad ? 1 : 0);
})();
