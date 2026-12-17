# 部品

`assets/plain-sheet.css` が持つ部品と、その書き方。全ての部品は `.wrap` の中に置く。

## 値（`:root`）

| 変数 | 値 | 役割 |
|---|---|---|
| `--bg` | `#FAF8F2` | 地（紙の色） |
| `--surface` | `#FFFFFF` | カード・図の箱の面 |
| `--tint-1` | `#F3F0E7` | 地より少し濃い面（説明の箱・設計の段階の札） |
| `--tint-2` | `#E4E0D5` | 薄い線（レーン・手順の区切り） |
| `--tint-3` | `#D3CEBF` | 罫線・箱の線 |
| `--tint-4` | `#B3AC9C` | 生成したもの・暫定のもの・グラフの棒 |
| `--ink` | `#1B1A15` | 文字。人が決めたこと・確かめたこと |
| `--muted` | `#615C50` | 補足の文字・矢印 |
| `--faint` | `#8C8676` | 弱い文字 |
| `--accent` | `#008CAF` | 戻る線・いま見てほしい場所・番号 |
| `--accent-soft` | `#E1F1F6` | accent の淡い面 |
| `--gen` | tint-4 に透明度 0.28 | 生成したものの面 |

文字の大きさ（`--fs-*`）・余白（`--section` `--block-gap` など）・幅（`--content` 1080px、`--text` 640px）も `:root` にある。767px 以下では小さい値に切り替わる。

## 頭

```html
<div class="masthead">
  <p class="eyebrow">Project Overview</p>
  <h1>文書の題<br>2行に分けてもよい</h1>
  <p class="lead">この文書で何が分かるかを、2〜3文で書く。</p>
  <ul class="legend">
    <li><span class="sw person"></span>人が決めること</li>
    <li><span class="sw gen"></span>AI が生成するもの</li>
    <li><span class="sw"></span>置き場所・部品</li>
    <li><span class="sw design"></span>設計の段階</li>
    <li><span class="sw-line"></span>流れ</li>
    <li><span class="sw-line back"></span>戻る線</li>
  </ul>
</div>
```

- `.eyebrow` は英字の小見出し。文書の種類や節の名前を短く書く
- 凡例は、その文書で使った見た目だけを並べる
- 改行させたくない語のまとまりは `<span class="nb">…</span>` で包む

## 節

```html
<section id="flow">
  <div class="sec-head">
    <p class="eyebrow">Workflow</p>
    <h2>節の見出し</h2>
    <p class="lead">節の要点を1〜2文で。</p>
  </div>
  <!-- 図・表・カードなど -->
  <h3>小見出し</h3>
  <p class="text">本文。.text で読みやすい幅（640px）に収める。</p>
</section>
```

節は罫線で区切らず、余白で区切る。

## 図

```html
<figure>
  <div class="figcap"><span class="num">FIGURE 1</span><span class="ttl">図の題</span></div>
  <div class="fig">
    <svg viewBox="0 0 1080 240" role="img" aria-label="図の内容を文で説明する">…</svg>
  </div>
  <p class="scroll-hint">図は横に動かして見られます</p>
  <p class="figure-note">図の下の注釈。</p>
</figure>
```

SVG の中身は `diagrams.md`（図解）と `charts.md`（グラフ）。

## 表

```html
<div class="table">
  <table>
    <thead><tr><th>項目</th><th>内容</th><th>状態</th></tr></thead>
    <tbody>
      <tr><td>名前</td><td>説明</td><td><span class="st done">確かめた</span></td></tr>
    </tbody>
  </table>
</div>
<p class="note">表の注釈。</p>
```

1列目は折り返さない（狭い画面では折り返す）。表は 720px より狭いと横に動かせる。

## 札

```html
<span class="st done">確かめた</span>
<span class="st design">設計の段階</span>
<span class="st unchecked">確かめていない</span>
```

## 箇条

```html
<ul class="points">
  <li>1つ目の要点。</li>
  <li>2つ目の要点。</li>
</ul>
```

節の頭に置くときは `class="points top"`。

## 手順

```html
<ol class="steps">
  <li><span><span class="who">人</span>決めます</span></li>
  <li><span><span class="who ai">AI</span>下書きを作ります</span></li>
  <li><span><span class="who tool">道具</span>検査します</span></li>
</ol>
```

各行の中身は1つの `<span>` で包む（番号の列と本文の列に分かれるため）。番号は自動で振られる。`.who` は担い手の印（人／`.ai`／`.tool`）。

## 道のカード

選べる道や、場面ごとのやり方を並べる。2列（狭い画面では1列）。

```html
<div class="paths">
  <div class="path">
    <h4>道の名前</h4>
    <p class="when">どんなときに選ぶか <span class="st done">確かめた</span></p>
    <ol class="steps">…</ol>
    <p class="note">補足。</p>
  </div>
  <div class="path">…</div>
</div>
```

## 大切にすること

3列のカード（狭い画面では2列・1列）。

```html
<ol class="principles">
  <li><span class="n">01</span><span class="h">見出し</span>説明の文。</li>
  <li><span class="n">02</span><span class="h">見出し</span>説明の文。</li>
  <li><span class="n">03</span><span class="h">見出し</span>説明の文。</li>
</ol>
```

## 目印

いま見てほしいこと・まだ決まっていないことを、水色の淡い面で示す。1つの節に1つまで。

```html
<div class="aside">
  <p class="eyebrow">Open Question</p>
  <p>まだ決まっていないこと。</p>
</div>
```

## 足

```html
<footer><p>作成日・出どころ・更新の履歴など。</p></footer>
```
