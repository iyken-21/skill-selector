import { $, el, api, state, on, emit, skillPlan, addRecipeOptions } from "./core.js";
import { currentFile, editPicked } from "./preview.js";
import { note, send } from "./chat.js";
import { searchable } from "./combo.js";
import { openReview, reviewRequest, reviewSetup, setQa, togglePick } from "./review.js";
import { openRemake, remakeOutput } from "./remake.js";
import { fillStyles, openLook, tasteOutput, tasteRequest } from "./look.js";
import { STARTERS } from "./start.js";

// 入力欄に書いた内容から、何をするか（添削・作り直し・テイスト・新しく作る）を読み取り、
// 入力欄の下に一行で見せる。ボタンで選ばせず、違えば「変える」「使わない」で直せる
const input = $("input");
const box = $("intent");
const PLACEHOLDER = {
  html: "やりたいことを書く。プレビューの一部を押すと、そこだけ直せます",
  picked: "この部分をどう変えるか書く（例: もっと短く）",
  create: "作りたいものを書く（例: 新サービスの提案スライド 10 枚）",
  recipe: "要望がなければ空のまま送る。このレシピの手順で整えます",
  running: "作業中でも次の依頼を書いて送れます。いまの作業のあとに順に送ります",
};

let dismissed = false; // 「使わない」を押した（入力欄を空にすると戻る）
let open = false; // 「変える」で詳しい選択を開いている
let choice = {}; // 「変える」で選び直した値
let lastKey = "";
let lastKind = null;

const isHtml = (f) => /\.html?$/i.test(f ?? "");
const recipes = () => state.config.catalog.recipes;

function detect(text) {
  if (state.selection) return null;
  const file = currentFile();
  if (!dismissed && file && text) {
    if (/添削|レビュー|チェックして/.test(text)) return "review";
    if (isHtml(file) && /テイスト|見た目を(変え|試)|雰囲気を変/.test(text)) return "taste";
    if (/作り直|作り替|作りかえ|作り変|版[をも]作|に作り直/.test(text)) return "remake";
  }
  if (!isHtml(file) || state.recipe) return "create";
  return null;
}

// 書いた中に出てくるレシピ・テーマ・デザイン
const words = (label) => label.split(/[・（）()\/、\s]+/).filter((w) => w.length >= 2);
function matchRecipe(text) {
  const starter = STARTERS.find((s) => text.includes(s.title));
  if (starter) return recipes().find((r) => r.id === starter.id);
  return recipes().find((r) => words(r.label).some((w) => text.includes(w)));
}
const matchTheme = (text) => state.config.catalog.themes.find((t) => text.includes(t.id) || text.includes(t.label));
function matchStyle(text) {
  const d = state.designs?.items.find((x) => text.includes(x.name));
  if (d) return "design:" + d.id;
  const t = matchTheme(text);
  return t ? "theme:" + t.id : "";
}

function plan(text) {
  const kind = detect(text);
  if (kind === "remake") {
    const recipe = recipes().find((r) => r.id === (choice.recipe ?? matchRecipe(text)?.id));
    return { kind, recipe, theme: choice.theme ?? matchTheme(text)?.id ?? "" };
  }
  if (kind === "taste") return { kind, style: choice.style ?? matchStyle(text) };
  return { kind };
}

// ---- 一行の説明と「変える」の中身 ----
function link(label, onClick) {
  const b = el("button", "link", label);
  b.type = "button";
  b.onclick = onClick;
  return b;
}
function chip(label, on, onClick) {
  const b = el("button", "chip" + (on ? " on" : ""), label);
  b.type = "button";
  b.onclick = onClick;
  return b;
}
function select(fill, value, onChange) {
  const s = el("select");
  fill(s);
  s.value = value;
  s.onchange = () => onChange(s);
  return s;
}
const rerender = () => { lastKey = ""; renderComposer(); };

function reviewLine(p, line, detail) {
  const file = currentFile();
  const { all, picked, qa } = reviewSetup(file);
  const names = all.filter((r) => picked.has(r.id)).map((r) => r.label);
  line.append(el("b", "", names.length ? `${names.length} 人で添削` : "添削者を選んでください"));
  line.append(`（${names.join("・")}${qa ? "、想定問答つき" : ""}）。資料は書き換えません。`);
  for (const r of all) detail.append(chip(r.label, picked.has(r.id), () => { togglePick(file, r.id); rerender(); }));
  detail.append(chip("想定問答も作る", qa, () => { setQa(!qa); rerender(); }), link("詳しく…", openReview));
}

function remakeLine(p, line, detail) {
  const { themes } = state.config.catalog;
  line.append(el("b", "", p.recipe ? `${p.recipe.label}として新しく作る` : "作り直す形式を選んでください"));
  line.append(`${p.theme ? `（テーマ: ${p.theme}）` : ""}。元のファイルは残します。`);
  const r = select((s) => { s.add(new Option("形式を選ぶ…", "")); addRecipeOptions(s, recipes()); }, p.recipe?.id ?? "", (s) => { choice.recipe = s.value; rerender(); });
  const t = select((s) => { s.add(new Option("テーマはおまかせ", "")); for (const x of themes) s.add(new Option(`${x.id} — ${x.label}`, x.id)); }, p.theme, (s) => { choice.theme = s.value; rerender(); });
  detail.append(r, t, link("詳しく…", () => openRemake(p.recipe?.id, p.theme)));
  searchable(r);
  searchable(t);
  if (p.recipe) detail.append(skillsText(skillPlan(p.recipe.id, p.theme).skills));
}

function tasteLine(p, line, detail) {
  const s = select(fillStyles, p.style, (x) => { choice.style = x.value; rerender(); });
  line.append(el("b", "", "見た目だけ変えた案を作る"), `（${s.selectedOptions[0]?.value ? s.selectedOptions[0].textContent : "おまかせ"}）。文章はそのまま、元のファイルも残します。`);
  detail.append(s, link("デザインを保存…", openLook));
  searchable(s);
}

function createLine(p, line, detail) {
  const recipe = state.recipe;
  const fix = Boolean(recipe) && isHtml(currentFile());
  const design = state.designs?.items.find((d) => d.id === state.designs.current);
  if (fix) line.append(el("b", "", `${recipe.label}の手順で、表示中のファイルを整える`));
  else {
    line.append(el("b", "", recipe ? `${recipe.label}として作る` : "おまかせで作る"));
    if (design) line.append(`（デザイン: ${design.name}）`);
  }
  const r = select((s) => { s.add(new Option("レシピなし（おまかせ）", "")); addRecipeOptions(s, recipes()); }, recipe?.id ?? "", (s) => {
    const x = recipes().find((y) => y.id === s.value);
    state.recipe = x ? { id: x.id, label: x.label } : null;
    rerender();
  });
  detail.append(r);
  searchable(r);
  const items = state.designs?.items ?? [];
  if (items.length) {
    const d = select((s) => { s.add(new Option("デザイン指定なし", "")); for (const x of items) s.add(new Option(`デザイン: ${x.name}`, x.id)); }, state.designs.current ?? "", async (s) => {
      try { state.designs = await api.post("/designs/current", { id: s.value }); emit("designs"); } catch (e) { note(e.message, true); }
    });
    d.title = "新しく作るとき・レシピで作るときに、この見た目に合わせる";
    detail.append(d);
  }
  const { skills } = skillPlan(recipe?.id);
  if (recipe) detail.append(skillsText(skills, fix ? "この順で直します: " : "使うスキル: "));
  else detail.append(el("span", "intent-note", `使えるスキル ${skills.length} 個から、AI が選びます`));
}

function skillsText(skills, lead = "使うスキル: ") {
  const t = el("span", "intent-note", lead);
  skills.forEach((s, i) => t.append(i ? " → " : "", el("code", "", s)));
  t.title = "設定の「スキル」「レシピ」で変えられます";
  return t;
}

const LINES = { review: reviewLine, remake: remakeLine, taste: tasteLine, create: createLine };

// 入力欄まわり（選んだ部分の札・読み取った依頼・入力欄の案内）を描き直す
export function renderComposer() {
  if (!state.config) return;
  const text = input.value.trim();
  if (!text) { dismissed = false; if (!open) choice = {}; }
  const sel = state.selection;
  $("pickedChip").hidden = !sel;
  $("pickedName").textContent = sel ? sel.label ?? sel.selector : "";
  $("pickedName").title = sel?.selector ?? "";
  const p = plan(text);
  if (p.kind !== lastKind) { open = false; lastKind = p.kind; } // 依頼の種類が変わったら詳細は閉じる
  input.placeholder = sel ? PLACEHOLDER.picked : state.running ? PLACEHOLDER.running : p.kind === "create" ? (state.recipe && isHtml(currentFile()) ? PLACEHOLDER.recipe : PLACEHOLDER.create) : PLACEHOLDER.html;
  const key = JSON.stringify([p.kind, p.recipe?.id, p.theme, p.style, open, state.recipe?.id, state.designs?.current, currentFile()]);
  if (key === lastKey) return;
  lastKey = key;
  box.innerHTML = "";
  box.hidden = !p.kind;
  if (!p.kind) return;
  const line = el("div", "intent-line");
  const detail = el("div", "detail");
  LINES[p.kind](p, line, detail);
  line.append(" ", link(open ? "閉じる" : "変える", () => { open = !open; rerender(); }));
  if (p.kind !== "create") line.append(" ", link("使わない", () => { dismissed = true; open = false; rerender(); }));
  box.append(line);
  detail.hidden = !open;
  box.append(detail);
}

// 送る: 読み取った依頼に合わせて送り分ける
export function submit(text) {
  const p = plan(text);
  const file = currentFile();
  const reset = () => { dismissed = false; open = false; choice = {}; lastKey = ""; };
  if (p.kind === "review") {
    const context = text.replace(/(を|で)?(添削|レビュー|チェック)(して(ください)?|お願いします?|する)?[。．.!！]?/g, "").trim() || undefined;
    const review = reviewRequest(file, context);
    if (!review) { openReview(); return false; }
    reset();
    send({ review, openWhenReady: review.output });
  } else if (p.kind === "remake") {
    if (!p.recipe) { openRemake(undefined, p.theme); return false; }
    reset();
    send({ remake: { base: file, recipe: p.recipe.id, recipeLabel: p.recipe.label, theme: p.theme || undefined, extra: text }, openWhenReady: remakeOutput(file, p.recipe.id, p.theme) });
  } else if (p.kind === "taste") {
    const s = el("select");
    fillStyles(s);
    s.value = p.style;
    const taste = tasteRequest(s.selectedOptions[0], text);
    reset();
    send({ taste, openWhenReady: tasteOutput(taste.file) });
  } else {
    reset();
    send({ message: text });
  }
  return true;
}

export function initIntent() {
  input.addEventListener("input", renderComposer);
  on("config", rerender); // 添削者やレシピを設定で変えたら、選択肢を作り直す
  $("editPicked").addEventListener("click", editPicked);
  $("unpick").addEventListener("click", () => {
    state.selection = null;
    emit("selection");
    renderComposer();
    input.focus();
  });
}
