"""eecircuit-engine (MIT, ngspice 45.2 の WASM 版) を、このアプリ用の1ファイルのクラシックWorkerに変換する。
使い方: python3 -I build-ngspice.py <eecircuit-engine.mjs> <出力 ngspice-worker.js>
- 二重に入っている wasm を1つにまとめる / 使わない半導体PDKモデルを空にする
- fetch(data:) に頼らず wasmBinary を直接わたす
- 計算に失敗したときも、かならず返事をするようにする
- ファイル末尾に、アプリとの通信部分を足す"""
import re, sys
src, out = sys.argv[1:3]
s = open(src).read()
b64 = max(re.findall(r'[A-Za-z0-9+/=]{100000,}', s), key=len)
url = '"data:application/wasm;base64,' + b64 + '"'
assert s.count(url) == 2
s = s.replace(url, '""')
s, n = re.subn(r'return t\.locateFile \? l\("spice\.wasm"\) : new URL\("", "" \+ import\.meta\.url\)\.href;', 'return "spice.wasm";', s)
assert n == 1
s, n = re.subn(r'new URL\("", "" \+ import\.meta\.url\)', 'new URL("file:///none")', s)
assert n == 1
s, n = re.subn(r'noInitialRun: !0,\n', 'noInitialRun: !0,\n\t\t\tinstantiateWasm: (imports, done) => { WebAssembly.instantiate(decodeWasm(), imports).then(r => done(r.instance), e => self.postMessage({ fatal: String(e) })); return {}; },\n', s, count=1)
assert n == 1
s = re.sub(r'"(?:[^"\\\n]|\\.){3000,}"', '""', s)
# 結果のファイルが無いとき（計算の失敗）に、返事をしないまま止まらないようにする
old = 'this.log_debug(e);\n\t\t\t\t\t}\n\t\t\t\t\tthis.log_debug("output completed");'
assert s.count(old) == 1
s = s.replace(old, 'this.results = {}, this.runPromiseResolve &&= (this.runPromiseResolve(this.results), null);\n\t\t\t\t\t}\n\t\t\t\t\tthis.log_debug("output completed");')
s = s.replace('export { o as Simulation };', '')
print('import.meta left:', [s[m.start()-60:m.end()+30] for m in re.finditer(r'import\.meta', s)])
s = s.replace('import.meta.url', '"file:///"')
head = '''/* ngspice 45.2 (https://ngspice.sourceforge.io/, BSD-3-Clause ほか) を WebAssembly 化した
   eecircuit-engine 1.9.0 (https://github.com/eelab-dev/EEcircuit-engine, MIT, (c) Danial Chitnis) を改変したものです。
   tools/build-ngspice.py で生成しています。ライセンスは vendor/LICENSES.txt を見てください。 */
(function ngspice() {
if (typeof document !== "undefined") { (self.WorkerSrc ||= {})["vendor/ngspice-worker.js"] = `(${ngspice})();`; return; } // ファイルを直接開いたとき用（js/sim.js の source）
const WASM_B64 = "''' + b64 + '''";
function decodeWasm() { const b = atob(WASM_B64), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
'''
tail = '''
/* ---- アプリとの通信 ---- */
const sim = new o();
let chain = sim.start().then(() => self.postMessage({ ready: true, info: sim.getInitInfo() }), e => self.postMessage({ fatal: String(e) }));
self.onmessage = ev => {
  const { id, netlist, compat } = ev.data;
  chain = chain.then(async () => {
    try {
      sim.setNetList(netlist);
      // メーカーのモデルは PSpice の書き方が多いので、そのときだけ互換モードにする
      sim.commandList.splice(1, 0, "set ngbehavior=" + (compat ? "psa" : "all"));
      try { sim.spiceModule.FS.unlink("/out.raw"); } catch {}   // 失敗したときに、前の答えを読まないように
      const r = await sim.runSim();
      const errors = sim.getError().slice();
      if (!r.data || !r.data.length) return self.postMessage({ id, errors, info: sim.getInfo() });
      const cx = r.dataType === "complex";
      const vars = r.data.map(d => cx
        ? { name: d.name, re: Float64Array.from(d.values, v => v.real), im: Float64Array.from(d.values, v => v.img) }
        : { name: d.name, re: Float64Array.from(d.values) });
      self.postMessage({ id, vars, errors, header: r.header });
    } catch (e) { self.postMessage({ id, errors: [String(e && e.message || e)] }); }
  });
};
})();
'''
open(out, 'w').write(head + s + tail)
