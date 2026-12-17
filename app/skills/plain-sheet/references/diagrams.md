# 図解（ワークフロー・構成図）

図は SVG で手で組む。見本は `examples/newsletter-project.html` の FIGURE 1。

## 骨組み

```html
<svg viewBox="0 0 1080 260" role="img" aria-label="図の内容を、順を追って文で説明する">
<defs><marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8.4" markerHeight="8.4" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="ah"/></marker><marker id="ab" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8.4" markerHeight="8.4" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="ah-back"/></marker></defs>
…
</svg>
```

- 幅は 1080 を基本にする。画面が狭いと、図は 860px の幅を保って横に動かせる。もっと広く保ちたい図は `style="min-width:1080px"` を付ける
- 1つの文書に図が2つ以上あるときは、矢じりの `id` を図ごとに変える（`a` `ab` → `b` `bb` …）
- `aria-label` には、図の内容を文で書く。読み上げで図が分かるように

## 箱

| クラス | 使う場所 |
|---|---|
| `.box-person` | 人が決めること・確かめること（黒の枠） |
| `.box-gen` | AI や道具が生成するもの（濃いベージュの面） |
| `.box` | 道具・置き場所・部品（白い面と細い線） |
| `.box-note` | 仕組みについての説明（地より少し濃い面・線なし） |
| `.design` を足す | 設計の段階・まだ作っていないもの（点線）。例：`class="box design"` |

箱は角丸にしない。

### 測って決めた寸法

書体が読めた状態で測り、上下の余白が揃うことを確かめた値。

2行の箱（高さ 64）：

```html
<rect class="box" x="20" y="40" width="180" height="64"/>
<text x="34" y="66.8">見出し</text>
<text x="34" y="87.2" class="t-s">補足の1行</text>
```

番号つきの2行の箱（高さ 64）：

```html
<rect class="box-person" x="36" y="56" width="180" height="64"/>
<rect class="chip" x="48" y="70" width="18" height="16" rx="4"/><text x="57" y="82" class="t-chip">1</text>
<text x="74" y="82.8">見出し</text>
<text x="48" y="103.2" class="t-s">補足の1行</text>
```

箱の `y` を動かすときは、中の要素の `y` も同じだけ動かす。行を増やすときは、1行ごとに約 20 ずつ下げ、箱の高さも同じだけ伸ばし、最後に測る。

## 矢印

- 線は直線と直角だけ。曲線は使わない
- 流れは `.flow`、戻る流れは `.flow-back`（水色の点線）。矢じりは `marker-end="url(#a)"`、戻る線は `url(#ab)`
- 線の太さ 1.2px と矢じり 8.4px は、全ての矢印で同じ
- 矢印は、箱の辺から次の箱の辺まで引く。箱と箱の間は 56〜80 空ける
- 曲がる線は `<path d="M x1 y1 L x2 y1 L x2 y2">` のように、直角で折る
- 矢印に添える文は `.t-s`（戻る線なら `.t-back`）で、線から 10 ほど離す

```html
<line class="flow" x1="216" y1="88" x2="272" y2="88" marker-end="url(#a)"/>
<path class="flow-back" d="M 796 192 L 126 192 L 126 120" marker-end="url(#ab)"/>
<text x="460" y="216" class="t-back" text-anchor="middle">戻る流れの説明</text>
```

## 大きな枠

いくつもの箱を囲む枠（PC・サービス・チームなど）は `.frame`。こちらは角丸（`rx="8"`）にする。

- 枠の名前は `.t-en` で、枠の外のすぐ上に置く。文字のベースラインを、枠の上の端から 8 上にする
- 中の箱と枠の余白は、天地左右とも 16
- 名前は枠の左の端に揃えるのを初期値にする。矢印の文やほかの名前と近くなるときは、空いている側の端に揃える

```html
<text x="20" y="32" class="t-en">Claude Code</text>
<rect class="frame" x="20" y="40" width="684" height="96" rx="8"/>
<rect class="box" x="36" y="56" width="180" height="64"/>
```

## レーン

担い手や段階で横に分けるときは、`.lane`（薄い線）と `.t-lane`（レーンの名前）を使う。

```html
<line class="lane" x1="0" y1="135" x2="1080" y2="135"/>
<text x="10" y="76" class="t-lane">人</text>
<text x="10" y="196" class="t-lane">AI</text>
```

## 文字

- 箱の見出しは素の `<text>`（13px）、補足は `.t-s`（11.5px）、コマンドやファイル名は `.t-code`
- 図の中の英字は頭文字だけ大文字。固有名詞は正式な表記
- 図の後ろに白い面や枠を敷かない。地は紙の色のまま

## 測る

図を描き終えたら、渡す前に毎回測る。

```bash
node scripts/measure.mjs <file.html>
node scripts/measure.mjs <file.html> --width 375   # 狭い画面で、ページが横にはみ出さないか
node scripts/measure.mjs <file.html> --shot page.png   # ページ全体の画像も撮る
```

- headless の Chrome で開き、書体（Inter と Noto Sans JP）が読めた状態で測る。書体が読めていないときは NG を出す。代わりの書体で測った値は使わない
- 箱ごとに、上の端から最初の要素まで・最後の文字の下の端から箱の下の端までを測る。差が 0.5 を超えたら NG
- 右の余白が 8 より狭い箱・重なった文字・横にはみ出したページも NG
- NG が出たら、中身が詰まっているなら箱を伸ばし（出入りする矢印の端も同じだけ動かす）、空きが余っているなら中身を真ん中に寄せる
- 画像を撮ったら、目でも見る。測る道具が見るのは崩れだけで、見た目の良し悪しは見ない
