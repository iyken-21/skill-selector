import { $, el, state, skillPlan, addRecipeOptions } from "./core.js";
import { setDraft } from "./chat.js";
import { loadRecent, openFileDialog, recentItem } from "./files.js";
import { searchable } from "./combo.js";

// 最初の画面に大きく出す種類と、書き出しの文
export const STARTERS = [
  { id: "exec-deck", title: "提案スライド", desc: "経営会議・顧客提案向け", draft: "次の内容で提案スライドを作ってください：" },
  { id: "talk-slides", title: "登壇スライド", desc: "勉強会・LT・カンファレンス", draft: "次のテーマで登壇スライドを作ってください：" },
  { id: "design-doc", title: "提案書・仕様書", desc: "読んで判断してもらう文書", draft: "次の内容で提案書を作ってください：" },
  { id: "explainer-page", title: "説明ページ", desc: "手順書・ガイド・紹介ページ", draft: "次のことを説明するページを作ってください：" },
  { id: "landing-page", title: "LP", desc: "プロダクト・サービスの紹介サイト", draft: "次のプロダクトの LP を作ってください：" },
  { id: "dashboard", title: "ダッシュボード", desc: "KPI・業務の数字を一覧に", draft: "次の数字を見るダッシュボードを作ってください：" },
  { id: "web-app-ui", title: "アプリの画面", desc: "Web アプリの画面案", draft: "次のような Web アプリの画面を作ってください：" },
  { id: "visual", title: "ポスター・一枚絵", desc: "告知・ビジュアル", draft: "次の内容でポスターを作ってください：" },
];

function pick(recipe, draft) {
  setDraft(draft ?? `${recipe.label}を作ってください：`, { id: recipe.id, label: recipe.label });
}

export function renderStart() {
  const recipes = state.config.catalog.recipes;
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const box = $("starters");
  box.innerHTML = "";
  for (const s of STARTERS) {
    const r = byId.get(s.id);
    if (!r) continue;
    const b = el("button", "starter");
    b.append(el("b", "", s.title), el("small", "", s.desc));
    b.title = `使うスキル: ${skillPlan(r.id).skills.join(" → ")}`;
    b.onclick = () => pick(r, s.draft);
    box.append(b);
  }
  const more = $("moreRecipes");
  more.innerHTML = "";
  const prompt = new Option("選ぶ…", "", true, true);
  prompt.disabled = true;
  more.add(prompt);
  addRecipeOptions(more, recipes, (r) => !STARTERS.some((s) => s.id === r.id));
}

async function renderRecent() {
  const list = $("startRecent");
  try {
    const files = (await loadRecent()).slice(0, 5);
    list.innerHTML = "";
    if (!files.length) list.append(el("li", "none", "最近のファイルはありません"));
    for (const f of files) list.append(recentItem(f));
  } catch (e) {
    list.innerHTML = "";
    list.append(el("li", "none", e.message));
  }
}

export function initStart() {
  searchable($("moreRecipes"));
  $("moreRecipes").addEventListener("change", (e) => {
    const r = state.config.catalog.recipes.find((x) => x.id === e.target.value);
    if (r) pick(r);
    e.target.value = "";
  });
  $("startOpen").addEventListener("click", openFileDialog);
  renderStart();
  renderRecent();
}
