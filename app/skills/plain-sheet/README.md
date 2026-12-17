# plain-sheet

プロジェクトや仕組み、自分のやっていることを、1枚の HTML シートにまとめる Claude の skill です。
図解（ワークフロー）・表・グラフ・カードを、紙と罫線の静かなスタイルで組みます。

![見本：週1回のニュースレターを AI と出す仕組み](images/cover.png)

見本の全体：[examples/newsletter-project.html](examples/newsletter-project.html)（[画像](images/example.png)）

## できること

- 1：ワークフローの図解。人が決めること・AI が生成するもの・道具を、色の意味で描き分けます
- 2：表と状態の札。「確かめた」「設計の段階」「確かめていない」の3つで、進み具合を示します
- 3：グラフ。棒・折れ線・割合・大きな数字を、ライブラリを使わずに SVG で描きます
- 4：カード。選べる道や、大切にすることを並べます
- 5：1ファイルで渡せます。CSS を HTML の中に持つので、メールやチャットでそのまま送れます。書体は Google Fonts から読むので、ネットにつながっていないときは近い書体で表示されます

## 入れ方

### Claude Code

```bash
git clone https://github.com/kenichiota0711/plain-sheet.git ~/.claude/skills/plain-sheet
```

### claude.ai・Claude Desktop

[Releases](https://github.com/kenichiota0711/plain-sheet/releases/latest) から `plain-sheet.zip` をダウンロードし、claude.ai のサイドバーの「Plugins」→「Add」→「Upload plugin」からアップロードします。先に、設定の Capabilities で「Code execution and file creation」をオンにしておきます。

緑の「Code」ボタンの zip は使いません。展開したフォルダの名前が `plain-sheet-main` になり、skill の名前と合わないためです。

## 使い方

Claude に、まとめたいことを渡して頼みます。

- 「このプロジェクトの概要を、plain-sheet で1枚の HTML にまとめて」
- 「この仕組みのワークフローを図解して」
- 「先月の数字を、グラフ入りのシートにして」

文書の言語は、頼んだ言葉に合わせます。

## 色やフォントを変えたいとき

このスタイルは、作者の好みの色と書体で作っています。自分の色にしたいときは、リポジトリをクローンして、`assets/plain-sheet.css` の `:root` の値を自由に書き換えてください。

| 変数 | 初期値 | 役割 |
|---|---|---|
| `--bg` | `#FAF8F2` | 地（紙の色） |
| `--ink` | `#1B1A15` | 文字・人が決めたこと |
| `--accent` | `#008CAF` | 戻る線・いま見てほしい場所 |
| `--accent-soft` | `#E1F1F6` | `--accent` を薄くした面（目印の面・確かめていない札） |
| `--tint-1`〜`--tint-4` | ベージュの4段 | 面・線 |
| `--gen` | `--tint-4` を 28% にした色 | AI や道具が生成したものの面 |

`--accent-soft` と `--gen` は、ほかの変数から計算していません。`--accent` や `--tint-4` を変えたら、この2つも合わせて書き換えます。全ての変数は [references/components.md](references/components.md) にあります。

書体を変えるときは、次の3つを書き換えます。

- 1：`--font`
- 2：英字だけの部分（見出しの上の小さな英字・図の番号・図の中の英字の札など7か所）。`font-family: "Inter", sans-serif` と直に書いてあるので、まとめて置き換えます
- 3：雛形（`assets/template.html`）の Google Fonts の `<link>`

雛形と見本は、1つ目の `<style>` に CSS の写しを持っています。`assets/plain-sheet.css` を書き換えたら、雛形の1つ目の `<style>` も同じ中身に置き換えます。

## 中身

```
SKILL.md                    skill の本体（手順・色の意味・組み方の決まり）
assets/plain-sheet.css      スタイルの全て
assets/template.html        書き始めの雛形
references/components.md    部品のクラスと書き方
references/diagrams.md      図解の描き方と、測って決めた寸法
references/charts.md        グラフの描き方
scripts/measure.mjs         見た目を測る道具
examples/                   見本
```

## 見た目を測る

```bash
node scripts/measure.mjs examples/newsletter-project.html
```

headless の Chrome で開き、本物の書体を読んだ状態で、図の箱の上下の余白・文字の重なり・ページの横のはみ出しを測ります。Node.js 22 以上と Google Chrome が要ります。追加のパッケージは要りません。Chrome が見つからないときは、`CHROME_PATH=<Chrome の場所>` を付けて流します。

測るのは崩れだけで、見た目の良し悪しは測りません。箱の左の余白や、図の外への描きはみ出しも見ていないので、`--shot page.png` で撮った画像を目でも確かめてください。

## バージョン

番号は `v<1桁目>.<2桁目>.<3桁目>` で、前の版で作ったシートに何が起きるかで上げる桁を決めます。変えたことは [Releases](https://github.com/kenichiota0711/plain-sheet/releases) に書きます。

| 変えたこと | 上げる桁 |
|---|---|
| 誤字・説明文・測る道具の直し。シートの見た目は変わらない | 3桁目（v1.0.0 → v1.0.1） |
| 部品・図・グラフを足す。前に作ったシートはそのまま | 2桁目（v1.0.1 → v1.1.0） |
| クラス名や色の役割を変える。前に作ったシートが崩れるか、意味が変わる | 1桁目（v1.4.2 → v2.0.0） |

claude.ai に入れたものは、アップロードした時点の写しです。新しい版が出たら、zip をダウンロードし直して入れ替えます。

## ライセンス

MIT。書体の Inter と Noto Sans JP は Google Fonts から読み込みます（SIL Open Font License）。

---

## English

plain-sheet is a Claude skill that turns a project, a workflow or your ongoing work into a single, self-contained HTML sheet: diagrams, tables, charts and cards in a quiet, paper-like style.

- Install for Claude Code: `git clone https://github.com/kenichiota0711/plain-sheet.git ~/.claude/skills/plain-sheet`
- For claude.ai or Claude Desktop, download `plain-sheet.zip` from [Releases](https://github.com/kenichiota0711/plain-sheet/releases/latest) and upload it under Plugins → Add → Upload plugin (enable "Code execution and file creation" first). Do not use the green "Code" button's zip: its folder is named `plain-sheet-main`, which does not match the skill name.
- Ask Claude, e.g. "Summarize this project as a one-page HTML sheet with plain-sheet."
- Want your own colors? Clone the repository and edit the values in `:root` of `assets/plain-sheet.css`. `--accent-soft` and `--gen` are not derived from the other colors, so update them together with `--accent` and `--tint-4`. To change fonts, also replace the seven `font-family: "Inter", sans-serif` declarations and the Google Fonts `<link>` in the template.
- Versions follow semantic versioning (`vMAJOR.MINOR.PATCH`); see Releases for what changed.
- Fonts load from Google Fonts; offline, the browser falls back to a similar font.
- `node scripts/measure.mjs <file.html>` checks the layout in headless Chrome (Node.js 22+ and Chrome).
- The guidance files are written in Japanese; Claude writes the sheet in the language you ask in.

License: MIT.
