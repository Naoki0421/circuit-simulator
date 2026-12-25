/* 自作の計算エンジン「ミニSPICE」
 *
 * しくみ（本物のSPICEと同じ考え方です）
 *  1. 修正節点解析(MNA): 「各節点に流れ込む電流の合計は0」を連立方程式 A・x = b にする
 *  2. ニュートン法: ダイオードなどの曲がった特性を接線で近似し、答えが動かなくなるまで解き直す
 *  3. 過渡解析: C と L を、短い時間ごとに「抵抗＋電流源」に置きかえる（台形則）
 *  4. AC解析: 動作点のまわりの接線だけを使い、複素数で解く
 *
 * 画面側からは Worker として、テストからは require() で使えます。
 */
"use strict";
(function engine(root) {
  const VT = 1.380649e-23 * 300.15 / 1.602176634e-19;   // 熱電圧 (27℃)
  const GMIN = 1e-12, RELTOL = 1e-4, VNTOL = 1e-6, ABSTOL = 1e-12, CHGTOL = 1e-14, TRTOL = 2;

  class SimError extends Error {}

  /* ---------- 連立一次方程式（部分ピボット付きガウス消去） ---------- */
  function solve(A, b, n) {
    for (let k = 0; k < n; k++) {
      let p = k, max = Math.abs(A[k * n + k]);
      for (let r = k + 1; r < n; r++) { const v = Math.abs(A[r * n + k]); if (v > max) { max = v; p = r; } }
      if (!(max > 1e-30)) return k;
      if (p !== k) {
        for (let c = k; c < n; c++) { const t = A[k * n + c]; A[k * n + c] = A[p * n + c]; A[p * n + c] = t; }
        const t = b[k]; b[k] = b[p]; b[p] = t;
      }
      const piv = A[k * n + k];
      for (let r = k + 1; r < n; r++) {
        const a = A[r * n + k];
        if (a === 0) continue;
        const f = a / piv;
        for (let c = k + 1; c < n; c++) A[r * n + c] -= f * A[k * n + c];
        b[r] -= f * b[k];
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      let s = b[r];
      for (let c = r + 1; c < n; c++) s -= A[r * n + c] * b[c];
      b[r] = s / A[r * n + r];
    }
    return -1;
  }

  function solveComplex(R, I, br, bi, n) {
    for (let k = 0; k < n; k++) {
      let p = k, max = 0;
      for (let r = k; r < n; r++) { const v = Math.abs(R[r * n + k]) + Math.abs(I[r * n + k]); if (v > max) { max = v; p = r; } }
      if (!(max > 1e-30)) return k;
      if (p !== k) {
        for (let c = k; c < n; c++) {
          let t = R[k * n + c]; R[k * n + c] = R[p * n + c]; R[p * n + c] = t;
          t = I[k * n + c]; I[k * n + c] = I[p * n + c]; I[p * n + c] = t;
        }
        let t = br[k]; br[k] = br[p]; br[p] = t; t = bi[k]; bi[k] = bi[p]; bi[p] = t;
      }
      const pr = R[k * n + k], pi = I[k * n + k], d = pr * pr + pi * pi;
      for (let r = k + 1; r < n; r++) {
        const ar = R[r * n + k], ai = I[r * n + k];
        if (ar === 0 && ai === 0) continue;
        const fr = (ar * pr + ai * pi) / d, fi = (ai * pr - ar * pi) / d;
        for (let c = k + 1; c < n; c++) {
          const kr = R[k * n + c], ki = I[k * n + c];
          R[r * n + c] -= fr * kr - fi * ki; I[r * n + c] -= fr * ki + fi * kr;
        }
        br[r] -= fr * br[k] - fi * bi[k]; bi[r] -= fr * bi[k] + fi * br[k];
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      let sr = br[r], si = bi[r];
      for (let c = r + 1; c < n; c++) {
        sr -= R[r * n + c] * br[c] - I[r * n + c] * bi[c];
        si -= R[r * n + c] * bi[c] + I[r * n + c] * br[c];
      }
      const pr = R[r * n + r], pi = I[r * n + r], d = pr * pr + pi * pi;
      br[r] = (sr * pr + si * pi) / d; bi[r] = (si * pr - sr * pi) / d;
    }
    return -1;
  }

  /* ---------- 半導体の計算に使う小さな関数 ---------- */
  // 指数関数は大きくなりすぎると壊れるので、途中から直線でつなぐ
  function expLim(x) { if (x < 80) { const e = Math.exp(x); return [e, e]; } const e = Math.exp(80); return [e * (1 + x - 80), e]; }
  // 1回の更新で接合電圧が動きすぎないようにする（SPICE の pnjlim）
  function pnjlim(vnew, vold, vt, vcrit) {
    if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
      if (vold > 0) { const a = 1 + (vnew - vold) / vt; vnew = a > 0 ? vold + vt * Math.log(a) : vcrit; }
      else vnew = vt * Math.log(vnew / vt);
      return [vnew, true];
    }
    return [vnew, false];
  }
  function clampStep(vnew, vold, max) {
    const d = vnew - vold;
    return Math.abs(d) > max ? [vold + Math.sign(d) * max, true] : [vnew, false];
  }
  // 空乏層容量の電荷と容量 (FC = 0.5)
  function depletion(v, cj, vj, m) {
    if (!cj) return [0, 0];
    const fcp = 0.5 * vj;
    if (v < fcp) { const a = 1 - v / vj, s = Math.exp(-m * Math.log(a)); return [vj * cj * (1 - a * s) / (1 - m), cj * s]; }
    const f1 = vj * (1 - Math.exp((1 - m) * Math.log(0.5))) / (1 - m);
    const f2 = Math.exp((1 + m) * Math.log(0.5)), f3 = 1 - 0.5 * (1 + m);
    return [cj * (f1 + (f3 * (v - fcp) + m / (2 * vj) * (v * v - fcp * fcp)) / f2), cj / f2 * (f3 + m * v / vj)];
  }

  function sourceValue(s, t) {
    if (s.kind === "sin") return t <= s.td ? s.vo : s.vo + s.va * Math.sin(2 * Math.PI * s.freq * (t - s.td));
    if (s.kind === "pulse") {
      if (t <= s.td) return s.v1;
      let u = t - s.td;
      if (s.per > 0) { u -= Math.floor(u / s.per + 1e-12) * s.per; if (u < 0) u = 0; }
      if (u < s.tr) return s.v1 + (s.v2 - s.v1) * u / s.tr;
      if (u <= s.tr + s.pw) return s.v2;
      if (u < s.tr + s.pw + s.tf) return s.v2 + (s.v1 - s.v2) * (u - s.tr - s.pw) / s.tf;
      return s.v1;
    }
    return s.dc;
  }

  class MiniSpice {
    constructor(prims) {
      this.nodeIndex = new Map([["0", -1]]);
      this.labels = [];
      this.branch = new Map();
      const node = name => {
        if (!this.nodeIndex.has(name)) { this.nodeIndex.set(name, this.labels.length); this.labels.push({ kind: "v", name }); }
        return this.nodeIndex.get(name);
      };
      this.devs = [];
      for (const p of prims) this.expand(p, node);
      this.nNodes = this.labels.length;
      for (const d of this.devs) {
        d.br = [];
        const nb = { V: 1, L: 1, E: 1, XF: 2, P: d.out === "V" ? 1 : 0 }[d.t] || 0;
        for (let i = 0; i < nb; i++) { d.br.push(this.labels.length); this.labels.push({ kind: "i", name: d.id + (i ? "#2" : "") }); }
        if (nb) this.branch.set(d.id, d.br[0]);
        if (nb > 1) this.branch.set(d.id + "#2", d.br[1]);
      }
      for (const d of this.devs) if (d.t === "P") for (const c of d.ctl) if (c.i) { c.b = this.branch.get(c.i); if (c.b === undefined) throw new SimError("電流を測る電圧源が、部品のモデルの中に見つかりません。"); }
      const n = this.n = this.labels.length;
      if (!n) throw new SimError("部品がまだつながっていません。");
      this.A = new Float64Array(n * n); this.b = new Float64Array(n);
      let q = 0;
      for (const d of this.devs) { d.q = q; q += { C: 1, CG: 1, L: 1, XF: 2, D: 1, Q: 2 }[d.t] || 0; }
      this.nq = q;
      this.q = Array.from({ length: 4 }, () => new Float64Array(q));    // 電荷・磁束の履歴
      this.iq = [new Float64Array(q), new Float64Array(q)];             // その時間微分
      this.nonlinear = this.devs.some(d => ["D", "Q", "M", "T", "P", "CG"].includes(d.t));
      this.stats = { iterations: 0, points: 0, rejected: 0 };
    }

    // 寄生要素をもつ部品を、基本の要素に分ける
    expand(p, node) {
      const n = p.n.map(node), add = d => this.devs.push(d);
      if (p.t === "D") {
        const m = Object.assign({ is: 1e-14, rs: 0, n: 1, cjo: 0, vj: 1, m: 0.5, tt: 0, bv: 0, ibv: 1e-3 }, p.m);
        let a = n[0];
        if (m.rs > 0) { a = node(p.id + "#a"); add({ t: "R", id: p.id + "#rs", n: [n[0], a], v: m.rs }); }
        const vte = m.n * VT;
        add({ t: "D", id: p.id, n: [a, n[1]], m, vte, vcrit: vte * Math.log(vte / (Math.SQRT2 * m.is)),
          bv: m.bv ? m.bv - vte * Math.log(Math.max(1, m.ibv / m.is)) : 0, v: 0 });
      } else if (p.t === "Q") {
        const m = Object.assign({ is: 1e-16, bf: 100, nf: 1, br: 1, nr: 1, vaf: 0, var: 0, ikf: 0, ikr: 0, ise: 0, ne: 1.5, isc: 0, nc: 2, rb: 0, rc: 0, re: 0, cje: 0, vje: 0.75, mje: 0.33, cjc: 0, vjc: 0.75, mjc: 0.33, tf: 0, tr: 0 }, p.m);
        ["rc", "rb", "re"].forEach((r, i) => { if (m[r] > 0) { const a = node(`${p.id}#${r}`); add({ t: "R", id: `${p.id}#${r}`, n: [n[i], a], v: m[r] }); n[i] = a; } });
        add({ t: "Q", id: p.id, n, pol: p.pol, m, vcrit: m.nf * VT * Math.log(m.nf * VT / (Math.SQRT2 * m.is)), vbe: 0, vbc: 0 });
      } else if (p.t === "M") {
        const m = Object.assign({ vto: 1, kp: 1e-3, lambda: 0 }, p.m);
        add({ t: "M", id: p.id, n, pol: p.pol, m, vgs: 0, vds: 0 });
        if (m.bd === false) return;
        const j = Object.assign({ is: 1e-14, n: 1, cjo: 0, vj: 1, m: 0.5, tt: 0 }, m.bd), vte = j.n * VT;   // MOSFET の中にあるボディダイオード
        const dn = p.pol > 0 ? [n[2], n[0]] : [n[0], n[2]];
        add({ t: "D", id: p.id + "#bd", n: dn, m: j, vte, vcrit: vte * Math.log(vte / (Math.SQRT2 * j.is)), bv: 0, v: 0 });
      } else if (p.t === "P") add(Object.assign({}, p, { n, ctl: p.ctl.map(c => c.v ? { v: c.v.map(node) } : { i: c.i }) }));
      else add(Object.assign({}, p, { n }));
    }

    /* ---------- スタンプ（方程式に部品を書きこむ） ---------- */
    g(a, b, g) { this.gm(a, b, a, b, g); }
    gm(a, b, c, d, g) {                        // 電流 g*(Vc-Vd) が a から b へ流れる
      const { A, n } = this;
      if (a >= 0) { if (c >= 0) A[a * n + c] += g; if (d >= 0) A[a * n + d] -= g; }
      if (b >= 0) { if (c >= 0) A[b * n + c] -= g; if (d >= 0) A[b * n + d] += g; }
    }
    cur(a, b, i) { if (a >= 0) this.b[a] -= i; if (b >= 0) this.b[b] += i; }  // 定電流 i が a から b へ
    at(r, c, v) { if (r >= 0 && c >= 0) this.A[r * this.n + c] += v; }

    // 電荷 q の時間微分。c = dq/dv。返り値は [等価コンダクタンス係数, 電流]
    ddt(k, q) {
      this.q[0][k] = q;
      const h = this.h;
      if (this.trap) { const i = 2 / h * (q - this.q[1][k]) - this.iq[1][k]; this.iq[0][k] = i; return [2 / h, i]; }
      const i = (q - this.q[1][k]) / h; this.iq[0][k] = i; return [1 / h, i];
    }
    // a→b 間のキャパシタ（電荷 q、容量 c、電圧 v）
    capacitor(k, a, b, q, c, v) {
      if (this.mode === "tran") { const [f, i] = this.ddt(k, q); this.g(a, b, f * c); this.cur(a, b, i - f * c * v); }
      else if (this.mode === "ac") this.reactive.push([a, b, c]);
      else { this.q[0][k] = q; }
    }

    load(x) {
      const { A, b, n } = this;
      A.fill(0); b.fill(0);
      this.limited = false;
      const V = i => i < 0 ? 0 : x[i];
      const sc = this.srcScale, g0 = 1e-12 + this.gshunt;
      for (let i = 0; i < this.nNodes; i++) A[i * n + i] += g0;
      for (const d of this.devs) {
        const [p, m] = d.n, br = d.br[0];
        switch (d.t) {
          case "R": this.g(p, m, 1 / d.v); break;
          case "SW": {
            const on = this.mode === "tran" && this.t > d.ton * (1 + 1e-12) && !(d.toff > d.ton && this.t > d.toff * (1 + 1e-12));
            this.g(p, m, 1 / (on !== !!d.inv ? d.ron : d.roff)); break;
          }
          case "C": { const v = V(p) - V(m); this.capacitor(d.q, p, m, d.v * v, d.v, v); break; }
          case "CG": {                                          // パワーMOSFETの、電圧で変わるゲート・ドレイン間の容量
            const { s: k, y, a, pol } = d, v = pol * (V(p) - V(m)), z = a * v;
            const q = y * v + (v > 0 ? k / a * (Math.abs(z) + Math.log((1 + Math.exp(-2 * Math.abs(z))) / 2)) : k * (v * Math.atan(z) - Math.log(1 + z * z) / (2 * a)));
            this.capacitor(d.q, p, m, pol * q, y + k * (v > 0 ? Math.tanh(z) : Math.atan(z)), pol * v); break;
          }
          case "V": case "E":
            this.at(p, br, 1); this.at(m, br, -1); this.at(br, p, 1); this.at(br, m, -1);
            if (d.t === "E") { this.at(br, d.n[2], -d.gain); this.at(br, d.n[3], d.gain); }
            else b[br] += sc * this.value(d);
            break;
          case "I": this.cur(p, m, sc * this.value(d)); break;
          case "L": case "XF": {
            const M = d.t === "XF" ? d.k * Math.sqrt(d.l1 * d.l2) : 0, L = d.t === "XF" ? [[d.l1, M], [M, d.l2]] : [[d.v]];
            L.forEach((row, w) => {
              const bi = d.br[w], a = d.n[2 * w], c = d.n[2 * w + 1];
              this.at(a, bi, 1); this.at(c, bi, -1); this.at(bi, a, 1); this.at(bi, c, -1);
              const flux = row.reduce((s, l, j) => s + l * x[d.br[j]], 0);
              if (this.mode === "tran") {
                const [f, v] = this.ddt(d.q + w, flux);
                row.forEach((l, j) => this.at(bi, d.br[j], -f * l));
                b[bi] += v - f * flux;
              } else if (this.mode === "ac") row.forEach((l, j) => this.reactiveL.push([bi, d.br[j], -l]));
              else this.q[0][d.q + w] = flux;
            });
            break;
          }
          case "T": {                                           // 飽和つきの電圧制御電流源
            const vc = V(d.n[2]) - V(d.n[3]), th = Math.tanh(d.gm * vc / d.imax);
            const i = d.imax * th, g = d.gm * (1 - th * th);
            this.gm(p, m, d.n[2], d.n[3], g); this.cur(p, m, i - g * vc); break;
          }
          case "P": {                                           // ほかの場所の電圧や電流の多項式で決まる電源
            const u = d.ctl.map(c => c.v ? V(c.v[0]) - V(c.v[1]) : x[c.b]), g = u.map(() => 0); let f = 0;
            for (const [k, t] of d.terms) { f += (t.length ? 1 : sc) * t.reduce((a, j) => a * u[j], k); t.forEach((j, q) => { g[j] += t.reduce((a, l, r) => r === q ? a : a * u[l], k); }); }
            const rest = f - u.reduce((a, v, j) => a + g[j] * v, 0);
            if (d.out === "V") { this.at(p, br, 1); this.at(m, br, -1); this.at(br, p, 1); this.at(br, m, -1); b[br] += rest; } else this.cur(p, m, rest);
            d.ctl.forEach((c, j) => {
              if (d.out === "V") { if (c.v) { this.at(br, c.v[0], -g[j]); this.at(br, c.v[1], g[j]); } else this.at(br, c.b, -g[j]); }
              else if (c.v) this.gm(p, m, c.v[0], c.v[1], g[j]); else { this.at(p, c.b, g[j]); this.at(m, c.b, -g[j]); }
            });
            break;
          }
          case "D": this.diode(d, V(p) - V(m)); break;
          case "Q": this.bjt(d, V); break;
          case "M": this.mos(d, V); break;
        }
      }
    }
    value(d) {
      if (d.override !== undefined) return d.override;
      return this.mode === "tran" ? sourceValue(d.src, this.t) : this.mode === "op0" ? sourceValue(d.src, 0) : d.src.dc;
    }

    diode(d, vnew) {
      const { is, cjo, vj, m, tt } = d.m, vte = d.vte;
      let v = vnew, lim = false;
      if (this.initJ) { v = d.vcrit; lim = true; }
      else if (d.bv && v < Math.min(0, -d.bv + 10 * vte)) {
        const r = pnjlim(-(v + d.bv), -(d.v + d.bv), vte, d.vcrit); v = -(r[0] + d.bv); lim = r[1];
      } else [v, lim] = pnjlim(v, d.v, vte, d.vcrit);
      if (lim) this.limited = true;
      d.v = v;
      const [e, de] = expLim(v / vte);
      let i = is * (e - 1), g = is * de / vte;
      const idiff = i, gdiff = g;
      if (d.bv) { const [e2, d2] = expLim(-(v + d.bv) / vte); i -= is * e2; g += is * d2 / vte; }
      i += GMIN * v; g += GMIN;
      this.g(d.n[0], d.n[1], g); this.cur(d.n[0], d.n[1], i - g * v);
      d.i = i;
      const [qj, cj] = depletion(v, cjo, vj, m);
      this.capacitor(d.q, d.n[0], d.n[1], tt * idiff + qj, tt * gdiff + cj, v);
    }

    bjt(d, V) {
      const [c, b, e] = d.n, s = d.pol, m = d.m;
      let vbe = s * (V(b) - V(e)), vbc = s * (V(b) - V(c)), l1 = false, l2 = false;
      if (this.initJ) { vbe = d.vcrit; vbc = 0; l1 = true; }
      else { [vbe, l1] = pnjlim(vbe, d.vbe, m.nf * VT, d.vcrit); [vbc, l2] = pnjlim(vbc, d.vbc, m.nr * VT, d.vcrit); }
      if (l1 || l2) this.limited = true;
      d.vbe = vbe; d.vbc = vbc;
      const junction = (is, n, v) => { const [x, dx] = expLim(v / (n * VT)); return [is * (x - 1), is * dx / (n * VT)]; };
      const [cf, gf] = junction(m.is, m.nf, vbe), [cr, gr] = junction(m.is, m.nr, vbc);
      const [ce2, ge2] = m.ise ? junction(m.ise, m.ne, vbe) : [0, 0], [cc2, gc2] = m.isc ? junction(m.isc, m.nc, vbc) : [0, 0];   // 小電流で hFE を下げる、漏れの電流
      // ベースの電荷 qb。アーリー効果(vaf, var)と、大電流で hFE が下がる効果(ikf, ikr)が入る
      const ia = m.vaf ? 1 / m.vaf : 0, ib = m.var ? 1 / m.var : 0, kf = m.ikf ? 1 / m.ikf : 0, kr = m.ikr ? 1 / m.ikr : 0;
      const q1 = 1 / (1 - vbc * ia - vbe * ib), sq = Math.sqrt(Math.max(1e-6, 1 + 4 * (cf * kf + cr * kr))), qb = q1 * (1 + sq) / 2;
      const qbe = q1 * (qb * ib + kf * gf / sq), qbc = q1 * (qb * ia + kr * gr / sq);
      const ict = (cf - cr) / qb, gmf = (gf - ict * qbe) / qb, gmr = -(gr + ict * qbc) / qb;      // d(ict)/d(vbe), d(ict)/d(vbc)
      const ibe = cf / m.bf + ce2 + GMIN * vbe, gbe = gf / m.bf + ge2 + GMIN, ibc = cr / m.br + cc2 + GMIN * vbc, gbc = gr / m.br + gc2 + GMIN;
      // 極性 s をかけると、コンダクタンスはそのまま、電流だけ符号が変わる
      this.g(b, e, gbe); this.cur(b, e, s * (ibe - gbe * vbe));
      this.g(b, c, gbc); this.cur(b, c, s * (ibc - gbc * vbc));
      this.gm(c, e, b, e, gmf); this.gm(c, e, b, c, gmr);
      this.cur(c, e, s * (ict - gmf * vbe - gmr * vbc));
      const [qe, ce] = depletion(vbe, m.cje, m.vje, m.mje), [qc, cc] = depletion(vbc, m.cjc, m.vjc, m.mjc);
      this.capacitor(d.q, b, e, s * (m.tf * cf / qb + qe), m.tf * (gf - cf / qb * qbe) / qb + ce, s * vbe);
      this.capacitor(d.q + 1, b, c, s * (m.tr * cr + qc), m.tr * gr + cc, s * vbc);
    }

    mos(d, V) {
      const s = d.pol, [dd, g, ss] = d.n, { kp, lambda } = d.m, vto = s * d.m.vto;
      let vgs = s * (V(g) - V(ss)), vds = s * (V(dd) - V(ss)), a, b;
      if (this.initJ) { vgs = vto + 0.1; vds = 0.1; this.limited = true; }
      else {
        [vgs, a] = clampStep(vgs, d.vgs, 1 + Math.abs(d.vgs - vto)); [vds, b] = clampStep(vds, d.vds, 2 + 2 * Math.abs(d.vds));
        if (a || b) this.limited = true;
      }
      d.vgs = vgs; d.vds = vds;
      const rev = vds < 0, vd = Math.abs(vds), vov = (rev ? vgs - vds : vgs) - vto, k = kp * (1 + lambda * vd);
      let i = 0, gm = 0, gds = 0;
      if (d.m.power) {                                          // パワーMOSFET(VDMOS): しきい値の近くのなだらかさ、線形領域と大電流の補正
        const { theta, sub, shift, mtr } = d.m, t1 = 1 + theta * Math.max(0, vov), kk = k / t1, dk = vov > 0 ? -kk * theta / t1 : 0, z = (vov - shift) / sub;
        const u = z > 40 ? sub * z : sub * Math.log1p(Math.exp(z)), du = 1 / (1 + Math.exp(-z)), w = vd * mtr, kl = kp * lambda / t1;
        const f = u <= w ? u * u / 2 : w * (u - w / 2);
        i = kk * f; gm = dk * f + kk * du * (u <= w ? u : w); gds = kl * f + (u <= w ? 0 : kk * mtr * (u - w));
      } else if (vov > 0) {
        if (vov <= vd) { i = k * vov * vov / 2; gm = k * vov; gds = kp * lambda * vov * vov / 2; }
        else { const f = vd * (vov - vd / 2); i = k * f; gm = k * vd; gds = k * (vov - vd) + kp * lambda * f; }
      }
      const D = rev ? ss : dd, S = rev ? dd : ss;
      this.gm(D, S, g, S, gm); this.g(D, S, gds);
      this.cur(D, S, s * (i - gm * (vov + vto) - gds * vd));
    }

    /* ---------- ニュートン法 ---------- */
    newton(x, maxIter, log) {
      const n = this.n;
      for (let it = 0; it < maxIter; it++) {
        this.load(x);
        this.initJ = false;
        this.stats.iterations++;
        if (log) log.push({ A: this.A.slice(), b: this.b.slice() });
        const y = this.b, bad = solve(this.A, y, n);
        if (bad >= 0) { this.singular = this.labels[bad]; return false; }
        let ok = !this.limited, worst = 0;
        for (let i = 0; i < n; i++) {
          const d = Math.abs(y[i] - x[i]);
          if (!isFinite(y[i])) return false;
          const tol = RELTOL * Math.max(Math.abs(y[i]), Math.abs(x[i])) + (i < this.nNodes ? VNTOL : ABSTOL);
          if (d > tol) ok = false;
          if (d > worst) worst = d;
        }
        x.set(y);
        if (log) Object.assign(log[log.length - 1], { x: x.slice(), delta: worst });
        if (!this.nonlinear && this.mode !== "tran") { this.load(x); return true; }   // 線形なら1回で解ける（電荷だけ更新）
        if (ok && it > 0) return true;
      }
      return false;
    }

    reset() { this.srcScale = 1; this.gshunt = 0; this.initJ = this.nonlinear; this.singular = null; }

    // 直流の動作点。むずかしい回路では、やさしい条件から少しずつ本来の条件へ近づける
    solveOp(mode, x0, log) {
      this.mode = mode; this.reset();
      let x = x0 ? x0.slice() : new Float64Array(this.n);
      if (x0) this.initJ = false;
      if (this.newton(x, 150, log)) return x;
      if (this.singular && !this.nonlinear) this.failSingular();
      this.stats.method = "gmin";                                  // gmin ステッピング
      x = new Float64Array(this.n); this.reset();
      let ok = true;
      for (let e = -2; e >= -13 && ok; e--) { this.gshunt = Math.pow(10, e); ok = this.newton(x, 150); }
      if (ok) { this.gshunt = 0; if (this.newton(x, 150)) return x; }
      this.stats.method = "source";                                // 電源ステッピング
      x = new Float64Array(this.n); this.reset(); this.initJ = false;
      let s = 0, step = 0.05, good = x.slice();
      while (s < 1) {
        const t = Math.min(1, s + step);
        this.srcScale = t;
        if (this.newton(x, 80)) { s = t; good = x.slice(); step *= 1.6; }
        else { x = good.slice(); step /= 4; if (step < 1e-6) { if (this.singular) this.failSingular(); throw new SimError("動作点が見つかりませんでした。部品の値やつなぎ方を見直してみてください。"); } }
      }
      return x;
    }
    failSingular() {
      const s = this.singular;
      throw new SimError(s.kind === "i"
        ? "電圧源どうし（またはコイル）が輪になっていて、電流が1つに決まりません。間に小さな抵抗を入れてみてください。"
        : "電圧が決まらない節点があります。配線が切れていないか見てみてください。");
    }

    op(wantLog) {
      const log = wantLog ? [] : null;
      const x = this.solveOp("op", null, log);
      const res = { type: "op", x: Float64Array.of(0), ...this.pack([x]), stats: this.stats };
      if (log) {
        const last = log[log.length - 1];
        res.inside = { labels: this.labels, A: last.A, b: last.b, sol: x, iters: log.map(l => ({ x: l.x, delta: l.delta })), nonlinear: this.nonlinear, method: this.stats.method || "direct" };
      }
      return res;
    }

    dc({ src, start, stop, step }) {
      const d = this.devs.find(d => d.id === src);
      if (!d) throw new SimError("掃引する電源を選んでください。");
      const N = Math.max(1, Math.round(Math.abs((stop - start) / step))), xs = new Float64Array(N + 1), out = [];
      let x = null;
      for (let i = 0; i <= N; i++) {
        d.override = xs[i] = start + (stop - start) * i / N;
        if (x) { this.mode = "op"; this.reset(); this.initJ = false; const y = x.slice(); x = this.newton(y, 100) ? y : this.solveOp("op"); }
        else x = this.solveOp("op");
        out.push(x.slice());
      }
      return { type: "dc", x: xs, ...this.pack(out), stats: this.stats };
    }

    ac({ f1, f2, ppd }) {
      const x = this.solveOp("op"), n = this.n;
      this.mode = "ac"; this.reset(); this.initJ = false; this.reactive = []; this.reactiveL = [];
      this.load(x);
      const G = this.A.slice(), C = new Float64Array(n * n);
      for (const [a, b, c] of this.reactive) {
        if (a >= 0) { C[a * n + a] += c; if (b >= 0) C[a * n + b] -= c; }
        if (b >= 0) { C[b * n + b] += c; if (a >= 0) C[b * n + a] -= c; }
      }
      for (const [r, c, l] of this.reactiveL) C[r * n + c] += l;
      const rhs = new Float64Array(n);
      for (const d of this.devs) {
        if (d.t === "V") rhs[d.br[0]] += d.src.ac || 0;
        if (d.t === "I") { const a = d.src.ac || 0; if (d.n[0] >= 0) rhs[d.n[0]] -= a; if (d.n[1] >= 0) rhs[d.n[1]] += a; }
      }
      const N = Math.max(1, Math.round(Math.log10(f2 / f1) * ppd)), fs = new Float64Array(N + 1), re = [], im = [];
      for (let i = 0; i <= N; i++) {
        const f = fs[i] = f1 * Math.pow(f2 / f1, i / N), w = 2 * Math.PI * f;
        const R = G.slice(), I = C.map(c => c * w), br = rhs.slice(), bi = new Float64Array(n);
        if (solveComplex(R, I, br, bi, n) >= 0) throw new SimError("AC解析の方程式が解けませんでした。");
        re.push(br); im.push(bi);
      }
      const a = this.pack(re), b = this.pack(im), join = (p, q) => Object.fromEntries(Object.keys(p).map(k => [k, { re: p[k], im: q[k] }]));
      return { type: "ac", x: fs, v: join(a.v, b.v), i: join(a.i, b.i), stats: this.stats };
    }

    breakpoints(tstop) {
      const s = new Set([tstop]);
      for (const d of this.devs) {
        if (d.t === "SW") [d.ton, d.toff].forEach(t => t > 0 && t < tstop && s.add(t));
        if (d.t !== "V" && d.t !== "I") continue;
        const p = d.src;
        if (p.kind === "sin" && p.td > 0 && p.td < tstop) s.add(p.td);
        if (p.kind === "pulse") for (let k = 0; k < 40000; k++) {
          const t0 = p.td + k * p.per;
          if (t0 >= tstop) break;
          [t0, t0 + p.tr, t0 + p.tr + p.pw, t0 + p.tr + p.pw + p.tf].forEach(t => t > 0 && t < tstop && s.add(t));
          if (!(p.per > 0)) break;
        }
      }
      const a = [...s].sort((x, y) => x - y), eps = tstop * 1e-12;
      return a.filter((t, i) => i === a.length - 1 || a[i + 1] - t > eps);
    }

    tran({ tstop, tmax, uic }) {
      const bps = this.breakpoints(tstop), hmin = tstop * 1e-14, { q, iq } = this;
      let x = new Float64Array(this.n);
      this.t = 0;
      if (uic) { q[0].fill(0); } else { x = this.solveOp("op0"); }
      this.mode = "tran"; this.reset(); this.initJ = false;
      for (let k = 1; k < 4; k++) q[k].set(q[0]);
      iq[1].fill(0);
      const ts = [0], out = [x.slice()];
      let t = 0, bi = 0, hist = 0, h = Math.min(tmax, bps[0]) / 100, h1 = h, h2 = h, xPrev = null;
      while (bi < bps.length) {
        const left = bps[bi] - t;
        let hit = false;
        if (h >= left * 0.9999) { h = left; hit = true; } else if (h > left / 2) h = left / 2;
        this.h = h; this.t = hit ? bps[bi] : t + h; this.trap = hist >= 1;
        const y = x.slice();
        if (xPrev && hist >= 1) for (let i = 0; i < y.length; i++) y[i] += (x[i] - xPrev[i]) * h / h1;   // 次の値を予想してから解く
        let ok = this.newton(y, 40), next = 2 * h;
        if (ok && hist >= 2) {                                    // 誤差を見積もって、時間の刻みを決める
          const est = this.stepLimit(h, h1, h2, hist >= 3);
          if (est < 0.9 * h && h > tmax * 1e-5) { ok = false; next = Math.max(est, h / 8, tmax * 1e-5); } else next = Math.min(next, Math.max(est, tmax * 1e-5));
        } else if (!ok) next = h / 8;
        if (!ok) {
          this.stats.rejected++;
          h = next;
          if (h < hmin) throw new SimError(`${(t * 1e3).toPrecision(4)} ms のところで計算が進めなくなりました。急な変化をゆるめるか、小さなCやRを足すと落ち着くことがあります。`);
          continue;
        }
        t = this.t; xPrev = x; x = y; ts.push(t); out.push(x.slice());
        q[3].set(q[2]); q[2].set(q[1]); q[1].set(q[0]); iq[1].set(iq[0]);
        h2 = h1; h1 = h; hist++;
        h = Math.min(next, tmax);
        if (hit) {
          bi++; hist = 0; xPrev = null;
          if (bi < bps.length) h = Math.min(tmax / 100, (bps[bi] - t) / 20, h);
        }
        if (ts.length > 400000) throw new SimError("計算する点が多すぎます。解析する時間を短くしてみてください。");
      }
      this.stats.points = ts.length;
      return { type: "tran", x: Float64Array.from(ts), ...this.pack(out), stats: this.stats };
    }

    stepLimit(h, h1, h2, third) {
      const [q0, q1, q2, q3] = this.q, [i0, i1] = this.iq;
      let best = Infinity;
      for (let k = 0; k < this.nq; k++) {
        const tol = Math.max(ABSTOL + RELTOL * 10 * Math.max(Math.abs(i0[k]), Math.abs(i1[k])), RELTOL * 10 * Math.max(Math.abs(q0[k]), Math.abs(q1[k]), CHGTOL) / h);
        const d01 = (q0[k] - q1[k]) / h, d12 = (q1[k] - q2[k]) / h1, dd1 = (d01 - d12) / (h + h1);
        if (!third) continue;
        const d23 = (q2[k] - q3[k]) / h2, dd2 = (d12 - d23) / (h1 + h2), dd3 = (dd1 - dd2) / (h + h1 + h2);
        const e = Math.sqrt(TRTOL * tol / Math.max(ABSTOL, Math.abs(dd3) / 2));
        if (e < best) best = e;
      }
      return best;
    }

    // 解のならびを、節点ごと・部品ごとの波形に並べかえる
    pack(rows) {
      const col = i => Float64Array.from(rows, r => r[i]);
      const v = {}, i = {};
      for (const [name, k] of this.nodeIndex) if (k >= 0 && !name.includes("#")) v[name] = col(k);
      for (const [id, k] of this.branch) i[id] = col(k);
      return { v, i };
    }
  }

  function run(prims, an, wantInside) {
    const s = new MiniSpice(prims);
    if (an.type === "op") return s.op(wantInside);
    return s[an.type](an);
  }

  const api = { MiniSpice, run, SimError, sourceValue, VT };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else if (typeof document === "undefined") {
    root.postMessage({ ready: true });
    root.onmessage = ev => {
      const { id, prims, an, inside } = ev.data;
      try { root.postMessage({ id, result: run(prims, an, inside) }); }
      catch (e) { root.postMessage({ id, error: e.message, known: e instanceof SimError }); }
    };
  } else (root.WorkerSrc ||= {})["js/engine.js"] = `"use strict";(${engine})(self);`; // ファイルを直接開いたとき用（sim.js の source）
})(typeof self !== "undefined" ? self : globalThis);
