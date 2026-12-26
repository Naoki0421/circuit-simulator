# 電子回路シミュレーター

ブラウザで回路図を描いて、その場で計算できる、学習用のシミュレーターです。インストールはいりません。

**開く: https://naoki0421.github.io/circuit-simulator/**

- 部品を置いて線でつなぐと、電圧と電流が回路図の上に重なります
- 抵抗やトランジスタのほか、電池と計器、リレーとタイマ、サイリスタ、光や温度のセンサ、モーター、論理ゲート、7セグ表示など、工業高校で使う73種類の部品と、科目ごとの82個のお手本
- 負荷線のタブで、トランジスタの特性曲線に負荷線・動作点・信号の動きを重ね、波形がつぶれる理由を見られます
- 過渡解析、AC解析、DC掃引、動作点、値をふって比較、スペクトル
- 自作の計算エンジンと ngspice を切りかえたり、重ねて比べたりできます
- 回路図・解析条件・波形・電圧と電流・部品の値を、1枚の画像（PNG / SVG）にまとめて書き出せます
- ダークモードとホワイトモードを、右上のボタンで切りかえられます
- 回路図・波形の画像、CSV、SPICEネットリスト、CircuiTikZ、部品表、HTMLレポートに書き出せます

描いた回路は、お使いのブラウザの中に自動で保存されます。別のパソコンへ移すときは「書き出す」の回路ファイル（JSON）を使ってください。

トランジスタなどのモデルは学習用の近似で、メーカーの公式モデルではありません。

## しくみ

ビルドは不要です。手元で動かすときは、`index.html` をダブルクリックしてブラウザで開くだけです。`main` ブランチの中身がそのまま GitHub Pages で公開されます。

- `js/loadline.js` 負荷線の計算と図
- `js/circuit.js` 部品の定義、接続の読みとり、SPICEへの変換
- `js/chips.js` 論理ゲート・555・レギュレータなどの IC
- `js/parts.js` 電池・計器・リレー・サイリスタ・センサ・モーターなど
- `js/examples.js` `js/lessons.js` お手本の回路
- `js/engine.js` 自作の計算エンジン
- `js/sim.js` 2つのエンジンの呼び出しと、結果の統一
- `js/draw.js` 回路図の描画、電圧・電流の重ね表示
- `js/editor.js` 回路エディタ / `js/plot.js` 波形 / `js/export.js` 書き出し / `js/sheet.js` 1枚にまとめた画像 / `js/app.js` 画面
- `vendor/ngspice-worker.js` ngspice（`tools/build-ngspice.py` で eecircuit-engine 1.9.0 から生成）

## テスト

`<mjs>` は npm の eecircuit-engine 1.9.0 にある `dist/eecircuit-engine.mjs` です。

- `node test/loadline.cjs` 負荷線を手計算とくらべる（追加の道具は不要） / `node test/loadline-ui.cjs` その画面をブラウザで動かす（Playwright が必要）
- `node test/engines.cjs <mjs>` 18種類の回路で2つのエンジンを比較
- `node test/examples.cjs <mjs> [id…]` お手本の回路で比較（id で、調べるものをしぼれます）
- `node test/chips.cjs` 論理ゲートとフリップフロップの動作
- `node test/parts.cjs [mjs]` リレー、サイリスタ、センサなどが、式や定格どおりに動くか（mjs を渡すと ngspice ともくらべる）
- `node test/edit.cjs` ブラウザ操作（Playwright が必要。環境変数 `PLAYWRIGHT` と `CHROME` で場所を指定できます）
- `node test/sheet.cjs` 1枚にまとめた画像の書き出し（同上）

## ライセンス表記

同梱している ngspice 45.2 と EEcircuit-engine 1.9.0 のライセンスは [vendor/LICENSES.txt](vendor/LICENSES.txt) にあります。
