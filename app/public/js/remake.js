import { $, el, state, on, skillPlan, addRecipeOptions } from "./core.js";
import { currentFile } from "./preview.js";
import { send, note } from "./chat.js";
import { openFileDialog } from "./files.js";
import { searchable } from "./combo.js";

const recipe = () => state.config.catalog.recipes.find((r) => r.id === $("rmRecipe").value);

// サーバー側の remakeOutput と同じ規則
export const remakeOutput = (base, recipeId, theme) =>
  base.replace(/\.(html?|md|markdown|txt)$/i, "") + "." + recipeId + (theme ? "." + theme : "") + ".html";

function base() {
  return currentFile() || state.base;
}

function update() {
  const b = base();
  const r = recipe();
  $("rmBase").textContent = b || "未選択";
  const steps = $("rmSteps");
  steps.innerHTML = "";
  steps.append("使うスキル: ");
  if (r) for (const s of skillPlan(r.id, $("rmTheme").value).skills) steps.append(el("span", "step", s));
  $("rmOut").textContent = b && r ? remakeOutput(b, r.id, $("rmTheme").value) : "—";
  $("rmRun").disabled = !b || !r;
}

export function fillRemakeOptions() {
  const { recipes, themes } = state.config.catalog;
  const cur = $("rmRecipe").value;
  $("rmRecipe").innerHTML = "";
  addRecipeOptions($("rmRecipe"), recipes);
  if (cur) $("rmRecipe").value = cur;
  const theme = $("rmTheme");
  theme.length = 1;
  for (const t of themes) theme.add(new Option(`${t.id} — ${t.label}`, t.id));
}

export function openRemake(recipeId, theme) {
  if (recipeId) $("rmRecipe").value = recipeId;
  if (theme !== undefined) $("rmTheme").value = theme;
  update();
  $("remakeDialog").showModal();
}

export function initRemake() {
  for (const id of ["rmRecipe", "rmTheme"]) {
    searchable($(id));
    $(id).addEventListener("change", update);
  }
  $("remakeBtn").addEventListener("click", () => openRemake());
  on("file", () => { $("remakeBtn").hidden = !currentFile(); });
  $("rmPickBase").addEventListener("click", () => {
    $("remakeDialog").close();
    openFileDialog();
  });
  $("rmRun").addEventListener("click", () => {
    const b = base();
    const r = recipe();
    if (!b || !r) return note("元のファイルと形式を選んでください", true);
    const theme = $("rmTheme").value || undefined;
    const extra = $("rmExtra").value.trim() || undefined;
    $("remakeDialog").close();
    $("rmExtra").value = "";
    send({
      remake: { base: b, recipe: r.id, recipeLabel: r.label, theme, extra },
      openWhenReady: remakeOutput(b, r.id, theme),
    });
  });
}
