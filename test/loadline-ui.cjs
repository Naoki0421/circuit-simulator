/* 負荷線の画面を、ブラウザで動かして確かめる */
const ui = require("./ui.cjs"); let bad = 0; const ok = (c, m, x = "") => { console.log(c ? "OK " : "NG ", m, x); if (!c) bad++; };
ui(async p => {
  const wait = () => p.waitForTimeout(500), open = async id => { await p.evaluate(id => App.loadDoc(Examples.build(Examples.list.find(x => x.id === id))), id); await wait(); await p.click('[data-tab="load"]'); await wait(); }, L = () => p.evaluate(() => { const L = App.S.load; return L && { err: L.error, name: L.c && L.c.name, v: L.q && L.q.v, hot: !!(L.traj && L.traj.hot.some(Boolean)) }; });
  const slide = v => p.evaluate(v => { const t = document.getElementById("ld-t"); t.value = v; t.dispatchEvent(new Event("input", { bubbles: true })); t.dispatchEvent(new Event("change", { bubbles: true })); }, v);
  await open("bias"); const a = await L(); ok(a.name === "Q1" && !a.hot, "エミッタ接地で出る", JSON.stringify(a)); ok(await p.inputValue("#ld-p") === await p.evaluate(() => String(App.ed.doc.comps.find(c => c.name === "R2").id)), "動かす部品は、はじめR2");
  await slide(14); await wait(); const b = await L(); ok(b.v < a.v - 1 && b.hot, "R2を上げると、点が左へ動いて波形がつぶれる", JSON.stringify(b)); ok(await p.evaluate(() => App.S.tab) === "load", "タブはそのまま");
  const r = await p.locator("#load").boundingBox(); await p.mouse.click(r.x + r.width - 120, r.y + 80); ok(await p.evaluate(() => App.S.cursors[0] > 0) && (await p.textContent("#biasSrc")).includes("時刻"), "右の波形をクリックすると、回路図もその時刻になる");
  await p.click("#play"); await wait(); const t0 = await p.evaluate(() => App.S.cursors[0]); await wait(); ok(await p.evaluate(() => App.S.cursors[0]) !== t0, "時間を動かす"); await p.click("#play");
  await p.click("#btnExport"); const d = p.waitForEvent("download"); await p.click('[data-save="lpng"]'); const f = await d, n = require("fs").readFileSync(await f.path()); ok(n.subarray(1, 4).toString() === "PNG" && n.length > 2e4, "画像で保存", f.suggestedFilename() + " " + n.length); await p.click("[data-close]");
  await p.click("#undo"); await wait(); ok(Math.abs((await L()).v - a.v) < 1e-3, "戻すと、点ももどる");
  await open("mirror"); ok((await L()).name === "Q2", "カレントミラーは出力側のQ2", JSON.stringify(await L())); await open("cmos"); ok((await L()).name === "M1", "CMOSは、線が引けるM1", JSON.stringify(await L()));
  await p.selectOption("#ld-c", { label: "M2" }); await wait(); ok((await L()).err && await p.isVisible("#msg"), "引けないときは、わけを伝える"); await open("rc"); ok((await p.textContent("#msg")).includes("トランジスタ"), "トランジスタがない回路");
  await p.click('[data-tab="tran"]'); await wait(); ok(await p.isVisible("#plotWrap") && !await p.isVisible("#loadWrap") && !await p.isVisible("#msg"), "ほかのタブにもどれる");
  console.log(bad ? bad + " 件の問題" : "すべてOK"); process.exitCode = bad ? 1 : 0;
});
