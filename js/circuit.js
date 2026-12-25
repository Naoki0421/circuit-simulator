/* 部品の定義・接続の読みとり・SPICE への変換。画面には依存しません。 */
"use strict";
(function (root) {
  const G = 20;   // 1マスの大きさ(px)
  const M = root.Models || require("./models.js");

  /* ---------- 数値の読み書き ---------- */
  const SUFFIX = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12 };
  function parseNum(text) {
    if (typeof text === "number") return text;
    let s = String(text ?? "").normalize("NFKC").replace(/[µμ]/g, "u").replace(/[\s,_]/g, "").replace(/−/g, "-");
    let m = s.match(/^([+-]?)(\d+)([pnumkKMG])(\d+)/);                  // 4k7 のような書き方
    if (m) return (m[1] === "-" ? -1 : 1) * parseFloat(m[2] + "." + m[4]) * SUFFIX[m[3]];
    m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(.*)$/);
    if (!m) return NaN;
    const v = parseFloat(m[1]), r = m[2];
    if (!r) return v;
    if (/^meg/i.test(r)) return v * 1e6;
    if (/^(F|Hz|V|A|H|s|Ω|W|ohm|%)/.test(r)) return v;                  // 単位だけ
    return SUFFIX[r[0]] ? v * SUFFIX[r[0]] : NaN;
  }
  function fmt(v, unit = "", digits = 4) {
    if (!isFinite(v)) return "–";
    if (Math.abs(v) < 1e-15) return "0" + (unit ? " " + unit : "");
    let e = Math.floor(Math.log10(Math.abs(v)) / 3 + 1e-9);
    e = Math.max(-5, Math.min(4, e));
    let n = Number((v / Math.pow(1000, e)).toPrecision(digits));
    if (Math.abs(n) >= 1000 && e < 4) { n /= 1000; e++; }
    return n + (unit || e ? " " : "") + ["f", "p", "n", "µ", "m", "", "k", "M", "G", "T"][e + 5] + unit;
  }

  /* ---------- モデル（学習用に簡略化した値） ---------- */
  const DIODES = {
    "1N4148": { note: "小信号用", is: 2.52e-9, rs: 0.568, n: 1.752, cjo: 4e-12, m: 0.4, tt: 2e-8, bv: 100, ibv: 1e-4 },
    "1N4007": { note: "整流用", is: 7.03e-9, rs: 0.034, n: 1.808, cjo: 1e-11, m: 0.44, tt: 1e-7, bv: 1000, ibv: 5e-8 * 100 },
    "1N5819": { note: "ショットキー", is: 3.17e-5, rs: 0.051, n: 1.373, cjo: 1.1e-10, m: 0.35, tt: 0, bv: 40, ibv: 1e-3 },
    "理想に近い": { note: "", is: 1e-14, rs: 0.01, n: 0.1, cjo: 0, tt: 0 },
  };
  const LEDS = {
    "赤 (約1.8V)": { is: 9.3e-20, rs: 2, n: 1.8, cjo: 4e-11, tt: 1e-8 },
    "緑 (約2.1V)": { is: 1.2e-22, rs: 3, n: 1.85, cjo: 4e-11, tt: 1e-8 },
    "青・白 (約3V)": { is: 1e-29, rs: 6, n: 1.9, cjo: 6e-11, tt: 1e-8 },
  };
  const BJT = {
    NPN: { "2SC1815": { is: 1e-14, bf: 180, br: 4, vaf: 100, cje: 1e-11, cjc: 3.5e-12, tf: 8e-10, tr: 4e-8 },
      "2N3904": { is: 6.7e-15, bf: 300, br: 4, vaf: 74, cje: 4.5e-12, cjc: 3.6e-12, tf: 3e-10, tr: 2.4e-7 },
      "2N2222": { is: 1.4e-14, bf: 200, br: 3, vaf: 74, cje: 2.2e-11, cjc: 7.3e-12, tf: 4e-10, tr: 4.7e-8 } },
    PNP: { "2SA1015": { is: 1e-14, bf: 180, br: 4, vaf: 100, cje: 1e-11, cjc: 5e-12, tf: 1e-9, tr: 5e-8 },
      "2N3906": { is: 1.4e-15, bf: 180, br: 5, vaf: 19, cje: 8e-12, cjc: 9.7e-12, tf: 1.8e-10, tr: 3.4e-8 } },
  };

  // 読みこんだモデルは、内蔵の型番と区別するために、頭に @ を付けて覚えておく。定義の文は doc.models に入る
  const isExt = m => typeof m === "string" && m[0] === "@", modelName = m => isExt(m) ? m.slice(1) : m || "";
  const modelOf = (c, models) => isExt(c.p.model) ? (models || []).find(e => e.name === c.p.model.slice(1)) || null : null;
  const byHand = p => !p.model, chosen = { k: "model", label: "型番", type: "select", ext: true, opts: [["", "下の数値で決める"]], def: "" };

  /* ---------- 部品の定義 ----------
     pins: マス単位の位置 / draw: px 単位の線 / box: 本体の範囲 / tikz: 書き出し用 */
  const LEAD = (a, b = a) => `M-40 0H${-a}M${b} 0H40`;
  const two = (o) => Object.assign({ pins: [[-2, 0], [2, 0]], pinNames: ["1", "2"], box: [-26, -14, 26, 14] }, o);
  const DIODE_BODY = "M-9-11V11L9 0Z";
  const SRC_KINDS = [["dc", "直流"], ["sin", "正弦波"], ["square", "方形波"], ["tri", "三角波"], ["step", "ステップ"]];
  const srcParams = (u, dc) => [
    { k: "kind", label: "波形", type: "select", opts: SRC_KINDS, def: "dc" },
    { k: "dc", label: u === "V" ? "電圧" : "電流", unit: u, def: dc, when: p => p.kind === "dc" },
    { k: "amp", label: "振幅", unit: u, def: u === "V" ? "1" : "1m", when: p => p.kind === "sin" },
    { k: "off", label: "オフセット", unit: u, def: "0", when: p => p.kind === "sin" },
    { k: "lo", label: "低いとき", unit: u, def: "0", when: p => "square tri step".includes(p.kind) },
    { k: "hi", label: "高いとき", unit: u, def: u === "V" ? "5" : "1m", when: p => "square tri step".includes(p.kind) },
    { k: "freq", label: "周波数", unit: "Hz", def: "1k", when: p => "sin square tri".includes(p.kind) },
    { k: "duty", label: "デューティ", unit: "%", def: "50", when: p => p.kind === "square" },
    { k: "td", label: "始まる時刻", unit: "s", def: "0", when: p => p.kind !== "dc" },
    { k: "ac", label: "AC解析の大きさ", unit: u, def: "0" },
  ];
  const srcText = u => p => p.kind === "dc" ? fmt(parseNum(p.dc), u)
    : p.kind === "sin" ? `${fmt(parseNum(p.amp), u)} ${fmt(parseNum(p.freq), "Hz")}`
    : p.kind === "step" ? `${fmt(parseNum(p.lo))}→${fmt(parseNum(p.hi), u)}` : `${fmt(parseNum(p.lo))}–${fmt(parseNum(p.hi), u)} ${fmt(parseNum(p.freq), "Hz")}`;
  const val = (label, unit, def, extra) => Object.assign({ k: "v", label, unit, def }, extra);

  const DEFS = {
    R: two({ name: "抵抗", key: "r", prefix: "R", params: [val("抵抗値", "Ω", "1k")], main: "v",
      draw: s => s.box ? LEAD(24) + "M-24-9H24V9H-24Z" : LEAD(24) + "M-24 0L-20-9L-12 9L-4-9L4 9L12-9L20 9L24 0", tikz: "R" }),
    C: two({ name: "コンデンサ", key: "c", prefix: "C", params: [val("容量", "F", "100n")], main: "v", box: [-12, -15, 12, 15],
      draw: () => LEAD(5) + "M-5-14V14M5-14V14", tikz: "C" }),
    L: two({ name: "コイル", key: "l", prefix: "L", params: [val("インダクタンス", "H", "10m")], main: "v", box: [-26, -13, 26, 8],
      draw: () => LEAD(24) + "M-24 0a6 7 0 0 1 12 0a6 7 0 0 1 12 0a6 7 0 0 1 12 0a6 7 0 0 1 12 0", tikz: "L" }),
    POT: { name: "可変抵抗", key: "", prefix: "VR", pins: [[-2, 0], [2, 0], [0, -2]], pinNames: ["1", "2", "W"], box: [-26, -14, 26, 12], main: "v",
      params: [val("全体の抵抗値", "Ω", "10k"), { k: "pos", label: "つまみの位置", unit: "%", def: "50", type: "range" }],
      text: p => `${fmt(parseNum(p.v), "Ω")} ${p.pos}%`,
      draw: s => DEFS.R.draw(s) + "M0-40V-11", fill: "M-5-19L0-10L5-19Z" },
    V: { name: "電圧源", key: "v", prefix: "V", pins: [[0, -2], [0, 2]], pinNames: ["+", "−"], box: [-19, -19, 19, 19], params: srcParams("V", "5"), main: p => p.kind === "sin" ? "amp" : p.kind === "dc" ? "dc" : "hi", text: srcText("V"),
      draw: (s, p) => "M0-40V-18M0 18V40M18 0A18 18 0 1 1-18 0A18 18 0 1 1 18 0" + srcMark(p), tikz: p => p.kind === "dc" ? "V" : p.kind === "sin" ? "sV" : "sqV" },
    I: { name: "電流源", key: "i", prefix: "I", pins: [[0, -2], [0, 2]], pinNames: ["入", "出"], box: [-19, -19, 19, 19], params: srcParams("A", "1m"), main: p => p.kind === "sin" ? "amp" : p.kind === "dc" ? "dc" : "hi", text: srcText("A"),
      draw: () => "M0-40V-18M0 18V40M18 0A18 18 0 1 1-18 0A18 18 0 1 1 18 0M0-10V6", fill: "M-5 3L0 12L5 3Z", tikz: "I" },
    GND: { name: "GND", key: "g", prefix: "", pins: [[0, 0]], pinNames: [""], box: [-13, 2, 13, 20], params: [], draw: () => "M0 0V8M-13 8H13M-8 13H8M-3 18H3" },
    LABEL: { name: "ラベル", key: "n", prefix: "", pins: [[0, 0]], pinNames: [""], box: [-8, -26, 8, 0], params: [{ k: "v", label: "名前（同じ名前はつながる）", def: "VCC", type: "text" }], main: "v",
      text: p => p.v, draw: () => "M0 0V-10M-9-10H9" },
    D: two({ name: "ダイオード", key: "d", prefix: "D", pinNames: ["A", "K"], box: [-12, -13, 12, 13], main: "model",
      params: [{ k: "model", label: "型番", type: "select", ext: true, opts: Object.keys(DIODES).map(k => [k, k + (DIODES[k].note ? `（${DIODES[k].note}）` : "")]), def: "1N4148" }],
      text: p => modelName(p.model), draw: () => LEAD(9) + "M9-11V11", fill: DIODE_BODY, tikz: "D" }),
    LED: two({ name: "LED", key: "e", prefix: "D", pinNames: ["A", "K"], box: [-12, -26, 16, 13], main: "model",
      params: [{ k: "model", label: "色", type: "select", ext: true, opts: Object.keys(LEDS).map(k => [k, k]), def: "赤 (約1.8V)" }],
      text: p => isExt(p.model) ? modelName(p.model) : p.model.split(" ")[0], draw: () => LEAD(9) + "M9-11V11M2-13L9-21M10-10L17-18", fill: DIODE_BODY + "M11-23L10-16L5-20ZM19-20L18-13L13-17Z", tikz: "leD" }),
    ZD: two({ name: "ツェナー", key: "z", prefix: "D", pinNames: ["A", "K"], box: [-12, -13, 14, 13], main: p => p.model ? "model" : "v",
      params: [chosen, val("ツェナー電圧", "V", "5.1", { when: byHand })], text: p => modelName(p.model) || fmt(parseNum(p.v), "V"), draw: () => LEAD(9) + "M4-11H9V11H14", fill: DIODE_BODY, tikz: "zD" }),
    NPN: bjt("NPN", "NPN トランジスタ", "q", "2SC1815"),
    PNP: bjt("PNP", "PNP トランジスタ", "", "2SA1015"),
    NMOS: mos("NMOS", "NMOS", "m", "2"),
    PMOS: mos("PMOS", "PMOS", "", "-2"),
    OA: { name: "オペアンプ", key: "o", prefix: "U", pins: [[-3, 1], [-3, -1], [3, 0]], pinNames: ["+", "−", "出"], box: [-40, -42, 40, 42], lab: "above",
      params: [chosen, { k: "vp", label: "電源 ＋側", unit: "V", def: "15" }, { k: "vn", label: "電源 −側", unit: "V", def: "-15" },
        { k: "gbw", label: "GB積", unit: "Hz", def: "1M", when: byHand }, { k: "a0", label: "直流の利得", unit: "倍", def: "100k", when: byHand }, { k: "sr", label: "スルーレート", unit: "V/s", def: "1M", when: byHand }],
      text: p => modelName(p.model) || `${p.vp} / ${p.vn} V`, draw: () => "M-60 20H-40M-60-20H-40M40 0H60M-40-42V42L40 0ZM-33-20H-23M-33 20H-23M-28 15V25" },
    SW: two({ name: "スイッチ", key: "s", prefix: "S", box: [-22, -20, 22, 8], main: "ton",
      params: [{ k: "init", label: "はじめ", type: "select", opts: [["off", "開いている"], ["on", "閉じている"]], def: "off" },
        { k: "ton", label: "切りかえる時刻", unit: "s", def: "1m" }, { k: "toff", label: "もどす時刻（0ならもどさない）", unit: "s", def: "0" }],
      text: p => `${p.init === "on" ? "開く" : "閉じる"} ${fmt(parseNum(p.ton), "s")}`,
      draw: (s, p) => "M-40 0H-17M17 0H40M-12 0a2.5 2.5 0 1 0-5 0a2.5 2.5 0 1 0 5 0M17 0a2.5 2.5 0 1 0-5 0a2.5 2.5 0 1 0 5 0" + (p.init === "on" ? "M-13-2L13-3" : "M-13-2L10-17"), tikz: p => p.init === "on" ? "opening switch" : "closing switch" }),
    XF: { name: "トランス", key: "t", prefix: "T", pins: [[-2, -2], [-2, 2], [2, -2], [2, 2]], pinNames: ["1", "2", "3", "4"], box: [-24, -30, 24, 30], lab: "above",
      params: [{ k: "l1", label: "1次側のインダクタンス", unit: "H", def: "100m" }, { k: "n", label: "巻数比（2次÷1次）", unit: "", def: "0.5" }, { k: "kc", label: "結合係数", unit: "", def: "0.999" }],
      text: p => `1 : ${p.n}`, draw: () => "M-40-40H-14V-28a7 7 0 0 1 0 14a7 7 0 0 1 0 14a7 7 0 0 1 0 14a7 7 0 0 1 0 14V40H-40M40-40H14V-28a7 7 0 0 0 0 14a7 7 0 0 0 0 14a7 7 0 0 0 0 14a7 7 0 0 0 0 14V40H40M-3-30V30M3-30V30",
      fill: "M-21-33a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M16-33a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0" },
  };
  function srcMark(p) {
    return { sin: "M-10 0C-7-11-3-11 0 0S7 11 10 0", square: "M-10 5H-5V-5H1V5H7V-5H10", tri: "M-10 4L-5-5L0 4L5-5L10 4", step: "M-10 5H0V-5H10" }[p.kind] || "M0-13V-5M-4-9H4M-4 9H4";
  }
  function bjt(t, name, key, model) {
    const npn = t === "NPN";
    return { name, key, prefix: "Q", pins: npn ? [[1, -2], [-2, 0], [1, 2]] : [[1, 2], [-2, 0], [1, -2]], pinNames: ["C", "B", "E"], box: [-20, -24, 28, 24], main: "model",
      params: [{ k: "model", label: "型番", type: "select", ext: true, opts: Object.keys(BJT[t]).map(k => [k, k]), def: model },
        { k: "bf", label: "電流増幅率 hFE（空欄なら型番の値）", unit: "", def: "", optional: true, when: p => !isExt(p.model) }],
      text: p => modelName(p.model), draw: () => "M-40 0H-6M-6-14V14M-6-6L20-20V-40M-6 6L20 20V40M28 0A24 24 0 1 1-20 0A24 24 0 1 1 28 0",
      fill: npn ? "M16.5 18L7.5 18.4L11.6 10.8Z" : "M-2-8.3L3.2-16L7-8.8Z" };
  }
  function mos(t, name, key, vto) {
    const n = t === "NMOS";
    return { name, key, prefix: "M", pins: n ? [[1, -2], [-2, 0], [1, 2]] : [[1, 2], [-2, 0], [1, -2]], pinNames: ["D", "G", "S"], box: [-20, -20, 24, 20], main: p => p.model ? "model" : "vto",
      params: [chosen, { k: "vto", label: "しきい値電圧", unit: "V", def: vto, when: byHand }, { k: "kp", label: "β（電流の流れやすさ）", unit: "A/V²", def: "50m", when: byHand }, { k: "lambda", label: "λ（チャネル長変調）", unit: "1/V", def: "0.01", when: byHand }, { k: "cg", label: "ゲート容量", unit: "F", def: "50p", when: byHand }],
      text: p => modelName(p.model) || `Vth ${p.vto} V`, draw: () => (n ? "M-40 0H-10" : "M-40 0H-17M-10 0a3.5 3.5 0 1 0-7 0a3.5 3.5 0 1 0 7 0") + "M-10-12V12M-3-15V15M-3-10H20V-40M-3 10H20V40",
      fill: n ? "M14 10L5 5.5V14.5Z" : "M3-10L12-14.5V-5.5Z" };
  }

  // 読みこんだ部品を、箱の形で置くための定義（X2〜X20、数字は端子の数）。端子は IC と同じく左上から反時計回り
  for (let n = 2; n <= 20; n++) {
    const l = Math.ceil(n / 2), r = n - l, top = -Math.floor((l - 1) / 2), pin = i => i < l ? [-4, top + i] : [4, top + r - 1 - (i - l)], y0 = top * G - 14, y1 = (top + l - 1) * G + 14, ps = Array.from({ length: n }, (_, i) => pin(i));
    DEFS["X" + n] = { name: "追加した部品", key: "", prefix: "X", pins: ps, pinNames: ps.map((_, i) => String(i + 1)), box: [-60, y0, 60, y1], lab: "above", main: "model",
      params: [{ k: "model", label: "型番", type: "select", ext: true, opts: [], def: "" }], text: p => modelName(p.model),
      draw: () => `M-60 ${y0}H60V${y1}H-60Z` + ps.map(([x, y]) => `M${x * G} ${y * G}H${x < 0 ? -60 : 60}`).join("") };
  }
  const isBox = type => /^X\d/.test(type);

  const defaults = type => Object.fromEntries(DEFS[type].params.map(p => [p.k, p.def]));
  const valueText = c => { const d = DEFS[c.type]; if (d.text) return d.text(c.p); if (!d.params.length) return ""; const p = d.params[0]; const v = parseNum(c.p[p.k]); return isFinite(v) ? fmt(v, p.unit) : c.p[p.k]; };

  /* ---------- 図形 ---------- */
  function xform(c, [x, y]) {
    if (c.flip) x = -x;
    for (let i = 0; i < (c.rot & 3); i++) [x, y] = [-y, x];
    return [x, y];
  }
  const pinPos = (c, i) => { const [x, y] = xform(c, DEFS[c.type].pins[i]); return [c.x + x, c.y + y]; };
  const pins = c => DEFS[c.type].pins.map((_, i) => pinPos(c, i));
  function bbox(c, withPins) {                       // px 単位
    const b = DEFS[c.type].box, a = xform(c, [b[0], b[1]]), d = xform(c, [b[2], b[3]]);
    let r = [Math.min(a[0], d[0]), Math.min(a[1], d[1]), Math.max(a[0], d[0]), Math.max(a[1], d[1])].map((v, i) => v + (i % 2 ? c.y : c.x) * G);
    if (withPins) for (const [x, y] of pins(c)) r = [Math.min(r[0], x * G), Math.min(r[1], y * G), Math.max(r[2], x * G), Math.max(r[3], y * G)];
    return r;
  }
  const onSeg = (p, a, b) => a[0] === b[0]
    ? p[0] === a[0] && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1])
    : p[1] === a[1] && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]);
  const onWire = (p, w) => { for (let i = 1; i < w.pts.length; i++) if (onSeg(p, w.pts[i - 1], w.pts[i])) return i; return 0; };

  /* ---------- どことどこがつながっているか ---------- */
  function connect(doc) {
    const parent = new Map(), find = k => { let r = k; while (parent.get(r) !== r) r = parent.get(r); while (parent.get(k) !== r) { const n = parent.get(k); parent.set(k, r); k = n; } return r; };
    const add = k => { if (!parent.has(k)) parent.set(k, k); }, join = (a, b) => parent.set(find(a), find(b));
    const pinList = [], at = new Map();
    for (const w of doc.wires) add("w" + w.id);
    for (const c of doc.comps) pins(c).forEach((p, i) => {
      const k = `p${c.id}:${i}`, xy = p.join(); add(k); pinList.push({ c, i, p, k });
      if (at.has(xy)) join(k, at.get(xy)); else at.set(xy, k);
    });
    for (const w of doc.wires) {
      for (const q of pinList) if (onWire(q.p, w)) { join(q.k, "w" + w.id); q.wired = true; }
      for (const o of doc.wires) if (o !== w && (onWire(w.pts[0], o) || onWire(w.pts[w.pts.length - 1], o))) join("w" + w.id, "w" + o.id);
    }
    // 幾何学的なつながり(geo)をまず決めて、GND と同名ラベルで電気的な節点(net)にまとめる
    const geo = new Map(); for (const k of parent.keys()) geo.set(k, find(k));
    const byLabel = new Map();
    for (const q of pinList) {
      const name = q.c.type === "GND" ? "\u0000gnd" : q.c.type === "LABEL" ? String(q.c.p.v).trim() : null;
      if (name === null || name === "") continue;
      if (/^(gnd|0)$/i.test(name)) { add("\u0000g"); join(q.k, "\u0000g"); if (!byLabel.has("\u0000gnd")) byLabel.set("\u0000gnd", q.k); continue; }
      if (name === "\u0000gnd") { add("\u0000g"); join(q.k, "\u0000g"); }
      if (byLabel.has(name)) join(q.k, byLabel.get(name)); else byLabel.set(name, q.k);
    }
    const nets = new Map(), net = new Map();
    const gnd = byLabel.has("\u0000gnd") ? find(byLabel.get("\u0000gnd")) : null;
    let n = 0;
    const netOf = k => { const r = find(k); if (!nets.has(r)) nets.set(r, r === gnd ? "0" : "n" + ++n); return nets.get(r); };
    for (const q of pinList) net.set(`${q.c.id}:${q.i}`, netOf(q.k));
    const wireNet = new Map(doc.wires.map(w => [w.id, netOf("w" + w.id)]));
    const labels = new Map();
    for (const [name, k] of byLabel) if (name !== "\u0000gnd") labels.set(netOf(k), name);
    // 分岐の点
    const deg = new Map();
    const cand = new Set(at.keys()); for (const w of doc.wires) { cand.add(w.pts[0].join()); cand.add(w.pts[w.pts.length - 1].join()); }
    for (const q of pinList) deg.set(q.p.join(), (deg.get(q.p.join()) || 0) + 1);
    for (const xy of cand) {
      const p = xy.split(",").map(Number); let d = deg.get(xy) || 0;
      for (const w of doc.wires) { const e = (w.pts[0].join() === xy) + (w.pts[w.pts.length - 1].join() === xy); d += e || (onWire(p, w) ? 2 : 0); }
      deg.set(xy, d);
    }
    const dots = [...cand].filter(k => deg.get(k) >= 3).map(k => k.split(",").map(Number));
    const open = pinList.filter(q => deg.get(q.p.join()) < 2);
    const loose = [...cand].filter(k => deg.get(k) < 2).map(k => k.split(",").map(Number));
    return { models: doc.models || [], net, wireNet, geo, dots, open, loose, labels, hasGnd: gnd !== null, count: nets.size, pinList };
  }

  /* ---------- 計算用の基本要素に変換 ---------- */
  function sourceOf(p, name) {
    const v = k => num(p[k], name, k), ac = v("ac");
    if (p.kind === "dc") return { kind: "dc", dc: v("dc"), ac };
    if (p.kind === "sin") return { kind: "sin", dc: v("off"), vo: v("off"), va: v("amp"), freq: pos(v("freq"), name, "周波数"), td: v("td"), ac };
    const lo = v("lo"), hi = v("hi"), td = v("td");
    if (p.kind === "step") return { kind: "pulse", dc: lo, v1: lo, v2: hi, td, tr: 1e-9, tf: 1e-9, pw: 1e6, per: 0, ac };
    const per = 1 / pos(v("freq"), name, "周波数");
    if (p.kind === "tri") return { kind: "pulse", dc: lo, v1: lo, v2: hi, td, tr: per * 0.49999, tf: per * 0.49999, pw: per * 1e-5, per, ac };
    const tr = per * 1e-4, duty = Math.min(99.9, Math.max(0.1, v("duty"))) / 100;
    return { kind: "pulse", dc: lo, v1: lo, v2: hi, td, tr, tf: tr, pw: per * duty - tr, per, ac };
  }
  class CircuitError extends Error { constructor(m, comp) { super(m); this.comp = comp; } }
  function num(text, name, label) { const v = parseNum(text); if (!isFinite(v)) throw new CircuitError(`${name} の値「${text}」が読めませんでした。10k や 4.7u のように書いてみてください。`); return v; }
  function pos(v, name, label) { if (!(v > 0)) throw new CircuitError(`${name} の${label}は、0より大きい値にしてください。`); return v; }

  // 電流を測る端子。残りの端子の電流は、ここから計算できる
  const SENSE = { I: [0], C: [0], D: [0], LED: [0], ZD: [0], SW: [0], NPN: [0, 1], PNP: [0, 1], NMOS: [0, 1], PMOS: [0, 1], OA: [2], XF: [0, 2], POT: [0, 2] };

  for (const t in DEFS) if (isBox(t)) SENSE[t] = DEFS[t].pins.map((_, i) => i);

  function lower(doc, { sense = true, conn = connect(doc), node = n => n, id = c => "c" + c.id } = {}) {
    const prims = [];
    for (const c of doc.comps) {
      if (c.type === "GND" || c.type === "LABEL") continue;
      const nm = c.name, I = id(c), p = c.p, d = DEFS[c.type];
      const n = d.pins.map((_, i) => node(conn.net.get(`${c.id}:${i}`)));
      const N = (k, what) => { const v = num(p[k], nm); return what ? pos(v, nm, what) : v; };
      if (sense) for (const i of SENSE[c.type] || []) { const inner = `${I}#s${i}`; prims.push({ t: "V", id: `${I}#s${i}`, n: [n[i], inner], src: { kind: "dc", dc: 0 } }); n[i] = inner; }
      const add = (t, suf, nn, o) => prims.push(Object.assign({ t, id: suf ? `${I}#${suf}` : I, n: nn, c: c.id }, o));
      if (isBox(c.type) || isExt(p.model)) {                          // 読みこんだモデル
        const e = modelOf(c, doc.models), o = n.slice(); if (!e) throw new CircuitError(isExt(p.model) ? `${nm} のモデル「${modelName(p.model)}」が見つかりません。「ほかの型番を使う」から、もう一度追加してみてください。` : `${nm} の型番を選んでください。`);
        if (!M.fits(e, c.type)) throw new CircuitError(`${nm} に、モデル「${e.name}」は使えません。端子の割り当てを見直すか、別のモデルを選んでみてください。`);
        if (c.type === "OA") { const vp = N("vp"), vn = N("vn"); if (vp <= vn) throw new CircuitError(`${nm} の電源は、＋側を−側より高くしてください。`); o.push(`${I}#vp`, `${I}#vn`); add("V", "vp", [o[3], "0"], { src: { kind: "dc", dc: vp } }); add("V", "vn", [o[4], "0"], { src: { kind: "dc", dc: vn } }); }
        add("EXT", "", M.order(e, o, j => `${I}#nc${j}`), { e, name: nm }); continue;
      }
      switch (c.type) {
        case "R": case "C": add(c.type, "", n, { v: N("v", d.params[0].label) }); break;
        case "L": add("L", "", sense ? [n[0], `${I}#r`] : n, { v: N("v", "インダクタンス") }); if (sense) add("R", "rs", [`${I}#r`, n[1]], { v: 1e-3 }); break;   // LTspice と同じく 1mΩ の巻線抵抗をもたせる
        case "POT": {
          const v = N("v", "抵抗値"), k = Math.min(100, Math.max(0, N("pos"))) / 100;
          add("R", "a", [n[0], n[2]], { v: Math.max(v * k, v * 1e-5) }); add("R", "b", [n[2], n[1]], { v: Math.max(v * (1 - k), v * 1e-5) }); break;
        }
        case "V": case "I": add(c.type, "", n, { src: sourceOf(p, nm) }); break;
        case "D": add("D", "", n, { m: strip(DIODES[p.model] || DIODES["1N4148"]) }); break;
        case "LED": add("D", "", n, { m: strip(LEDS[p.model] || Object.values(LEDS)[0]) }); break;
        case "ZD": add("D", "", n, { m: { is: 1e-14, rs: 2, n: 1, cjo: 5e-11, vj: 0.75, m: 0.33, tt: 0, bv: N("v", "ツェナー電圧"), ibv: 5e-3 } }); break;
        case "NPN": case "PNP": {
          const m = Object.assign({}, BJT[c.type][p.model] || Object.values(BJT[c.type])[0]);
          if (String(p.bf || "").trim()) m.bf = N("bf", "電流増幅率");
          add("Q", "", n, { pol: c.type === "NPN" ? 1 : -1, m }); break;
        }
        case "NMOS": case "PMOS": {
          add("M", "", n, { pol: c.type === "NMOS" ? 1 : -1, m: { vto: N("vto"), kp: N("kp", "β"), lambda: N("lambda") } });
          const cg = N("cg"); if (cg > 0) { add("C", "gs", [n[1], n[2]], { v: cg }); add("C", "gd", [n[1], n[0]], { v: cg / 5 }); }
          break;
        }
        case "OA": {                      // 利得・帯域・スルーレート・電源での頭打ちをもつモデル
          const vp = N("vp"), vn = N("vn"), gbw = N("gbw", "GB積"), a0 = N("a0", "利得"), sr = N("sr", "スルーレート");
          if (vp <= vn) throw new CircuitError(`${nm} の電源は、＋側を−側より高くしてください。`);
          const cc = 1e-9, gm = 2 * Math.PI * gbw * cc, x = `${I}#x`, hi = `${I}#hi`, lo = `${I}#lo`, dm = { is: 1e-14, rs: 0, n: 0.1, cjo: 0, vj: 1, m: 0.5, tt: 0, bv: 0 };
          add("T", "g", ["0", x, n[0], n[1]], { gm, imax: sr * cc }); add("R", "r", [x, "0"], { v: a0 / gm }); add("C", "c", [x, "0"], { v: cc });
          add("V", "vh", [hi, "0"], { src: { kind: "dc", dc: vp - 0.07 } }); add("V", "vl", [lo, "0"], { src: { kind: "dc", dc: vn + 0.07 } });
          add("D", "dh", [x, hi], { m: dm }); add("D", "dl", [lo, x], { m: dm });
          add("R", "ri", [n[0], n[1]], { v: 1e9 });
          add("E", "e", [n[2], "0", x, "0"], { gain: 1 }); break;
        }
        case "SW": add("SW", "", n, { ron: 0.01, roff: 1e9, inv: p.init === "on", ton: N("ton"), toff: N("toff") }); break;
        case "XF": { const l1 = N("l1", "インダクタンス"), r = N("n", "巻数比"), k = Math.min(0.99999, N("kc", "結合係数")); add("XF", "", [`${I}#p`, n[1], `${I}#q`, n[3]], { l1, l2: l1 * r * r, k }); add("R", "rp", [n[0], `${I}#p`], { v: 1e-3 }); add("R", "rq", [n[2], `${I}#q`], { v: 1e-3 }); break; }
      }
    }
    return prims;
  }
  const strip = ({ note, ...m }) => m;

  // 読みこんだモデルを、自作エンジンの要素に開く
  function expand(prims) {
    return prims.flatMap(p => { if (p.t !== "EXT") return [p]; try { return M.mini(p.e, p.id, p.n); } catch (e) { if (e instanceof M.ModelError) throw new CircuitError(`${p.name} のモデル「${p.e.name}」は、自作エンジンでは計算できません（${e.message}）。`); throw e; } });
  }
  // 自作エンジンで計算できない部品があれば、その説明を返す
  function needsNg(doc) {
    for (const c of doc.comps) { const e = modelOf(c, doc.models); if (!e) continue; const i = M.info(e); if (i.mini === "no" && i.ng) return { c, e, why: i.why }; }
    return null;
  }

  // 部品の各端子に流れ込む電流。get(name) は測定した電流、v(i) は端子電圧
  function pinCurrents(c, get, v) {
    const I = "c" + c.id, s = i => get(`${I}#s${i}`); if (isBox(c.type)) return DEFS[c.type].pins.map((_, i) => s(i));
    switch (c.type) {
      case "R": { const i = (v(0) - v(1)) / parseNum(c.p.v); return [i, -i]; }
      case "V": case "L": { const i = get(I); return [i, -i]; }
      case "I": case "C": case "D": case "LED": case "ZD": case "SW": return [s(0), -s(0)];
      case "POT": return [s(0), -s(0) - s(2), s(2)];
      case "NPN": case "PNP": case "NMOS": case "PMOS": return [s(0), s(1), -s(0) - s(1)];
      case "OA": return [0, 0, s(2)];
      case "XF": return [s(0), -s(0), s(2), -s(2)];
    }
    return null;
  }

  /* ---------- SPICE ネットリスト ---------- */
  // 定義の文を、.model や .subckt ごとのかたまりに分ける（同じものを2回書き出さないため）
  function blocks(text) { const o = []; let d = 0, a = []; for (const l of text.split("\n")) { a.push(l); if (/^\s*\.subckt/i.test(l)) d++; if (/^\s*\.ends/i.test(l)) d--; if (d <= 0 && !/^\s*\*/.test(l)) { o.push(a.join("\n")); a = []; } } if (a.length) o.push(a.join("\n")); return o; }
  const E = v => { const s = Number(v).toPrecision(9); return String(Number(s)); };
  function toSpice(prims, an, { title = "circuit", plain, comment } = {}) {
    const L = ["* " + title.replace(/[^\x20-\x7e]/g, "?")], models = new Map(), S = s => s.replace(/#/g, "_");
    if (comment) L.push(...comment.map(s => "* " + s));
    const model = (kind, obj) => {
      const body = `${kind}(${Object.entries(obj).filter(([, v]) => v).map(([k, v]) => `${k}=${E(v)}`).join(" ")})`;
      if (!models.has(body)) models.set(body, "MOD" + (models.size + 1)); return models.get(body);
    };
    // 読みこんだモデル。計算用は ngspice に合わせて書き直し、書き出し用（plain）は元の文のまま
    const ext = new Map(), use = p => {
      if (!ext.has(p.e)) { if (plain) ext.set(p.e, { name: p.e.name, lines: [p.e.text.trim()] }); else try { ext.set(p.e, M.ngText(p.e, `k${ext.size}_`)); } catch (e) { if (e instanceof M.ModelError) throw new CircuitError(`${p.name} のモデル「${p.e.name}」は計算できません（${e.message}）。`); throw e; } }
      return ext.get(p.e).name;
    };
    const src = s => {
      let r = `DC ${E(s.dc)}`; if (s.ac) r += ` AC ${E(s.ac)}`;
      if (s.kind === "sin") r += ` SIN(${[s.vo, s.va, s.freq, s.td].map(E).join(" ")})`;
      if (s.kind === "pulse") r += ` PULSE(${[s.v1, s.v2, s.td, s.tr, s.tf, s.pw].concat(s.per > 0 ? s.per : []).map(E).join(" ")})`;
      return r;
    };
    for (const p of prims) {
      const n = p.n.map(S), letter = { XF: "L", SW: "S", T: "B", D: "D" }[p.t] || p.t, raw = S(p.id);
      if (p.t === "EXT") {
        const l = M.isSub(p.e) ? "X" : { D: "D", NPN: "Q", PNP: "Q" }[p.e.kind] || "M", bulk = l === "M" && !/VDMOS/i.test(p.e.text) ? " " + n[2] : "";
        L.push(`${raw[0].toUpperCase() === l && !/^c\d/.test(raw) ? raw : `${l}_${raw}`} ${n.join(" ")}${bulk} ${use(p)}`); continue;
      }
      const nm = raw[0].toUpperCase() === letter && !/^c\d/.test(raw) ? raw : `${letter}_${raw}`;
      switch (p.t) {
        case "R": case "C": case "L": L.push(`${nm} ${n[0]} ${n[1]} ${E(p.v)}`); break;
        case "XF": L.push(`${nm}_1 ${n[0]} ${n[1]} ${E(p.l1)}`, `${nm}_2 ${n[2]} ${n[3]} ${E(p.l2)}`, `K_${raw} ${nm}_1 ${nm}_2 ${E(p.k)}`); break;
        case "V": case "I": L.push(`${nm} ${n[0]} ${n[1]} ${src(p.src)}`); break;
        case "D": L.push(`${nm} ${n[0]} ${n[1]} ${model("D", p.m)}`); break;
        case "Q": L.push(`${nm} ${n[0]} ${n[1]} ${n[2]} ${model(p.pol > 0 ? "NPN" : "PNP", p.m)}`); break;
        case "M": L.push(`${nm} ${n[0]} ${n[1]} ${n[2]} ${n[2]} ${model(p.pol > 0 ? "NMOS" : "PMOS", p.m)} W=1u L=1u`); break;
        case "E": L.push(`${nm} ${n[0]} ${n[1]} ${n[2]} ${n[3]} ${E(p.gain)}`); break;
        case "T": L.push(`${nm} ${n[0]} ${n[1]} I=${E(p.imax)}*tanh(${E(p.gm / p.imax)}*(V(${n[2]})-V(${n[3]})))`); break;
        case "SW": {
          const a = p.inv ? 1 : 0, b = 1 - a, pw = p.toff > p.ton ? p.toff - p.ton : 1e6;
          L.push(`V_${raw}_ctl ${raw}_ctl 0 PULSE(${a} ${b} ${E(p.ton)} 1n 1n ${E(pw)})`, `${nm} ${n[0]} ${n[1]} ${raw}_ctl 0 ${model("SW", { vt: 0.5, ron: p.ron, roff: p.roff })}`);
        }
      }
    }
    for (const [body, name] of models) L.push(`.model ${name} ${body}`);
    if (plain) { const seen = new Set(); for (const { lines } of ext.values()) for (const b of blocks(lines[0])) if (!seen.has(b)) { seen.add(b); L.push(b); } } else for (const { lines } of ext.values()) L.push(...lines);
    if (!plain) L.push(".options reltol=1e-4 rshunt=1e12");
    if (an.type === "op") L.push(".op");
    if (an.type === "tran") L.push(`.tran ${E(an.tstop / 1000)} ${E(an.tstop)} 0 ${E(an.tmax)}${an.uic ? " uic" : ""}`);
    if (an.type === "ac") L.push(`.ac dec ${an.ppd} ${E(an.f1)} ${E(an.f2)}`);
    if (an.type === "dc") { const s = S(an.src), p = prims.find(p => p.id === an.src), l = p.t; L.push(`.dc ${s[0].toUpperCase() === l && !/^c\d/.test(s) ? s : l + "_" + s} ${E(an.start)} ${E(an.stop)} ${E(an.step)}`); }
    L.push(".end");
    return L.join("\n");
  }

  const api = { Models: M, G, DEFS, DIODES, LEDS, BJT, parseNum, fmt, defaults, valueText, xform, pinPos, pins, bbox, onSeg, onWire, connect, lower, pinCurrents, toSpice, CircuitError, SENSE, isExt, isBox, modelName, modelOf, needsNg, expand };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Ckt = api;
})(typeof self !== "undefined" ? self : globalThis);
