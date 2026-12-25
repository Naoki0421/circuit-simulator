/* IC とデジタル部品。論理ゲート・フリップフロップ・555 など。
 *
 * どれも中身は「状態を表す小さなコンデンサ」と「なめらかなスイッチ」でできています。
 *   s = 0〜1 のなめらかなスイッチ（入力がしきい値をこえると 1）
 *   P = s の掛け算と足し算で書いた論理（AND なら a・b、OR なら a+b−a・b）
 * この P で電流やコンダクタンスを動かす要素 F を、自作エンジンと ngspice の両方がもっています。
 */
"use strict";
(function (root) {
  const K = root.Ckt || require("./circuit.js"), { DEFS, parseNum, fmt } = K;

  /* ---------- 論理式（[係数, [入力の番号…]] の和） ---------- */
  const v = i => [[1, [i]]];
  const add = (a, b, k = 1) => {
    const m = new Map(); for (const [c, x, s] of [...a.map(t => [...t, 1]), ...b.map(t => [...t, k])]) { const key = x.join(); m.set(key, [(m.has(key) ? m.get(key)[0] : 0) + c * s, x]); }
    return [...m.values()].filter(t => t[0]);
  };
  const and = (a, b) => a.flatMap(([c, x]) => b.map(([d, y]) => [c * d, [...x, ...y].sort((p, q) => p - q)])).reduce((s, t) => add(s, [t]), []);
  const not = a => add([[1, []]], a, -1), or = (a, b) => not(and(not(a), not(b))), xor = (a, b) => or2(and(a, not(b)), and(b, not(a)));
  const or2 = (a, b) => add(a, b);                                    // 同時に1にならないものどうしの OR
  // セットとリセットのある記憶（どちらでもないときは、いまの値を保つ）
  const latch = (set, reset, q) => add(set, and(not(set), and(not(reset), q)));

  /* ---------- 部品の中身 ---------- */
  const KR = 1e3;                                                     // 状態 x (0〜1V) をつくる抵抗
  // 入力 sw から論理 terms を計算し、遅れ td をつけて節点 x に出す
  function state(add, name, x, sw, terms, td) {
    add("F", name, ["0", x], { sw, terms, i0: 1 / KR, tau: Math.max(td, 1e-10), hold: sw.findIndex(s => s.n[0] === x) });
    add("R", name + "r", [x, "0"], { v: KR }); add("C", name + "c", [x, "0"], { v: Math.max(td, 1e-10) / Math.LN2 / KR });
  }
  const level = (n, th, w, ref = "0") => ({ n: [n, ref], th, w });      // n の電圧が th をこえたら 1
  const mem = x => level(x, .5, .02), sharp = x => level(x, .5, .005);  // 出口は記憶より鋭くして、中途半端な値を外に出さない
  const output = (add, name, x, pin, vdd, I) => { add("E", name + "e", [`${I}#${name}o`, "0", x, "0"], { gain: vdd }); add("R", name + "o", [`${I}#${name}o`, pin], { v: 50 }); };

  /* ---------- 見た目 ---------- */
  const VDD = { k: "vdd", label: "電源電圧（Hの電圧）", unit: "V", def: "5" }, TD = { k: "td", label: "反応の遅れ", unit: "s", def: "10n" };
  const volt = p => parseNum(p.vdd) === 5 ? "" : fmt(parseNum(p.vdd), "V");
  const ring = (x, y, r = 4, k = r * .5523) => `M${x + r} ${y}C${x + r} ${y + k} ${x + k} ${y + r} ${x} ${y + r}C${x - k} ${y + r} ${x - r} ${y + k} ${x - r} ${y}C${x - r} ${y - k} ${x - k} ${y - r} ${x} ${y - r}C${x + k} ${y - r} ${x + r} ${y - k} ${x + r} ${y}`;
  // 文字: [x, y, 文字, 向き(r:右へ l:左へ u d:中央), 上線]
  const base = { prefix: "U", key: "", lab: "above", labX: 8 };

  function gate(name, body, f, { bubble, back = -24, tip = 26 }) {
    return Object.assign({}, base, {
      name, pins: [[-3, -1], [-3, 1], [3, 0]], pinNames: ["A", "B", "出"], box: [-30, -26, 34, 26], labX: 0, own: true, out: 2, sense: [2], self: true,
      params: [VDD, TD], text: volt,
      draw: () => `M-60-20H${back}M-60 20H${back}` + body + (bubble ? ring(tip + 4, 0) + `M${tip + 8} 0H60` : `M${tip} 0H60`),
      state: at => at(2),
      lower({ add, n, N, I, pos }) {
        const vdd = pos(N("vdd"), "電源電圧"), x = `${I}#x`, a = f(v(0), v(1));
        state(add, "g", x, [level(n[0], vdd / 2, vdd / 100), level(n[1], vdd / 2, vdd / 100)], bubble ? not(a) : a, N("td"));
        output(add, "q", x, n[2], vdd, I);
      },
      currents: s => [0, 0, s(2)],
    });
  }
  const ANDB = "M-24-26H0A26 26 0 0 1 0 26H-24Z", ORB = "M-26-26H-12Q14-26 28 0Q14 26-12 26H-26Q-12 0-26-26Z", XORB = ORB + "M-34-26Q-20 0-34 26";

  const T = {
    LIN: Object.assign({}, base, {
      name: "ロジック入力", prefix: "IN", pins: [[0, 0]], pinNames: [""], box: [-52, -13, -8, 13], labX: 0, own: true, out: 0, sense: [0], self: true,
      params: [{ k: "kind", label: "信号", type: "select", opts: [["H", "H（1）"], ["L", "L（0）"], ["clk", "クロック"]], def: "H" },
        { k: "freq", label: "周波数", unit: "Hz", def: "1k", when: p => p.kind === "clk" }, { k: "td", label: "始まる時刻", unit: "s", def: "0", when: p => p.kind === "clk" }, VDD],
      text: p => [p.kind === "clk" ? fmt(parseNum(p.freq), "Hz") : "", volt(p)].filter(Boolean).join(" "),
      draw: (s, p) => "M0 0H-10L-20-12H-50V12H-20L-10 0" + (p.kind === "clk" ? "M-45 5H-39V-5H-32V5H-25V-5H-20" : ""),
      state: at => at(0),
      marks: p => p.kind === "clk" ? [] : [[-34, 0, p.kind, "u"]],
      lower({ add, n, N, I, p, pos }) {
        const vdd = pos(N("vdd"), "電源電圧"); let src = { kind: "dc", dc: p.kind === "H" ? vdd : 0, ac: 0 };
        if (p.kind === "clk") { const per = 1 / pos(N("freq"), "周波数"), tr = Math.min(per * 1e-4, 1e-8); src = { kind: "pulse", dc: 0, v1: 0, v2: vdd, td: per / 2 + N("td"), tr, tf: tr, pw: per / 2 - tr, per, ac: 0 }; }
        add("V", "v", [`${I}#o`, "0"], { src }); add("R", "o", [`${I}#o`, n[0]], { v: 50 });
      },
      currents: s => [s(0)], view: [-28, 0, 100, 70],
    }),
    NOT: Object.assign({}, base, {
      name: "NOT", pins: [[-2, 0], [2, 0]], pinNames: ["入", "出"], box: [-22, -18, 22, 18], labX: 0, own: true, out: 1, sense: [1], self: true,
      params: [{ k: "kind", label: "入力の種類", type: "select", opts: [["std", "ふつう"], ["sch", "シュミットトリガ"]], def: "std" }, VDD, TD], text: volt,
      draw: (s, p) => "M-40 0H-18M-18-17V17L13 0Z" + ring(17, 0) + "M21 0H40" + (p.kind === "sch" ? "M-15 4H-7V-4H-2M-11 4V-4H-7" : ""),
      state: at => at(1),
      lower({ add, n, N, I, p, pos }) {
        const vdd = pos(N("vdd"), "電源電圧"), x = `${I}#x`;
        if (p.kind === "sch") state(add, "g", x, [level(n[0], .4 * vdd, vdd / 500), level(n[0], .6 * vdd, vdd / 500), mem(x)], latch(not(v(0)), v(1), v(2)), N("td") / 2);
        else state(add, "g", x, [level(n[0], vdd / 2, vdd / 100)], not(v(0)), N("td"));
        if (p.kind === "sch") state(add, "b", `${I}#b`, [sharp(x)], v(0), N("td") / 2);
        output(add, "q", p.kind === "sch" ? `${I}#b` : x, n[1], vdd, I);
      },
      currents: s => [0, s(1)],
    }),
    AND: gate("AND", ANDB, and, {}), OR: gate("OR", ORB, or, { back: -23, tip: 28 }),
    NAND: gate("NAND", ANDB, and, { bubble: true }), NOR: gate("NOR", ORB, or, { bubble: true, back: -23, tip: 28 }),
    XOR: gate("XOR", XORB, xor, { back: -31, tip: 28 }), XNOR: gate("XNOR", XORB, xor, { bubble: true, back: -31, tip: 28 }),
    DFF: Object.assign({}, base, {
      name: "Dフリップフロップ", pins: [[-3, -1], [-3, 1], [3, -1], [3, 1], [0, 3]], pinNames: ["D", "CK", "Q", "Q̅", "R̅"], box: [-36, -36, 36, 36], own: true, out: 2, sense: [2, 3], nc: [2, 3, 4], self: true,
      params: [VDD, TD], text: volt,
      draw: () => "M-36-36H36V36H-36ZM-60-20H-36M-60 20H-36M36-20H60M36 20H60M-36 12L-24 20L-36 28" + ring(0, 40) + "M0 44V60",
      marks: () => [[-30, -20, "D", "r"], [30, -20, "Q", "l"], [30, 20, "Q", "l", 1], [0, 26, "R", "u", 1]],
      state: at => at(2), stateName: "Q ",
      // クロックを波形整形し、L の間に D を取りこみ (m)、H になったら Q に出す
      lower({ add, n, N, I, pos }) {
        const vdd = pos(N("vdd"), "電源電圧"), td = N("td") / 3, [ck, m, q, a, b] = ["ck", "m", "q", "a", "b"].map(k => `${I}#${k}`), clr = level(n[4], vdd / 2, vdd / 100);
        add("V", "vd", [`${I}#vd`, "0"], { src: { kind: "dc", dc: vdd } }); add("R", "pu", [`${I}#vd`, n[4]], { v: 1e5 });   // R を空けておくと H
        state(add, "k", ck, [level(n[1], .55 * vdd, vdd / 200), level(n[1], .45 * vdd, vdd / 200), mem(ck)], latch(v(0), not(v(1)), v(2)), td);
        state(add, "m", m, [level(ck, .3, .02), level(n[0], vdd / 2, vdd / 100), mem(m), clr], and(v(3), or2(and(not(v(0)), v(1)), and(v(0), v(2)))), td);
        state(add, "q", q, [level(ck, .7, .02), mem(m), mem(q), clr], and(v(3), or2(and(v(0), v(1)), and(not(v(0)), v(2)))), td);
        state(add, "a", a, [sharp(q)], v(0), td / 10); state(add, "b", b, [sharp(q)], not(v(0)), td / 10);
        output(add, "y", a, n[2], vdd, I); output(add, "z", b, n[3], vdd, I);
      },
      currents: s => [0, 0, s(2), s(3), 0], view: [0, 6, 130, 116],
    }),
    T555: Object.assign({}, base, {
      name: "555タイマー", lab: "in", pins: [[0, 4], [-4, 2], [4, 0], [-1, -4], [4, 2], [-4, 0], [-4, -2], [1, -4]], pinNames: ["GND", "TRIG", "OUT", "RESET", "CTRL", "THRES", "DISCH", "VCC"],
      box: [-60, -72, 60, 60], out: 2, sense: [1, 2, 3, 4, 5, 6, 7], nc: [3, 4, 6],
      params: [{ k: "kind", label: "種類", type: "select", opts: [["NE555", "NE555（ふつう）"], ["CMOS", "CMOS版（省電力）"]], def: "NE555" }],
      text: p => p.kind === "CMOS" ? "CMOS 555" : "NE555",
      draw: () => "M-60-72H60V60H-60ZM0 60V80M-80 40H-60M60 0H80M-20-72V-80M60 40H80M-80 0H-60M-80-40H-60M20-72V-80",
      marks: () => [[0, 50, "GND", "u"], [-55, 40, "TRIG", "r"], [55, 0, "OUT", "l"], [-20, -60, "RST", "u", 1], [55, 40, "CTRL", "l"], [-55, 0, "THR", "r"], [-55, -40, "DIS", "r"], [20, -60, "VCC", "u"],
        ...[[7, 72, 1], [-70, 32, 2], [70, -8, 3], [-27, -78, 4], [70, 32, 5], [-70, -8, 6], [-70, -48, 7], [27, -78, 8]].map(([x, y, s]) => [x, y, String(s), "u", 0, 10])],
      state: at => at(2) - at(0), high: at => (at(7) - at(0)) / 2,
      // 3本の抵抗でつくる 1/3 と 2/3 の電圧と比べて、記憶 x をセット・リセットする
      lower({ add, n, I, p }) {
        const [G, TR, O, RS, CV, TH, DI, VC] = n, cm = p.kind === "CMOS", r = cm ? 1e5 : 5e3, x = `${I}#x`, b = `${I}#b`, y = `${I}#y`, on = [sharp(y)];
        add("R", "r1", [VC, CV], { v: r }); add("R", "r2", [CV, b], { v: r }); add("R", "r3", [b, G], { v: r }); add("R", "pu", [VC, RS], { v: 1e5 });
        if (!cm) add("R", "iq", [VC, G], { v: 2e3 });                   // 自分自身が使う電流
        state(add, "g", x, [level(b, 0, 2e-3, TR), level(TH, 0, 2e-3, CV), level(RS, .7, .02, G), mem(x)], and(v(2), latch(v(0), v(1), v(3))), 1e-7);
        state(add, "y", y, [sharp(x)], v(0), 1e-7);                      // 記憶が切りかわり終わってから、出口を動かす
        if (cm) add("F", "h", [VC, O], { sw: on, terms: v(0), g: .02 });
        else { add("F", "h", [VC, `${I}#h`], { sw: on, terms: v(0), g: .1 }); add("D", "hd", [`${I}#h`, O], { m: { is: 1e-14, n: 2 } }); }   // ふつうの555は H が電源より 1.2〜1.5V 低い
        add("F", "l", [O, G], { sw: on, terms: not(v(0)), g: cm ? .05 : .1 }); add("F", "d", [DI, G], { sw: on, terms: not(v(0)), g: .1 });
      },
      currents: s => { const i = [0, s(1), s(2), s(3), s(4), s(5), s(6), s(7)]; i[0] = -i.reduce((a, b) => a + b, 0); return i; }, view: [0, 0, 176, 176],
    }),
    CMP: Object.assign({}, base, {
      name: "コンパレータ", pins: [[-3, 1], [-3, -1], [3, 0]], pinNames: ["+", "−", "出"], box: [-40, -42, 40, 42], own: true, out: 2, sense: [2],
      params: [Object.assign({}, TD, { def: "300n" })], text: () => "オープンコレクタ",
      draw: () => "M-60 20H-40M-60-20H-40M40 0H60M-40-42V42L40 0ZM-33-20H-23M-33 20H-23M-28 15V25M-9 7H5M-2-8L5 0L-2 8L-9 0Z",
      // ＋が高いと出力は開放、−が高いと 0V へ引く。H にするには、外にプルアップ抵抗をつける
      lower({ add, n, N, I }) { const x = `${I}#x`; state(add, "g", x, [level(n[0], 0, 5e-4, n[1])], not(v(0)), N("td")); add("F", "o", [n[2], "0"], { sw: [mem(x)], terms: v(0), g: .02 }); },
      currents: s => [0, 0, s(2)],
    }),
    REG: Object.assign({}, base, {
      name: "三端子レギュレータ", pins: [[-3, 0], [0, 2], [3, 0]], pinNames: ["入", "GND", "出"], box: [-42, -20, 42, 20], out: 2, sense: [0, 2], main: "v",
      params: [{ k: "v", label: "出力電圧", unit: "V", def: "5" }], text: p => fmt(parseNum(p.v), "V"),
      draw: () => "M-42-20H42V20H-42ZM-60 0H-42M42 0H60M0 20V40", marks: () => [[-36, 0, "IN", "r"], [36, 0, "OUT", "l"]],
      // 出力が目標より低いと、通り道を開く。入力は出力より 2V ほど高くないといけない
      lower({ add, n, N, I, pos }) {
        const m = `${I}#m`, w = 2e-3, vo = pos(N("v"), "出力電圧");
        add("D", "d", [n[0], m], { m: { is: 1e-14, n: 2.4 } }); add("F", "p", [m, n[2]], { sw: [level(n[1], -vo - 3 * w, w, n[2])], terms: v(0), g: 2 }); add("R", "iq", [n[0], n[1]], { v: 2.4e3 });
      },
      currents: s => [s(0), -s(0) - s(2), s(2)], view: [0, 8, 130, 78],
    }),
    VCVS: dep("電圧で動く電圧源", "E", { k: "v", label: "増幅の大きさ", unit: "倍", def: "10" }, "M20-13V-5M16-9H24M16 9H24",
      ({ add, n, N }) => add("E", "", n, { gain: N("v") })),
    VCCS: dep("電圧で動く電流源", "G", { k: "v", label: "gm（電流÷電圧）", unit: "S", def: "10m" }, "M20-10V5M15 1L20 8L25 1",
      ({ add, n, N }) => add("G", "", n, { gm: N("v") })),
  };
  function dep(name, prefix, par, mark, lower) {
    return Object.assign({}, base, {
      name, prefix, pins: [[1, -2], [1, 2], [-2, -1], [-2, 1]], pinNames: prefix === "G" ? ["入", "出", "制御+", "制御−"] : ["+", "−", "制御+", "制御−"], box: [-24, -28, 40, 28], lab: "", sense: [0], main: "v", params: [par],
      text: p => prefix === "G" ? fmt(parseNum(p.v), "S") : `×${p.v}`,
      draw: () => "M20-40V-20L40 0L20 20L0 0L20-20M20 20V40M-40-20H-22M-40 20H-22" + ring(-19, -20, 3) + ring(-19, 20, 3) + "M-19-11V-5M-22-8H-16M-22 9H-16" + mark,
      lower, currents: s => [s(0), -s(0), 0, 0],
    });
  }

  K.Logic = { v, add, and, not, or, or2, xor, latch, state, level, mem, sharp, output, ring, base, VDD, TD, volt, install };
  function install(parts) { for (const [k, d] of Object.entries(parts)) { if (d.chip === undefined) d.chip = true; DEFS[k] = d; if (d.sense) K.SENSE[k] = d.sense; } }
  install(T);

})(typeof self !== "undefined" ? self : globalThis);
