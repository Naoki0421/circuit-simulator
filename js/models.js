/* メーカーが配っている SPICE モデル（.model と .subckt）の読みとり。画面には依存しません。
 *
 *  - PSpice / LTspice / ngspice で書き方が少しずつちがうので、いったん部品ごとに分解してから、
 *    ngspice 用の文（ngText）と、自作エンジン用の要素（mini）を作り直します
 *  - 自作エンジンや ngspice で扱えないものは、理由を日本語で返します（info）
 */
"use strict";
(function (root) {
  class ModelError extends Error {}
  const fail = m => { throw new ModelError(m); };
  const words = s => new Set(s.split(" ")), up = s => String(s).toUpperCase(), safe = s => String(s).replace(/[^A-Za-z0-9_]/g, "_");

  /* ---------- 数値と式 ---------- */
  // SPICE の数値。アプリの入力欄とちがい、M は大文字でもミリ、メガは MEG と書く
  const SUF = { T: 1e12, G: 1e9, MEG: 1e6, K: 1e3, MIL: 25.4e-6, M: 1e-3, U: 1e-6, N: 1e-9, P: 1e-12, F: 1e-15 };
  const NUM = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?/i;
  function num(s) {
    s = String(s).trim().replace(/[µμ]/g, "u"); const m = s.match(NUM); if (!m) return NaN;
    const r = s.slice(m[0].length); if (!/^[A-Za-z]*$/.test(r)) return NaN;
    const k = up(r).match(/^(MEG|MIL|[TGKMUNPF])/); return parseFloat(m[0]) * (k ? SUF[k[1]] : 1);
  }
  const FN = { ABS: Math.abs, SQRT: Math.sqrt, EXP: Math.exp, LOG: Math.log, LN: Math.log, LOG10: Math.log10, SIN: Math.sin, COS: Math.cos, TAN: Math.tan, ATAN: Math.atan, ARCTAN: Math.atan, TANH: Math.tanh, SINH: Math.sinh, COSH: Math.cosh,
    MIN: Math.min, MAX: Math.max, INT: Math.trunc, FLOOR: Math.floor, CEIL: Math.ceil, SGN: Math.sign, POW: Math.pow, PWR: (a, b) => Math.pow(Math.abs(a), b), PWRS: (a, b) => Math.sign(a) * Math.pow(Math.abs(a), b), LIMIT: (x, a, b) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), x)), IF: (c, a, b) => c ? a : b };
  // {R1*2} のような、数だけで決まる式を計算する
  function evaluate(src, vars = new Map(), funcs = new Map()) {
    const s = String(src).trim().replace(/^[{'"]|[}'"]$/g, ""), T = s.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[A-Za-zµ]*|[A-Za-z_]\w*|\*\*|[<>=!]=|&&|\|\||[-+*/^()<>?:,!&|]/g) || []; let i = 0;
    if (T.join("") !== s.replace(/\s+/g, "")) fail(`式「${s.slice(0, 40)}」を読めませんでした`);
    const OPS = [["||", "|"], ["&&", "&"], ["==", "!=", "<", ">", "<=", ">="], ["+", "-"], ["*", "/"]];
    const F = { "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "<": (a, b) => +(a < b), ">": (a, b) => +(a > b), "<=": (a, b) => +(a <= b), ">=": (a, b) => +(a >= b), "==": (a, b) => +(a === b), "!=": (a, b) => +(a !== b), "&": (a, b) => +(a && b), "&&": (a, b) => +(a && b), "|": (a, b) => +(a || b), "||": (a, b) => +(a || b) };
    const tern = () => { const c = bin(0); if (T[i] !== "?") return c; i++; const a = tern(); if (T[i++] !== ":") fail("式の「?」に「:」がありません"); const b = tern(); return c ? a : b; };
    const bin = l => { if (l === OPS.length) return unary(); let a = bin(l + 1); while (OPS[l].includes(T[i])) { const o = T[i++]; a = F[o](a, bin(l + 1)); } return a; };
    const unary = () => T[i] === "-" ? (i++, -unary()) : T[i] === "+" ? (i++, unary()) : T[i] === "!" ? (i++, +!unary()) : pow();
    const pow = () => { const a = atom(); if (T[i] === "^" || T[i] === "**") { i++; return Math.pow(a, unary()); } return a; };
    const atom = () => {
      const t = T[i++]; if (t === "(") { const v = tern(); if (T[i++] !== ")") fail("式のかっこが閉じていません"); return v; }
      if (t && /^[\d.]/.test(t)) return num(t);
      if (T[i] === "(") {
        i++; const a = []; while (T[i] !== ")") { if (i >= T.length) fail("式のかっこが閉じていません"); a.push(tern()); if (T[i] === ",") i++; } i++;
        const u = funcs.get(up(t)); if (u) return evaluate(u.body, new Map([...vars, ...u.args.map((n, k) => [n, a[k]])]), funcs);
        return FN[up(t)] ? FN[up(t)](...a) : fail(`関数 ${t} を計算できません`);
      }
      if (t && vars.has(up(t))) return vars.get(up(t)); if (up(t) === "PI") return Math.PI; if (up(t) === "TEMP") return 27; if (up(t) === "VT") return .025865; fail(`「${t ?? ""}」の値が分かりません`);
    };
    const v = tern(); if (i < T.length) fail(`式「${s.slice(0, 40)}」を読めませんでした`); return v;
  }

  // 式の中の かっこの対応を見て、関数の引数を分ける
  function closing(s, i) { let d = 0; for (let k = i; k < s.length; k++) { if (s[k] === "(") d++; if (s[k] === ")" && !--d) return k; } return -1; }
  function args(s) { const o = []; let d = 0, a = ""; for (const ch of s) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && !d) { o.push(a); a = ""; } else a += ch; } o.push(a); return o.map(x => x.trim()); }
  function mapCall(s, name, f) {
    const re = new RegExp("(^|[^\\w.])" + name + "\\s*\\(", "i"); let out = "";
    for (let m; (m = s.match(re));) { const a = m.index + m[0].length - 1, b = closing(s, a); if (b < 0) fail("式のかっこが閉じていません"); out += s.slice(0, m.index) + m[1] + f(args(mapCall(s.slice(a + 1, b), name, f))); s = s.slice(b + 1); }
    return out + s;
  }
  // ngspice の x^3 は |x|^3 になってしまうので、整数乗はかけ算に開く
  const times = (x, n) => "(" + Array(n).fill(`(${x})`).join("*") + ")";
  function powers(s) {
    for (let from = 0, guard = 0; guard < 200; guard++) {
      const k = s.slice(from).search(/\^|\*\*/); if (k < 0) return s; const p = from + k, w = s[p] === "^" ? 1 : 2, r = s.slice(p + w).match(/^\s*\(?\s*([2-9])(?![\d.\w])\s*\)?/);
      let a = p - 1; while (s[a] === " ") a--; const e = a + 1;
      if (s[a] === ")") { let d = 0; for (; a >= 0; a--) { if (s[a] === ")") d++; if (s[a] === "(" && !--d) break; } a--; } while (a >= 0 && /[\w.]/.test(s[a])) a--;
      const open = r && (r[0].match(/\(/) || []).length, shut = r && (r[0].match(/\)/) || []).length;
      if (!r || a + 1 >= e || open < shut && open !== 0) { from = p + w; continue; }
      const len = shut > open ? r[0].lastIndexOf(")") : r[0].length; s = s.slice(0, a + 1) + times(s.slice(a + 1, e), +r[1]) + s.slice(p + w + len);
    }
    return s;
  }
  const NGFN = words("V I ABS SQRT EXP LOG LN LOG10 SIN COS TAN ATAN TANH SINH COSH ASIN ACOS MIN MAX INT FLOOR CEIL SGN POW PWR LIMIT IF PWL U URAMP DDT TERNARY_FCN");
  function ngExpr(e, funcs) {                                    // PSpice / LTspice の式を ngspice の式へ
    let s = String(e).replace(/[{}]/g, m => m === "{" ? "(" : ")");
    s = mapCall(s, "table", a => a.length < 5 ? fail("table() の点が足りません") : `pwl(${a.join(",")})`); s = mapCall(s, "tbl", a => `pwl(${a.join(",")})`);
    s = mapCall(s, "uplim", a => `min(${a[0]},${a[1]})`); s = mapCall(s, "dnlim", a => `max(${a[0]},${a[1]})`); s = mapCall(s, "(?:stp|step)", a => `u(${a[0]})`); s = mapCall(s, "arctan", a => `atan(${a[0]})`);
    s = mapCall(s, "hypot", a => `sqrt(${times(a[0], 2)}+${times(a[1], 2)})`); s = mapCall(s, "square", a => times(a[0], 2)); s = mapCall(s, "buf", a => `if((${a[0]})>0.5,1,0)`); s = mapCall(s, "inv", a => `if((${a[0]})>0.5,0,1)`);
    s = mapCall(s, "pwrs", a => `(sgn(${a[0]})*pwr(${a[0]},${a[1]}))`); s = mapCall(s, "pow", a => /^[2-9]$/.test(a[1]) ? times(a[0], +a[1]) : `pow (${a.join(",")})`.replace("pow (", "pwr("));
    s = powers(s);
    for (const m of s.matchAll(/([A-Za-z_]\w*)\s*\(/g)) if (!NGFN.has(up(m[1])) && !funcs.has(up(m[1]))) fail(`式の中の ${m[1]}() には対応していません`);
    for (const m of s.matchAll(/(?:^|[^\w])I\s*\(\s*([^)]*)\)/gi)) if (!/^[VEL]/i.test(m[1].trim())) fail(`部品 ${m[1]} の電流を使う式には対応していません`);
    return s;
  }

  /* ---------- 行の分解 ---------- */
  function logical(text) {                                       // コメントを外し、+ で続く行をつなぐ
    const out = [];
    for (let l of String(text).replace(/\r\n?/g, "\n").replace(/[\u00a0\u3000]/g, " ").replace(/[“”]/g, '"').split("\n")) {
      if (/^\s*\*/.test(l)) { out.push({ c: l.trim().replace(/^\*+\s?/, "") }); continue; }
      l = l.replace(/;.*$/, "").replace(/\s\$\s.*$/, "").replace(/\s\/\/.*$/, "").trim(); if (!l) continue;
      if (l[0] === "+") { let k = out.length - 1; while (k >= 0 && out[k].c != null) k--; if (k >= 0) out[k].s += " " + l.slice(1).trim(); continue; }
      out.push({ s: l });
    }
    return out;
  }
  function tokens(s) {                                           // 空白で分ける。{} () '' の中は切らない
    s = s.replace(/'([^']*)'/g, "{$1}").replace(/\s*=\s*/g, "="); const o = []; let a = "", d = 0;
    for (const ch of s) { if ("({".includes(ch)) d++; if (")}".includes(ch)) d--; if (!d && /[\s,]/.test(ch)) { if (a) o.push(a); a = ""; } else a += ch; } if (a) o.push(a); return o;
  }
  const kv = t => { const i = t.indexOf("="); return i > 0 && /^[A-Za-z_][\w.]*$/.test(t.slice(0, i)) ? [up(t.slice(0, i)), t.slice(i + 1)] : null; };

  const TYPES = { D: "D", NPN: "NPN", PNP: "PNP", LPNP: "PNP", NMOS: "NMOS", PMOS: "PMOS", VDMOS: "VDMOS", NJF: "NJF", PJF: "PJF", RES: "R", R: "R", CAP: "C", C: "C", IND: "L", L: "L", SW: "SW", VSWITCH: "VSWITCH", CSW: "CSW" };
  function model(s) {
    const m = s.match(/^\.model\s+(\S+?)\s+(?:ako:\s*(\S+)\s*)?([A-Za-z]\w*)?\s*(.*)$/i); if (!m) return null;
    const raw = up(m[3] || ""), p = {}, flags = []; let r = m[4].trim(); if (m[2] && raw && !TYPES[raw]) return null;
    r = r.replace(/^\(/, "").replace(/\s*=\s*/g, "="); { let o = "", d = 0; for (const ch of r) { if (ch === "(") d++; if (ch === ")" && --d < 0) { d = 0; o += " "; } else o += ch; } r = o; }   // 余分な閉じかっこは、よくある書きまちがいなので読みとばす
    for (const t of tokens(r)) { const q = kv(t); if (q) { if (!(q[0] in p)) p[q[0]] = q[1]; } else flags.push(up(t)); }
    const type = TYPES[raw] || raw, mo = { model: true, name: m[1], type, p, flags, ako: m[2], s };
    if (type === "VDMOS") mo.p_ = flags.includes("PCHAN"); return mo;
  }

  /* ---------- 読みこみ ---------- */
  // 文字列から { models: Map, subs: Map, notes: [] } を作る
  function parse(text) {
    const L = logical(text), top = { models: new Map(), subs: new Map(), params: [], funcs: [], notes: [], loose: 0 }, st = []; let com = [], skip = false;
    if (/\$CDNENCSTART|\bENCRYPT(ED)?\b.*\bFile\b|LTspice Encrypted/i.test(text)) top.notes.push("暗号化された部分があるため、その部品は読めません。暗号化されていない（PSpice形式などの）ファイルがあれば、そちらを試してみてください。");
    for (const l of L) {
      const cur = st.at(-1) || top;
      if (l.c != null) { if (st.length === 1 && !cur.body.length) cur.com.push(l.c); com.push(l.c); if (com.length > 30) com.shift(); continue; }
      const s = l.s, dot = (s.match(/^\.(\w+)/) || [])[1], k = dot && dot.toLowerCase();
      if (skip) { if (k === "endc") skip = false; continue; } if (k === "control") { skip = true; continue; }
      if (k === "subckt" || k === "macro") {
        const t = tokens(s).slice(1), i = t.findIndex(x => kv(x) || /^(params|optional|text):/i.test(x)), head = i < 0 ? t : t.slice(0, i), sub = { name: head[0], pins: head.slice(1), args: [], models: new Map(), subs: new Map(), params: [], funcs: [], body: [], com: st.length ? [] : com.slice(), src: [], s };
        let opt = false; if (i >= 0) for (const x of t.slice(i)) { if (/^(optional|text):/i.test(x)) opt = true; const q = kv(x.replace(/^(params|optional|text):/i, "")); if (/^params:/i.test(x)) opt = false; if (q && !opt) sub.args.push(q); }
        if (!sub.name) { top.notes.push(".subckt に名前がありません。"); sub.name = "?"; } for (const x of st) x.src.push(s); sub.src.push(s); st.push(sub); com = []; continue;
      }
      for (const x of st) x.src.push(s);
      if (k === "ends" || k === "eom") { const sub = st.pop(); if (sub) { const to = st.at(-1) || top; if (!to.subs.has(up(sub.name))) to.subs.set(up(sub.name), sub); } com = []; continue; }
      if (k === "model") { const m = model(s); if (m) { if (!cur.models.has(up(m.name))) cur.models.set(up(m.name), m); } else (cur.notes || top.notes).push(`「${s.slice(0, 50)}」を読めませんでした。`); com = []; continue; }
      if (k === "param") { for (const t of tokens(s).slice(1)) { const q = kv(t); if (q) cur.params.push(q); } continue; }
      if (k === "func") { const m = s.match(/^\.func\s+(\w+)\s*\(([^)]*)\)\s*=?\s*(.*)$/i); if (m) cur.funcs.push({ name: up(m[1]), args: m[2].split(",").map(a => up(a.trim())).filter(Boolean), body: m[3].trim().replace(/^\{|\}$/g, "") }); continue; }
      if (!st.length && (k === "include" || k === "inc" || (k === "lib" && /[."\\/]/.test(s.slice(4))))) { top.notes.push(`別のファイルを読みこむ行があります（${s.replace(/^\.\w+\s*/, "").slice(0, 60)}）。足りない部品があるときは、そのファイルの中身も一緒に貼りつけてください。`); continue; }
      if (k) continue;
      if (st.length) cur.body.push(s);
      else { const m = /^\S+\s+(NPN|PNP|D|NMOS|PMOS|VDMOS|NJF|PJF)\s*\(/i.test(s) && model(".model " + s); if (m) { m.s = ".model " + s; if (!top.models.has(up(m.name))) top.models.set(up(m.name), m); } else if (!/^(\.|TITLE)/i.test(s)) top.loose++; }
    }
    if (st.length) { top.notes.push(`「${st[0].name}」の終わり（.ends）が見つかりませんでした。途中までしかコピーされていないかもしれません。`); }
    const ako = (scope, m, n = 0) => { if (!m.ako || n > 5) return; const b = scope.models.get(up(m.ako)) || top.models.get(up(m.ako)); if (!b) { m.missing = m.ako; return; } ako(scope, b, n + 1); m.p = Object.assign({}, b.p, m.p); m.flags = [...new Set([...b.flags, ...m.flags])]; m.type ||= b.type; m.p_ ||= b.p_; m.ako = null; m.s = `.model ${m.name} ${m.type === "VDMOS" ? "VDMOS" : m.type}(${[...m.flags, ...Object.entries(m.p).map(([k, v]) => k + "=" + v)].join(" ")})`; };
    const walk = s => { for (const m of s.models.values()) ako(s, m); for (const x of s.subs.values()) walk(x); }; walk(top);
    return top;
  }

  /* ---------- 1行の部品を分解する ---------- */
  const look = (chain, map, n) => { for (const s of chain) { const x = s[map].get(up(n)); if (x) return x; } return null; };
  const split = (t, n) => { const a = [], f = t.slice(n); for (const x of f) { const q = kv(x); a.push(q || x); } return { pos: a.filter(x => typeof x === "string"), kv: new Map(a.filter(x => typeof x !== "string")) }; };
  const nodeOf = n => { n = up(n.replace(/^\[|\]$/g, "")); return n === "GND" ? "0" : n; };
  function element(line, chain) {
    const t = tokens(line), name = up(t[0]), L = name[0], N = (a, b) => t.slice(a, b).map(nodeOf), e = { L, name, line };
    const isM = x => x != null && look(chain, "models", x);
    if ("RCL".includes(L)) {
      const r = split(t, 3); e.nodes = N(1, 3); let p = r.pos; if (p.length && isM(p[0])) { e.ref = p[0]; p = p.slice(1); } else if (p.length > 1 && isM(p[1])) { e.ref = p[1]; p = [p[0]]; }
      e.value = p[0] ?? r.kv.get(L) ?? r.kv.get("VALUE") ?? (e.ref ? "1" : null); e.kv = r.kv; if (r.kv.has("Q") && L === "C") fail(`${name}: 電荷の式で書かれたコンデンサには対応していません`); if (e.value == null) fail(`${name} の値が読めませんでした`); return e;
    }
    if (L === "V" || L === "I") { e.nodes = N(1, 3); e.rest = t.slice(3); const d = e.rest.map(x => x.replace(/^DC=/i, "")).filter(x => !/^DC$/i.test(x)); const a = d.findIndex(x => /^AC\b/i.test(x)), q = a >= 0 ? d.slice(0, a) : d; e.dc = q.length ? q.length === 1 && !/^[A-Za-z]\w*\(/.test(q[0]) ? q[0] : null : "0"; return e; }
    if (L === "D") { const r = split(t, 3); e.nodes = N(1, 3); e.ref = r.pos[0]; e.area = r.pos[1] ?? r.kv.get("AREA"); e.kv = r.kv; return e; }
    if (L === "Q" || L === "J" || L === "M") {
      let n = L === "M" ? 4 : 3; const first = t.slice(1).findIndex((x, i) => i >= 3 && i <= 5 && isM(x)); if (first >= 0) n = first; else if (L === "Q" && t.length > 5 && isNaN(num(t[5])) && !kv(t[5])) n = 4;
      const r = split(t, n + 1); e.nodes = N(1, n + 1); e.ref = r.pos[0]; e.area = r.pos[1] ?? r.kv.get("AREA"); e.kv = r.kv; return e;
    }
    if (L === "S" || L === "W") { const c = L === "S" ? 4 : 2; e.nodes = N(1, c + 1); if (L === "W") { e.vsrc = up(t[3]); e.ref = t[4]; } else e.ref = t[5]; return e; }
    if (L === "K") { const r = t.slice(1); e.nodes = []; e.coils = r.filter(x => /^L/i.test(x)).map(up); e.value = r.filter(x => !/^L/i.test(x))[0]; return e; }
    if (L === "X") { const i = t.findIndex((x, k) => k && (kv(x) || /^params:/i.test(x))), h = i < 0 ? t : t.slice(0, i); e.nodes = h.slice(1, -1).map(nodeOf); e.ref = h.at(-1); e.kv = new Map((i < 0 ? [] : t.slice(i)).map(x => kv(x.replace(/^params:/i, ""))).filter(Boolean)); return e; }
    if (L === "B") {
      const m = line.match(/^\S+\s+(\S+)\s+(\S+)\s+([VI])\s*=\s*(.*)$/i); if (!m) fail(`${name} の書き方には対応していません`);
      e.nodes = [m[1], m[2]].map(nodeOf); e.out = up(m[3]); let x = m[4]; e.kv = new Map(); x = x.replace(/\s+(tripdv|tripdt|rpar|cpar|rser|noopiter|noiseless|ic)\b(?:\s*=\s*(\{[^}]*\}|\S+))?/gi, (_, k, v) => { if (v) e.kv.set(up(k), v); return ""; }); if (/\b(laplace|window|nfft|mtol)\b/i.test(x)) fail("ラプラス変換を使う部品には対応していません"); e.expr = x.replace(/^\{(.*)\}$/, "$1"); return e;
    }
    if ("EGFH".includes(L)) {
      e.nodes = N(1, 3); e.out = "EH".includes(L) ? "V" : "I"; const u = line.replace(/\s*=\s*/g, "=").match(/^\S+\s+\S+\s+\S+\s+(.*)$/); let r = u ? u[1].trim() : ""; if (/^\(/.test(t[1]) ) fail(`${name} の書き方には対応していません`);
      if (/\b(laplace|freq|chebyshev)\b\s*[={]/i.test(r)) fail("ラプラス変換や周波数の表を使う部品には対応していません");
      let m = r.match(/^(?:VALUE|VOL|CUR|V|I)\s*=?\s*\{(.*)\}\s*$/i); if (m) { e.expr = m[1]; return e; }
      m = r.match(/^TABLE\s*\{(.*?)\}\s*=?\s*(.*)$/i); if (m) { const n = m[2].replace(/[(),]/g, " ").trim().split(/\s+/); if (n.length < 2 || n.length % 2) fail(`${name} の表が読めませんでした`); e.expr = n.length === 2 ? n[1] : `table(${m[1]},${n.join(",")})`; return e; }
      m = r.match(/^POLY\s*\(\s*(\d+)\s*\)\s*(.*)$/i); const volt = L === "E" || L === "G"; let dim = 1; if (m) { dim = +m[1]; r = m[2]; }
      const q = r.replace(/\{[^}]*\}/g, x => x.replace(/\s+/g, "").replace(/\(/g, "\u0001").replace(/\)/g, "\u0002").replace(/,/g, "\u0003")).replace(/[(),]/g, " ").replace(/'/g, "").trim().split(/\s+/).map(x => x.replace(/\u0001/g, "(").replace(/\u0002/g, ")").replace(/\u0003/g, ",")).filter(Boolean);
      e.ctl = Array.from({ length: dim }, (_, i) => volt ? { v: [nodeOf(q[2 * i] || "?"), nodeOf(q[2 * i + 1] || "?")] } : { i: up(q[i] || "?") }); e.k = q.slice(dim * (volt ? 2 : 1)); if (!e.k.length) fail(`${name} の書き方には対応していません`);
      if (!m || (dim === 1 && e.k.length === 1)) e.k = ["0", e.k[0]]; return e;
    }
    if (L === "T") { e.nodes = N(1, 5); e.rest = t.slice(5); return e; }
    fail(L === "A" ? "LTspice 専用の部品（A素子）が使われています" : L === "U" ? "PSpice のデジタル部品（U素子）が使われています" : `${name}（${L} で始まる部品）には対応していません`);
  }
  // LTspice の書き方で C や L に付いている直列・並列の抵抗を、別の部品として取り出す
  function unpack(e) {
    if (!"CLB".includes(e.L) || !e.kv) return [e]; const o = [e], add = (L, s, n, v) => o.push({ L, name: L + "_" + e.name + s, nodes: n, value: v, kv: new Map() });
    const g = k => { const v = e.kv.get(k); return v != null && num(v) !== 0 ? v : null; }, [a, b] = e.nodes, rs = g("RSER") ?? (e.L === "C" ? g("ESR") : null); let i = a;
    if (rs != null && e.L !== "B") { i = a + "_" + e.name; e = o[0] = Object.assign({}, e, { nodes: [i, b] }); add("R", "S", [a, i], rs); if (e.L === "C" && g("LSER") != null) fail(`${e.name} の書き方（Lser）には対応していません`); }
    if (g("RPAR") != null) add("R", "P", [a, b], g("RPAR")); if (e.L !== "C" && g("CPAR") != null) add("C", "P", [a, b], g("CPAR")); if (e.L === "C" && g("RLSHUNT") != null) fail(`${e.name} の書き方には対応していません`); return o;
  }
  // POLY の係数のならび: 定数、x1, x2, …, x1x1, x1x2, …
  function terms(dim, count) {
    const o = [[]]; let last = [[]];
    while (o.length < count) { const next = []; for (const t of last) for (let i = t.length ? t[t.length - 1] : 0; i < dim; i++) next.push([...t, i]); o.push(...next); last = next; } return o.slice(0, count);
  }

  /* ---------- ngspice 用の文を作る ---------- */
  // 知らないパラメーターが1つでもあると、同梱の ngspice は止まってしまう。使えるものだけを残す
  const NGP = {
    D: words("LEVEL IS JS JSW ISW TNOM RS TRS TRS1 TRS2 N NS TT TTT1 TTT2 CJO CJ0 CJ VJ PB M MJ TM1 TM2 CJP CJSW PHP VJSW MJSW IKF IK IKR NBV NZ AREA PJ EG XTI TCV BV VB VRB VAR IBV IB FC FCS KF AF ISR NR TBV1 TLEV TLEVC JTUN JTUNSW NTUN XTITUN KEG"),
    Q: words("IS BF NF VAF VA IKF IK ISE NE BR NR VAR VB IKR ISC NC RB IRB RBM RE RC CJE VJE PE MJE ME TF XTF VTF ITF PTF CJC VJC PC MJC MC XCJC TR CJS CCS CSUB VJS PS MJS MS XTB EG XTI KF AF FC TNOM C2 C4 ISS NS NK NKF RCO GAMMA VO QCO TRE1 TRE2 TRB1 TRB2 TRC1 TRC2 TRM1 TRM2 QUASIMOD CN D VG"),
    MOS: words("LEVEL VTO VT0 KP GAMMA PHI LAMBDA RD RS CBD CBS IS PB CGSO CGDO CGBO RSH CJ MJ CJSW MJSW JS TOX LD U0 UO FC NSUB TPG NSS TNOM KF AF W L"), MOS2: words("VMAX DELTA XJ NFS UCRIT UEXP NEFF"), MOS3: words("VMAX ETA THETA KAPPA DELTA XJ NFS WD"),
    VDMOS: words("VTO KP PHI LAMBDA THETA MTRIODE SUBSHIFT KSUBTHRES RD RS RG RB RQ RDS VQ TNOM KF AF BV IBV NBV N IS EG XTI CJO M VJ FC TT CGDMIN CGDMAX A CGS TCVTH VTOTC MU TEXP0 TEXP1 TRD1 TRD2 TRG1 TRG2 TRS1 TRS2 TRB1 TRB2"),
    JFET: words("VTO VT0 BETA LAMBDA RD RS CGS CGD PB IS FC B TNOM KF AF BETATCE VTOTC BEX TCV XTI EG N M"), R: words("R TC1 TC2 RSH DEFW L W NARROW SHORT TNOM TCE"), C: words("C CAP CJ CJSW DEFW NARROW SHORT TC1 TC2 TNOM"), L: words("L IND TC1 TC2 TNOM"), SW: words("VT VH IT IH RON ROFF"),
  };
  // 計算の答えに関わらない、カタログの情報
  const INFO = words("MFG VCEO ICRATING VPK IPK IAVE IRMS TYPE VDS QG RON VIDEOTAPE LOT DEV T_MEASURED T_ABS T_REL_GLOBAL T_REL_LOCAL VBR_MIN PD_MAX VDS_MAX ID_MAX VGS_MAX");
  const group = t => t === "D" ? "D" : /^[NP]NP?$|^NPN$|^PNP$/.test(t) ? "Q" : /^[NP]MOS$/.test(t) ? "MOS" : /^[NP]JF$/.test(t) ? "JFET" : t;
  function checkModel(m) {
    if (m.missing) fail(`${m.name} のもとになる ${m.missing} の定義が見つかりません`);
    const lv = num(m.p.LEVEL ?? 1); if (m.type === "D" && !("IS" in m.p) && ["RON", "ROFF", "VFWD"].some(k => k in m.p)) fail(`${m.name} は LTspice 専用の簡易ダイオードなので、計算できません`);
    if (group(m.type) === "Q" && lv > 1) fail(`${m.name} の方式（LEVEL=${m.p.LEVEL}）には対応していません`); if (!/^(D|NPN|PNP|[NP]MOS|VDMOS|[NP]JF|R|C|L|SW|VSWITCH|CSW)$/.test(m.type)) fail(`${m.name} の種類（${m.type || "不明"}）には対応していません`); return lv;
  }
  const fval = v => /^[{(]/.test(v) || /[A-Za-z_]\w*\s*[-+*/]|\(/.test(v) ? `{${v.replace(/^\{|\}$/g, "").replace(/[{}]/g, "")}}` : v.replace(/[µμ]/g, "u");
  const turned = m => m.type === "VSWITCH" && num(String(m.p.VON ?? 1).replace(/[{}]/g, "")) < num(String(m.p.VOFF ?? 0).replace(/[{}]/g, ""));   // 電圧が下がるとオンになるスイッチ
  function ngModel(m, name) {
    const lv = checkModel(m), g = group(m.type), p = Object.assign({}, m.p); let type = m.type; const br = v => v.replace(/^\{|\}$/g, "");
    if (g === "VSWITCH") { type = "SW"; const on = br(p.VON ?? "1"), off = br(p.VOFF ?? "0"); p.VT = `{((${on})+(${off}))/2}`; p.VH = `{abs((${on})-(${off}))/2}`; p.RON ??= "1"; p.ROFF ??= "1MEG"; if (turned(m)) p.VT = `{-((${on})+(${off}))/2}`; }
    if (type === "SW" && p.VH && /^-/.test(p.VH)) p.VH = p.VH.slice(1);
    const known = g === "MOS" ? k => lv > 3 || (NGP.MOS.has(k) && !(lv === 3 && k === "LAMBDA")) || (lv > 1 && NGP["MOS" + lv].has(k)) : k => NGP[g === "VSWITCH" || g === "CSW" ? "SW" : g].has(k);
    if (g === "VDMOS" && !p.VTO && p.VT0) p.VTO = p.VT0; if (g === "MOS" && !p.CJ && p.CJ0) p.CJ = p.CJ0;
    const kv = Object.entries(p).filter(([k, v]) => known(k) && (/^[{(]/.test(v) || isFinite(num(v)) || /^[A-Za-z_]/.test(v))).map(([k, v]) => `${k}=${fval(v)}`);
    return `.model ${name} ${type}(${[...(m.p_ ? ["pchan"] : []), ...kv].join(" ")})`;
  }
  function ngSub(sub, name, chain, nameOf) {
    const own = [sub, ...chain], fn = new Set(own.flatMap(s => s.funcs.map(f => f.name))), v = x => fval(String(x)), out = [`.subckt ${name} ${sub.pins.map(p => nodeOf(p)).join(" ")}${sub.args.map(([k, x]) => ` ${k}=${v(x)}`).join("")}`];
    const local = new Map([...sub.models.keys(), ...sub.subs.keys()].map(k => [k, "z" + safe(k)])), ref = n => local.get(up(n)) || nameOf(n);
    for (const [k, x] of sub.params) out.push(`.param ${k}=${v(x)}`); for (const f of sub.funcs) out.push(`.func ${f.name}(${f.args.join(",")}) {${ngExpr(f.body, fn)}}`);
    for (const [k, m] of sub.models) out.push(ngModel(m, local.get(k))); for (const [k, s] of sub.subs) out.push(...ngSub(s, local.get(k), own, ref));
    const poly = e => terms(e.ctl.length, e.k.length).map((t, i) => num(e.k[i]) === 0 ? "" : `(${e.k[i].replace(/[{}]/g, "")})${t.map(j => { const c = e.ctl[j]; return "*" + (c.v ? `V(${c.v})` : `I(${c.i})`); }).join("")}`).filter(Boolean).join("+") || "0";
    for (const line of sub.body) for (const e of unpack(element(line, own))) {
      const n = e.nodes.join(" "), need = x => { if (!look(own, "models", x || "")) fail(`${e.name} が使うモデル ${x || ""} の定義が見つかりません`); return ref(x); }, opt = (...ks) => ks.filter(k => e.kv && e.kv.has(k)).map(k => ` ${k}=${v(e.kv.get(k))}`).join("");
      switch (e.L) {
        case "R": out.push(`${e.name} ${n} ${e.ref ? need(e.ref) + " " : ""}${/\bV\s*\(/i.test(e.value) ? `R={${ngExpr(e.value, fn)}}` : v(e.value)}${opt("TC1", "TC2")}${e.kv.has("TC") ? (([a, b]) => ` TC1=${a}${b ? ` TC2=${b}` : ""}`)(e.kv.get("TC").split(",")) : ""}`); break;
        case "C": case "L": out.push(`${e.name} ${n} ${e.ref ? need(e.ref) + " " : ""}${v(e.value)}${opt("IC")}`); break;
        case "V": case "I": out.push(`${e.name} ${n} ${e.dc != null ? "DC " + v(e.dc) : e.rest.join(" ")}`); break;
        case "D": case "Q": case "J": out.push(`${e.name} ${n} ${need(e.ref)}${e.area != null ? " " + v(e.area) : ""}`); break;
        case "M": { const vd = look(own, "models", e.ref || ""); if (vd && vd.type === "VDMOS") e.nodes = e.nodes.slice(0, 3); out.push(`${e.name} ${e.nodes.join(" ")} ${need(e.ref)}${opt("L", "W", "AD", "AS", "PD", "PS", "NRD", "NRS", "M")}`); break; }
        case "S": { const r = need(e.ref), [a, b, c, d] = e.nodes; out.push(`${e.name} ${a} ${b} ${turned(look(own, "models", e.ref)) ? `${d} ${c}` : `${c} ${d}`} ${r}`); }; break; case "W": out.push(`${e.name} ${n} ${e.vsrc} ${need(e.ref)}`); break;
        case "K": out.push(`${e.name} ${e.coils.join(" ")} ${v(e.value)}`); break; case "T": out.push(`${e.name} ${n} ${e.rest.join(" ")}`); break;
        case "X": { const s = look(own, "subs", e.ref); if (!s) fail(`中で使われている ${e.ref} の定義が見つかりません`); if (s.pins.length !== e.nodes.length) fail(`${e.name} の端子の数が ${e.ref} と合いません`); out.push(`${e.name} ${n} ${ref(e.ref)}${[...e.kv].map(([k, x]) => ` ${k}=${v(x)}`).join("")}`); break; }
        case "B": out.push(`${e.name} ${n} ${e.out}={${ngExpr(e.expr, fn)}}`); break;
        default: out.push(`${"EG".includes(e.L) ? "" : e.out === "V" ? "E_" : "G_"}${e.name} ${n} VALUE={${e.expr != null ? ngExpr(e.expr, fn) : poly(e)}}`);
      }
    }
    out.push(".ends"); return out;
  }
  // 部品1つぶんの定義を、名前の頭に pre を付けて書き出す（ほかの部品と名前がぶつからないように）
  function ngText(entry, pre) {
    const t = read(entry), nameOf = n => pre + safe(up(n)), out = [], glob = [...t.params], keep = needs(t, entry.name);
    if (/\bVT\b/i.test(entry.text) && !glob.some(([k]) => k === "VT")) out.push(".param VT=0.025865");
    for (const [k, x] of glob) out.push(`.param ${k}=${fval(x)}`); for (const f of t.funcs) out.push(`.func ${f.name}(${f.args.join(",")}) {${ngExpr(f.body, new Set(t.funcs.map(f => f.name)))}}`);
    for (const k of keep) { const m = t.models.get(k), s = t.subs.get(k); if (m) out.push(ngModel(m, nameOf(k))); else out.push(...ngSub(s, nameOf(k), [t], nameOf)); }
    return { name: nameOf(entry.name), lines: out };
  }
  // name を使うのに必要な、ほかの定義の名前
  function needs(t, name) {
    const seen = new Set(), go = n => { n = up(n); if (seen.has(n) || !(t.models.has(n) || t.subs.has(n))) return; seen.add(n); const s = t.subs.get(n); if (s) refs(s, [t]).forEach(go); };
    const refs = (s, chain) => { const o = []; for (const l of s.body) { const k = tokens(l); for (const x of k.slice(1)) if (t.models.has(up(x)) || t.subs.has(up(x))) o.push(x); } for (const x of s.subs.values()) o.push(...refs(x, chain)); return o; };
    go(name); return [...seen];
  }

  /* ---------- 自作エンジン用の要素を作る ---------- */
  // 27℃では答えに影響しないもの。使わなくても、知らせる必要はない
  const QUIET = words("LEVEL TNOM XTI EG XTB KF AF TRS TRS1 TRS2 TBV1 TCV TRB1 TRB2 TRC1 TRC2 TRE1 TRE2 TRM1 TRM2 TIKF TM1 TM2 FC PTF CJS CCS CSUB VJS PS MJS MS TCVTH VTOTC BEX MU TEXP0 TEXP1 TRD1 TRD2 TRG1 TRG2 PHI GAMMA RSH TPG NSS NSUB AREA NK ISS NS");
  const ALIAS = { D: { JS: "IS", CJ0: "CJO", CJ: "CJO", PB: "VJ", MJ: "M", VB: "BV", VRB: "BV", IB: "IBV", IK: "IKF" }, Q: { VA: "VAF", IK: "IKF", VB: "VAR", PE: "VJE", ME: "MJE", PC: "VJC", MC: "MJC" }, MOS: { VT0: "VTO", U0: "UO" }, VDMOS: { VT0: "VTO" } };
  const MINI = { D: "IS RS N CJO VJ M TT BV IBV", Q: "IS BF NF VAF IKF ISE NE BR NR VAR IKR ISC NC RB RC RE CJE VJE MJE CJC VJC MJC TF TR", MOS: "VTO KP LAMBDA RD RS IS CBD CGSO CGDO W L LD UO TOX", VDMOS: "VTO KP LAMBDA THETA MTRIODE SUBSHIFT KSUBTHRES RD RS RG RB RDS CGS CGDMAX CGDMIN A IS N CJO VJ M TT BV IBV" };
  function pick(m, ev, note) {                                   // 使うパラメーターだけを数にする
    checkModel(m); const g = group(m.type), al = ALIAS[g] || {}, use = words(MINI[g] || ""), o = {}, left = [];
    for (const [k0, x] of Object.entries(m.p)) { const k = al[k0] || k0; if (use.has(k)) o[k.toLowerCase()] = ev(x); else if (!QUIET.has(k) && !INFO.has(k) && NGP[g] && (NGP[g].has(k0) || NGP.MOS3.has(k0)) && !(isFinite(num(x)) && num(x) === 0)) left.push(k0); }
    if (left.length) note(`${left.join("・")} は使いません`, "approx"); return o;
  }
  function miniModel(m, id, n, ev, note, { area = 1, W, L, mult = 1 } = {}) {
    const g = group(m.type), a = area * mult, sc = (o, up_, dn) => { for (const k of up_) if (o[k]) o[k] *= a; for (const k of dn) if (o[k]) o[k] /= a; return o; };
    if (g === "D") return [{ t: "D", id, n, m: sc(pick(m, ev, note), ["is", "cjo", "ibv"], ["rs"]) }];
    if (g === "Q") return [{ t: "Q", id, n: n.slice(0, 3), pol: m.type === "NPN" ? 1 : -1, m: sc(Object.assign({ is: 1e-16 }, pick(m, ev, note)), ["is", "ikf", "ikr", "ise", "isc", "cje", "cjc"], ["rb", "rc", "re"]) }];
    if (g === "VDMOS" || g === "MOS") {
      const v = pick(m, ev, note), out = [], [d, gt, s, b = s] = n, nd = `${id}#d`, ng = `${id}#g`, ns = `${id}#s`, ser = (r, x, y, k) => { if (r > 0) { out.push({ t: "R", id: `${id}#r${k}`, n: [x, y], v: r / a }); return y; } return x; };
      if (g === "VDMOS") {
        const pol = m.p_ ? -1 : 1, D = ser(v.rd, d, nd, "d"), S = ser(v.rs, s, ns, "s"), G = ser(v.rg, gt, ng, "g"), hi = v.cgdmax || 0, lo = v.cgdmin || 0, k = (hi - lo) / (1 + Math.PI / 2);
        out.push({ t: "M", id, n: [D, G, S], pol, m: { vto: v.vto ?? 0, kp: (v.kp ?? 1) * a, lambda: v.lambda || 0, power: true, theta: v.theta || 0, sub: v.ksubthres || .1, shift: v.subshift || 0, mtr: v.mtriode || 1, bd: false } });
        if (v.cgs) out.push({ t: "C", id: `${id}#cgs`, n: [G, S], v: v.cgs * a }); if (hi || lo) out.push({ t: "CG", id: `${id}#cgd`, n: [G, D], pol, s: k * a, y: (hi - k) * a, a: v.a || 1 }); if (v.rds) out.push({ t: "R", id: `${id}#rds`, n: [d, s], v: v.rds / a });
        out.push({ t: "D", id: `${id}#bd`, n: pol > 0 ? [s, d] : [d, s], m: { is: (v.is || 1e-14) * a, n: v.n || 1, rs: (v.rb || 0) / a, cjo: (v.cjo || 0) * a, vj: v.vj || .8, m: v.m || .5, tt: v.tt || 0, bv: v.bv || 0, ibv: (v.ibv || 1e-10) * a } }); return out;
      }
      let kp, pol, bd = { is: v.is || 1e-14 }, cgs, cgd;
      {
        const lv = num(m.p.LEVEL ?? 1); if (lv !== 1) fail(`LEVEL=${m.p.LEVEL} のMOSFETが使われています`); if (b !== s) fail("バックゲートがソースにつながっていないMOSFETが使われています"); if (!("vto" in v)) { if (m.p.NSUB) fail("しきい値電圧が直接書かれていないMOSFETが使われています"); v.vto = 0; }
        pol = m.type === "NMOS" ? 1 : -1; const w = W ?? v.w ?? 1e-4, l = (L ?? v.l ?? 1e-4) - 2 * (v.ld || 0); kp = (v.kp ?? (v.uo && v.tox ? v.uo * 1e-4 * 3.4531e-11 / v.tox : 2e-5)) * w / l; cgs = (v.cgso || 0) * w; cgd = (v.cgdo || 0) * w; if (v.cbd) Object.assign(bd, { cjo: v.cbd }); if (m.p.TOX) note("ゲートの容量は、一部を省いています", "approx");
      }
      const D = ser(v.rd, d, nd, "d"), S = ser(v.rs, s, ns, "s"), G = ser(v.rg, gt, ng, "g"); bd.is *= a; bd.cjo *= a;
      out.push({ t: "M", id, n: [D, G, S], pol, m: { vto: v.vto ?? 0, kp: kp * a, lambda: v.lambda || 0, bd } }); if (cgs) out.push({ t: "C", id: `${id}#cgs`, n: [G, S], v: cgs * a }); if (cgd) out.push({ t: "C", id: `${id}#cgd`, n: [G, D], v: cgd * a }); return out;
    }
    fail(`${{ JFET: "接合型FET", SW: "電圧で動くスイッチ", VSWITCH: "電圧で動くスイッチ", CSW: "電流で動くスイッチ" }[g] || m.type} が使われています`);
  }
  function miniSub(sub, chain, id, nodes, args_, note, depth = 0) {
    if (depth > 12) fail("部品の入れ子が深すぎます"); const own = [sub, ...chain], vars = new Map(), funcs = new Map();
    for (const s of [...own].reverse()) for (const f of s.funcs) funcs.set(f.name, f); const ev = x => { const q = num(x); return isFinite(q) ? q : evaluate(x, vars, funcs); };
    const set = ps => { let todo = ps; for (let i = 0; i < 20 && todo.length; i++) { const rest = []; let err; for (const [k, x] of todo) try { vars.set(k, ev(x)); } catch (e) { err = e; rest.push([k, x]); } if (rest.length === todo.length) throw err; todo = rest; } };
    set(chain.at(-1).params); set(sub.args.filter(([k]) => !args_.has(k))); for (const [k, x] of args_) vars.set(k, x); set(sub.params);
    const map = new Map(sub.pins.map((p, i) => [nodeOf(p), nodes[i]])), N = x => x === "0" ? "0" : map.get(x) || `${id}#${x}`, out = [];
    for (const line of sub.body) for (const e of unpack(element(line, own))) {
      const n = e.nodes.map(N), i = `${id}#${e.name}`, m = e.ref && e.L !== "X" ? look(own, "models", e.ref) || fail(`${e.name} が使うモデル ${e.ref} の定義が見つかりません`) : null;
      switch (e.L) {
        case "R": { let r = ev(e.value); if (m) r *= m.p.R != null ? ev(m.p.R) : 1; out.push({ t: "R", id: i, n, v: Math.abs(r) < 1e-3 ? 1e-3 : r }); break; }
        case "C": { const c = ev(e.value) * (m && m.p.C != null ? ev(m.p.C) : 1); if (c) out.push({ t: "C", id: i, n, v: c }); break; }
        case "L": out.push({ t: "L", id: i, n, v: ev(e.value) }); break;
        case "V": case "I": if (e.dc == null) fail("時間で変わる電源が中で使われています"); out.push({ t: e.L, id: i, n, src: { kind: "dc", dc: ev(e.dc) } }); break;
        case "D": case "Q": case "M": out.push(...miniModel(m, i, n, ev, note, { area: e.area != null ? ev(e.area) : 1, W: e.kv.has("W") ? ev(e.kv.get("W")) : undefined, L: e.kv.has("L") ? ev(e.kv.get("L")) : undefined, mult: e.kv.has("M") ? ev(e.kv.get("M")) : 1 })); break;
        case "X": { const s = look(own, "subs", e.ref) || fail(`中で使われている ${e.ref} の定義が見つかりません`); if (s.pins.length !== n.length) fail(`${e.name} の端子の数が ${e.ref} と合いません`); const local = sub.subs.has(up(e.ref)); out.push(...miniSub(s, local ? own : [chain.at(-1)], i, n, new Map([...e.kv].map(([k, x]) => [k, ev(x)])), note, depth + 1)); break; }
        case "E": case "G": case "F": case "H": if (e.expr != null) fail("式で動く電源が使われています"); out.push({ t: "P", id: i, out: e.out, n, ctl: e.ctl.map(c => c.v ? { v: c.v.map(N) } : { i: `${id}#${c.i}` }), terms: terms(e.ctl.length, e.k.length).map((t, j) => [ev(e.k[j]), t]).filter(([k]) => k) }); break;
        case "B": fail("式で動く電源が使われています"); break;
        case "J": fail("接合型FETが使われています"); break; case "S": case "W": fail("電圧や電流で動くスイッチが使われています"); break; case "K": fail("結合したコイルが使われています"); break; default: fail(`${e.name} が使われています`);
      }
    }
    return out;
  }

  /* ---------- アプリから使う入り口 ---------- */
  // entry: { name, kind, text, as, pins }  text は、これだけで完結する定義の文
  const cache = new Map();
  function read(entry) { let t = cache.get(entry.text); if (!t) { t = parse(entry.text); if (cache.size > 300) cache.clear(); cache.set(entry.text, t); } return t; }
  const def = entry => { const t = read(entry), k = up(entry.name); return t.subs.get(k) || t.models.get(k) || fail(`「${entry.name}」の定義が見つかりません`); };
  const isSub = entry => entry.kind === "SUB";
  function mini(entry, id, n, note = () => {}) {
    const t = read(entry), d = def(entry); if (isSub(entry)) return miniSub(d, [t], id, n, new Map(), note);
    const vars = new Map(), fs = new Map(t.funcs.map(f => [f.name, f])), ev = x => { const q = num(x); return isFinite(q) ? q : evaluate(x, vars, fs); }; for (const [k, x] of t.params) vars.set(k, ev(x)); return miniModel(d, id, n, ev, note);
  }
  const infos = new Map();
  // それぞれのエンジンで使えるか: { mini: "ok" | "approx" | "no", why, notes, ng: true | false, ngWhy }
  function info(entry) {
    const key = entry.name + "\u0000" + entry.text; if (infos.has(key)) return infos.get(key); const r = { mini: "ok", why: "", notes: [], ng: true, ngWhy: "" };
    try { ngText(entry, "k_"); } catch (e) { if (!(e instanceof ModelError)) r.ngWhy = "書き方を読みとれませんでした"; else r.ngWhy = e.message; r.ng = false; }
    try { const n = isSub(entry) ? def(entry).pins.map((_, i) => "p" + i) : ["a", "b", "c"]; mini(entry, "t", n, (m, k) => { if (!r.notes.includes(m)) r.notes.push(m); if (k === "approx") r.mini = "approx"; }); } catch (e) { r.mini = "no"; r.why = e instanceof ModelError ? e.message : "書き方を読みとれませんでした"; }
    if (infos.size > 300) infos.clear(); infos.set(key, r); return r;
  }

  /* ---------- 端子の役目を推測する ---------- */
  const ROLES = { D: ["A", "K"], LED: ["A", "K"], ZD: ["A", "K"], NPN: ["C", "B", "E"], PNP: ["C", "B", "E"], NMOS: ["D", "G", "S"], PMOS: ["D", "G", "S"], OA: ["＋入力", "−入力", "出力", "＋電源", "−電源"] };
  const RX = {
    D: [/^(a|an|anode?|p|plus)$|anode/i, /^(k|c|ka|cat|cath|n|minus)$|cathode/i], Q: [/^(c|col|nc)$|collector/i, /^(b|bas|nb)$|base/i, /^(e|em|ne)$|emitter/i], M: [/^(d|dd|drain\w*|nd)$|\bdrain/i, /^(g|gg|gate\w*|ng)$|\bgate/i, /^(s|ss|source\w*|ns)$|\bsource/i],
    OA: [/non-?\s*inv|^(in_?\+|\+_?in|\+|inp|in_?p|vin_?\+|vinp|vin_p|ip|noninv\w*|vp|p)$/i, /^inv|(?<!non-?\s*)\binv|^(in_?-|-_?in|-|inn|in_?n|in_?m|inm|vin_?-|vinn|vin_n|vin_m|im|vn|n)$/i, /out|^(vo|o)$/i, /pos\w*\s*(power|supp|rail|v)|^(vcc\w*|vdd|v\+|\+v|vs\+|\+vs|vsp|v_?pos|vps|avdd|vp|vccp)$|\bvcc\+?|\bv\+/i, /neg\w*\s*(power|supp|rail|v)|^(vee|vss|v-|-v|vs-|-vs|vsn|v_?neg|gnd|vns|avss|vn|vccn)$|\bvee\b|\bvcc-|\bv-/i],
  };
  function describe(sub) {                                       // コメントから、それぞれの端子の説明をさがす
    const n = sub.pins.length, c = sub.com, by = sub.pins.map(() => "");
    for (const l of c) { const m = l.match(/(?:node|pin|terminal)?\s*#?(\S+)\s*(?:->|=>|=|:|\s-\s)\s*(.+)/i); if (m) { const i = sub.pins.findIndex(p => up(p) === up(m[1])); if (i >= 0 && !by[i]) by[i] = m[2].trim(); } } if (by.every(Boolean)) return by;
    const h = c.findLastIndex(l => /(connections?|node assignments?|pin\s*(out|order|assignments?|connections?)|terminals?)\s*:?/i.test(l)); if (h < 0) return by.some(Boolean) ? by : null;
    const rest = c[h].replace(/^.*?(connections?|node assignments?|pin\s*(?:out|order|assignments?|connections?)|terminals?)\s*:?\s*/i, "").trim(), o = []; const w = rest.split(/[\s,|]+/).filter(Boolean); if (w.length === n) return w;
    for (const l of [rest, ...c.slice(h + 1)]) { const x = l.replace(/^[\s|*]+/, "").replace(/[\s|]+$/, ""); if (x) o.push(x); if (o.length === n) return o; } return null;
  }
  function guess(entry) {
    const sub = def(entry), n = sub.pins.length, t = read(entry), des = describe(sub), txt = sub.pins.map((p, i) => [p, des && des[i] || ""]), all = sub.com.join(" ") + " " + entry.name;
    const fit = (rx, strict) => { const o = rx.map(() => -1), used = new Set(); rx.forEach((r, k) => { const i = txt.findIndex(([p, d], i) => !used.has(i) && ((d && r.test(d)) || (!strict && r.test(p)) || (strict && r.test(p)))); if (i >= 0) { o[k] = i; used.add(i); } }); return o.includes(-1) ? null : o; };
    const mods = []; const walk = s => { for (const m of s.models.values()) mods.push(m); for (const x of s.subs.values()) walk(x); }; walk(sub); for (const k of needs(t, entry.name)) { if (t.models.has(k)) mods.push(t.models.get(k)); else if (k !== up(entry.name)) walk(t.subs.get(k)); }
    const has = f => mods.some(f), pch = /p-?\s*ch(annel)?\b|pmos/i.test(all) || (!/n-?\s*ch(annel)?\b|nmos/i.test(all) && has(m => m.type === "PMOS" || m.p_) && !has(m => m.type === "NMOS" || (m.type === "VDMOS" && !m.p_))), pnp = /\bpnp\b/i.test(all) || (has(m => m.type === "PNP") && !has(m => m.type === "NPN"));
    let r; if (n === 5 && (r = fit([RX.OA[0], RX.OA[1], RX.OA[2], RX.OA[3], RX.OA[4]]))) return { as: "OA", pins: r, sure: true };
    if (n === 3 && (r = fit(RX.M))) return { as: pch ? "PMOS" : "NMOS", pins: r, sure: true }; if (n === 3 && (r = fit(RX.Q))) return { as: pnp ? "PNP" : "NPN", pins: r, sure: true }; if (n === 2 && (r = fit(RX.D))) return { as: /zener|ツェナー/i.test(all) ? "ZD" : /\bled\b/i.test(all) ? "LED" : "D", pins: r, sure: true };
    const plain = sub.pins.every(p => /^\d+$/.test(p));
    if (plain && n === 5 && !/regul|compar|timer|555/i.test(all)) return { as: "OA", pins: [0, 1, 4, 2, 3], sure: false };
    if (plain && n === 3 && has(m => /MOS/.test(m.type)) && !/regul/i.test(all)) return { as: pch ? "PMOS" : "NMOS", pins: [0, 1, 2], sure: false };
    if (plain && n === 2 && has(m => m.type === "D")) {            // 中のダイオードの向きから、アノード側をさがす
      const p = sub.pins.map(up); let v = 0; for (const l of sub.body) if (/^D/i.test(l)) { const k = tokens(l).map(up); if (k[1] === p[0] || k[2] === p[1]) v++; if (k[1] === p[1] || k[2] === p[0]) v--; } if (v) return { as: /zener|\bBZ|1N47/i.test(all) ? "ZD" : "D", pins: v > 0 ? [0, 1] : [1, 0], sure: false };
    }
    return { as: "X", pins: sub.pins.map((_, i) => i), sure: true };
  }
  const kindOf = m => m.type === "VDMOS" ? (m.p_ ? "PMOS" : "NMOS") : m.type;
  // 貼りつけた文から、使える部品の一覧を作る
  function importText(text) {
    if (String(text).length > 3e6) return { entries: [], notes: ["ファイルが大きすぎます。使いたい部品のところだけを貼りつけてみてください。"] };
    const t = parse(text), entries = [], notes = t.notes.slice(), used = new Set(), block = k => { const m = t.models.get(k), s = t.subs.get(k); return m ? [m.s] : [...s.com.slice(-16).map(c => "* " + c), ...s.src]; };
    const pre = [...t.params.map(([k, v]) => `.param ${k}=${v}`), ...t.funcs.map(f => `.func ${f.name}(${f.args.join(",")}) {${f.body}}`)];
    const list = [...t.subs.keys(), ...t.models.keys()].map(k => [k, needs(t, k)]); for (const [k, d] of list) for (const x of d) if (x !== k) used.add(x);
    const other = new Set();
    for (const [k, d] of list) {
      const m = t.models.get(k), s = t.subs.get(k); if (s && s.name === "?") continue; if (used.has(k) && m) continue; if (m && !/^(D|NPN|PNP|NMOS|PMOS|VDMOS)$/.test(m.type)) { other.add(m.type || "?"); continue; }
      const e = { name: (m || s).name, kind: m ? kindOf(m) : "SUB", text: [...pre, ...d.flatMap(block)].join("\n") + "\n", helper: used.has(k) };
      if (s) { if (s.pins.length < 2 || s.pins.length > 20) { notes.push(`${s.name} は端子が${s.pins.length}本あるため、置けません（2〜20本に対応しています）。`); continue; } Object.assign(e, guess(e)); } entries.push(e);
    }
    if (other.size) notes.push(`${[...other].join("・")} の種類の .model は、単独では置けないので読みとばしました。`);
    if (!entries.length && !notes.length) notes.push(".model や .subckt で始まる定義が見つかりませんでした。メーカーのファイルの中身を、そのまま全部貼りつけてみてください。");
    return { entries, notes };
  }
  // 保存ファイルから来たものを、もう一度確かめてから使う
  function clean(e) {
    if (!e || typeof e.text !== "string" || e.text.length > 1e6) return null; const name = String(e.name || "").slice(0, 80), t = parse(e.text), k = up(name), m = t.models.get(k), s = t.subs.get(k); if (!m && !s) return null;
    const o = { name, kind: s ? "SUB" : kindOf(m), text: e.text }; if (s) { if (s.pins.length < 2 || s.pins.length > 20) return null; const n = s.pins.length, ok = (e.as === "X" || (ROLES[e.as] && ROLES[e.as].length <= n)) && Array.isArray(e.pins) && e.pins.every(i => Number.isInteger(i) && i >= 0 && i < n) && new Set(e.pins).size === e.pins.length && e.pins.length === (e.as === "X" ? n : ROLES[e.as].length); Object.assign(o, ok ? { as: e.as, pins: e.pins.slice(), sure: e.sure !== false } : guess(o)); } return o;
  }
  // どの部品として図に置けるか
  const typeOf = e => isSub(e) ? (e.as === "X" ? "X" + def(e).pins.length : e.as) : e.kind;
  const fits = (e, type) => isSub(e) ? typeOf(e) === type : e.kind === type || (e.kind === "D" && (type === "LED" || type === "ZD"));
  const pinNames = e => { const s = def(e), d = describe(s); return s.pins.map((p, i) => /^\d+$/.test(p) && d && d[i] ? d[i] : p); };
  // 部品の端子の順(n)を、.subckt の端子の順に並べかえる
  const order = (e, n, nc) => { if (!isSub(e)) return n; const o = def(e).pins.map((_, j) => nc(j)); e.pins.forEach((j, r) => { o[j] = n[r]; }); return o; };
  function vto(e) { if (isSub(e)) return NaN; const p = def(e).p; return num(p.VTO ?? p.VT0 ?? 0); }
  // ファイルの文字コードはまちまちなので、中身から判断する
  function decode(buf) {
    const b = new Uint8Array(buf), D = c => new TextDecoder(c).decode(b); if (b[0] === 0xff && b[1] === 0xfe) return D("utf-16le"); if (b[0] === 0xfe && b[1] === 0xff) return D("utf-16be"); if (b.length > 8 && !b[1] && !b[3] && !b[5]) return D("utf-16le");
    try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return D("shift_jis"); }
  }

  const api = { importText, clean, info, mini, ngText, parse, typeOf, fits, pinNames, order, vto, decode, isSub, ROLES, num, evaluate, ModelError };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Models = api;
})(typeof self !== "undefined" ? self : globalThis);
