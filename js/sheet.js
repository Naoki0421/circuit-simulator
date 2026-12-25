/* 回路図・条件・波形・電圧と電流・部品の値を、1枚の画像にまとめる部分 */
"use strict";
(function (root) {
  const esc = Draw.esc, C = { ink: "#1d1b26", soft: "#57536b", line: "#dcd9e6", head: "#f4f2fa" };
  // 画像の中ではWebフォントを読みこめないので、パソコンにある文字だけを使い、幅も同じ文字で測る
  const FONT = Draw.FONT.replace(/^[^,]+,/, ""), PAD = 48, CELL = 13, ROW = 27;
  let ctx = null;
  const measure = (s, size, bold) => { ctx ||= document.createElement("canvas").getContext("2d"); ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}`; return ctx.measureText(s).width; };
  const text = (x, y, s, size, o = {}) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}"${o.bold ? ' font-weight="700"' : ""} fill="${o.fill || C.ink}">${esc(s)}</text>`;
  function clip(s, size, max, bold) {
    s = String(s); if (measure(s, size, bold) <= max) return s;
    const a = [...s]; while (a.length && measure(a.join("") + "…", size, bold) > max) a.pop(); return a.join("") + "…";
  }
  function wrap(s, size, max, bold) {                                  // 英単語や数値は途中で切らず、行の頭に句読点を置かない
    const out = [], fits = t => measure(t, size, bold) <= max;
    for (const para of String(s).split("\n")) {
      let l = "";
      for (const w of para.match(/(?:[!-~\u00b5\u03a9]+|[^!-~\u00b5\u03a9])[、。，．）」』】！？ー]*/gu) || []) {
        if (fits(l + w)) { l += w; continue; }
        if (l.trim()) out.push(l.trim()); l = "";
        for (const ch of fits(w) ? [w] : [...w]) { if (l && !fits(l + ch)) { out.push(l); l = ""; } l += ch; }
      }
      if (l.trim()) out.push(l.trim());
    }
    return out;
  }

  function table(rows, max) {
    const n = rows[0].length, cap = Math.max(120, max * .4), w = Array(n).fill(0);
    rows.forEach((r, i) => r.forEach((c, j) => { w[j] = Math.max(w[j], Math.min(cap, Math.ceil(measure(String(c), CELL, !i || !j))) + 22); }));
    const sum = w.reduce((a, b) => a + b, 0), k = Math.min(1, max / sum), W = sum * k;
    return { w: W, h: rows.length * ROW, svg: (x, y) => {
      const o = [`<rect x="${x}" y="${y}" width="${W.toFixed(1)}" height="${ROW}" rx="3" fill="${C.head}"/>`];
      rows.forEach((r, i) => {
        let cx = x; r.forEach((c, j) => { const b = !i || !j; o.push(text(cx + 9, y + i * ROW + 18, clip(c, CELL, w[j] * k - 14, b), CELL, { bold: b, fill: i ? C.ink : C.soft })); cx += w[j] * k; });
        if (i) o.push(`<path d="M${x} ${y + (i + 1) * ROW}h${W.toFixed(1)}" stroke="${C.line}"/>`);
      });
      return o.join("");
    } };
  }
  const sizeOf = svg => { const m = svg.match(/ width="([\d.]+)" height="([\d.]+)"/); return [+m[1], +m[2]]; };
  const nest = (svg, x, y, w, h) => svg.replace(/ width="[\d.]+" height="[\d.]+"/, ` x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"`);

  // d: { title, note, cond: [[見出し, 内容]], circuit, caption, plots: [[見出し, 幅から図を作る関数]], tables: [{ title, rows }], foot }  ないものは省く
  function build(d) {
    const cs = d.circuit ? sizeOf(d.circuit) : [0, 0], W = Math.round(Math.max(1280, Math.min(2400, cs[0] + 2 * PAD))), iw = W - 2 * PAD, o = []; let y = PAD;
    const h2 = s => { o.push(text(PAD, y + 18, s, 18, { bold: true })); y += 32; };
    for (const l of wrap(d.title, 30, iw, true)) { o.push(text(PAD, y + 28, l, 30, { bold: true })); y += 40; }
    if (d.note) for (const l of wrap(d.note, 15, iw)) { o.push(text(PAD, y + 15, l, 15, { fill: C.soft })); y += 24; }
    y += 10;
    if (d.cond && d.cond.length) {
      const kw = Math.max(...d.cond.map(c => measure(c[0], 15, true))) + 20;
      for (const [k, v] of d.cond) { o.push(text(PAD, y + 15, k, 15, { bold: true })); for (const l of wrap(v, 15, iw - kw)) { o.push(text(PAD + kw, y + 15, l, 15)); y += 25; } }
      y += 16;
    }
    if (d.circuit) {
      h2("回路図"); const k = Math.min(1.5, iw / cs[0], Math.max(640 / cs[1], 1)), w = cs[0] * k, h = cs[1] * k;
      o.push(nest(d.circuit, PAD + (iw - w) / 2, y, w, h)); y += h + 6;
      if (d.caption) { o.push(text(PAD, y + 13, d.caption, 13.5, { fill: C.soft })); y += 20; } y += 18;
    }
    for (const [t, f] of d.plots || []) { h2(t); const p = f(iw), [w, h] = sizeOf(p); o.push(nest(p, PAD, y, w, h)); y += h + 20; }
    let x = PAD, rowH = 0; const flush = () => { if (rowH) y += rowH + 24; x = PAD; rowH = 0; };
    for (const t of d.tables || []) {                                  // 横に並べられる表は並べる
      if (!t.rows || t.rows.length < 2) continue; const b = table(t.rows, iw), w = Math.max(b.w, measure(t.title, 18, true));
      if (x > PAD && x + w > PAD + iw) flush();
      o.push(text(x, y + 18, t.title, 18, { bold: true }), b.svg(x, y + 32)); rowH = Math.max(rowH, 32 + b.h); x += w + 40;
    }
    flush();
    if (d.foot) { o.push(text(PAD, y + 12, d.foot, 12, { fill: C.soft })); y += 14; }
    const H = Math.ceil(y + PAD - 14);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(FONT)}"><rect width="${W}" height="${H}" fill="#fff"/>${o.join("")}</svg>`;
  }
  root.Sheet = { build };
})(self);
