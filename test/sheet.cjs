/* 1枚にまとめた画像の書き出しを試す。画像は環境変数 OUT の場所に残る */
const ui = require("./ui.cjs"), fs = require("fs"), out = process.env.OUT || "/tmp";
let bad = 0; const ok = (c, m, x = "") => { console.log(c ? "OK " : "NG ", m, x); if (!c) bad++; };
ui(async p => {
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const load = async (id, f) => { await p.evaluate(([id, f]) => { const d = Examples.build(Examples.list.find(e => e.id === id)); if (f) new Function("d", f)(d); App.loadDoc(d); }, [id, f]); await p.waitForTimeout(900); };
  const save = async (k, name) => { const [d] = await Promise.all([p.waitForEvent("download"), p.click(`[data-save=${k}]`)]), f = `${out}/sheet-${name}`; await d.saveAs(f); return fs.readFileSync(f); };
  const svg = async name => (await save("allsvg", name + ".svg")).toString(), openIt = () => p.click("#btnExport"), close = () => p.click("[data-close]");
  await load("bridge"); await openIt();
  let s = await svg("cursor"), b = await save("all", "cursor.png");
  ok(["解析", "回路図", "波形の測定値", "各場所の電圧（カーソルAの時刻", "部品の値と電圧・電流（カーソルAの時刻", "1N4007", "470 µF"].every(t => s.includes(t)), "条件・回路図・波形・表がそろう");
  ok(b.readUInt32BE(16) === 2560 && b.length > 1e5, "PNGの大きさ", `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`);
  ok(await p.evaluate(() => { const i = document.getElementById("exPre"); return i.complete && i.naturalWidth > 0; }), "見本が表示される");
  await p.click("[data-img=all]"); await p.waitForTimeout(1500);
  ok(await p.evaluate(async () => (await navigator.clipboard.read())[0].types.includes("image/png")), "画像をコピー");
  await p.uncheck("[data-sheet=parts]"); await p.uncheck("[data-sheet=wave]"); s = await svg("part"); ok(!s.includes("部品の値と") && !s.includes("波形の測定値") && s.includes("各場所の電圧"), "えらんだ情報だけにできる");
  await p.check("[data-sheet=parts]"); await p.check("[data-sheet=wave]"); await close();
  await load("rc", `d.title = "とても長い題名の回路 <A&B> ".repeat(6); d.note = "説明 long-words 10kΩ、".repeat(30); d.an.type = "ac"; d.sweep = { on: true, c: d.comps.find(c => c.name === "R1").id, k: "v", values: "1k, 2.2k, 10k" };`);
  await p.click('[data-tab="inside"]'); await p.click("[data-use=both]"); await p.waitForFunction(() => App.S.runs.length === 6, null, { timeout: 60000 }); await openIt(); s = await svg("sweep"); await save("all", "sweep.png");
  ok(s.includes("R1 1k, 2.2k, 10k") && s.includes("&lt;A&amp;B&gt;"), "値をふる条件と、記号入りの題名"); await close(); await p.click("[data-eng=mini]");
  await load("bias"); await p.click("[data-tab=load]"); await p.waitForFunction(() => App.S.load && !App.S.load.error); await openIt(); s = await svg("load"); await save("all", "load.png"); ok(s.includes(">負荷線<") && s.includes("負荷線の読みとり"), "負荷線のタブでは、負荷線も入る"); await close();
  await load("led", `d.comps = d.comps.filter(c => c.type !== "GND");`); await openIt(); s = await svg("nognd"); b = await save("all", "nognd.png"); ok(s.includes("部品の値") && !s.includes("波形の測定値") && b.length > 1e4, "計算できない回路でも図と部品は出る"); await close();
}, { dark: !!process.env.DARK }).then(() => process.exit(bad ? 1 : 0));
