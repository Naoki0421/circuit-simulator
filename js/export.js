/* 書き出し。画像・波形・CSV・SPICE・TeX・部品表・レポート。 */
"use strict";
(function (root) {
  const K = Ckt, { DEFS, parseNum, fmt } = K, esc = Draw.esc;
  const safe = s => /^[A-Za-z][A-Za-z0-9_]*$/.test(s);
  const idOf = c => safe(c.name) ? c.name : DEFS[c.type].prefix + "x" + c.id;

  function netlist(doc, conn, an) {
    const names = new Map([["0", "0"]]), used = new Set(["0"]);
    for (const n of new Set(conn.net.values())) { if (n === "0") continue; const l = conn.labels.get(n); const s = l && safe(l) && !used.has(l.toUpperCase()) ? l : n; used.add(s.toUpperCase()); names.set(n, s); }
    const src = an.src && doc.comps.find(c => "c" + c.id === an.src);
    return K.toSpice(K.lower(doc, { conn, sense: false, id: idOf, node: n => names.get(n) }), src ? Object.assign({}, an, { src: idOf(src) }) : an, { plain: true, title: "Netlist", comment: ["ngspice / LTspice format"] });
  }

  /* ---- CircuiTikZ ---- */
  const tex = s => String(s).replace(/[\\{}$&#^_%~]/g, m => ({ "\\": "\\textbackslash{}", "^": "\\^{}", "~": "\\~{}" }[m] || "\\" + m));
  const mathName = s => { const m = String(s).match(/^([A-Za-z]+)(\d+)$/); return m ? `$${m[1]}_{${m[2]}}$` : tex(s); };
  const texVal = s => tex(s).replace(/Ω/g, "$\\Omega$").replace(/µ/g, "$\\mu$").replace(/→/g, "$\\to$").replace(/–/g, "--").replace(/²/g, "$^2$").replace(/[〜～]/g, "$\\sim$").replace(/−/g, "$-$").replace(/＋/g, "+").replace(/℃/g, "$^\\circ$C").replace(/°/g, "$^\\circ$");
  function tikz(doc, conn) {
    const s = .5, P = p => `(${+(p[0] * s).toFixed(3)},${+(-p[1] * s).toFixed(3)})`, o = [], jp = /[\u3000-\u9fff]/;
    o.push("% \\usepackage{circuitikz} をプリアンブルに書いてください", ...(doc.comps.some(c => DEFS[c.type].chip || DEFS[c.type].svg && !DEFS[c.type].tikz) ? ["% \\usetikzlibrary{svg.path} も書いてください（ICやゲートの形に使います）"] : []), "\\begin{circuitikz}[american]");
    for (const w of doc.wires) o.push(`  \\draw ${w.pts.map(P).join(" -- ")};`);
    for (const d of conn.dots) o.push(`  \\fill ${P(d)} circle (1.6pt);`);
    doc.comps.forEach((c, n) => {
      const d = DEFS[c.type], ps = K.pins(c), id = "N" + n, vt = K.valueText(c), lab = `l=${mathName(c.name)}` + (vt && !jp.test(vt) ? `, a={${texVal(vt)}}` : "");
      const tr = [c.rot ? `rotate=${-90 * c.rot}` : "", c.flip ? "xscale=-1" : ""].filter(Boolean), node = (kind, anchors, extra = "") => {
        o.push(`  \\node[${[kind, ...tr].join(", ")}] (${id}) at ${P([c.x, c.y])} {};`);
        anchors.forEach((a, i) => { if (a) o.push(`  \\draw (${id}.${a}) -- ${P(ps[i])};`); });
        const b = K.bbox(c); o.push(`  \\node[right] at ${P([b[2] / K.G, (b[1] + b[3]) / 2 / K.G - (extra ? .8 : 0)])} {${mathName(c.name)}${extra}};`);
      };
      if (c.type === "GND") o.push(`  \\draw ${P(ps[0])} node[ground] {};`);
      else if (c.type === "LABEL") o.push(`  \\draw ${P(ps[0])} node[above] {${tex(c.p.v)}};`);
      else if (d.chip || d.svg && !d.tikz) {                                             // IC は画面と同じ形をそのまま線で描く
        const k = s / K.G * 72.27 / 2.54, at = `shift={${P([c.x, c.y])}}, ${[`rotate=${-90 * c.rot}`, `xscale=${c.flip ? -k.toFixed(4) : k.toFixed(4)}`, `yscale=${-k.toFixed(4)}`].join(", ")}`;
        o.push(`  \\draw[${at}] svg {${d.draw({}, c.p)}};`);
        if (d.fill) o.push(`  \\fill[${at}] svg {${d.fill}};`); if (d.segAll) o.push(`  \\draw[${at}, gray!50, line width=2pt, shift={(12pt,0)}] svg {${d.segAll}};`);
        const pt = (x, y) => P([x / K.G, y / K.G]);
        for (const [x, y, t, dir, over, size] of d.marks ? d.marks(c.p) : []) {
          const [mx, my] = K.xform(c, [x, y]), [dx] = K.xform(c, dir === "r" ? [1, 0] : dir === "l" ? [-1, 0] : [0, 0]);
          o.push(`  \\node[${dx > 0 ? "right" : dx < 0 ? "left" : ""}${dx ? ", " : ""}inner sep=0pt, font=\\sffamily\\fontsize{${size ? 5 : 7}}{8}\\selectfont] at ${pt(c.x * K.G + mx, c.y * K.G + my)} {${over ? `$\\overline{\\mbox{${texVal(t)}}}$` : texVal(t)}};`);
        }
        for (const t of Draw.texts(c)) if (t.s && !jp.test(t.s)) o.push(`  \\node[${{ start: "right, ", end: "left, ", middle: "" }[t.a]}inner sep=0pt] at ${pt(t.x, t.y - 5)} {\\footnotesize ${t.k === "name" ? mathName(t.s) : texVal(t.s)}};`);
      }
      else if (c.type === "NPN" || c.type === "PNP") node(c.type.toLowerCase(), ["C", "B", "E"]);
      else if (c.type === "NMOS" || c.type === "PMOS") node(c.type === "NMOS" ? "nigfete" : "pigfete", ["D", "G", "S"]);
      else if (c.type === "OA") node("op amp", ["+", "-", "out"]);
      else if (c.type === "XF") node("transformer", ["A1", "A2", "B1", "B2"]);
      else if (c.type === "POT") { o.push(`  \\draw ${P(ps[0])} to[pR, n=${id}, ${lab}] ${P(ps[1])};`, `  \\draw (${id}.wiper) -- ${P(ps[2])};`); }
      else { const k = typeof d.tikz === "function" ? d.tikz(c.p) : d.tikz, r = c.type === "V"; o.push(`  \\draw ${P(ps[r ? 1 : 0])} to[${k}, ${lab}] ${P(ps[r ? 0 : 1])};`); }
    });
    o.push("\\end{circuitikz}"); return o.join("\n");
  }

  const q = s => /[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : String(s), lines = r => "\ufeff" + r.map(l => l.map(q).join(",")).join("\r\n");
  // 部品表。同じ値のものは1行にまとめる
  function bomRows(doc) {
    const m = new Map(); for (const c of doc.comps) { if (!DEFS[c.type].prefix) continue; const k = DEFS[c.type].name + "|" + K.valueText(c); if (!m.has(k)) m.set(k, []); m.get(k).push(c.name); }
    return [["部品", "値・型番", "数", "記号"], ...[...m].map(([k, n]) => [...k.split("|"), n.length, n.join(" ")])];
  }
  function waveRows(spec) {
    const ts = spec.panels.flatMap(p => p.traces.map(t => ({ t, h: `${t.name}${t.run ? " " + t.run : ""} [${p.unit}]` }))); if (!ts.length) return null;
    const x = ts[0].t.x, rows = [[`${spec.x.name} [${spec.x.unit}]`, ...ts.map(t => t.h)]];
    for (let i = 0; i < x.length; i++) rows.push([x[i], ...ts.map(({ t }) => { const v = t.x === x ? t.y[i] : Plot.at(t.x, t.y, x[i]); return +v.toPrecision(8); })]);
    return rows;
  }
  function plotSvg(spec, w = 960, h = Math.max(320, 200 * spec.panels.length + 40)) {
    const ts = [], seen = new Set(); for (const p of spec.panels) for (const t of p.traces) { const n = t.name + (t.run ? " " + t.run : ""); if (!seen.has(n)) { seen.add(n); ts.push([n, t]); } }
    let x = 66, y = 22, leg = ""; for (const [n, t] of ts) { const wd = 40 + [...n].reduce((s, c) => s + (c.charCodeAt(0) > 0x2e80 ? 13 : 8), 0); if (x + wd > w - 10) { x = 66; y += 22; } leg += `<path d="M${x} ${y - 4}h20" stroke="${Plot.PRINT.col(t.color)}" stroke-width="3"${t.dash ? ' stroke-dasharray="4 4"' : ""}${t.alpha ? ` stroke-opacity="${t.alpha}"` : ""}/><text x="${x + 26}" y="${y}" font-size="13" fill="${Plot.PRINT.ink}">${esc(n)}</text>`; x += wd; }
    const top = y + 8, r = Plot.render(Object.assign({}, spec), w, h, Plot.PRINT);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h + top}" width="${w}" height="${h + top}" font-family="${esc(Draw.FONT)}"><rect width="${w}" height="${h + top}" fill="#fff"/>${leg}<g transform="translate(0 ${top})">${r.svg}</g></svg>`;
  }
  function png(svg, scale = 2) {
    return new Promise((ok, ng) => {
      const m = svg.match(/ width="([\d.]+)" height="([\d.]+)"/), w = +m[1], h = +m[2], im = new Image(), u = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      scale = Math.min(scale, 8192 / Math.max(w, h), Math.sqrt(4e7 / (w * h)));   // ブラウザが作れる画像の大きさに収める
      im.onload = () => { const c = document.createElement("canvas"); c.width = Math.round(w * scale); c.height = Math.round(h * scale); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(b => b ? ok(b) : ng(new Error("画像を作れませんでした")), "image/png"); };
      im.onerror = () => ng(new Error("画像を作れませんでした")); im.src = u;
    });
  }
  const table = r => `<table><tr>${r[0].map(c => `<th>${esc(c)}</th>`).join("")}</tr>${r.slice(1).map(l => `<tr>${l.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;
  function report({ doc, circuit, plot, cond, op, measure, net }) {
    return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(doc.title)}</title><style>body{font:16px/1.7 ${Draw.FONT};color:#1d1b26;max-width:900px;margin:40px auto;padding:0 20px}h1{font-size:28px}h2{font-size:20px;margin-top:36px}svg{max-width:100%;height:auto}table{border-collapse:collapse;margin:8px 0}th,td{border-bottom:1px solid #ccc;padding:5px 14px 5px 0;text-align:left}pre{background:#f6f4ee;padding:14px;overflow-x:auto;font-size:13px}@media print{body{margin:0}h2{break-after:avoid}svg,table{break-inside:avoid}}</style></head><body><h1>${esc(doc.title)}</h1><p>${esc(doc.note || "")}</p><h2>回路図</h2>${circuit}<h2>解析の条件</h2><p>${esc(cond)}</p>${plot ? `<h2>波形</h2>${plot}${measure ? table(measure) : ""}` : ""}${op ? `<h2>動作点</h2>${table(op)}` : ""}<h2>部品表</h2>${table(bomRows(doc))}<h2>ネットリスト</h2><pre>${esc(net)}</pre></body></html>`;
  }
  root.Export = { netlist, tikz, bomRows, waveRows, plotSvg, png, report, csv: lines };
})(self);
