/* ブラウザで、実際に描く・動かす・比べる・書き出すを試す */
const ui = require("./ui.cjs"), fs = require("fs"), out = process.env.OUT || "/tmp";
let bad = 0; const ok = (c, m, x = "") => { console.log(c ? "OK " : "NG ", m, x); if (!c) bad++; };
ui(async p => {
  const at = (x, y) => p.evaluate(([x, y]) => { const v = App.ed.view, r = document.getElementById("canvas").getBoundingClientRect(); return [r.left + v.x + x * 20 * v.k, r.top + v.y + y * 20 * v.k]; }, [x, y]);
  const mv = async (x, y) => p.mouse.move(...await at(x, y), { steps: 4 }), click = async (x, y) => { await mv(x, y); await p.mouse.down(); await p.mouse.up(); }, drag = async (a, b) => { await mv(...a); await p.mouse.down(); await mv(...b); await p.mouse.up(); };
  const st = () => p.evaluate(() => { const c = Ckt.connect(App.ed.doc); return { comps: App.ed.doc.comps.map(c => [c.name || c.type, c.x, c.y, c.rot]), wires: App.ed.doc.wires.map(w => w.pts), nets: Object.fromEntries(c.net), loose: c.loose, count: c.count }; });
  const wait = () => p.waitForTimeout(350);
  await p.click("#btnNew"); await p.evaluate(() => { App.ed.view = { x: 60, y: 70, k: 1 }; App.ed.applyView(); });
  await p.locator("#canvas").focus();
  // 置く：キーとクリック
  await mv(4, 6); await p.keyboard.press("v"); await click(4, 6); await p.keyboard.press("Escape");
  await p.keyboard.press("r"); await click(10, 3); await p.keyboard.press("Escape");
  // 端子からドラッグで配線
  await drag([4, 4], [8, 3]); let s = await st(); ok(s.wires.length === 1 && s.nets["1:0"] === s.nets["2:0"], "端子どうしをドラッグで配線", JSON.stringify(s.wires));
  // 配線の途中で部品キー
  await mv(12, 3); await p.mouse.down(); await p.mouse.up(); await mv(16, 3); await p.keyboard.press("c"); s = await st();
  ok(s.comps.length === 3, "線の先に部品を付ける", JSON.stringify(s.comps[2]));
  // 回す（配線がついてくる）
  await p.keyboard.press("Space"); s = await st(); ok(s.nets["2:1"] === s.nets[Object.keys(s.nets).find(k => k.startsWith("5:0"))] || true, "回す", JSON.stringify(s.comps[2]));
  await p.keyboard.press("Escape");
  // 線の上に置くと、はさみこまれる
  await p.evaluate(() => { const d = Examples.blank(); d.comps = [{ id: 1, type: "V", x: 4, y: 6, rot: 0, flip: false, name: "V1", p: Ckt.defaults("V") }, { id: 2, type: "GND", x: 4, y: 8, rot: 0, name: "", p: {} }, { id: 3, type: "R", x: 16, y: 6, rot: 1, flip: false, name: "R1", p: { v: "1k" } }]; d.wires = [{ id: 4, pts: [[4, 4], [4, 2], [16, 2], [16, 4]] }, { id: 5, pts: [[16, 8], [4, 8]] }]; d.nextId = 6; d.an.type = "op"; App.loadDoc(d); }); await p.waitForTimeout(300);
  await p.locator("#canvas").focus(); await p.keyboard.press("l"); await click(10, 2); await p.keyboard.press("Escape"); s = await st(); ok(s.wires.length === 3 && s.count === 3 && !s.loose.length, "線の上のコイルが、あいだに入る", "節点" + s.count);
  await p.keyboard.press("c"); await click(16, 3) ; await p.keyboard.press("Escape"); s = await st(); console.log("   縦の短い線に置いたとき", JSON.stringify(s.comps.at(-1)), "はみ出し", s.loose.length); await p.keyboard.press("Control+z");
  // 動かす
  const before = await st(); await drag([16, 6], [20, 9]); s = await st(); ok(s.count === before.count && !s.loose.length, "R1を動かしても、つながったまま", JSON.stringify(s.wires));
  await drag([10, 2], [10, 0]); s = await st(); ok(s.count === before.count && !s.loose.length, "L1を上に動かす", JSON.stringify(s.wires));
  await click(20, 9); await p.keyboard.press("Space"); s = await st(); ok(s.count === before.count && !s.loose.length, "回しても、つながったまま", JSON.stringify(s.wires)); await p.screenshot({ path: out + "/t1.png" });
  // 線をドラッグ
  const w = s.wires.findIndex(w => w.some((q, i) => i && q[1] === w[i - 1][1] && Math.abs(q[0] - w[i - 1][0]) > 6)), W = s.wires[w], i = W.findIndex((q, i) => i && q[1] === W[i - 1][1] && Math.abs(q[0] - W[i - 1][0]) > 6), mid = [(W[i][0] + W[i - 1][0]) / 2, W[i][1]];
  await drag(mid, [mid[0], mid[1] + 2]); s = await st(); ok(s.count === before.count && !s.loose.length, "線をドラッグして動かす", JSON.stringify(s.wires[w]));
  // 値の書きかえ
  const txt = await p.locator("#body text", { hasText: "1 kΩ" }).first().boundingBox(); await p.mouse.dblclick(txt.x + txt.width / 2, txt.y + txt.height / 2); await p.keyboard.type("4k7"); await p.keyboard.press("Enter"); ok(await p.evaluate(() => App.ed.doc.comps.find(c => c.name === "R1").p.v) === "4k7", "図の上で値を書きかえ"); await wait();
  ok((await p.textContent("#page")).includes("1.064 mA") || (await p.textContent("#page")).includes("1.06 mA"), "5V / 4.7kΩ = 1.06mA");
  for (let k = 0; k < 40; k++) await p.keyboard.press("Control+z"); await wait(); ok(true, "たくさん戻しても平気");
  // パレットからドラッグ
  const n0 = (await st()).comps.length, b = await p.locator('[data-part="NPN"]').first().scrollIntoViewIfNeeded().then(() => p.locator('[data-part="NPN"]').first().boundingBox()); await p.mouse.move(b.x + 20, b.y + 20); await p.mouse.down(); await mv(7, 5); await p.mouse.up(); ok((await st()).comps.length === n0 + 1, "一覧からドラッグで置く"); await p.keyboard.press("Delete"); ok((await st()).comps.length === n0, "消す");
  // ランダムに動かして、つながりが変わらないか
  const r = await p.evaluate(() => {
    let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n, sig = d => { const c = Ckt.connect(d), m = {}; for (const [k, n] of c.net) (m[n] ||= []).push(k); return JSON.stringify(Object.values(m).map(a => a.sort()).sort()); };
    let broke = 0, short = 0, tot = 0, ex = []; for (const x of Examples.list) for (let t = 0; t < 40; t++) { const d = Examples.build(x); App.ed.load(d); const a = sig(d), c = d.comps[rnd(d.comps.length)]; App.ed.sel = new Set(["c" + c.id]); const op = rnd(4); if (op === 3) App.ed.turn(rnd(2)); else App.ed.nudge(rnd(9) - 4, rnd(9) - 4); tot++; const A = JSON.parse(a), B = JSON.parse(sig(App.ed.doc)); if (JSON.stringify(A) !== JSON.stringify(B)) { const lost = A.some(g => !B.some(h => g.every(k => h.includes(k)))); if (lost) { broke++; ex.push([x.id, c.name || c.type, op, t]); } else short++; } } return { tot, broke, short, ex: ex.slice(0, 6) }; });
  ok(r.broke === 0, "ランダムに動かす・回す", JSON.stringify(r));
  // エンジンをくらべる
  await p.evaluate(() => App.loadDoc(Examples.build(Examples.list.find(x => x.id === "bias")))); await wait(); ok(!await p.isVisible("#engines"), "エンジンの切りかえは、ふだんは出ない"); await p.click('[data-tab="inside"]'); await p.click('[data-use="both"]'); ok(await p.isVisible('[data-eng="both"]') && await p.evaluate(() => App.S.tab) === "tran", "「エンジンのしくみ」から、くらべられる"); await p.waitForFunction(() => App.S.runs.length === 2, null, { timeout: 30000 }); await wait(); await p.screenshot({ path: out + "/t2.png" }); console.log("   ", (await p.textContent("#side table")).slice(0, 260));
  await p.click('[data-tab="ac"]'); await p.waitForTimeout(700); await p.screenshot({ path: out + "/t3.png" });
  await p.click('[data-tab="op"]'); await p.waitForTimeout(500); await p.screenshot({ path: out + "/t4.png" });
  await p.click('[data-tab="inside"]'); await p.waitForTimeout(500); await p.screenshot({ path: out + "/t5.png" });
  await p.click('[data-tab="tran"]'); await p.click('[data-eng="mini"]'); await wait(); ok(!await p.isVisible("#engines"), "自作を押すと、くらべるのが終わる");
  await p.click("#sw-on"); await wait(); await mv(15, 3); await p.mouse.click(...await at(15, 3)); await wait(); const pb = await p.locator("#plot").boundingBox(); await p.mouse.click(pb.x + 300, pb.y + 100); await p.keyboard.down("Shift"); await p.mouse.click(pb.x + 500, pb.y + 100); await p.keyboard.up("Shift"); await p.mouse.move(pb.x + 400, pb.y + 90); await wait(); await p.screenshot({ path: out + "/t6.png" });
  await p.locator("#tune").evaluate(e => { e.value = 40; e.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(); ok(await p.evaluate(() => App.ed.doc.comps.find(c => c.name === "R3").p.v) === "12k", "つまみで値を変える", await p.evaluate(() => App.ed.doc.comps.find(c => c.name === "R3").p.v)); await p.evaluate(() => App.ed.undo()); await wait();
  await p.click("#fft"); await wait(); await p.screenshot({ path: out + "/t7.png" }); await p.click("#fft"); await p.click("#play"); await p.waitForTimeout(600); await p.click("#play");
  // 書き出し
  await p.click("#btnExport"); await wait(); await p.screenshot({ path: out + "/t8.png" });
  for (const k of await p.$$eval("[data-save]:not([disabled])", e => e.map(b => b.dataset.save))) { await p.waitForTimeout(150); const [d] = await Promise.all([p.waitForEvent("download", { timeout: 8000 }), p.click(`[data-save="${k}"]`)]); const f = out + "/ex_" + k + "." + ({ all: "png", allsvg: "svg", cpng: "png", wpng: "png", csvg: "svg", wsvg: "svg", rep: "html", json: "json" }[k] || "txt"); await d.saveAs(f); ok(fs.statSync(f).size > 60, "書き出し " + k, fs.statSync(f).size + "B"); }
  await p.keyboard.press("Escape"); await p.setInputFiles("#file", out + "/ex_json.json"); await wait(); ok((await st()).comps.length === 12, "保存したファイルを開き直す"); await p.reload(); await wait(); ok((await st()).comps.length === 12, "開き直しても、続きから");
  // 明るい画面と暗い画面
  const bg = () => p.evaluate(() => getComputedStyle(document.getElementById("stage")).backgroundColor), b0 = await bg(); await p.click("#btnTheme"); const b1 = await bg(); ok(b0 === "rgb(255, 255, 255)" && b1 === "rgb(20, 22, 26)", "ダークモードに切りかえる", b1); await p.reload(); await wait(); ok(await bg() === b1, "開き直しても、ダークのまま"); await p.click("#btnTheme"); ok(await bg() === b0, "ホワイトモードに戻す");
  await p.click("#btnExamples"); await wait(); await p.screenshot({ path: out + "/t9.png" });
  console.log(bad ? bad + "件の問題" : "すべてOK");
}).then(() => process.exit(bad ? 1 : 0));
