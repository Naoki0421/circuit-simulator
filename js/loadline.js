/* 負荷線。トランジスタの特性曲線に、まわりの回路が決める線（負荷線）と動作点を重ねます。
 *
 * しくみ
 *  - 特性曲線: そのトランジスタだけを取り出し、ベース電流（FETならゲート電圧）を決めて Vce を動かす
 *  - 直流の負荷線: 回路からトランジスタを外し、かわりに電圧源をつないで、流せる電流を調べる
 *  - 信号の負荷線: 動作点のまわりで、信号の周波数でのインピーダンスを調べる
 * 部品のモデルの式には頼らないので、モデルが増えてもそのまま使えます。
 */
"use strict";
(function (root) {
  const K = root.Ckt || require("./circuit.js"), Draw = root.Draw || require("./draw.js"), { fmt } = K, { esc, f3 } = Draw;
  const TYPES = ["NPN", "PNP", "NMOS", "PMOS"], isMos = c => /MOS/.test(c.type), pol = c => c.type[0] === "N" ? 1 : -1;
  const can = c => TYPES.includes(c.type);
  const names = c => isMos(c) ? { v: c.type === "PMOS" ? "Vsd" : "Vds", i: "Id", g: c.type === "PMOS" ? "Vsg" : "Vgs", gu: "V" } : { v: c.type === "PNP" ? "Vec" : "Vce", i: "Ic", g: "Ib", gu: "A" };
  const step = (range, n) => { const raw = range / n, p = Math.pow(10, Math.floor(Math.log10(raw))); return [1, 2, 5, 10].find(k => k * p >= raw * .999) * p; };
  const ceil2 = v => { const p = Math.pow(10, Math.floor(Math.log10(v)) - 1); return Math.ceil(v / p - 1e-9) * p; };   // 有効数字2けたに切り上げる
  const dc = v => ({ kind: "dc", dc: v }), cache = new Map();

  /* ---------- 特性曲線 ---------- */
  async function curves(call, doc, c, xmax, ymax, now) {
    const s = pol(c), mos = isMos(c), conn = { net: new Map([[`${c.id}:0`, "c"], [`${c.id}:1`, "b"], [`${c.id}:2`, "0"]]) };
    const dev = K.lower(Object.assign({}, doc, { comps: [c], wires: [] }), { conn, sense: false });
    const drive = g => mos ? { t: "V", id: "g", n: ["b", "0"], src: dc(s * g) } : { t: "I", id: "g", n: ["0", "b"], src: dc(s * g) };
    const run = async (vce, g, an) => { const r = await call([...dev, { t: "V", id: "vce", n: ["c", "0"], src: dc(s * vce) }, drive(g)], an); return { x: r.x.map(v => s * v), y: r.i.vce.map(v => -s * v) }; };
    const knee = Math.min(.6, xmax / 5), part = (g, a, b, n) => run(0, g, { type: "dc", src: "vce", start: s * a, stop: s * b, step: s * (b - a) / n });   // 立ち上がりのところは細かく
    const curve = async g => { const a = await part(g, 0, knee, 120), b = await part(g, knee, xmax, 100); return { g, x: Float64Array.of(...a.x, ...b.x.subarray(1)), y: Float64Array.of(...a.y, ...b.y.subarray(1)) }; };
    const key = JSON.stringify([c.type, dev, xmax, ymax]);
    let fam = cache.get(key);
    if (!fam) {
      let lo = 0, hi;
      if (mos) {
        const sweep = (a, b, n) => run(xmax / 2, 0, { type: "dc", src: "g", start: s * a, stop: s * b, step: s * (b - a) / n }), find = (r, y) => { const k = r.y.findIndex(v => v >= y); return k < 0 ? r.x.length - 1 : k; };
        const a = await sweep(-10, 20, 300), i = Math.max(1, find(a, ymax * .01)), j = find(a, ymax), b = await sweep(a.x[i - 1], a.x[j], 200);
        lo = b.x[find(b, ymax * .01)]; hi = b.x[find(b, ymax)];
      } else { const g = ymax / 100, r = await run(xmax / 2, g, { type: "op" }); hi = ymax / Math.max(1e-3, r.y[0] / g); }
      const d = step(hi - lo, 8), gs = []; for (let k = Math.floor(lo / d) + 1; k * d <= hi * 1.001 && gs.length < 12; k++) gs.push(+(k * d).toPrecision(6));
      fam = []; for (const g of gs) fam.push(await curve(g));
      if (cache.size > 30) cache.clear(); cache.set(key, fam);
    }
    return { family: fam, now: await curve(mos ? now : Math.max(0, now)) };
  }

  /* ---------- 計算 ----------
     call(prims, an): 自作エンジンを呼ぶ / op: 動作点の結果 / tr: 過渡解析の結果（なくてもよい） */
  async function compute(call, doc, conn, cid, op, tr) {
    const c = doc.comps.find(c => c.id === cid), s = pol(c), mos = isMos(c), n = [0, 1, 2].map(i => conn.net.get(`${cid}:${i}`)), nm = names(c);
    const rest = K.lower(Object.assign({}, doc, { comps: doc.comps.filter(q => q !== c) }), { conn }), vce = (r, k = 0) => s * ((r.v[n[0]] ? r.v[n[0]][k] : 0) - (r.v[n[2]] ? r.v[n[2]][k] : 0));
    const q = { v: s * (op.pinV(cid, 0)[0] - op.pinV(cid, 2)[0]), i: s * op.pinI(cid, 0)[0], ib: s * op.pinI(cid, 1)[0], vg: s * (op.pinV(cid, 1)[0] - op.pinV(cid, 2)[0]) };
    const ratio = !mos && q.i > 1e-9 ? Math.max(0, q.ib / q.i) : 0;   // ベース電流も、エミッタ側の抵抗を流れる

    const voc = n[0] === n[2] ? 0 : vce(await call(rest, { type: "op" }));
    if (!(voc > .05)) throw new K.CircuitError(`${c.name} の${mos ? "ドレインとソース" : "コレクタとエミッタ"}のあいだに電圧がかかっていないので、負荷線が引けませんでした。電源とのつながりや、部品の向きを見てみてください。`);
    const Rs = .01, sweep = [...rest, { t: "V", id: "ll", n: [n[0], "ll#m"], src: dc(0) }, { t: "R", id: "ll#r", n: ["ll#m", n[2]], v: Rs }];
    if (ratio) sweep.push({ t: "T", id: "ll#b", n: [n[1], n[2], "ll#m", n[2]], gm: ratio / Rs, imax: 1e6 });
    const l = await call(sweep, { type: "dc", src: "ll", start: 0, stop: s * voc, step: s * voc / 80 }), line = { x: l.x.map(v => s * v), y: l.i.ll.map(v => s * v) }, isc = line.y[0];
    if (!(isc > 1e-8)) throw new K.CircuitError(`いまの状態では、${c.name} のまわりに電流がほとんど流れないので、負荷線が引けませんでした。入力の電圧などを変えてみてください。`);

    // 信号の負荷線。周波数は、いちばんゆっくりした信号源に合わせる
    const src = doc.comps.filter(c => c.type === "V" || c.type === "I"), fs = src.filter(c => /sin|square|tri/.test(c.p.kind)).map(c => K.parseNum(c.p.freq)).filter(f => f > 0);
    const f = fs.length ? Math.min(...fs) : src.some(c => K.parseNum(c.p.ac)) ? 1000 : 0; let ac = null;
    if (f && q.i > isc * 1e-3) {
      const quiet = rest.map(p => p.src ? Object.assign({}, p, { src: Object.assign({}, p.src, { ac: 0 }) }) : p), add = [{ t: "I", id: "ll", n: [n[0], n[2]], src: { kind: "dc", dc: s * q.i, ac: 1 } }];
      if (ratio) add.push({ t: "I", id: "lb", n: [n[1], n[2]], src: { kind: "dc", dc: s * q.ib, ac: ratio } });
      const r = await call([...quiet, ...add], { type: "ac", f1: f, f2: f * 1.01, ppd: 1 }), g = k => (r.v[n[0]] ? r.v[n[0]][k][0] : 0) - (r.v[n[2]] ? r.v[n[2]][k][0] : 0), z = Math.hypot(g("re"), g("im"));
      if (z > 0) ac = { f, z, i0: q.i + q.v / z, v0: q.v + q.i * z };
    }

    // 信号が動いた道すじ
    let traj = null, tv = 0, ti = 0;
    if (tr && tr.kind === "tran") {
      const a = tr.pinV(cid, 0), b = tr.pinV(cid, 1), e = tr.pinV(cid, 2), i = tr.pinI(cid, 0).map(v => s * v), v = a.map((x, k) => s * (x - e[k]));
      const span = y => { let lo = Infinity, hi = -Infinity; for (const w of y) { if (w < lo) lo = w; if (w > hi) hi = w; } return [lo, hi]; }, [v0, v1] = span(v), [i0, i1] = span(i);
      if (v1 - v0 > voc * .003 || i1 - i0 > isc * .003) {
        const ref = Math.min(q.i > isc * .01 ? q.i : isc, i1), hot = Array.from(v, (_, k) => i[k] < ref * .03 ? 2 : region(c, conn, [a[k], b[k], e[k]]) === (mos ? "線形" : "飽和") ? 1 : 0);
        traj = { t: tr.x, v, i, hot, v0, v1, i0, i1 }; tv = v1; ti = i1;
      }
    }
    // コイルなどで直流の線がほぼ垂直になるときは、信号の負荷線に目盛りを合わせる
    const steep = ac && isc > 30 * ac.i0, xmax = ceil2(Math.max(voc, q.v, tv, steep ? Math.min(ac.v0, 3 * voc) : 0) * 1.05), ymax = ceil2(Math.max(steep ? ac.i0 : isc, q.i, ti, ac && !steep ? Math.min(ac.i0, 1.4 * isc) : 0) * 1.08);
    const cv = await curves(call, doc, c, xmax, ymax, mos ? q.vg : q.ib);
    // ここより左では電流が保てなくなる、という Vce の境目
    const k = cv.now.y, end = interp(cv.now.x, k, Math.max(q.v, voc / 2)), vsat = cv.now.x[Math.max(0, k.findIndex(v => v >= end * .9))];
    const rdc = q.i > isc * 1e-3 && !steep ? (voc - q.v) / q.i : voc / isc;
    if (ac && !steep && Math.abs(ac.z / rdc - 1) < .03) ac.same = true;
    const state = region(c, conn, [0, 1, 2].map(i => op.pinV(cid, i)[0])), amp = state === (mos ? "飽和" : "活性"), straight = Math.abs(interp(line.x, line.y, voc / 2) - isc / 2) < isc * .02, z = ac ? ac.z : rdc;
    if (traj && !amp) traj.hot.fill(0);   // スイッチのように使う回路では、行ききるのがふつう
    return { straight, c, nm, mos, q, voc, isc, line, ac, rdc, steep, traj, xmax, ymax, ...cv, vsat, state, amp, room: { left: Math.max(0, q.v - vsat), right: q.i * z } };
  }
  const region = (c, conn, v) => { const m = new Map([0, 1, 2].map(i => [`${c.id}:${i}`, i])); return Draw.region(c, { v: i => v[i] }, { net: m }); };
  function interp(xs, ys, x) { let k = xs.findIndex(v => v >= x); if (k < 0) return ys[ys.length - 1]; if (!k) return ys[0]; return ys[k - 1] + (ys[k] - ys[k - 1]) * (x - xs[k - 1]) / (xs[k] - xs[k - 1]); }

  /* ---------- 言葉での説明 ---------- */
  function explain(L) {
    const { q, room, nm, traj, mos } = L, out = [], sat = mos ? "線形領域" : "飽和";
    if (!L.amp) {
      if (L.state === "遮断") out.push(`電流がほとんど流れていません（遮断）。${mos ? "ゲートの電圧" : "ベース電流"}を増やすと、点が負荷線にそって左上へ動きます。`);
      else out.push(`${nm.v} がほとんど残っていません（${sat}）。${mos ? "ゲートの電圧" : "ベース電流"}を減らすと、点が負荷線にそって右下へ動きます。`);
    } else {
      const m = Math.min(room.left, room.right), side = room.left / room.right;
      out.push(`きれいに振れるのは、${nm.v} でおよそ ±${fmt(m, "V", 2)} までです。` + (side > 1.3 ? "大きくすると、先に右下（遮断）でつぶれます。" : side < .77 ? `大きくすると、先に左上（${sat}）でつぶれます。` : "左右のゆとりが、ほぼ同じです。"));
    }
    if (traj && L.amp) {
      const a = traj.hot.includes(1), b = traj.hot.includes(2);
      if (a || b) out.push(`いまの信号は、${[a ? `左上の${sat}` : "", b ? "右下の遮断" : ""].filter(Boolean).join("と、")}に入っています。赤いところで波形がつぶれます。`);
    }
    return out;
  }
  function rows(L) {
    const { q, nm, ac } = L, r = [[nm.v, f3(q.v, "V")], [nm.i, f3(q.i, "A")], L.mos ? [nm.g, f3(q.vg, "V")] : ["Ib", f3(q.ib, "A")]];
    if (!L.mos && q.ib > 1e-10) r.push(["Ic ÷ Ib", (q.i / q.ib).toFixed(0)]);
    r.push(["状態", L.state + "領域"]); if (!L.steep && L.straight) r.push(["負荷（直流）", fmt(L.rdc, "Ω", 3)]); if (ac) r.push([`負荷（信号 ${fmt(ac.f, "Hz", 3)}）`, fmt(ac.z, "Ω", 3)]);
    return r;
  }

  /* ---------- 図 ----------
     左: 特性曲線と負荷線 / 右: 同じ縦軸で見た、電流の時間変化 */
  function render(L, w, h, T, time) {
    const P = T.bg !== "none", halo = P ? T.bg : "var(--dock)", hot = P ? "#d63a2f" : "var(--hot)", { nm, q, traj, xmax, ymax, ac } = L, col = { now: T.col(0), dc: T.col(1), ac: T.col(1), sig: T.col(2) };
    const o = [], id = "ll" + (P ? "p" : ""), left = 66, tag = 74, inner = w - left - 14, split = traj && w > 560, pw = (split ? inner * .6 : inner) - tag, x2 = left + pw + tag, w2 = w - 14 - x2;
    // 凡例
    const leg = [["now", `いまの${nm.g}の曲線`], ["dc", "負荷線（直流）"]]; if (ac && !ac.same) leg.push(["ac", `負荷線（信号 ${fmt(ac.f, "Hz", 3)}）`]); if (traj) leg.push(["sig", "信号の動き"]);
    let lx = left, ly = 16; const items = leg.map(([k, s]) => { const wd = 40 + [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 0x2e80 ? 13 : 7.6), 0); if (lx + wd > w && lx > left) { lx = left; ly += 19; } const r = `<path d="M${lx} ${ly - 4}h20" stroke="${col[k]}" stroke-width="3"${k === "ac" ? ' stroke-dasharray="6 4"' : ""}/><text x="${lx + 26}" y="${ly}" font-size="12.5" fill="${T.ink}">${esc(s)}</text>`; lx += wd; return r; });
    const top = ly + 12, bot = h - 32, ph = Math.max(20, bot - top), X = v => left + v / xmax * pw, Y = v => bot - v / ymax * ph, n1 = v => v.toFixed(1);
    if (P) o.push(`<rect width="${w}" height="${h}" fill="${T.bg}"/>`); o.push(...items);
    o.push(`<clipPath id="${id}"><rect x="${left}" y="${top}" width="${pw}" height="${ph + 2}"/></clipPath>`);
    const text = (x, y, s, a = "middle", b, c = T.soft) => `<text x="${n1(x)}" y="${n1(y)}" text-anchor="${a}" font-size="12.5"${b ? ' font-weight="700"' : ""} fill="${c}" stroke="${halo}" stroke-width="4" paint-order="stroke">${esc(s)}</text>`;
    for (const v of root.Plot.ticks(0, ymax, Math.max(2, ph / 36))) { o.push(`<path d="M${left} ${n1(Y(v))}H${left + pw}${split ? `M${x2} ${n1(Y(v))}h${n1(w2)}` : ""}" stroke="${T.grid}"${v ? "" : ' stroke-width="2"'}/>`); if (Y(v) > top + 15) o.push(text(left - 8, Y(v) + 4, fmt(v, "A", 3), "end")); }
    o.push(text(left - 8, top + 6, nm.i, "end", 1));
    for (const v of root.Plot.ticks(0, xmax, pw / 70)) { o.push(`<path d="M${n1(X(v))} ${top}V${n1(bot)}" stroke="${T.grid}"${v ? "" : ' stroke-width="2"'}/>`); if (X(v) < left + pw - 34) o.push(text(X(v), h - 13, fmt(v, "V", 3))); }
    o.push(text(left + pw, h - 13, nm.v, "end", 1));
    const path = (xs, ys, fx, fy) => { let d = ""; for (let i = 0; i < xs.length; i++) d += (i ? "L" : "M") + n1(fx(xs[i])) + " " + n1(Math.max(-1e4, Math.min(1e4, fy(ys[i])))); return d; }, ln = (d, c, sw, more = "") => `<path d="${d}" stroke="${c}" stroke-width="${sw}"${more}/>`;
    o.push(`<g clip-path="url(#${id})" fill="none" stroke-linejoin="round" stroke-linecap="round">`);
    if (L.amp && L.vsat > 0) o.push(`<rect x="${left}" y="${top}" width="${n1(X(Math.min(L.vsat, xmax)) - left)}" height="${ph}" fill="${hot}" fill-opacity=".1"/>`);
    for (const c of L.family) o.push(ln(path(c.x, c.y, X, Y), T.soft, 1.3, ' stroke-opacity=".6"'));
    o.push(ln(path(L.now.x, L.now.y, X, Y), col.now, 2.6), ln(path(L.line.x, L.line.y, X, Y), col.dc, 2.6));
    if (ac && !ac.same) o.push(ln(`M${n1(X(0))} ${n1(Y(ac.i0))}L${n1(X(ac.v0))} ${n1(Y(0))}`, col.ac, 2.2, ' stroke-dasharray="7 5"'));
    // 点が多いときは間引く。つぶれているところは赤で重ねる
    let pick = [], hotRuns = [];
    if (traj) {
      const N = traj.t.length, k = Math.max(1, Math.ceil(N / 3000)); for (let i = 0; i < N; i += k) pick.push(i); let cur = null;
      for (const i of pick) { if (traj.hot[i]) { if (!cur) hotRuns.push(cur = []); cur.push(i); } else cur = null; }
      const dr = (a, fx, xs) => path(a.map(i => xs[i]), a.map(i => traj.i[i]), fx, Y);
      o.push(ln(dr(pick, X, traj.v), col.sig, 3)); for (const a of hotRuns) o.push(ln(dr(a, X, traj.v), hot, 4));
      o.push("</g>");
      if (split) {
        const t0 = traj.t[0], t1 = traj.t[N - 1], X2 = t => x2 + (t - t0) / (t1 - t0) * w2; L.time = { x2, w2, t0, t1 };
        for (const v of root.Plot.ticks(t0, t1, w2 / 80)) { o.push(`<path d="M${n1(X2(v))} ${top}V${n1(bot)}" stroke="${T.grid}"/>`); if (X2(v) < x2 + w2 - 40) o.push(text(X2(v), h - 13, fmt(v, "s", 3))); }
        o.push(text(x2 + w2, h - 13, "時間", "end", 1), `<clipPath id="${id}t"><rect x="${n1(x2)}" y="${top}" width="${n1(w2)}" height="${ph + 2}"/></clipPath><g clip-path="url(#${id}t)" fill="none" stroke-linejoin="round" stroke-linecap="round">`);
        o.push(ln(`M${n1(x2)} ${n1(Y(q.i))}h${n1(w2)}`, T.soft, 1.3, ' stroke-dasharray="3 5"'), ln(dr(pick, X2, traj.t), col.sig, 2.4)); for (const a of hotRuns) o.push(ln(dr(a, X2, traj.t), hot, 4));
        o.push("</g>");
      } else L.time = null;
    } else { o.push("</g>"); L.time = null; }
    // 曲線の右はしに、ベース電流などの値をそえる
    const yn = Math.max(top + 5, Math.min(bot, Y(L.now.y.at(-1)))), used = [yn], gv = g => fmt(Math.abs(g) < 1e-12 ? 0 : g, nm.gu, 3);
    for (const c of [...L.family].reverse()) { const y = Y(c.y.at(-1)); if (y < top || used.some(u => Math.abs(u - y) < 14)) continue; used.push(y); o.push(text(left + pw + 6, y + 4, gv(c.g), "start")); }
    o.push(text(left + pw + 6, yn + 4, gv(L.now.g), "start", 1, T.ink));
    // 動作点
    const qx = X(q.v), qy = Y(q.i), right = qx < left + pw - 130; o.push(`<circle cx="${n1(qx)}" cy="${n1(qy)}" r="7" fill="${T.ink}" stroke="${halo}" stroke-width="2.5"/>`, text(qx + (right ? 12 : -12), Math.max(top + 14, qy - 10), `動作点 ${f3(q.v, "V")}, ${f3(q.i, "A")}`, right ? "start" : "end", 1, T.ink));
    if (traj && time != null) {
      const v = root.Plot.at(traj.t, traj.v, time), i = root.Plot.at(traj.t, traj.i, time), y = n1(Y(i)), dot = x => `<circle cx="${n1(x)}" cy="${y}" r="6" fill="${T.cur}" stroke="${halo}" stroke-width="2"/>`;
      if (split) { const x = L.time.x2 + (time - L.time.t0) / (L.time.t1 - L.time.t0) * w2; o.push(`<path d="M${n1(X(v))} ${y}H${n1(x)}" stroke="${T.cur}" stroke-width="1.3" stroke-dasharray="4 4"/>`, dot(x)); } o.push(dot(X(v)));
    }
    L.geo = { left, pw, top, bot, invX: p => (p - left) / pw * xmax, invY: p => (bot - p) / ph * ymax };
    return o.join("");
  }
  function svg(L, w = 1040, h = 520) { return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${esc(Draw.FONT)}">${render(Object.assign({}, L), w, h, root.Plot.PRINT)}</svg>`; }

  const api = { can, compute, explain, rows, render, svg };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.LoadLine = api;
})(typeof self !== "undefined" ? self : globalThis);
