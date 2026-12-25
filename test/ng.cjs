/* 同梱の vendor/ngspice-worker.js を、ブラウザの Worker に似せた環境で動かす */
const vm = require("vm"), fs = require("fs"), path = require("path");
module.exports = () => new Promise((ok, ng) => {
  const jobs = new Map(); let id = 0;
  const g = { atob, URL, TextDecoder, TextEncoder, WebAssembly, setTimeout, clearTimeout, performance, crypto, console: { error() {}, info() {}, log() {}, warn() {} } }; g.self = g;
  const call = m => new Promise(r => { jobs.set(++id, r); g.onmessage({ data: Object.assign({ id }, m) }); });
  g.postMessage = d => { if (d.ready) return ok(call); if (d.fatal) return ng(new Error(d.fatal)); const j = jobs.get(d.id); if (j) { jobs.delete(d.id); j(d); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../vendor/ngspice-worker.js"), "utf8"), g);
});
