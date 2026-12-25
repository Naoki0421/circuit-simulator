/* 論理ゲートの真理値表と、フリップフロップの動きを確かめる。追加の道具はいりません: node test/chips.cjs */
const K = require("../js/circuit.js"), M = require("../js/engine.js");
let bad = 0; const ok = (c, m, x = "") => { console.log(c ? "OK " : "NG ", m, x); if (!c) bad++; };
// parts: [種類, 値, [端子の節点…]]
const lower = parts => { const net = new Map(), comps = parts.map(([type, p, pins], i) => { pins.forEach((n, k) => net.set(`${i + 1}:${k}`, n)); return { id: i + 1, type, name: type + i, x: 0, y: 0, rot: 0, p: Object.assign(K.defaults(type), p) }; }); return K.lower({ comps, wires: [] }, { conn: { net } }); };
for (const vdd of ["5", "3.3"]) for (const [g, want] of Object.entries({ AND: "LLLH", OR: "LHHH", NAND: "HHHL", NOR: "HLLL", XOR: "LHHL", XNOR: "HLLH" })) {
  const got = ["LL", "LH", "HL", "HH"].map(([a, b]) => { const v = M.run(lower([["LIN", { kind: a, vdd }, ["a"]], ["LIN", { kind: b, vdd }, ["b"]], [g, { vdd }, ["a", "b", "o"]]]), { type: "op" }).v.o[0]; return v > .99 * vdd ? "H" : v < .01 * vdd ? "L" : "?"; }).join("");
  ok(got === want, `${g} ${vdd}V`, got);
}
// Q̅ を D につなぐと、クロックの立ち上がりごとに反転する。遅いクロックでも、1回に1つだけ進むこと
for (const f of [1, 1e3, 1e6]) {
  const r = M.run(lower([["LIN", { kind: "clk", freq: String(f) }, ["ck"]], ["DFF", {}, ["d", "ck", "q", "d", "open"]]]), { type: "tran", tstop: 8 / f, tmax: 8e-3 / f }), q = r.v.q; let n = 0;
  for (let i = 1; i < q.length; i++) if ((q[i - 1] > 2.5) !== (q[i] > 2.5)) n++;
  ok(n === 8, `フリップフロップで2分周 ${f}Hz`, `反転 ${n} 回`);
}
console.log(bad ? bad + "件の問題" : "すべてOK"); process.exit(bad ? 1 : 0);
