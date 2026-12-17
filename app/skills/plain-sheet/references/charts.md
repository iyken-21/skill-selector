# グラフ

グラフは SVG で描く。ライブラリは使わない（1ファイルで渡せるように）。見本は `examples/newsletter-project.html` の FIGURE 2・3 と、数字の並び（`.kpis`）。

## 部品（2つ目の `<style>` に写す）

```css
svg .bar { fill: var(--tint-4); }
svg .bar.hi { fill: var(--accent); }
svg .grid { stroke: var(--tint-2); stroke-width: 1; }
svg .grid.base { stroke: var(--tint-4); }
svg .series { fill: none; stroke: var(--ink); stroke-width: 1.6; }
svg .series.sub { stroke: var(--tint-4); }
svg .dot { fill: var(--bg); stroke: var(--ink); stroke-width: 1.6; }
svg .dot.hi { fill: var(--accent); stroke: var(--accent); }
svg .t-val { font-size: 12px; fill: var(--ink); }
svg .t-val.hi { fill: var(--accent); }
svg .event { stroke: var(--tint-4); stroke-width: 1; stroke-dasharray: 3 3; }
```

## 色の決まり

- 棒の初期値は `--tint-4`（ベージュ）。全ての棒を同じ色にする
- 見てほしい1つだけを `--accent`（水色）にする（`.bar.hi` `.dot.hi` `.t-val.hi`）。1つのグラフに1つまで
- 折れ線の主な系列は `--ink`、比べる系列は `--tint-4`（`.series.sub`）。系列は2つまで。3つ以上になるなら、表にするかグラフを分ける
- 目盛りの線は `--tint-2`、0 の線（基準の線）は `--tint-4`
- 凡例を別に置かず、系列の名前は線の端に文字で添える
- 新しい色を作らない。値の大小は、色ではなく長さと位置で見せる

## 横棒グラフ

項目の名前が長いときや、項目の数が多いときに使う。

```html
<svg viewBox="0 0 1080 170" role="img" aria-label="項目ごとの値。A 46、B 38、C 21、D 12。">
<line class="grid base" x1="250" y1="8" x2="250" y2="132"/><text x="250" y="156" class="t-s" text-anchor="middle">0</text>
<line class="grid" x1="370" y1="8" x2="370" y2="132"/><text x="370" y="156" class="t-s" text-anchor="middle">10</text>
<!-- 目盛りは 120 ごと（1 あたり 12） -->
<text x="236" y="31" text-anchor="end">項目 A</text>
<rect class="bar hi" x="250" y="16" width="552" height="20"><title>項目 A：46</title></rect>
<text x="810" y="31" class="t-val hi">46</text>
<text x="236" y="62" text-anchor="end">項目 B</text>
<rect class="bar" x="250" y="47" width="456" height="20"><title>項目 B：38</title></rect>
<text x="714" y="62" class="t-val">38</text>
</svg>
```

- 棒の高さ 20、行の間隔 31。名前は棒の左に右揃え（棒の始まりから 14 左）、値は棒の右端から 8 右
- 棒の長さ ＝ 値 × 1目盛りあたりの幅。計算した値をそのまま書く
- 値の大きい順に上から並べる（順番に意味があるときは、その順）
- `<title>` を入れると、マウスを載せたときに値が出る

## 縦棒グラフ

時間の流れ（月ごと・号ごと）を、量で見せるときに使う。横棒と同じ部品で、向きだけを変える。

- 棒の幅は 32〜48、棒の間は棒の幅の半分以上を空ける
- 値は棒の上端から 8 上に、`text-anchor="middle"` で置く
- 項目の名前は 0 の線から 28 下に置く

## 折れ線グラフ

時間の流れで、増え方・減り方を見せるときに使う。

```html
<line class="grid" x1="60" y1="40" x2="1040" y2="40"/><text x="48" y="44" class="t-s" text-anchor="end">60</text>
<line class="grid base" x1="60" y1="260" x2="1040" y2="260"/><text x="48" y="264" class="t-s" text-anchor="end">30</text>
<polyline class="series" points="100,172 228,150 356,157.3 484,128"/>
<circle class="dot" cx="100" cy="172" r="3.5"/><text x="100" y="158" class="t-val" text-anchor="middle">42</text>
<circle class="dot hi" cx="484" cy="128" r="3.5"/><text x="484" y="114" class="t-val hi" text-anchor="middle">48</text>
<line class="event" x1="356" y1="20" x2="356" y2="260"/><text x="364" y="28" class="t-s">ここで変えたこと</text>
```

- 縦の位置 ＝ 0 の線の y −（値 − 軸の始まり）× 1 あたりの高さ。計算した値を小数第1位まで書く
- 軸が 0 から始まらないときは、図の下の注釈にそう書く（例：「縦の軸は 30% から始まります」）
- 点の数が12を超えたら、値の文字は最初・最後・見てほしい点だけにする
- 出来事（やり方を変えた日など）は、`.event` の点線と短い文で添える

## 割合（100% の積み上げ）

全体の中の割合を見せるときは、円グラフではなく、1本の横棒を区切る。

- 区切りは `--tint-4` の面を並べ、間を 2 空けて地の色を見せる。色の濃さで分けない
- 見てほしい区切りだけを `--accent` にする
- 名前と割合は、棒の上か下に、区切りの左端に揃えて置く

## 数字の並び

1つの数字で言えることは、グラフにせず、大きな数字で並べる（見本の `.kpis`）。3つまで。

```html
<ul class="kpis">
  <li><span class="v">57%</span><span class="l">8号の開封率</span></li>
  <li><span class="v">1,240</span><span class="l">読者数</span></li>
  <li><span class="v">40分</span><span class="l">1号を出すまでの時間</span></li>
</ul>
```

CSS は見本の2つ目の `<style>` にある。

## 数字の扱い

- 数字は、ユーザーが渡したものだけを使う。グラフの形を整えるために、値を作ったり丸めたりしない
- 出どころと、いつの値かを、図の下の注釈に書く
- 描いたら `node scripts/measure.mjs` で、文字の重なりを測る
