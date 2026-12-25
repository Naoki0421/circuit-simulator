/* 「ほかの型番を使う」の画面。ふだんは部品の設定らんの小さな入口だけを見せ、貼りつけて「追加する」だけで使えるようにします。 */
"use strict";
(function (root) {
  const M = Models, K = Ckt, esc = Draw.esc, STORE = "ckt-models-v1";
  const KIND = { D: "ダイオード", LED: "LED", ZD: "ツェナー", NPN: "NPNトランジスタ", PNP: "PNPトランジスタ", NMOS: "NMOS", PMOS: "PMOS", OA: "オペアンプ", X: "箱（ICなど）" };
  const SAMPLE = `* 書き方の例です（このアプリ用に作った、架空の部品です）
.model MY_NPN NPN(IS=2E-14 BF=250 VAF=80 IKF=0.2 ISE=1E-14 NE=1.6
+ RB=20 RC=0.5 RE=0.1 CJE=12p CJC=4p TF=400p TR=50n)

* 入力電流の少ない、簡単なオペアンプ
* connections: non-inverting input
*              | inverting input
*              | | positive power supply
*              | | | negative power supply
*              | | | | output
.subckt MY_OPAMP 1 2 3 4 5
RIN 1 2 10MEG
G1  0 6 1 2 1m
R1  6 0 100MEG
C1  6 0 159p
D1  6 3 DLIM
D2  4 6 DLIM
E1  7 0 6 0 1
RO  7 5 50
.model DLIM D(IS=1E-14 N=0.1)
.ends
`;
  root.ModelUI = ({ ed, open, head, toast, place, changed }) => {
    let lib = []; try { lib = (JSON.parse(localStorage.getItem(STORE)) || []).map(M.clean).filter(Boolean); } catch {}
    const store = () => { try { localStorage.setItem(STORE, JSON.stringify(lib)); return true; } catch { toast("ブラウザの保存場所がいっぱいで、モデルを覚えておけませんでした。いまの回路では使えます"); return false; } };
    const doc = () => ed().doc, inDoc = () => doc().models ||= [], all = () => [...inDoc(), ...lib.filter(e => !inDoc().some(d => d.name === e.name))], find = n => all().find(e => e.name === n);
    const used = e => doc().comps.filter(c => c.p.model === "@" + e.name);
    const typeName = e => KIND[M.isSub(e) ? e.as : e.kind];

    // 図で使っているモデルの定義を、回路の中にも入れておく（回路ファイルだけで続きができるように）
    function sync(d = doc()) { d.models ||= []; for (const c of d.comps) if (K.isExt(c.p.model) && !d.models.some(e => e.name === c.p.model.slice(1))) { const e = lib.find(e => e.name === c.p.model.slice(1)); if (e) d.models.push(JSON.parse(JSON.stringify(e))); } return d; }
    const packed = d => Object.assign({}, d, { models: (d.models || []).filter(e => d.comps.some(c => c.p.model === "@" + e.name)) });
    // 設定らんの選択肢
    function opts(c, p) { const o = all().filter(e => M.fits(e, c.type)).map(e => ["@" + e.name, e.name]), v = c.p[p.k]; if (K.isExt(v) && !o.some(([k]) => k === v)) o.push([v, K.modelName(v) + "（見つかりません）"]); return [...p.opts, ...o]; }
    const fits = type => all().some(e => M.fits(e, type));
    // エンジンのことは、知りたい人だけが見る「くわしく」に書く
    function status(e) {
      const i = M.info(e); if (!i.ng && i.mini === "no") return ["bad", `この部品は、まだ計算できません（${i.ngWhy}）`];
      if (!i.ng) return ["ok", `自作エンジンだけで計算できます（ngspice では：${i.ngWhy}）`]; if (i.mini === "no") return ["ok", `自動で ngspice に切りかえて計算します（自作エンジンでは：${i.why}）`];
      return ["ok", i.mini === "approx" ? `自作エンジンでは、細かな補正の一部を省きます（${i.notes.join("、")}）` : "自作エンジンでも ngspice でも計算できます"];
    }
    function note(c) { const e = K.modelOf(c, all()), i = e && status(e); return i && i[0] === "bad" ? `<p class="mnote bad">${esc(i[1])}</p>` : ""; }

    function add(text, from) {
      const r = M.importText(text), main = r.entries.filter(e => !e.helper), list = main.length ? main : r.entries;
      for (const { helper, ...e } of [...list].reverse()) { const d = inDoc(), i = d.findIndex(x => x.name === e.name); if (i >= 0) d[i] = JSON.parse(JSON.stringify(e)); lib = [e, ...lib.filter(x => x.name !== e.name)]; }
      if (list.length) { store(); changed(); } return { n: list.length, names: list.map(e => e.name), notes: r.notes, from };
    }
    let last = null, draft = "", target = null;
    function row(e) {
      const [k, t] = status(e), sub = M.isSub(e), pn = sub ? M.pinNames(e) : [], n = pn.length, can = sub ? ["X", ...Object.keys(M.ROLES).filter(t => M.ROLES[t].length === n)] : [], id = esc(e.name), guess = e.sure === false;
      const pins = !sub ? "" : `<div class="mpins">${can.length > 1 ? `<label>部品の種類<select data-as>${can.map(t => `<option value="${t}" ${t === e.as ? "selected" : ""}>${KIND[t]}</option>`).join("")}</select></label>` : ""}${e.as !== "X" ? M.ROLES[e.as].map((r, i) => `<label>${ROLE[r] || r}<select data-role="${i}">${pn.map((p, j) => `<option value="${j}" ${e.pins[i] === j ? "selected" : ""}>${j + 1}番目${p === String(j + 1) ? "" : `: ${esc(p.slice(0, 24))}`}</option>`).join("")}</select></label>`).join("") : ""}</div>`;
      return `<div class="mod" data-mod="${id}"><div class="mtop"><b>${id}</b><span>${esc(typeName(e))}</span><button class="chip" data-m="place" ${k === "bad" ? "disabled" : ""}>図に置く</button><button class="chip" data-m="del">消す</button></div>${k === "bad" ? `<p class="mnote bad">${esc(t)}</p>` : ""}${guess ? `<p class="mnote warn">どの線がどの端子か、はっきり書かれていなかったので推測しています。「くわしく」で確かめられます。</p>` : ""}`
        + (k === "bad" ? "" : `<details ${opened.has(e.name) ? "open" : ""}><summary>くわしく</summary>${pins}<p>${esc(t)}</p></details>`) + `</div>`;
    }
    const ROLE = { A: "A（アノード）", K: "K（カソード）", C: "C（コレクタ）", B: "B（ベース）", E: "E（エミッタ）", D: "D（ドレイン）", G: "G（ゲート）", S: "S（ソース）" }, opened = new Set();
    function show() {
      const l = all(), msg = last && (last.n ? "" : `<div class="mres"><b>使える部品が見つかりませんでした</b>`) + (last.n && last.notes.length ? `<div class="mres">` : "") + last.notes.map(n => `<p>${esc(n)}</p>`).join("") + (!last.n || last.notes.length ? "</div>" : "");
      open(head("ほかの型番を使う") + `<p>部品メーカーのサイトで「SPICEモデル」として配られている文を貼りつけると、その型番の部品が使えます。</p>
<textarea id="mtext" rows="6" spellcheck="false" autocomplete="off" aria-label="SPICEモデルの文" placeholder="ここに貼りつけます（.model や .subckt で始まる文です）"></textarea>
<div class="row"><button class="chip on" data-m="read">追加する</button><button class="chip" data-m="file">ファイルから追加</button><button class="chip" data-m="sample">例を入れてみる</button><input type="file" id="mfile" accept=".lib,.mod,.model,.sub,.subckt,.cir,.ckt,.inc,.sp,.spi,.txt,.mdl,.bjt,.dio,.mos" multiple hidden></div>${msg || ""}
${l.length ? `<h3>追加した部品</h3>${l.map(row).join("")}<p class="mfoot">このブラウザの中だけに保存されます。回路ファイルやSPICEの書き出しにも、使った部品のモデルが入ります。人に渡すときは、メーカーの利用条件も見てみてください。</p>` : ""}`);
      const b = document.getElementById("dlgBody"), ta = document.getElementById("mtext"), fi = document.getElementById("mfile"); ta.value = draft; ta.oninput = () => { draft = ta.value; };
      fi.onchange = () => files([...fi.files], true);
      for (const d of b.querySelectorAll(".mod details")) d.ontoggle = () => { const n = d.closest("[data-mod]").dataset.mod; d.open ? opened.add(n) : opened.delete(n); };
      b.onclick = ev => {
        const a = ev.target.dataset.m, box = ev.target.closest("[data-mod]"), e = box && find(box.dataset.mod); if (!a) return;
        if (a === "read") { if (!draft.trim()) return toast("先に、モデルの文を貼りつけてください"); last = add(draft); if (last.n) draft = ""; done(); }
        if (a === "file") fi.click(); if (a === "sample") { draft = SAMPLE; ta.value = SAMPLE; ta.focus(); }
        if (a === "place") { document.getElementById("dlg").close(); place(M.typeOf(e), "@" + e.name); }
        if (a === "del") { const u = used(e); if (u.length) return toast(`いまの回路の ${u.map(c => c.name).join("、")} で使っています`); lib = lib.filter(x => x.name !== e.name); doc().models = inDoc().filter(x => x.name !== e.name); store(); last = null; changed(); show(); }
      };
      b.onchange = ev => {
        const box = ev.target.closest("[data-mod]"), e = box && find(box.dataset.mod); if (!e) return; const t = ev.target, n = M.pinNames(e).length, was = e.as, up = { sure: true };
        if (t.dataset.as != null) { const u = used(e); if (u.length) { toast(`${u.map(c => c.name).join("、")} で使っているので、使い方は変えられません`); t.value = was; return; } up.as = t.value; up.pins = t.value === "X" ? Array.from({ length: n }, (_, i) => i) : M.ROLES[t.value].map((_, i) => i); up.sure = t.value === "X"; if (t.value === "OA") up.pins = [0, 1, 4, 2, 3]; }
        else { const p = e.pins.slice(), r = +t.dataset.role, j = +t.value, o = p.indexOf(j); if (o >= 0) p[o] = p[r]; p[r] = j; up.pins = p; }
        for (const x of [...lib, ...inDoc()]) if (x.name === e.name && x.text === e.text) Object.assign(x, JSON.parse(JSON.stringify(up))); store(); changed(); opened.add(e.name); const y = document.getElementById("dlg").scrollTop; show(); document.getElementById("dlg").scrollTop = y;
      };
    }
    // 部品の設定らんから開いて、その部品に合うものが1つだけ追加されたら、そのまま使う
    function done() {
      const c = target && doc().comps.find(c => c.id === target), one = last.names.length === 1 && find(last.names[0]);
      if (c && one && M.fits(one, c.type) && one.sure !== false && !last.notes.length && status(one)[0] !== "bad") { c.p.model = "@" + one.name; changed(); document.getElementById("dlg").close(); return toast(`${c.name} を ${one.name} にしました`); }
      show(); if (last.n) toast(`${last.n === 1 ? last.names[0] : last.n + "個の部品"} を追加しました`);
    }
    async function files(fs, keep) { if (!keep) target = null; const rs = []; for (const f of fs) { if (f.size > 3e6) { rs.push({ n: 0, names: [], notes: [`${f.name} は大きすぎます。使いたい部品のところだけを貼りつけてみてください。`] }); continue; } rs.push(add(M.decode(await f.arrayBuffer()))); } last = { n: rs.reduce((s, r) => s + r.n, 0), names: rs.flatMap(r => r.names), notes: rs.flatMap(r => r.notes) }; done(); }
    return { opts, fits, note, sync, packed, files, show: c => { last = null; target = c ? c.id : null; show(); } };
  };
})(self);
