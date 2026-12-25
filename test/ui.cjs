const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), types = { html: "text/html", js: "text/javascript", css: "text/css", txt: "text/plain" };
module.exports = async (fn, o = {}) => {
  const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html")); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { "content-type": types[f.split(".").pop()] || "application/octet-stream" }); r.end(d); }); }).listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-sandbox"] });
  const p = await b.newPage({ viewport: o.size || { width: 1280, height: 800 }, colorScheme: o.dark ? "dark" : "light", hasTouch: !!o.touch });
  await p.route(/fonts\.g/, r => r.abort()); p.on("pageerror", e => console.log("PAGEERROR", e.stack.split("\n").slice(0, 4).join("\n"))); p.on("console", m => m.type() === "error" && !/ERR_FAILED/.test(m.text()) && console.log("CONSOLE", m.text()));
  await p.goto(url); await p.waitForTimeout(700); try { await fn(p, url); } finally { await b.close(); srv.close(); }
};
