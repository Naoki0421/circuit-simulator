/* 計算の受付。自作エンジンと ngspice を別スレッドで動かし、結果を同じ形にそろえます。 */
"use strict";
(function (root) {
  const K = root.Ckt || require("./circuit.js");

  function analysisOf(doc) {
    const a = doc.an, N = (k, label) => { const v = K.parseNum(a[k]); if (!isFinite(v)) throw new K.CircuitError(`${label}「${a[k]}」が読めませんでした。5m や 1k のように書いてみてください。`); return v; };
    if (a.type === "tran") {
      const tstop = N("tstop", "解析する時間"); if (!(tstop > 0)) throw new K.CircuitError("解析する時間は、0より大きくしてください。");
      let tmax = tstop / 1000;
      for (const c of doc.comps) if ((c.type === "V" || c.type === "I") && c.p.kind === "sin") { const f = K.parseNum(c.p.freq); if (f > 0) tmax = Math.min(tmax, 1 / f / 40); }
      if (tstop / tmax > 200000) throw new K.CircuitError("電源の周波数にくらべて、解析する時間が長すぎるようです。もう少し短くしてみてください。");
      return { type: "tran", tstop, tmax, uic: !!a.uic };
    }
    if (a.type === "ac") {
      const f1 = N("f1", "はじめの周波数"), f2 = N("f2", "おわりの周波数");
      if (!(f1 > 0 && f2 > f1)) throw new K.CircuitError("周波数は、0より大きい値から、それより大きい値まで指定してください。");
      if (!doc.comps.some(c => (c.type === "V" || c.type === "I") && K.parseNum(c.p.ac))) throw new K.CircuitError("AC解析の入力がありません。信号源を選んで「AC解析の大きさ」を 1 にしてみてください。");
      return { type: "ac", f1, f2, ppd: 50 };
    }
    if (a.type === "dc") {
      const c = doc.comps.find(c => c.id === a.src) || doc.comps.find(c => c.type === "V" || c.type === "I");
      if (!c) throw new K.CircuitError("動かす電源がありません。電圧源か電流源を置いてください。");
      const start = N("start", "はじめの値"), stop = N("stop", "おわりの値");
      if (start === stop) throw new K.CircuitError("はじめとおわりに、ちがう値を入れてください。");
      return { type: "dc", src: "c" + c.id, start, stop, step: (stop - start) / 200, srcName: c.name, unit: c.type === "V" ? "V" : "A" };
    }
    return { type: "op" };
  }

  // 計算できる状態かどうかを、やさしく確認する
  function check(doc, conn) {
    const real = doc.comps.filter(c => c.type !== "GND" && c.type !== "LABEL");
    if (!real.length) return "部品を置いて、線でつないでみましょう。";
    if (!conn.hasGnd) return "GND（0Vの基準）を1つ置くと、計算を始められます。";
    return null;
  }

  // どちらのエンジンの結果も、「節点の電圧」「端子の電流」で読めるようにする
  class Result {
    constructor(kind, engine, raw, doc, conn) {
      Object.assign(this, { kind, engine, doc, conn, cache: new Map() });
      this.comps = new Map(doc.comps.map(c => [c.id, c]));
      if (engine === "mini") {
        this.x = raw.x; this.stats = raw.stats; this.inside = raw.inside;
        this.vget = n => raw.v[n]; this.iget = n => raw.i[n];
      } else {
        const m = new Map(raw.vars.map(v => [v.name.toLowerCase(), v]));
        const cx = kind === "ac", pick = v => v && (cx ? v : v.re);
        this.x = kind === "op" ? Float64Array.of(0) : raw.vars[0].re;
        this.vget = n => pick(m.get(`v(${n})`));
        this.iget = n => { const s = n.replace(/#/g, "_"); return pick(m.get(`i(v_${s})`) || m.get(`i(l_${s})`)); };
      }
      this.complex = kind === "ac"; this.n = this.x.length;
      this.zero = this.complex ? { re: new Float64Array(this.n), im: new Float64Array(this.n) } : new Float64Array(this.n);
    }
    net(name) { return name === "0" || !name ? this.zero : this.vget(name) || this.zero; }
    pinV(cid, i) { return this.net(this.conn.net.get(`${cid}:${i}`)); }
    pinI(cid, pin) {
      const key = cid + ":" + pin; if (this.cache.has(key)) return this.cache.get(key);
      const c = this.comps.get(cid), n = K.DEFS[c.type].pins.length, vs = Array.from({ length: n }, (_, i) => this.pinV(cid, i)), is = new Map();
      const I = name => { if (!is.has(name)) is.set(name, this.iget(name) || this.zero); return is.get(name); };
      const calc = f => { const out = new Float64Array(this.n); for (let k = 0; k < this.n; k++) { const r = K.pinCurrents(c, name => f(I(name))[k], i => f(vs[i])[k]); out[k] = r ? r[pin] : 0; } return out; };
      const r = this.complex ? { re: calc(a => a.re), im: calc(a => a.im) } : calc(a => a);
      this.cache.set(key, r); return r;
    }
    diff(cid) { const a = this.pinV(cid, 0), b = this.pinV(cid, 1), f = (p, q) => p.map((v, i) => v - q[i]); return this.complex ? { re: f(a.re, b.re), im: f(a.im, b.im) } : f(a, b); }
    power(cid) { const n = K.DEFS[this.comps.get(cid).type].pins.length, out = new Float64Array(this.n); if (this.complex) return out; for (let i = 0; i < n; i++) { const v = this.pinV(cid, i), c = this.pinI(cid, i); for (let k = 0; k < this.n; k++) out[k] += v[k] * c[k]; } return out; }
    probe(p) { return p.kind === "v" ? this.pinV(p.c, p.pin) : p.kind === "i" ? this.pinI(p.c, p.pin) : p.kind === "vd" ? this.diff(p.c) : this.power(p.c); }
  }

  /* ---------- 別スレッド ---------- */
  class Engine {
    constructor(url, onProgress) { this.url = url; this.onProgress = onProgress; this.jobs = new Map(); this.id = 0; }
    async source() {
      if (this.blob) return this.blob;
      // PCのファイルを直接開いたとき (file:) は fetch が使えないので、script として読み、自分自身のソースを受けとる
      if (location.protocol === "file:") {
        await new Promise((ok, ng) => { const s = document.createElement("script"); s.src = this.url; s.onload = ok; s.onerror = () => ng(new Error("読みこみに失敗しました")); document.head.append(s); });
        return this.blob = URL.createObjectURL(new Blob([root.WorkerSrc[this.url]], { type: "text/javascript" }));
      }
      const r = await fetch(this.url); if (!r.ok) throw new Error("読みこみに失敗しました (" + r.status + ")");
      if (!r.body || !this.onProgress) return this.blob = URL.createObjectURL(new Blob([await r.text()], { type: "text/javascript" }));
      const parts = [], rd = r.body.getReader(); let got = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; this.onProgress(got); }
      return this.blob = URL.createObjectURL(new Blob(parts, { type: "text/javascript" }));
    }
    start() {
      return this.ready ||= (async () => {
        const src = await this.source();
        await new Promise((ok, ng) => {
          const w = this.w = new Worker(src);
          w.onerror = e => { ng(new Error(e.message || "エンジンを起動できませんでした")); this.failAll("エンジンが止まってしまいました。もう一度試してみてください。"); };
          w.onmessage = ev => { const d = ev.data; if (d.ready) return ok(); if (d.fatal) return ng(new Error(d.fatal)); const j = this.jobs.get(d.id); if (j) { this.jobs.delete(d.id); j.ok(d); } };
        });
      })().catch(e => { this.ready = null; throw e; });
    }
    async call(msg, limit) {
      await this.start(); const id = ++this.id; let t = 0;
      return new Promise((ok, ng) => {
        this.jobs.set(id, { ok, ng }); this.w.postMessage(Object.assign({ id }, msg));
        if (limit) t = setTimeout(() => { if (this.jobs.has(id)) this.failAll("計算が終わらないので、止めました。読みこんだモデルの書き方が ngspice に合わないか、回路がむずかしすぎるのかもしれません。"); }, limit);
      }).finally(() => clearTimeout(t));
    }
    failAll(m) { for (const j of this.jobs.values()) j.ng(new Error(m)); this.jobs.clear(); if (this.w) this.w.terminate(); this.w = null; this.ready = null; }
  }

  async function runMini(eng, doc, conn, an, inside) {
    const prims = K.expand(K.lower(doc, { conn, sense: !inside }));
    const r = await eng.call({ prims, an, inside });
    if (r.error) throw new K.CircuitError(r.known ? r.error : "計算の途中で問題が起きました：" + r.error);
    return new Result(an.type, "mini", r.result, doc, conn);
  }
  async function runNg(eng, doc, conn, an) {
    const prims = K.lower(doc, { conn }), ext = prims.some(p => p.t === "EXT");
    // 読みこんだモデルの書き方によっては ngspice が返事をしなくなるので、待つ時間を決めておく
    const r = await eng.call({ netlist: K.toSpice(prims, an), compat: ext }, ext ? (an.type === "op" ? 15000 : 90000) : 0);
    if (!r.vars || !r.vars.length) throw new K.CircuitError("ngspice が計算を終えられませんでした：" + ((r.errors || []).map(s => s.trim()).filter(Boolean)[0] || "理由は不明です"));
    return new Result(an.type, "ng", r, doc, conn);
  }
  const api = { analysisOf, check, Result, Engine, runMini, runNg };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Sim = api;
})(typeof self !== "undefined" ? self : globalThis);
