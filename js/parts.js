/* 工業高校の授業・実習・資格でよく出てくる部品。電池や計器、押しボタンとリレー、サイリスタ、センサ、モーターなど。
 * 中身は、circuit.js と chips.js にある基本の要素の組み合わせです。計算エンジンに特別な仕組みは足していません。 */
"use strict";
(function (root) {
  const K = root.Ckt || require("./circuit.js"), { DEFS, parseNum, fmt } = K, VT = 0.025865;
  const { v, and, not, or, or2, latch, state, level, mem, sharp, output, ring, base, VDD, TD, volt, install } = K.Logic;
  const LEAD = a => `M-40 0H${-a}M${a} 0H40`, circle = (r, x = 0, y = 0) => ring(x, y, r), f3 = (x, u) => fmt(Math.abs(x) < 1e-9 ? 0 : x, u, 3);
  // 2端子の部品。draw の線は px 単位
  const two = o => Object.assign({ chip: false, svg: true, key: "", pins: [[-2, 0], [2, 0]], pinNames: ["1", "2"], box: [-26, -18, 26, 18], sense: [0], currents: s => [s(0), -s(0)], params: [] }, o);
  const par = (k, label, unit, def, o) => Object.assign({ k, label, unit, def }, o), sel = (k, label, opts, def) => ({ k, label, type: "select", opts, def });
  const num = (p, k) => parseNum(p[k]), dioM = (is, n, rs = .05) => ({ is, n, rs });

  /* ---------- 計器 ---------- */
  // 解析した時間の後ろ半分で平均する。交流は実効値、電力は平均電力
  function mean(run, f, rms) {
    const x = run.x, t0 = x[x.length - 1] / 2; let s = 0, T = 0;
    for (let i = 1; i < x.length; i++) if (x[i - 1] >= t0) { const h = x[i] - x[i - 1], a = f(i - 1), b = f(i); T += h; s += h * (rms ? (a * a + a * b + b * b) / 3 : (a + b) / 2); }
    const m = T ? (rms ? Math.sqrt(s / T) : s / T) : 0; return Math.abs(m) < 1e-7 ? 0 : m;   // 計算の誤差は0とみなす
  }
  const METER = sel("kind", "はかるもの", [["dc", "直流"], ["ac", "交流（実効値）"]], "dc");
  const reading = (p, at, c, now, arr, u) => {
    if (p.kind !== "ac") return [`${f3(now, u)}`];
    if (!at.run || !at.run.comps.has(c.id)) return ["「時間で見る」で表示"]; const y = arr(at.run); return [`${f3(mean(at.run, i => y[i], true), u)}`];
  };
  const meter = (name, letter, r, prefix, u) => two({ name, prefix, box: [-18, -18, 18, 18], params: [METER], text: p => p.kind === "ac" ? "交流" : "", draw: () => LEAD(16) + circle(16), marks: () => [[0, 0, letter, "u"]],
    lower: ({ add, n }) => add("R", "", n, { v: r }),
    note: (V, I, p, at, c) => u === "V" ? reading(p, at, c, V(0) - V(1), r => r.diff(c.id), "V") : reading(p, at, c, I(0), r => r.pinI(c.id, 0), "A") });

  /* ---------- スイッチとリレー ---------- */
  const T_ON = par("ton", "押す時刻", "s", "1m"), T_OFF = par("toff", "はなす時刻（0なら押したまま）", "s", "2m");
  const sw = (add, id, n, p, N, inv) => add("SW", id, n, { ron: .01, roff: 1e9, inv, ton: N("ton"), toff: N("toff") });
  const when = p => `${fmt(num(p, "ton"), "s")}${num(p, "toff") > num(p, "ton") ? "〜" + fmt(num(p, "toff"), "s") : "〜"}`;
  const push = (name, inv, body) => two({ name, prefix: "PB", box: [-20, -24, 20, 8], params: [T_ON, T_OFF], main: "ton", text: when, draw: () => "M-40 0H-16M16 0H40" + circle(2.5, -14) + circle(2.5, 14) + body,
    lower: ({ add, n, N, p }) => sw(add, "", n, p, N, inv) });
  // 接点: 「切れてから、つながる」の順に動く
  const contact = (add, name, a, b, y, on) => add("F", name, [a, b], { sw: [level(y, on ? .7 : .3, .01)], terms: on ? v(0) : not(v(0)), g: 20 });
  const coilOn = (V, p) => Math.abs(V(0) - V(1)) > .5 * num(p, "vr");
  const COIL = [par("vr", "コイルの定格電圧", "V", "5"), par("r", "コイルの抵抗", "Ω", "125")];
  const coilSw = (n, vr) => [level(n[0], .7 * vr, vr / 200, n[1]), level(n[1], .7 * vr, vr / 200, n[0]), level(n[0], .2 * vr, vr / 200, n[1]), level(n[1], .2 * vr, vr / 200, n[0])];
  const pole = (x, on) => `M${x} 60V24L${on ? x + 19 : x - 19}-18M${x - 20}-60V-22M${x + 20}-60V-22` + circle(3, x, 24) + circle(3, x - 20, -20) + circle(3, x + 20, -20);

  /* ---------- サイリスタの仲間 ---------- */
  // いちど点弧すると、電流がなくなるまで流れ続ける。set / hold は [スイッチ…] と論理式
  function fire(add, I, m, k, sw, set, hold) {
    const x = `${I}#x`, y = `${I}#y`, q = sw.length; state(add, "g", x, [...sw, mem(x)], or2(set, and(not(set), and(hold, v(q)))), 2e-6);
    state(add, "y", y, [sharp(x)], v(0), 2e-6); add("F", "s", [m, k], { sw: [sharp(y)], terms: v(0), g: 5 }); add("C", "j", [m, k], { v: 1e-10 });
  }

  /* ---------- フリップフロップ ---------- */
  // クロックの下がる瞬間に動く。next は、いまの状態 Q と入力から、つぎの状態をつくる論理式
  function flop({ add, I, vdd, td, ckPin, clrPin, inputs, next, q, qb }) {
    const [ck, m, s, a, b] = ["ck", "m", "q", "a", "b"].map(k => `${I}#${k}`), H = n => level(n, vdd / 2, vdd / 100), k = inputs.length;
    add("V", "vd", [`${I}#vd`, "0"], { src: { kind: "dc", dc: vdd } }); add("R", "pu", [`${I}#vd`, clrPin], { v: 1e5 });
    state(add, "k", ck, [level(ckPin, .55 * vdd, vdd / 200), level(ckPin, .45 * vdd, vdd / 200), mem(ck)], latch(v(0), not(v(1)), v(2)), td);
    state(add, "m", m, [...inputs.map(H), level(ck, .7, .02), mem(m), mem(s), H(clrPin)], and(v(k + 3), or2(and(v(k), next(v(k + 2))), and(not(v(k)), v(k + 1)))), td);
    state(add, "q", s, [level(ck, .3, .02), mem(m), mem(s), H(clrPin)], and(v(3), or2(and(not(v(0)), v(1)), and(v(0), v(2)))), td);
    state(add, "a", a, [sharp(s)], v(0), td / 10); state(add, "b", b, [sharp(s)], not(v(0)), td / 10);
    output(add, "y", a, q, vdd, I); output(add, "z", b, qb, vdd, I);
  }
  const SEG = { a: "M-13-30H13", b: "M15-28V-2", c: "M15 2V28", d: "M-13 30H13", e: "M-15 2V28", f: "M-15-28V-2", g: "M-13 0H13" };
  const DIGIT = ["abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abcdfg"];
  const digit = (V, p) => { const h = parseNum(p.vdd) / 2; return [0, 1, 2, 3].reduce((s, i) => s + (V(i) > h ? 1 << i : 0), 0); };

  const lux = (def = "1000") => par("lx", "明るさ", "lx", def), arrows = (x, y) => `M${x - 14} ${y - 12}L${x - 4} ${y - 2}M${x - 4} ${y - 8}V${y - 2}H${x - 10}M${x - 4} ${y - 16}L${x + 6} ${y - 6}M${x + 6} ${y - 12}V${y - 6}H${x}`;
  const BOXR = LEAD(24) + "M-24-9H24V9H-24Z";
  const acSrc = (rms, f, deg = 0) => { const T = 1 / f; return { kind: "sin", dc: 0, vo: 0, va: rms * Math.SQRT2, freq: f, td: -((((deg % 360) + 360) % 360) / 360) * T, ac: rms }; };
  const DIO = (x, y, up) => up ? `M${x - 7} ${y + 6}H${x + 7}L${x} ${y - 6}ZM${x - 7} ${y - 6}H${x + 7}` : `M${x - 7} ${y - 6}H${x + 7}L${x} ${y + 6}ZM${x - 7} ${y + 6}H${x + 7}`;

  const T = {
    /* 電源と計器 */
    BAT: two({ name: "電池", prefix: "E", pins: [[0, -2], [0, 2]], pinNames: ["+", "−"], box: [-18, -10, 18, 10], main: "v", params: [par("v", "起電力", "V", "1.5"), par("r", "内部抵抗", "Ω", "0.5")], text: p => fmt(num(p, "v"), "V"),
      draw: () => "M0-40V-5M0 5V40M-16-5H16M-8 5H8M10-15H16M13-18V-12",
      lower({ add, n, N, I }) { const r = Math.max(N("r"), 1e-6); add("V", "e", [`${I}#e`, n[1]], { src: { kind: "dc", dc: N("v"), ac: 0 } }); add("R", "r", [n[0], `${I}#e`], { v: r }); } }),
    ACV: two({ name: "交流電源", prefix: "V", pins: [[0, -2], [0, 2]], pinNames: ["1", "2"], box: [-19, -19, 19, 19], main: "v", ac: true, params: [par("v", "電圧（実効値）", "V", "100"), par("freq", "周波数", "Hz", "50"), par("ph", "位相", "°", "0")],
      text: p => `${fmt(num(p, "v"), "V")} ${fmt(num(p, "freq"), "Hz")}${num(p, "ph") ? ` ${num(p, "ph")}°` : ""}`, draw: () => "M0-40V-18M0 18V40" + circle(18) + "M-10 0C-7-11-3-11 0 0S7 11 10 0",
      lower({ add, n, N, pos }) { add("V", "", n, { src: acSrc(N("v"), pos(N("freq"), "周波数"), N("ph")) }); } }),
    AC3: Object.assign({}, base, { name: "三相交流電源", prefix: "V", ac: true, pins: [[3, -2], [3, 0], [3, 2], [0, 4]], pinNames: ["U", "V", "W", "N"], box: [-40, -52, 40, 52], labX: 8, sense: [0, 1, 2], nc: [3], main: "v",
      params: [par("v", "線間電圧（実効値）", "V", "200"), par("freq", "周波数", "Hz", "50")], text: p => `${fmt(num(p, "v"), "V")} ${fmt(num(p, "freq"), "Hz")}`,
      draw: () => "M-40-52H40V52H-40ZM40-40H60M40 0H60M40 40H60M0 52V80" + circle(14, -14, 0) + "M-22 0C-20-8-16-8-14 0S-8 8-6 0", marks: () => [[34, -40, "U", "l"], [34, 0, "V", "l"], [34, 40, "W", "l"], [0, 42, "N", "u"], [-14, -26, "3〜", "u"]],
      lower({ add, n, N, pos }) { const f = pos(N("freq"), "周波数"); ["u", "v", "w"].forEach((k, i) => add("V", k, [n[i], n[3]], { src: acSrc(N("v") / Math.sqrt(3), f, -120 * i) })); add("R", "n", [n[3], "0"], { v: 1e6 }); },
      note: (V, I) => [], currents: s => [s(0), s(1), s(2), -s(0) - s(1) - s(2)], view: [8, 14, 130, 150] }),
    VM: meter("電圧計", "V", 1e7, "VM", "V"), AM: meter("電流計", "A", 1e-3, "AM", "A"),
    WM: Object.assign({}, base, { name: "電力計", prefix: "W", pins: [[-2, 0], [2, 0], [0, 2]], pinNames: ["電源", "負荷", "電圧"], box: [-18, -18, 18, 18], labX: 20, sense: [0], params: [],
      draw: () => LEAD(16) + circle(16) + "M0 16V40", marks: () => [[0, 0, "W", "u"]], lower({ add, n }) { add("R", "i", [n[0], n[1]], { v: 1e-3 }); add("R", "v", [n[1], n[2]], { v: 1e7 }); },
      note(V, I, p, at, c) { const r = at.run; if (!r || !r.comps.has(c.id)) return [f3((V(1) - V(2)) * I(0), "W")]; const a = r.pinV(c.id, 1), b = r.pinV(c.id, 2), i = r.pinI(c.id, 0); return [`平均 ${f3(mean(r, k => (a[k] - b[k]) * i[k]), "W")}`]; }, currents: s => [s(0), -s(0), 0], view: [0, 8, 110, 76] }),

    /* 負荷 */
    LAMP: two({ name: "電球", prefix: "LA", box: [-18, -18, 18, 18], main: "v", params: [par("v", "定格電圧", "V", "6"), par("w", "定格電力", "W", "1")], text: p => `${fmt(num(p, "v"), "V")} ${fmt(num(p, "w"), "W")}`,
      draw: () => LEAD(16) + circle(16) + "M-11.3-11.3L11.3 11.3M11.3-11.3L-11.3 11.3", live: (V, I, p) => ({ x: 0, y: 0, r: 26, k: Math.min(1, (V(0) - V(1)) ** 2 / num(p, "v") ** 2) }),
      lower({ add, n, N, pos }) { add("R", "", n, { v: pos(N("v"), "定格電圧") ** 2 / pos(N("w"), "定格電力") }); } }),
    MOTOR: two({ name: "直流モーター", prefix: "M", box: [-20, -20, 20, 20], main: "v", params: [par("v", "定格電圧", "V", "12"), par("rpm", "無負荷の回転数", "回/分", "6000"), par("r", "巻線の抵抗", "Ω", "5"), par("load", "負荷", "%", "20", { type: "range" })],
      text: p => fmt(num(p, "v"), "V"), draw: () => "M-40 0H-18M18 0H40" + circle(18), marks: () => [[0, 0, "M", "u"]],
      // 回る速さを電圧 w (1V = 1rad/s) で表す。電流がトルクになり、速さに比例した逆起電力が出る
      lower({ add, n, N, I, pos }) {
        const r = pos(N("r"), "巻線の抵抗"), w0 = pos(N("rpm"), "回転数") * Math.PI / 30, k = pos(N("v"), "定格電圧") / w0, w = `${I}#w`, a = `${I}#a`, b = `${I}#b`;
        add("R", "r", [n[0], a], { v: r }); add("L", "l", [a, b], { v: r * 2e-4 }); add("R", "i", [a, b], { v: 50 * r }); add("E", "e", [b, n[1], w, "0"], { gain: k });
        add("G", "t", ["0", w, n[0], a], { gm: k / r }); add("C", "j", [w, "0"], { v: .05 * k * k / r }); add("R", "f", [w, "0"], { v: w0 / k / (.05 + .45 * Math.min(100, Math.max(0, N("load"))) / 100) });
      },
      note: (V, I, p) => { const k = num(p, "v") / num(p, "rpm"), n = (V(0) - V(1) - I(0) * num(p, "r")) / k; return [Math.abs(n) < 1 ? "停止" : `${n > 0 ? "正転" : "逆転"} ${Math.abs(n).toPrecision(3) * 1}回/分`, f3(I(0), "A")]; } }),
    BUZ: two({ name: "ブザー", prefix: "BZ", box: [-18, -22, 18, 8], params: [par("v", "定格電圧", "V", "5"), par("r", "抵抗", "Ω", "250")], text: () => "", draw: () => "M-40 0H-8V-4M8-4V0H40M-16-4H16A16 16 0 0 0-16-4", lower: ({ add, n, N }) => add("R", "", n, { v: N("r") }),
      note: (V, I, p) => [Math.abs(V(0) - V(1)) > .5 * num(p, "v") ? "鳴っている" : "止まっている"] }),
    SP: two({ name: "スピーカー", prefix: "SP", box: [-14, -24, 14, 10], main: "v", params: [par("v", "インピーダンス", "Ω", "8")], draw: () => "M-40 0H-8M8 0H40M-8-6H8V6H-8ZM-8-6L-14-22H14L8-6", lower: ({ add, n, N }) => add("R", "", n, { v: N("v") }) }),
    FUSE: two({ name: "ヒューズ", prefix: "F", box: [-22, -9, 22, 9], main: "v", params: [par("v", "切れる電流", "A", "1")], text: p => fmt(num(p, "v"), "A"), draw: () => LEAD(20) + "M-20-8H20V8H-20ZM-20 0H20",
      lower({ add, n, N, I, pos }) { const i = pos(N("v"), "切れる電流") * .02, m = `${I}#m`, x = `${I}#x`; add("R", "r", [n[0], m], { v: .02 }); state(add, "g", x, [level(n[0], i, i / 100, m), level(m, i, i / 100, n[0]), mem(x)], or(or(v(0), v(1)), v(2)), 1e-4); add("F", "s", [m, n[1]], { sw: [sharp(x)], terms: not(v(0)), g: 50 }); },
      note: (V, I, p) => [Math.abs(V(0) - V(1)) > Math.max(.2, 2 * .04 * num(p, "v")) ? "切れた" : f3(I(0), "A")] }),
    CP: two({ name: "電解コンデンサ", prefix: "C", pinNames: ["+", "−"], box: [-12, -15, 12, 15], main: "v", params: [par("v", "容量", "F", "100u")], draw: () => "M-40 0H-5M5 0H40M-5-14V14M5-14V14M-17-11H-11M-14-14V-8", lower: ({ add, n, N }) => add("C", "", n, { v: N("v") }), tikz: "eC" }),
    VC: two({ name: "可変コンデンサ", prefix: "VC", box: [-14, -16, 14, 16], main: "v", params: [par("v", "最大の容量", "F", "300p"), par("pos", "つまみの位置", "%", "50", { type: "range" })], text: p => `${fmt(num(p, "v") * num(p, "pos") / 100, "F", 3)}`,
      draw: () => LEAD(5) + "M-5-14V14M5-14V14M-15 15L15-15M15-15H8M15-15V-8", lower: ({ add, n, N }) => add("C", "", n, { v: Math.max(1e-15, N("v") * N("pos") / 100) }), tikz: "vC" }),
    XTAL: two({ name: "水晶振動子", prefix: "X", box: [-14, -16, 14, 16], main: "v", params: [par("v", "共振周波数", "Hz", "4M")], text: p => fmt(num(p, "v"), "Hz"), draw: () => LEAD(12) + "M-12-11V11M12-11V11M-6-14H6V14H-6Z",
      lower({ add, n, N, I, pos }) { const f = pos(N("v"), "共振周波数"), c = 2e-14, l = 1 / ((2 * Math.PI * f) ** 2 * c), a = `${I}#a`, b = `${I}#b`; add("L", "l", [n[0], a], { v: l }); add("C", "c", [a, b], { v: c }); add("R", "r", [b, n[1]], { v: Math.sqrt(l / c) / 2e4 }); add("C", "p", n, { v: 5e-12 }); } }),
    XFC: Object.assign({}, base, { name: "センタタップ付きトランス", prefix: "T", pins: [[-2, -2], [-2, 2], [2, -2], [2, 0], [2, 2]], pinNames: ["1", "2", "3", "中点", "4"], box: [-24, -46, 24, 46], labX: 0, sense: [0, 2, 4], main: "n",
      params: [par("n", "巻数比（2次の片側÷1次）", "", "0.12"), par("l1", "1次側のインダクタンス", "H", "10")], text: p => `1 : ${p.n}＋${p.n}`,
      draw: () => "M-40-40H-14V-28a7 7 0 0 1 0 14a7 7 0 0 1 0 14a7 7 0 0 1 0 14a7 7 0 0 1 0 14V40H-40M40-40H14V-32a8 8 0 0 0 0 16a8 8 0 0 0 0 16H40M14 0a8 8 0 0 0 0 16a8 8 0 0 0 0 16V40H40M-3-34V34M3-34V34",
      // 理想トランス: 2次の電圧は巻数比倍、2次の電流が1次へ映る。巻線の抵抗で電流を測る
      lower({ add, n, N, I, pos }) { const k = pos(N("n"), "巻数比"), r = .1; add("L", "m", [`${I}#m`, n[1]], { v: pos(N("l1"), "インダクタンス") }); add("R", "rm", [n[0], `${I}#m`], { v: 1 });
        [[n[2], n[3], "a"], [n[3], n[4], "b"]].forEach(([p, q, s]) => { const e = `${I}#${s}`; add("E", "e" + s, [e, q, n[0], n[1]], { gain: k }); add("R", "r" + s, [e, p], { v: r }); add("G", "g" + s, [n[0], n[1], e, p], { gm: k / r }); }); },
      currents: s => [s(0), -s(0), s(2), -s(2) - s(4), s(4)], note: () => [], view: [0, 0, 100, 96] }),

    /* スイッチとリレー */
    PBA: push("押しボタン（a接点）", false, "M-16-10H16M0-10V-20M-6-20H6"), PBB: push("押しボタン（b接点）", true, "M-16 4H16M0 4V-20M-6-20H6"),
    SPDT: Object.assign({}, base, { name: "切替スイッチ（3路）", prefix: "S", pins: [[-2, 0], [2, -1], [2, 1]], pinNames: ["0", "1", "3"], box: [-20, -26, 20, 26], labX: 0, sense: [1, 2], nc: [1, 2], params: [T_ON, par("toff", "もどす時刻（0ならもどさない）", "s", "0")].map((p, i) => i ? p : Object.assign({}, p, { label: "切りかえる時刻" })),
      text: when, draw: () => "M-40 0H-16M16-20H40M16 20H40M-13-2L13-18" + circle(3, -14, 0) + circle(3, 14, -20) + circle(3, 14, 20), lower({ add, n, N, p }) { sw(add, "a", [n[0], n[1]], p, N, true); sw(add, "b", [n[0], n[2]], p, N, false); }, note: () => [], currents: s => [-s(1) - s(2), s(1), s(2)], view: [0, 0, 100, 80] }),
    SW4: Object.assign({}, base, { name: "4路スイッチ", prefix: "S", pins: [[-2, -1], [-2, 1], [2, -1], [2, 1]], pinNames: ["1", "3", "2", "4"], box: [-20, -28, 20, 28], labX: 0, sense: [0, 1, 2], params: [Object.assign({}, T_ON, { label: "切りかえる時刻" }), par("toff", "もどす時刻（0ならもどさない）", "s", "0")],
      text: when, draw: () => "M-40-20H-16M-40 20H-16M16-20H40M16 20H40M-11-20H11M-11 20H11M-20-28H20V28H-20Z" + circle(3, -14, -20) + circle(3, -14, 20) + circle(3, 14, -20) + circle(3, 14, 20), lower({ add, n, N, p }) { sw(add, "a", [n[0], n[2]], p, N, true); sw(add, "b", [n[1], n[3]], p, N, true); sw(add, "c", [n[0], n[3]], p, N, false); sw(add, "d", [n[1], n[2]], p, N, false); }, note: () => [], currents: s => [s(0), s(1), s(2), -s(0) - s(1) - s(2)], view: [0, 0, 100, 80] }),
    RELAY: Object.assign({}, base, { name: "リレー（2c接点）", prefix: "RY", pins: [[-4, -3], [-4, 3], [0, 3], [-1, -3], [1, -3], [4, 3], [3, -3], [5, -3]], pinNames: ["コイル+", "コイル−", "COM1", "NC1", "NO1", "COM2", "NC2", "NO2"], box: [-98, -36, 108, 36], lab: "coil", sense: [0, 3, 4, 6, 7], nc: [2, 3, 4, 5, 6, 7],
      params: COIL, main: "vr", text: p => fmt(num(p, "vr"), "V"), on: coilOn, draw: s => "M-80-60V-16M-80 16V60M-96-16H-64V16H-96Z" + pole(0, s.on) + pole(80, s.on) + "M-64 0H-54M-46 0H-36M-28 0H-18M20 0H30M38 0H48M54 0H62",
      lower({ add, n, N, I, pos }) { const vr = pos(N("vr"), "定格電圧"), x = `${I}#x`; add("R", "c", [n[0], n[1]], { v: pos(N("r"), "コイルの抵抗") }); state(add, "g", x, [...coilSw(n, vr), mem(x)], latch(or2(v(0), v(1)), not(or2(v(2), v(3))), v(4)), 1e-3); state(add, "y", `${I}#y`, [sharp(x)], v(0), 1e-3);
        contact(add, "a", n[2], n[3], `${I}#y`, false); contact(add, "b", n[2], n[4], `${I}#y`, true); contact(add, "d", n[5], n[6], `${I}#y`, false); contact(add, "e", n[5], n[7], `${I}#y`, true); },
      note: (V, I, p) => [coilOn(V, p) ? "動作中" : "復帰"], currents: s => [s(0), -s(0), -s(3) - s(4), s(3), s(4), -s(6) - s(7), s(6), s(7)], view: [10, 0, 230, 136] }),
    TLR: Object.assign({}, base, { name: "オンディレイタイマ", prefix: "TLR", pins: [[-4, -3], [-4, 3], [0, 3], [-1, -3], [1, -3]], pinNames: ["コイル+", "コイル−", "COM", "NC", "NO"], box: [-98, -36, 28, 36], lab: "coil", sense: [0, 3, 4], nc: [2, 3, 4], main: "t",
      params: [par("t", "動くまでの時間", "s", "1"), ...COIL], text: p => fmt(num(p, "t"), "s"), draw: () => "M-80-60V-16M-80 16V60M-96-16H-64V16H-96Z" + pole(0) + "M-64 0H-54M-46 0H-36M-28 0H-18", marks: () => [[-80, 0, "T", "u"]],
      // コイルに電圧がかかっている間だけ時間をはかり、切れたらすぐにもどる
      lower({ add, n, N, I, pos }) { const vr = pos(N("vr"), "定格電圧"), t = pos(N("t"), "時間"), x = `${I}#x`, w = `${I}#w`, z = `${I}#z`, C = 1e-6; add("R", "c", [n[0], n[1]], { v: pos(N("r"), "コイルの抵抗") }); state(add, "g", x, [...coilSw(n, vr), mem(x)], latch(or2(v(0), v(1)), not(or2(v(2), v(3))), v(4)), 1e-3);
        add("F", "w", ["0", w], { sw: [sharp(x)], terms: v(0), i0: C / t }); add("C", "w", [w, "0"], { v: C }); add("F", "wr", [w, "0"], { sw: [sharp(x)], terms: not(v(0)), g: C / 1e-3 }); add("F", "wl", [w, "0"], { sw: [level(w, 1.5, .02)], terms: v(0), g: 10 * C / t });
        state(add, "z", z, [level(w, 1, .002), sharp(x), mem(z)], and(v(1), or(v(0), v(2))), 1e-3); state(add, "y", `${I}#y`, [sharp(z)], v(0), 1e-3); contact(add, "a", n[2], n[3], `${I}#y`, false); contact(add, "b", n[2], n[4], `${I}#y`, true); },
      note: () => [], currents: s => [s(0), -s(0), -s(3) - s(4), s(3), s(4)], view: [-34, 0, 150, 136] }),

    /* ダイオードとトランジスタの仲間 */
    BRIDGE: Object.assign({}, base, { name: "ブリッジダイオード", prefix: "DB", pins: [[-3, 0], [3, 0], [0, -3], [0, 3]], pinNames: ["〜1", "〜2", "+", "−"], box: [-42, -42, 42, 42], labX: 26, sense: [0, 1, 2], params: [], text: () => "",
      draw: () => "M-60 0H-42M42 0H60M0-60V-42M0 42V60M-42 0L0-42L42 0L0 42ZM-9-7L9-7L0 7ZM-9 7H9", marks: () => [[-26, 0, "〜", "u"], [27, 0, "〜", "u"], [0, -23, "+", "u"], [0, 25, "−", "u"]],
      lower({ add, n }) { const m = { is: 7e-9, rs: .03, n: 1.8, cjo: 1e-11, vj: 1, m: .44, tt: 1e-7 }; add("D", "a", [n[0], n[2]], { m }); add("D", "b", [n[1], n[2]], { m }); add("D", "c", [n[3], n[0]], { m }); add("D", "d", [n[3], n[1]], { m }); }, note: () => [], currents: s => [s(0), s(1), s(2), -s(0) - s(1) - s(2)], view: [0, 0, 124, 124] }),
    VARI: two({ name: "可変容量ダイオード", prefix: "D", pinNames: ["A", "K"], box: [-12, -13, 18, 13], main: "v", params: [par("v", "0Vのときの容量", "F", "100p")], draw: () => "M-40 0H-9M15 0H40M9-11V11M15-11V11M9 0", fill: "M-9-11V11L9 0Z", lower: ({ add, n, N }) => add("D", "", n, { m: { is: 1e-14, n: 1, rs: 1, cjo: N("v"), vj: .7, m: .5 } }) }),
    VAR: two({ name: "バリスタ", prefix: "RV", main: "v", params: [par("v", "バリスタ電圧", "V", "27")], text: p => fmt(num(p, "v"), "V"), draw: () => BOXR + "M-20 16H-12L12-16H20", lower({ add, n, N, I }) { const m = { is: 1e-14, n: 1, rs: .1, bv: Math.max(.5, N("v") - .7), ibv: 1e-3 }; add("D", "a", [n[0], `${I}#m`], { m }); add("D", "b", [n[1], `${I}#m`], { m }); } }),
    NJF: jfet("接合形FET（Nチャネル）", 1), PJF: jfet("接合形FET（Pチャネル）", -1),
    IGBT: Object.assign({}, base, { name: "IGBT", prefix: "Q", pins: [[1, -2], [-2, 0], [1, 2]], pinNames: ["C", "G", "E"], box: [-20, -22, 24, 22], lab: "", sense: [0, 1], main: "vto", params: [par("vto", "しきい値電圧", "V", "5")], text: p => `Vth ${p.vto} V`, draw: () => "M-40 0H-14M-14-13V13M-7-16V16M-7-8L20-20V-40M-7 8L20 20V40M12 20L20 20L16 13",
      lower({ add, n, N, I }) { const m = `${I}#m`; add("D", "d", [n[0], m], { m: { is: 1e-12, n: 1.3, rs: .02 } }); add("M", "m", [m, n[1], n[2]], { pol: 1, m: { vto: N("vto"), kp: 5, lambda: .005 } }); add("C", "g", [n[1], n[2]], { v: 1e-9 }); }, note: (V, I) => [`Ic ${f3(I(0), "A")}`, `Vce ${f3(V(0) - V(2), "V")}`], currents: s => [s(0), s(1), -s(0) - s(1)], view: [0, 0, 100, 90] }),
    SCR: Object.assign({}, base, { name: "サイリスタ（SCR）", prefix: "SCR", pins: [[0, -2], [0, 2], [2, 1]], pinNames: ["A", "K", "G"], box: [-14, -14, 16, 14], lab: "left", sense: [0, 2], params: [par("igt", "点弧に必要なゲート電流", "A", "5m")], text: () => "", fill: "M-11-9H11L0 9Z", draw: () => "M0-40V40M-12 9H12M4 9L16 20H40",
      lower({ add, n, N, I }) { const m = `${I}#m`, g = `${I}#g1`; add("D", "d", [n[0], m], { m: dioM(1e-12, 1.4, .02) }); add("D", "dg", [n[2], g], { m: dioM(1e-14, 1, 1) }); add("R", "rg", [g, n[1]], { v: 47 }); const th = N("igt") * 47;
        fire(add, I, m, n[1], [level(g, th, th / 50, n[1]), level(n[0], .7, .02, n[1]), level(m, 1e-3, 1e-4, n[1])], and(v(0), v(1)), v(2)); }, note: (V, I) => [f3(I(0), "A")], currents: s => [s(0), -s(0) - s(2), s(2)], view: [6, 0, 100, 90] }),
    TRIAC: Object.assign({}, base, { name: "トライアック", prefix: "TR", pins: [[0, -2], [0, 2], [2, 1]], pinNames: ["T2", "T1", "G"], box: [-20, -14, 20, 14], lab: "left", sense: [0, 2], params: [par("igt", "点弧に必要なゲート電流", "A", "10m")], text: () => "", fill: "M-19 9H1L-9-9ZM-1-9H19L9 9Z", draw: () => "M0-40V-9M0 9V40M-20-9H20M-20 9H20M8 9L18 20H40",
      lower({ add, n, N, I }) { const m = `${I}#m`, g = `${I}#g1`, d = dioM(1e-12, 1.4, .02), e = dioM(1e-14, 1, 1), th = N("igt") * 47; add("D", "d", [n[0], m], { m: d }); add("D", "e", [m, n[0]], { m: d }); add("D", "f", [n[2], g], { m: e }); add("D", "h", [g, n[2]], { m: e }); add("R", "rg", [g, n[1]], { v: 47 });
        fire(add, I, m, n[1], [level(g, th, th / 50, n[1]), level(n[1], th, th / 50, g), level(m, 1e-3, 1e-4, n[1]), level(n[1], 1e-3, 1e-4, m)], or2(v(0), v(1)), or2(v(2), v(3))); }, note: (V, I) => [f3(I(0), "A")], currents: s => [s(0), -s(0) - s(2), s(2)], view: [6, 0, 100, 90] }),
    DIAC: two({ name: "ダイアック", prefix: "DA", box: [-14, -20, 14, 20], main: "v", params: [par("v", "ブレークオーバ電圧", "V", "32")], text: p => fmt(num(p, "v"), "V"), fill: "M-9-19V-1L9-10ZM9 1V19L-9 10Z", draw: () => LEAD(9) + "M-9-20V20M9-20V20",
      lower({ add, n, N, I }) { const m = `${I}#m`, d = dioM(1e-12, 1.4, 1), vb = N("v"); add("D", "a", [n[0], m], { m: d }); add("D", "b", [m, n[0]], { m: d }); fire(add, I, m, n[1], [level(n[0], vb, vb / 500, n[1]), level(n[1], vb, vb / 500, n[0]), level(m, 5e-4, 5e-5, n[1]), level(n[1], 5e-4, 5e-5, m)], or2(v(0), v(1)), or2(v(2), v(3))); } }),

    /* 光・温度 */
    CDS: two({ name: "CdS（光で変わる抵抗）", prefix: "CDS", box: [-26, -28, 26, 10], main: "lx", params: [lux("100"), par("r", "10 lx のときの抵抗", "Ω", "20k")], text: p => `${fmt(num(p, "lx"), "lx")}`, draw: () => BOXR + arrows(4, -12), lower: ({ add, n, N }) => add("R", "", n, { v: N("r") * Math.pow(10 / Math.max(.01, N("lx")), .7) }) }),
    THERM: two({ name: "サーミスタ", prefix: "TH", main: "tc", params: [par("tc", "温度", "℃", "25"), par("r", "25℃のときの抵抗", "Ω", "10k"), par("b", "B定数", "K", "3435")], text: p => `${p.tc}℃`, draw: () => BOXR + "M-20 16H-12L12-16", lower: ({ add, n, N }) => add("R", "", n, { v: N("r") * Math.exp(N("b") * (1 / (Math.max(-200, N("tc")) + 273.15) - 1 / 298.15)) }) }),
    PD: two({ name: "ホトダイオード", prefix: "PD", pinNames: ["A", "K"], box: [-12, -28, 12, 13], main: "lx", params: [lux()], text: p => fmt(num(p, "lx"), "lx"), fill: "M-9-11V11L9 0Z", draw: () => LEAD(9) + "M9-11V11" + arrows(4, -13), lower({ add, n, N }) { add("D", "", n, { m: { is: 1e-11, n: 1.2, rs: 10, cjo: 5e-11 } }); add("I", "p", [n[1], n[0]], { src: { kind: "dc", dc: N("lx") * 5e-8, ac: 0 } }); } }),
    PT: two({ name: "ホトトランジスタ", prefix: "PT", chip: true, lab: "", pins: [[1, -2], [1, 2]], pinNames: ["C", "E"], box: [-28, -24, 28, 24], main: "lx", params: [lux()], text: p => fmt(num(p, "lx"), "lx"), draw: () => "M-6-14V14M-6-6L20-20V-40M-6 6L20 20V40M12 19L20 20L16 12" + circle(24, 4) + arrows(-18, 4),
      lower({ add, n, N, I }) { add("Q", "q", [n[0], `${I}#b`, n[1]], { pol: 1, m: { is: 1e-14, bf: 500, br: 2, vaf: 100, cjc: 5e-12, cje: 1e-11 } }); add("I", "p", [n[0], `${I}#b`], { src: { kind: "dc", dc: N("lx") * 1e-8, ac: 0 } }); }, note: (V, I) => [f3(I(0), "A")] }),
    PC: Object.assign({}, base, { name: "ホトカプラ", prefix: "PC", pins: [[-3, -1], [-3, 1], [3, -1], [3, 1]], pinNames: ["A", "K", "C", "E"], box: [-42, -34, 42, 34], labX: 0, sense: [0, 2], params: [par("ctr", "伝わる割合（CTR）", "%", "100")], text: () => "",
      draw: () => "M-42-34H42V34H-42ZM-60-20H-26V20H-60M-34-7H-18L-26 7ZM-34 7H-18M60-20H30L18-7M18 7L30 20H60M18-14V14M24 20H30V14M-12-4L4-4M0-8L4-4L0 0M-12 6H4M0 2L4 6L0 10", live: (V, I) => ({ x: -26, y: 0, r: 14, k: Math.min(1, I(0) / .01) }),
      lower({ add, n, N, I }) { const k = `${I}#k`, b = `${I}#b`; add("D", "d", [n[0], k], { m: { is: 1e-15, n: 1.6, rs: 2, cjo: 3e-11 } }); add("R", "r", [k, n[1]], { v: 1 }); add("Q", "q", [n[2], b, n[3]], { pol: 1, m: { is: 1e-14, bf: 300, br: 2, vaf: 100, cjc: 5e-12, cje: 1e-11 } }); add("G", "g", [n[2], b, k, n[1]], { gm: N("ctr") / 100 / 300 }); },
      note: (V, I) => [`If ${f3(I(0), "A")}`, `Ic ${f3(I(2), "A")}`], currents: s => [s(0), -s(0), s(2), -s(2)], view: [0, 0, 130, 84] }),
    SOLAR: two({ name: "太陽電池", prefix: "SC", pins: [[0, -2], [0, 2]], pinNames: ["+", "−"], box: [-20, -20, 20, 20], main: "lt", params: [par("lt", "日の当たり方", "%", "100", { type: "range" }), par("v", "開放電圧", "V", "6"), par("i", "短絡電流", "A", "100m")], text: p => `${fmt(num(p, "v"), "V")} ${p.lt}%`, draw: () => "M0-40V-5M0 5V40M-13-5H13M-7 5H7" + circle(20) + "M-34-24L-22-14M-22-20V-14H-28",
      lower({ add, n, N, pos }) { const i = pos(N("i"), "短絡電流"), vo = pos(N("v"), "開放電圧"); add("I", "p", [n[1], n[0]], { src: { kind: "dc", dc: i * N("lt") / 100, ac: 0 } }); add("D", "d", [n[0], n[1]], { m: { is: i * 1e-8, n: vo / (VT * Math.log(1e8)), rs: 0 } }); } }),

    /* デジタルと演算 */
    BUF: Object.assign({}, base, { name: "バッファ", pins: [[-2, 0], [2, 0]], pinNames: ["入", "出"], box: [-22, -18, 22, 18], labX: 0, own: true, out: 1, sense: [1], self: true, params: [VDD, TD], text: volt, draw: () => "M-40 0H-16M-16-17V17L15 0ZM15 0H40", state: at => at(1),
      lower({ add, n, N, I, pos }) { const vdd = pos(N("vdd"), "電源電圧"), x = `${I}#x`; state(add, "g", x, [level(n[0], vdd / 2, vdd / 100)], v(0), N("td")); output(add, "q", x, n[1], vdd, I); }, currents: s => [0, s(1)] }),
    RSFF: Object.assign({}, base, { name: "RSフリップフロップ", pins: [[-3, -1], [-3, 1], [3, -1], [3, 1]], pinNames: ["S", "R", "Q", "Q̅"], box: [-36, -36, 36, 36], own: true, out: 2, sense: [2, 3], nc: [2, 3], self: true, params: [VDD, TD], text: volt, draw: () => "M-36-36H36V36H-36ZM-60-20H-36M-60 20H-36M36-20H60M36 20H60",
      marks: () => [[-30, -20, "S", "r"], [-30, 20, "R", "r"], [30, -20, "Q", "l"], [30, 20, "Q", "l", 1]], state: at => at(2), stateName: "Q ",
      lower({ add, n, N, I, pos }) { const vdd = pos(N("vdd"), "電源電圧"), H = k => level(n[k], vdd / 2, vdd / 100), x = `${I}#x`; state(add, "g", x, [H(0), H(1), mem(x)], and(not(v(1)), or(v(0), v(2))), N("td") / 2); state(add, "a", `${I}#a`, [sharp(x)], v(0), N("td") / 2); state(add, "b", `${I}#b`, [sharp(x)], not(v(0)), N("td") / 2); output(add, "y", `${I}#a`, n[2], vdd, I); output(add, "z", `${I}#b`, n[3], vdd, I); },
      currents: s => [0, 0, s(2), s(3)], view: [0, 0, 130, 90] }),
    JKFF: Object.assign({}, base, { name: "JKフリップフロップ", pins: [[-3, -2], [-3, 0], [-3, 2], [3, -2], [3, 2], [0, 4]], pinNames: ["J", "CK", "K", "Q", "Q̅", "R̅"], box: [-36, -54, 36, 54], own: true, out: 3, sense: [3, 4], nc: [3, 4, 5], self: true, params: [VDD, TD], text: volt,
      draw: () => "M-36-54H36V54H-36ZM-60-40H-36M-60 0H-44M-60 40H-36M36-40H60M36 40H60M-36-8L-24 0L-36 8M0 62V80" + ring(-40, 0) + ring(0, 58), marks: () => [[-30, -40, "J", "r"], [-30, 40, "K", "r"], [30, -40, "Q", "l"], [30, 40, "Q", "l", 1], [0, 44, "R", "u", 1]], state: at => at(3), stateName: "Q ",
      lower({ add, n, N, I, pos }) { flop({ add, I, vdd: pos(N("vdd"), "電源電圧"), td: N("td") / 3, ckPin: n[1], clrPin: n[5], inputs: [n[0], n[2]], next: q => or2(and(v(0), not(q)), and(not(v(1)), q)), q: n[3], qb: n[4] }); }, currents: s => [0, 0, 0, s(3), s(4), 0], view: [0, 12, 130, 144] }),
    SEG7: Object.assign({}, base, { name: "7セグ表示器（BCD入力）", prefix: "DS", pins: [[-3, 3], [-3, 1], [-3, -1], [-3, -3]], pinNames: ["A(1)", "B(2)", "C(4)", "D(8)"], box: [-42, -72, 42, 72], labX: 0, own: true, self: true, params: [VDD], text: volt,
      draw: () => "M-42-72H42V72H-42ZM-60 60H-42M-60 20H-42M-60-20H-42M-60-60H-42", marks: () => [[-36, 60, "A", "r"], [-36, 20, "B", "r"], [-36, -20, "C", "r"], [-36, -60, "D", "r"]], seg: (V, p) => [...(DIGIT[digit(V, p)] || "")].map(k => SEG[k]).join(""), segAll: Object.values(SEG).join(""),
      lower({ add, n }) { n.forEach((a, i) => add("R", "r" + i, [a, "0"], { v: 1e7 })); }, note: (V, I, p) => [digit(V, p) > 9 ? "表示なし" : `表示 ${digit(V, p)}`], currents: () => [0, 0, 0, 0], view: [0, 0, 150, 160] }),
    MUL: Object.assign({}, base, { name: "掛け算器（変調用）", pins: [[-3, -1], [-3, 1], [3, 0]], pinNames: ["X", "Y", "出"], box: [-36, -32, 36, 32], labX: 0, own: true, out: 2, sense: [2], params: [par("k", "倍率（X×Y×倍率）", "1/V", "1")], text: p => `×${p.k}`, draw: () => "M-36-32H36V32H-36ZM-60-20H-36M-60 20H-36M36 0H60M-7-7L7 7M7-7L-7 7", marks: () => [[-30, -20, "X", "r"], [-30, 20, "Y", "r"]],
      lower({ add, n, N, I }) { const x = `${I}#x`; add("X", "m", ["0", x, n[0], "0", n[1], "0"], { k: N("k") * 1e-3 }); add("R", "r", [x, "0"], { v: 1e3 }); add("E", "e", [`${I}#o`, "0", x, "0"], { gain: 1 }); add("R", "o", [`${I}#o`, n[2]], { v: 50 }); }, currents: s => [0, 0, s(2)] }),
  };
  function jfet(name, s) {
    return Object.assign({}, base, { name, prefix: "J", pins: s > 0 ? [[1, -2], [-2, 0], [1, 2]] : [[1, 2], [-2, 0], [1, -2]], pinNames: ["D", "G", "S"], box: [-20, -20, 24, 20], lab: "", sense: [0, 1], main: "idss", params: [par("idss", "IDSS（VGS=0のドレーン電流）", "A", "5m"), par("vp", "ピンチオフ電圧", "V", s > 0 ? "-1.5" : "1.5"), par("lambda", "λ（チャネル長変調）", "1/V", "0.01")],
      text: p => `IDSS ${fmt(num(p, "idss"), "A")}`, draw: () => "M-40 0H-6M-6-15V15M-6-10H20V-40M-6 10H20V40", fill: s > 0 ? "M-8 0L-18-5V5Z" : "M-19 0L-9-5V5Z",
      lower({ add, n, N, pos }) { const vp = N("vp"), m = dioM(1e-14, 1, 0), g = d => s > 0 ? [n[1], d] : [d, n[1]]; add("M", "m", n, { pol: s, m: { vto: vp, kp: 2 * pos(N("idss"), "IDSS") / (vp * vp || 1), lambda: N("lambda") } }); add("D", "s", g(n[2]), { m }); add("D", "d", g(n[0]), { m }); add("C", "gs", [n[1], n[2]], { v: 5e-12 }); add("C", "gd", [n[1], n[0]], { v: 2e-12 }); },
      note: (V, I) => [`Id ${f3(Math.abs(I(0)), "A")}`, `Vgs ${f3(V(1) - V(2), "V")}`], currents: f => [f(0), f(1), -f(0) - f(1)], view: [0, 0, 100, 90] });
  }
  install(T);
  DEFS.LED.live = (V, I) => ({ x: 0, y: 0, r: 20, k: Math.min(1, Math.max(0, I(0)) / .01) });
})(typeof self !== "undefined" ? self : globalThis);
