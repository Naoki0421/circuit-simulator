/* ブラウザで、部品のモデルを追加する・置く・計算する・保存するを試す（モデルはこのテスト用に書いた架空のものです） */
const ui = require("./ui.cjs"), fs = require("fs"), path = require("path"), out = process.env.OUT || "/tmp";
let bad = 0; const ok = (c, m, x = "") => { console.log(c ? "OK " : "NG ", m, x); if (!c) bad++; };
const NPN = ".MODEL TESTQ NPN (IS = 2E-14 BF=250\n+ VAF=80 IKF=0.2 RB=20 CJE=12p CJC=4p TF=400p Vceo=45 mfg=TEST)";
const REG = "* 3端子レギュレーターのまね\n.subckt REG5 IN GND OUT\nE1 A GND VALUE={IF(V(IN,GND)>7,5,MAX(V(IN,GND)-2,0))}\nR1 A OUT 0.1\nR2 IN GND 2k\n.ends";
ui(async p => {
  const wait = (t = 400) => p.waitForTimeout(t), sel = n => p.evaluate(n => { const c = App.ed.doc.comps.find(c => c.name === n); App.ed.sel = new Set(["c" + c.id]); App.ed.render(); App.ed.hooks.select(); }, n), shot = n => p.screenshot({ path: `${out}/m_${n}.png` });
  const load = i => p.evaluate(i => App.loadDoc(Examples.build(Examples.list.find(x => x.id === i))), i), ic = () => p.evaluate(() => { const c = App.ed.doc.comps.find(c => c.name === "Q1"); return App.S.op.pinI(c.id, 0)[0]; });
  await load("bias"); await wait(); const i0 = await ic();
  await sel("Q1"); await shot("inspector"); await p.click('#inspector [data-act="models"]'); await shot("empty");
  await p.fill("#mtext", NPN); await p.click('[data-m="read"]'); await wait();
  ok(!(await p.evaluate(() => document.getElementById("dlg").open)) && await p.evaluate(() => App.ed.doc.comps.find(c => c.name === "Q1").p.model) === "@TESTQ", "貼って「追加する」だけで、選んだ部品に入る");
  const i1 = await ic(); ok(i1 !== i0 && Math.abs(i1 / i0 - 1) < .1, "動作点が変わる", `${i0} → ${i1}`); await shot("applied");
  await p.click('[data-eng="both"]'); await p.waitForFunction(() => App.S.runs.length === 2, null, { timeout: 30000 }); await wait(); ok(await p.evaluate(() => { const [a, b] = App.S.runs.map(r => Plot.measure(r.res.x, r.res.probe(App.ed.doc.probes[0]), 0, 4e-3).pp); return Math.abs(a / b - 1) < .01; }), "2つのエンジンの波形が合う");
  // 自作エンジンで扱えない部品: 自動で ngspice に切りかわる
  await p.click('[data-eng="mini"]'); await p.evaluate(() => { const d = Examples.blank(); d.comps = [{ id: 1, type: "V", x: 0, y: 6, rot: 0, name: "V1", p: { ...Ckt.defaults("V"), dc: "12" } }, { id: 2, type: "GND", x: 0, y: 9, rot: 0, name: "", p: {} }, { id: 3, type: "R", x: 20, y: 6, rot: 1, name: "R1", p: { v: "100" } }]; d.wires = [{ id: 4, pts: [[0, 8], [0, 9], [20, 9], [20, 8]] }]; d.nextId = 9; d.an.type = "op"; App.loadDoc(d); }); await wait();
  fs.writeFileSync(out + "/reg.lib", REG); await p.setInputFiles("#file", out + "/reg.lib"); await wait(); await shot("list"); ok(await p.isVisible('[data-mod="REG5"]'), "ファイルを開くと、追加した部品に並ぶ");
  await p.click('[data-mod="REG5"] [data-m="place"]'); const at = await p.evaluate(() => { const v = App.ed.view, r = document.getElementById("canvas").getBoundingClientRect(); return [r.left + v.x + 200 * v.k, r.top + v.y + 60 * v.k]; }); await p.mouse.move(...at); await p.mouse.click(...at); await p.keyboard.press("Escape");
  await p.evaluate(() => { const d = App.ed.doc, c = d.comps.at(-1), q = Ckt.pins(c); d.wires.push({ id: 101, pts: [q[0], [q[0][0], -2], [0, -2], [0, 4]] }, { id: 102, pts: [q[2], [20, q[2][1]], [20, 4]] }, { id: 103, pts: [q[1], [q[1][0], 9]] }); d.nextId = 110; App.ed.commit(); App.ed.fit(); });
  await p.waitForFunction(() => App.S.op && App.S.op.engine === "ng", null, { timeout: 30000 }); await wait(900); const v = await p.evaluate(() => App.S.op.pinV(3, 0)[0]); ok(Math.abs(v - 5) < .02, "自動で ngspice に切りかわり、出力が5Vになる", v); ok(await p.isVisible("#engNote"), "切りかわったことが画面に出る", await p.textContent("#engNote")); await sel("X1"); await wait(); await shot("ic");
  // 書き出しと、別のブラウザでの読み直し
  await p.click("#btnExport"); const save = async k => { const [d] = await Promise.all([p.waitForEvent("download"), p.click(`[data-save="${k}"]`)]); await d.saveAs(`${out}/m_${k}`); return fs.readFileSync(`${out}/m_${k}`, "utf8"); };
  const net = await save("net"), json = await save("json"), tex = await save("tex"); await save("cpng"); ok(/X1 .* REG5/.test(net) && /\.subckt REG5/.test(net), "SPICEの書き出しにモデルが入る"); ok(JSON.parse(json).models.length === 1, "回路ファイルには、使ったモデルだけが入る"); ok(/rectangle/.test(tex), "TeXの書き出し");
  await p.evaluate(() => localStorage.clear()); fs.copyFileSync(out + "/m_json", out + "/m_doc.json"); await p.keyboard.press("Escape"); await p.reload(); await wait(700); await p.setInputFiles("#file", out + "/m_doc.json"); await p.waitForFunction(() => App.S.op && App.S.op.engine === "ng" && App.S.op.comps.get(3), null, { timeout: 30000 }); ok(Math.abs(await p.evaluate(() => App.S.op.pinV(3, 0)[0]) - 5) < .02, "回路ファイルだけで、続きができる");
  // 書きまちがい・関係のない文
  await p.click("#btnHelp"); await p.click("#helpModels"); await p.fill("#mtext", "こんにちは <img src=x onerror=alert(1)>"); await p.click('[data-m="read"]'); ok((await p.textContent(".mres")).includes("見つかりません"), "関係のない文では、やさしく知らせる"); await shot("none");
  await p.click('[data-m="sample"]'); await p.click('[data-m="read"]'); await wait(); ok(await p.isVisible('[data-mod="MY_OPAMP"]') && await p.isVisible('[data-mod="MY_NPN"]'), "例を追加できる"); await p.click('[data-mod="MY_OPAMP"] summary'); await shot("sample");
  await load("inv"); await p.keyboard.press("Escape"); await wait(); await p.evaluate(() => { App.ed.doc.comps.find(c => c.name === "U1").p.model = "@MY_OPAMP"; App.ed.commit(); }); await wait(700); const g = await p.evaluate(() => { const r = App.S.runs[0].res; return [r.engine, Plot.measure(r.x, r.probe(App.ed.doc.probes[1]), 1e-3, 3e-3).pp]; }); ok(g[0] === "mini" && Math.abs(g[1] - 10) < .1, "追加したオペアンプで、10倍の増幅", g); await sel("U1"); await shot("opamp");
  console.log(bad ? bad + "件の問題" : "すべてOK");
}).then(() => process.exit(bad ? 1 : 0), e => { console.log(e); process.exit(1); });
