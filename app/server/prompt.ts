import { recipeSummary, type ResolvedCatalog } from "./catalog.ts";
import { PYTHON, PYTHON3, PYTHON_VENV } from "./paths.ts";
import { tasteOutput } from "./taste.ts";
import type { Design } from "./designs.ts";

// エージェントへの指示と、依頼文の組み立て（エンジンによらず共通）

export function systemAppend(c: ResolvedCatalog): string {
  return `
あなたは資料制作スタジオで動いている。ユーザーは左のチャットと右のプレビュー（作業フォルダ内の HTML を表示し、保存すると自動で再読込）を使っている。
- 成果物は作業フォルダ直下に、単体で開ける HTML として作る（CSS/JS はインライン可。外部 CDN は最小限）。スライドは 1 ファイル内に複数スライドを縦に並べる形を基本にする。
- 新しく作るときは、下のレシピから依頼に合うものを選び、その順にスキルを使う。依頼にレシピが指定されていればそれに従う。確認が必要ならチャット本文で短く聞く。
- 依頼に「選択中の要素」が付いていたら、その要素を対象に変更する。関係ない箇所は変えない。
- 変更後は何を変えたかを 1〜3 行で報告する。長い説明はしない。
- 「ベース」を元に作り変える依頼では、ベースは書き換えず、指定された新しいファイルに出力する。事実・数値・固有名詞・主張は変えない。構成・見出し・分量・見た目はレシピに合わせて組み替えてよい。
- 表示中のファイルやベースが Markdown / テキストのときは、それを素材として読み、新しい HTML を作る。元のファイルは書き換えない。
- スキルの Python スクリプトは \`${PYTHON}\` で動かす。これがない・ライブラリが足りないときは \`${PYTHON3} -m venv "${PYTHON_VENV}"\` で作り、その中の pip で入れる（OS 全体や --user には入れない）。${PYTHON3} 自体がなければ、その旨をユーザーに伝えて Python を使わない手順で進める。
${c.always.length ? `- どの依頼でも次のスキルを使う（レシピの有無によらない）: ${c.always.join(", ")}\n` : ""}
レシピ（id（用途）: 使うスキルの順）:
${recipeSummary(c)}
`.trim();
}

export interface Selection {
  selector: string;
  html?: string;
}
export interface Remake {
  base: string;
  recipe: string;
  theme?: string;
  extra?: string;
}
export interface Review {
  file: string;
  reviewers: string[]; // カタログの観点の id
  context?: string; // 誰に・何のために見せる資料か
  qa?: boolean; // 想定問答集も作る
}
// 見た目だけを変えた案を作る依頼
export interface Taste {
  file: string;
  theme?: string;
  extra?: string;
}
export interface ChatInput {
  message: string;
  file?: string;
  selection?: Selection;
  recipe?: string; // 最初のボタンか入力欄の上で選んだレシピ
  remake?: Remake;
  review?: Review;
  taste?: Taste;
  design?: Pick<Design, "name" | "css" | "links">; // 見た目の手本にする保存したデザイン
  images?: string[]; // 会話に添えた画像（作業フォルダからの相対パス）
}

// 添削の観点ごとのサブエージェント（Claude の agents に渡す）
export interface SubAgent {
  description: string;
  prompt: string;
  tools: string[];
  skills?: string[];
}

// 添削のまとめの保存先: 元の名前.review.md
export function reviewOutput(file: string): string {
  return file.replace(/\.(html?|md|markdown|txt|pdf)$/i, "") + ".review.md";
}

// 想定問答集の保存先: 元の名前.qa.md
export function qaOutput(file: string): string {
  return reviewOutput(file).replace(/\.review\.md$/, ".qa.md");
}

// 指摘の場所をプレビューに重ねるための一覧: 元の名前.review.json
export function reviewNotesOutput(file: string): string {
  return reviewOutput(file).replace(/\.review\.md$/, ".review.json");
}

// 解説役が作る解説シートの保存先: 元の名前.explain.html
export function explainOutput(file: string): string {
  return reviewOutput(file).replace(/\.review\.md$/, ".explain.html");
}

// 解説シートを作る添削者への指示。資料を書き換えないよう、書いてよいファイルを 1 つに絞る
function sheetRules(file: string): string[] {
  const out = explainOutput(file);
  return [
    `- 渡されたファイルは書き換えない。書いてよいのは解説シート \`${out}\` だけ。`,
    `- まず資料を最後まで読む。次に、資料を読んでいない人に説明するつもりで、plain-sheet スキルの手順で 1 枚の解説シートを作り \`${out}\` に保存する。資料に書いてあることだけを使い、足りない所は推測で埋めず、シートに「資料からは分からない」と書く。`,
    "- シートを作り終えたら、シートと資料を比べる。説明に詰まった所、図にしようとして構造が崩れた所、資料の結論とシートの結論がずれた所を指摘にする。",
  ];
}

const reviewersOf = (r: Review, c: ResolvedCatalog) => c.reviewers.filter((v) => r.reviewers.includes(v.id));

export function reviewAgents(input: ChatInput, c: ResolvedCatalog): Record<string, SubAgent> {
  const review = input.review;
  if (!review) return {};
  return Object.fromEntries(
    reviewersOf(review, c).map((v) => [
      `reviewer-${v.id}`,
      {
        description: `資料を「${v.label}」の観点で添削する`,
        prompt: [
          `あなたは資料の添削者で、担当は「${v.label}」の観点。${v.focus}`,
          v.persona ? `- 人物像: ${v.persona}。この人物になりきって読み、意見も指摘もこの人物の口調で書く。` : "",
          ...(v.sheet ? sheetRules(review.file) : ["- 渡されたファイルを最後まで読み、担当の観点だけで評価する。ファイルは書き換えない。"]),
          "- 読みながら、資料の中身について思ったことを短い意見（1〜2 文。くだけた口調でよく、担当の観点らしい言い方で）として、ツールを使う合間に書く。意見の行は「意見: 」で始める。何を読む・どこを探すといった作業の段取りは書かない。長いファイルは Read の offset と limit で区切って読み、区切りごとに意見を書く。",
          "- 最後の返答は次の形にする。「## 意見」に、ひとことの感想を 3〜5 行（1 行に 1 つ）。続けて「## 指摘」に、この観点での総評 1 行と 10 点満点の点数、そのあと指摘の一覧。",
          "- 指摘は具体的に書く。場所（スライド番号や見出し）、問題、なぜ問題か、どう直すか（書き換え案があれば添える）を 1 件ずつ。",
          "- 指摘ごとに「引用: 」の行を添え、その場所に資料で実際に書かれている文字を 8〜30 字そのまま写す（言い換えない・省略しない・1 つの要素の中から取る）。資料全体や、文字のない図への指摘なら「引用: なし」と書く。",
          "- 重要度を 高・中・低 で付け、高いものから並べる。多くても 8 件まで。良い点も 1〜2 行で添える。",
          review.qa
            ? "- 最後に「## 想定質問」に、この人物が発表や説明のあとに聞きそうな質問を 2〜4 件書く。質問はこの人物の口調で書き、それぞれに資料から言える答えの要点と、その根拠になる場所を添える。資料だけでは答えられない質問には「要準備」と付け、何を調べ・用意すればよいかを書く。"
            : "",
        ].filter(Boolean).join("\n"),
        tools: ["Read", "Glob", "Grep", "WebSearch", "WebFetch", ...(v.sheet ? ["Write", "Edit", "Bash"] : [])],
        ...(v.skills?.length ? { skills: v.skills } : {}),
      },
    ]),
  );
}

function reviewPrompt(r: Review, c: ResolvedCatalog): string {
  const views = reviewersOf(r, c);
  const sheet = views.some((v) => v.sheet) ? explainOutput(r.file) : "";
  return [
    `\`${r.file}\` を添削してください。資料は書き換えません。${sheet ? `ただし解説シート \`${sheet}\` は書いてかまいません。` : ""}`,
    r.context ? `資料の前提（誰に・何のために見せるか）: ${r.context}` : "",
    "観点（サブエージェント名: 観点）:",
    ...views.map((v) => `- reviewer-${v.id}: ${v.label}。${v.focus}${v.sheet ? `。plain-sheet スキルで解説シートを \`${sheet}\` に作る` : ""}`),
    "",
    "手順:",
    "1. Agent ツールで、観点ごとのサブエージェントを 1 回の応答でまとめて呼び、並列に評価させる。それぞれにファイルのパスと資料の前提を渡す。Agent ツールが使えないときは、観点ごとに順に自分で評価する。",
    "2. 各観点の指摘を突き合わせる。重なる指摘はまとめ、食い違う指摘はどちらを採るか理由を添えて決める。",
    `3. まとめを \`${reviewOutput(r.file)}\` に Markdown で保存する。構成: 総評（2〜3 行）／観点ごとの点数と総評の表／直す点の一覧（番号付き、優先度順。場所・問題・直し方・どの観点からの指摘か）／直さなくてよい指摘とその理由。${sheet ? `総評の下に、解説シート \`${sheet}\` を作ったことと、シートにして分かった伝わり方のずれを 1〜2 行で書く。` : ""}`,
    `4. 直す点の一覧と同じ番号・順で、\`${reviewNotesOutput(r.file)}\` に JSON の配列も保存する。各要素は {"no": 番号, "reviewers": [指摘した観点のサブエージェント名から reviewer- を除いた id], "priority": "高"|"中"|"低", "quote": 添削者の引用をそのまま（なしなら ""）, "problem": 問題を 1〜2 文, "fix": 直し方を 1〜2 文}。直さなくてよい指摘は入れない。`,
    r.qa
      ? `5. 各観点の「想定質問」を集め、想定問答集を \`${qaOutput(r.file)}\` に Markdown で保存する。似た質問はまとめ、話題ごとに分ける。各問は「Q（誰が聞きそうか）」「答え方（30 秒で話せる長さ。資料のどこを根拠にするか）」「切り返し（重ねて聞かれたときの答え）」の形にする。資料だけでは答えられない問いには「要準備」と付けて準備することを書き、冒頭に要準備の問いの一覧を置く。`
      : "",
    `${r.qa ? 6 : 5}. チャットには、総評と、優先度の高い直す点を 5 件まで短く書く。${r.qa ? "想定問答集を作ったことと、要準備の問いの数も書く。" : ""}${sheet ? "解説シートを作ったことも書く。" : ""}最後に「このまとめで直す」を押すと反映できると 1 行で伝える。`,
  ].filter((l) => l !== "").join("\n");
}

function designPrompt(d: NonNullable<ChatInput["design"]>): string {
  return [
    `見た目は保存したデザイン「${d.name}」に合わせる。次の CSS の配色・書体・文字の大きさの比・余白・見出しや表や囲みの形を再現する。クラス名や HTML の構造は合わせなくてよく、内容に合わない部品は使わない。`,
    d.links.length ? `外部の stylesheet（書体など）: ${d.links.join(" ")}` : "",
    "```css\n" + d.css + "\n```",
  ].filter(Boolean).join("\n");
}

function tastePrompt(t: Taste, design: ChatInput["design"]): string {
  const out = tasteOutput(t.file);
  const how = t.theme ? `theme-factory の ${t.theme} テーマにする。` : design ? "" : "今と違うテイストを 1 つ選んで作る（どんなテイストにしたかを返答に 1 行で書く）。";
  return [
    `\`${t.file}\` の見た目だけを変えた案を \`${out}\` に保存してください。\`${t.file}\` は書き換えない。${how}`,
    "- 文章・数値・見出し・項目の数と順番・スライドの枚数と順番は一字も変えない。文字を足したり削ったりしない（装飾の記号やアイコンも本文に足さない）。",
    "- 変えてよいのは CSS（配色・書体・文字の大きさ・余白・背景・罫線・角丸・影・装飾）と、見た目のために要素を包む入れ物だけ。",
    "- 返答には、どう変えたかを 1〜2 行で書く。",
    t.extra ? `追加の要望: ${t.extra}` : "",
  ].filter(Boolean).join("\n");
}

// 作り変えの出力ファイル名: 元の名前.レシピ[.テーマ].html
export function remakeOutput(r: Remake): string {
  return r.base.replace(/\.(html?|md|markdown|txt)$/i, "") + "." + r.recipe + (r.theme ? "." + r.theme : "") + ".html";
}

export function buildPrompt(input: ChatInput, c: ResolvedCatalog): string {
  const ctx: string[] = [];
  if (input.file) ctx.push(`表示中のファイル: ${input.file}`);
  if (input.selection) {
    ctx.push(`選択中の要素: ${input.selection.selector}`);
    if (input.selection.html) ctx.push("要素の HTML（抜粋）:\n```html\n" + input.selection.html + "\n```");
  }
  const recipe = c.recipes.find((r) => r.id === (input.remake?.recipe ?? input.recipe));
  const steps = `使うスキル（順に）: ${stepsFor(input, c).join(", ")}`;
  if (input.review) {
    ctx.push(reviewPrompt(input.review, c));
  } else if (input.taste) {
    ctx.push(tastePrompt(input.taste, input.design));
  } else if (input.remake && recipe) {
    const r = input.remake;
    ctx.push(
      [
        `ベース \`${r.base}\` を元に、レシピ「${recipe.id}（${recipe.label}）」の形式で作り変えて \`${remakeOutput(r)}\` に保存してください。`,
        steps,
        recipe.note ?? "",
        r.theme ? `見た目は theme-factory の ${r.theme} テーマを使う。` : "",
        "ベースは書き換えない。内容（事実・数値・主張）は保ち、構成と見た目をレシピに合わせる。",
        r.extra ? `追加の要望: ${r.extra}` : "",
      ].filter(Boolean).join("\n"),
    );
  } else if (recipe) {
    ctx.push(`レシピ: ${recipe.id}（${recipe.label}）。${steps}${recipe.note ? `\n${recipe.note}` : ""}`);
    if (input.file && /\.html?$/i.test(input.file)) {
      ctx.push(`\`${input.file}\` をこのレシピの手順で直す（同じファイルに保存）。事実・数値・主張は保ち、構成と見た目をレシピに合わせる。`);
    }
  }
  if (input.design && !input.review) ctx.push(designPrompt(input.design));
  if (input.images) ctx.push(imagesPrompt(input.images));
  const head = ctx.join("\n");
  if (!input.message) return head;
  return head ? `${head}\n\n${input.message}` : input.message;
}

// 添えた画像は、資料に差し込むものか参考に見せるものかを依頼文から判断してもらう
function imagesPrompt(images: string[]): string {
  return [
    `添えた画像（作業フォルダからの相対パス）: ${images.map((p) => `\`${p}\``).join(", ")}`,
    "まず画像を開いて中身を確かめる。資料に差し込むのか、見た目や内容の参考にするのかは依頼文から判断する。",
    "差し込むときは、画像を動かさず、資料のファイルから見た相対パスで参照する。参考にするだけのときは、資料に画像を入れない。",
  ].join("\n");
}

// この依頼でエージェントに見せるスキル
// 依頼文に書く手順（ツールの手順も含む）
function stepsFor(input: ChatInput, c: ResolvedCatalog): string[] {
  if (input.review) return c.always.filter((n) => !c.disabled.includes(n));
  if (input.taste) return [...new Set([...(input.taste.theme ? ["example-skills:theme-factory"] : []), ...c.always])].filter((n) => !c.disabled.includes(n));
  const recipe = c.recipes.find((r) => r.id === (input.remake?.recipe ?? input.recipe));
  if (!recipe) return c.pool;
  const theme = input.remake?.theme ? ["example-skills:theme-factory"] : [];
  return [...new Set([...recipe.steps, ...theme, ...c.always])].filter((n) => !c.disabled.includes(n));
}

// エージェントにスキルとして渡す名前（ツールの手順は渡せないので除く）
export function skillsFor(input: ChatInput, c: ResolvedCatalog): string[] {
  return stepsFor(input, c).filter((n) => !c.tools.includes(n));
}
