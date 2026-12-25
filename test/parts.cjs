/* js/parts.js の部品が、式や定格どおりに動くかを確かめる。ngspice の答えとも比べるときは: node test/parts.cjs <eecircuit-engine.mjs> */
const K = require("../js/circuit.js"), M = require("../js/engine.js"), S = require("../js/sim.js"), X = require("../js/examples.js");
let bad = 0; const ok = (c, m, x = "") => { console.log(c ? "OK " : "NG ", m, x); if (!c) bad++; }, near = (a, b, tol = .03) => Math.abs(a - b) <= tol * Math.abs(b) + 1e-9;
// parts: { 名前: [種類, 値, [端子の節点…]] }。端子ごとにラベルを付けて、名前だけでつなぐ
function doc(parts, an) {
  const d = X.blank(); let id = 1, i = 0;
  for (const [name, [type, p, nets]] of Object.entries(parts)) { const c = { id: id++, type, x: 20 * i++, y: 0, rot: 0, flip: false, name, p: Object.assign(K.defaults(type), p) }; d.comps.push(c); K.pins(c).forEach(([x, y], k) => { if (nets[k] != null) d.comps.push({ id: id++, type: nets[k] === "0" ? "GND" : "LABEL", x, y, rot: 0, flip: false, name: "", p: { v: nets[k] } }); }); }
  Object.assign(d.an, an); return d;
}
(async () => {
  let ng = null; if (process.argv[2]) { const { Simulation } = await import(process.argv[2]); console.error = () => {}; const s = new Simulation(); await s.start(); ng = { call: async m => { s.setNetList(m.netlist); const r = await s.runSim(); return { errors: s.getError(), vars: r.data?.map(d => ({ name: d.name, re: d.values })) }; } }; }
  const mini = { call: async m => { try { return { result: M.run(m.prims, m.an, m.inside) }; } catch (e) { return { error: e.message, known: true }; } } };
  // f(読みとり) を両方の計算で確かめる
  async function test(name, parts, an, f) {
    const d = doc(parts, an), conn = K.connect(d), a = S.analysisOf(d), at = r => { const id = n => d.comps.find(c => c.name === n).id, k = t => { if (t == null) return r.n - 1; let i = 0; while (i < r.n - 1 && r.x[i] < t) i++; return i; }; return { r, v: (n, p, t) => r.pinV(id(n), p)[k(t)], i: (n, p, t) => r.pinI(id(n), p)[k(t)], note: (n, t) => { const c = d.comps.find(c => c.name === n), D = K.DEFS[c.type]; return D.note(p => r.pinV(c.id, p)[k(t)], p => r.pinI(c.id, p)[k(t)], c.p, { run: r.kind === "tran" ? r : null }, c).join(" "); } }; };
    for (const [e, run] of [["自作", () => S.runMini(mini, d, conn, a)], ...(ng ? [["ngspice", () => S.runNg(ng, d, conn, a)]] : [])]) try { const [c, x] = f(at(await run())); ok(c, `${name}（${e}）`, x); } catch (err) { ok(false, `${name}（${e}）`, err.message); }
  }
  const op = { type: "op" }, tr = (tstop, o) => Object.assign({ type: "tran", tstop }, o), V = (dc, ...n) => ["V", { dc: String(dc) }, n], f = x => (+x).toPrecision(4), one = (got, want, tol) => [near(got, want, tol), `${f(got)}（目安 ${f(want)}）`];
  await test("電池の内部抵抗", { E: ["BAT", { v: "1.5", r: "0.5" }, ["a", "0"]], R: ["R", { v: "1" }, ["a", "0"]] }, op, q => one(q.v("E", 0), 1));
  await test("電球の電流", { V: V(6, "a", "0"), L: ["LAMP", {}, ["a", "0"]] }, op, q => one(q.i("L", 0), 1 / 6));
  await test("モーターの無負荷回転数", { V: V(12, "a", "0"), M: ["MOTOR", { load: "0" }, ["a", "0"]] }, tr("2"), q => { const s = q.note("M"); return [near(parseFloat(s.replace(/\D*/, "")), 5700, .06), s]; });
  await test("ヒューズは2Aで切れる", { V: V(10, "a", "0"), F: ["FUSE", {}, ["a", "b"]], R: ["R", { v: "5" }, ["b", "0"]] }, tr("10m"), q => [Math.abs(q.i("R", 0)) < 1e-3, f(q.i("R", 0))]);
  await test("ヒューズは0.5Aで切れない", { V: V(10, "a", "0"), F: ["FUSE", {}, ["a", "b"]], R: ["R", { v: "20" }, ["b", "0"]] }, tr("10m"), q => one(q.i("R", 0), .5));
  for (const [t, r] of [["25", 1e4], ["50", 4101], ["0", 28690]]) await test(`サーミスタ ${t}℃`, { V: V(1, "a", "0"), T: ["THERM", { tc: t }, ["a", "0"]] }, op, q => one(1 / q.i("T", 0), r, .01));
  await test("CdS 10 lx", { V: V(1, "a", "0"), T: ["CDS", { lx: "10" }, ["a", "0"]] }, op, q => one(1 / q.i("T", 0), 2e4, .01));
  await test("ホトダイオードの光電流", { V: V(5, "a", "0"), D: ["PD", {}, ["b", "a"]], R: ["R", { v: "10k" }, ["b", "0"]] }, op, q => one(q.v("R", 0), .5));
  await test("ホトトランジスタの電流", { V: V(5, "a", "0"), D: ["PT", {}, ["a", "b"]], R: ["R", { v: "100" }, ["b", "0"]] }, op, q => one(q.i("R", 0), 5e-3, .1));
  await test("ホトカプラの伝わる割合", { V: V(5, "a", "0"), R: ["R", { v: "380" }, ["a", "b"]], P: ["PC", {}, ["b", "0", "c", "0"]], W: V(5, "c", "0") }, op, q => one(q.i("P", 2) / q.i("P", 0), 1, .15));
  await test("太陽電池の短絡電流", { C: ["SOLAR", {}, ["a", "0"]], A: ["AM", {}, ["a", "0"]] }, op, q => one(q.i("A", 0), .1));
  await test("太陽電池の開放電圧", { C: ["SOLAR", {}, ["a", "0"]], A: ["VM", {}, ["a", "0"]] }, op, q => one(q.v("A", 0), 6));
  await test("JFET（N）のIDSS", { V: V(10, "d", "0"), J: ["NJF", { lambda: "0" }, ["d", "0", "0"]] }, op, q => one(q.i("J", 0), 5e-3));
  await test("JFET（P）のIDSS", { V: V(10, "0", "d"), J: ["PJF", { lambda: "0" }, ["d", "0", "0"]] }, op, q => one(-q.i("J", 0), 5e-3));
  await test("IGBTがオン", { V: V(100, "a", "0"), G: V(15, "g", "0"), R: ["R", { v: "10" }, ["a", "c"]], Q: ["IGBT", {}, ["c", "g", "0"]] }, op, q => [q.v("Q", 0) < 2.5 && q.v("Q", 0) > .7, f(q.v("Q", 0)) + "V"]);
  await test("バリスタの電圧", { V: V(100, "a", "0"), R: ["R", { v: "1k" }, ["a", "b"]], Z: ["VAR", {}, ["b", "0"]] }, op, q => one(q.v("Z", 0), 27, .08));
  await test("ダイアックは30Vで通さない", { V: V(30, "a", "0"), R: ["R", { v: "1k" }, ["a", "b"]], Z: ["DIAC", {}, ["b", "0"]] }, tr("1m"), q => one(q.v("Z", 0), 30));
  await test("ダイアックは40Vで通す", { V: ["V", { kind: "step", lo: "0", hi: "40", td: "0.1m" }, ["a", "0"]], R: ["R", { v: "1k" }, ["a", "b"]], Z: ["DIAC", {}, ["b", "0"]] }, tr("1m"), q => [q.v("Z", 0) < 3, f(q.v("Z", 0)) + "V"]);
  const gate = pw => ["V", { kind: "square", lo: "0", hi: "3", freq: "10", duty: "1", td: "1m" }, ["g", "0"]];
  await test("サイリスタは、ゲートを切っても流れ続ける", { V: V(12, "a", "0"), R: ["R", { v: "12" }, ["a", "b"]], T: ["SCR", {}, ["b", "0", "h"]], G: gate(), H: ["R", { v: "100" }, ["g", "h"]] }, tr("5m"), q => [q.i("R", 0, .0008) < 1e-3 && q.i("R", 0) > .85, `${f(q.i("R", 0, .0008))} → ${f(q.i("R", 0))}A`]);
  await test("可変容量ダイオード（逆電圧で小さくなる）", { I: ["I", { kind: "step", lo: "0", hi: "1u", td: "0" }, ["0", "a"]], D: ["VARI", {}, ["0", "a"]] }, tr("200u", { uic: true }), q => [q.v("D", 1) > 2.1, `${f(q.v("D", 1))}V（容量が変わらなければ2V）`]);
  await test("可変コンデンサ", { V: V(1, "a", "0"), R: ["R", { v: "1Meg" }, ["a", "b"]], C: ["VC", { v: "200p", pos: "50" }, ["b", "0"]] }, tr("100u", { uic: true }), q => one(q.v("C", 0), 1 - Math.exp(-1), .02));
  await test("トランス（中間タップ）", { V: ["ACV", {}, ["a", "0"]], T: ["XFC", {}, ["a", "0", "b", "0", "c"]], R: ["R", { v: "1k" }, ["b", "0"]], A: ["VM", { kind: "ac" }, ["b", "c"]] }, tr("60m"), q => { const s = q.note("A"); return [near(parseFloat(s), 24), s]; });
  await test("ブザー・スピーカー", { V: V(5, "a", "0"), B: ["BUZ", {}, ["a", "0"]], P: ["SP", {}, ["a", "0"]] }, op, q => [q.note("B") === "鳴っている" && near(q.i("P", 0), .625), q.note("B")]);
  for (const [s, r, want] of [["H", "L", "HL"], ["L", "H", "LH"]]) await test(`RSフリップフロップ S=${s} R=${r}`, { S: ["LIN", { kind: s }, ["s"]], R: ["LIN", { kind: r }, ["r"]], F: ["RSFF", {}, ["s", "r", "q", "n"]], G: ["R", { v: "100k" }, ["q", "0"]] }, tr("1m"), q => { const g = [2, 3].map(p => q.v("F", p) > 4.5 ? "H" : "L").join(""); return [g === want, g]; });
  await test("バッファ", { S: ["LIN", {}, ["s"]], F: ["BUF", {}, ["s", "q"]], G: ["R", { v: "100k" }, ["q", "0"]] }, op, q => one(q.v("F", 1), 5));
  for (const [j, k, want] of [["H", "L", 5], ["L", "H", 0]]) await test(`JKフリップフロップ J=${j} K=${k}`, { J: ["LIN", { kind: j }, ["j"]], K: ["LIN", { kind: k }, ["k"]], C: ["LIN", { kind: "clk" }, ["c"]], F: ["JKFF", {}, ["j", "c", "k", "q"]], R: ["R", { v: "100k" }, ["q", "0"]] }, tr("3m"), q => [Math.abs(q.v("F", 3) - want) < .1, f(q.v("F", 3))]);
  for (const [n, seg] of [[0, "表示 0"], [5, "表示 5"], [9, "表示 9"], [12, "表示なし"]]) await test(`7セグに ${n}`, Object.assign({ D: ["SEG7", {}, ["a", "b", "c", "d"]] }, Object.fromEntries([..."abcd"].map((k, i) => ["I" + k, ["LIN", { kind: n >> i & 1 ? "H" : "L" }, [k]]]))), op, q => [q.note("D") === seg, q.note("D")]);
  await test("掛け算器", { V: V(2, "a", "0"), W: V(-3, "b", "0"), M: ["MUL", { k: "0.5" }, ["a", "b", "c"]], R: ["R", { v: "100k" }, ["c", "0"]] }, op, q => one(q.v("M", 2), -3));
  await test("ブリッジダイオード", { V: V(-10, "a", "b"), D: ["BRIDGE", {}, ["a", "b", "p", "0"]], R: ["R", { v: "1k" }, ["p", "0"]] }, op, q => one(q.v("D", 2), 8.7, .05));
  await test("オンディレイタイマは0.5秒後に動く", { V: ["V", { kind: "step", lo: "0", hi: "5", td: "0.1" }, ["a", "0"]], P: V(5, "p", "0"), T: ["TLR", { t: "0.5" }, ["a", "0", "p", null, "o"]], R: ["R", {}, ["o", "0"]] }, tr("1"), q => [q.v("R", 0, .57) < .1 && q.v("R", 0, .65) > 4.9, `0.57秒 ${f(q.v("R", 0, .57))}V、0.65秒 ${f(q.v("R", 0, .65))}V`]);
  await test("FM波の周波数", { V: ["V", { kind: "fm", amp: "1", freq: "10k", fs: "100", df: "5k" }, ["a", "0"]], R: ["R", {}, ["a", "0"]] }, tr("2.5m"), q => { const y = q.r.pinV(1, 0); let n = 0; for (let i = 1; i < y.length; i++) if (y[i - 1] < 0 !== y[i] < 0) n++; return [Math.abs(n / 2 - (25 + 50 / (2 * Math.PI))) < 1, `${n / 2} 周期`]; });
  console.log(bad ? bad + "件の問題" : "すべてOK"); process.exit(bad ? 1 : 0);
})();
