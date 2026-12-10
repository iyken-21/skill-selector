import { recipeSummary, type ResolvedCatalog } from "./catalog.ts";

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
export interface ChatInput {
  message: string;
  file?: string;
  selection?: Selection;
  recipe?: string; // 最初のボタンか入力欄の上で選んだレシピ
  remake?: Remake;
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
  if (input.remake && recipe) {
    const r = input.remake;
    ctx.push(
      [
        `ベース \`${r.base}\` を元に、レシピ「${recipe.id}（${recipe.label}）」の形式で作り変えて \`${remakeOutput(r)}\` に保存してください。`,
        steps,
        r.theme ? `見た目は theme-factory の ${r.theme} テーマを使う。` : "",
        "ベースは書き換えない。内容（事実・数値・主張）は保ち、構成と見た目をレシピに合わせる。",
        r.extra ? `追加の要望: ${r.extra}` : "",
      ].filter(Boolean).join("\n"),
    );
  } else if (recipe) {
    ctx.push(`レシピ: ${recipe.id}（${recipe.label}）。${steps}`);
    if (input.file && /\.html?$/i.test(input.file)) {
      ctx.push(`\`${input.file}\` をこのレシピの手順で直す（同じファイルに保存）。事実・数値・主張は保ち、構成と見た目をレシピに合わせる。`);
    }
  }
  const head = ctx.join("\n");
  if (!input.message) return head;
  return head ? `${head}\n\n${input.message}` : input.message;
}

// この依頼でエージェントに見せるスキル
// 依頼文に書く手順（ツールの手順も含む）
function stepsFor(input: ChatInput, c: ResolvedCatalog): string[] {
  const recipe = c.recipes.find((r) => r.id === (input.remake?.recipe ?? input.recipe));
  if (!recipe) return c.pool;
  const theme = input.remake?.theme ? ["example-skills:theme-factory"] : [];
  return [...new Set([...recipe.steps, ...theme, ...c.always])].filter((n) => !c.disabled.includes(n));
}

// エージェントにスキルとして渡す名前（ツールの手順は渡せないので除く）
export function skillsFor(input: ChatInput, c: ResolvedCatalog): string[] {
  return stepsFor(input, c).filter((n) => !c.tools.includes(n));
}
