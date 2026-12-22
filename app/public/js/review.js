import { $, api, el, emit, on, state } from "./core.js";
import { currentFile, isDerived } from "./preview.js";
import { send, note } from "./chat.js";
import { bot, botColor } from "./crew.js";

const PENCIL = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.3 1.9a1.5 1.5 0 0 1 2.1 0l.7.7a1.5 1.5 0 0 1 0 2.1L5.6 13.2 2 14l.8-3.6z"/></svg>`;

// サーバー側の reviewOutput と同じ規則
const outputName = (file) => file.replace(/\.(html?|md|markdown|txt|pdf)$/i, "") + ".review.md";
const qaName = (file) => outputName(file).replace(/\.review\.md$/, ".qa.md");
const sheetName = (file) => outputName(file).replace(/\.review\.md$/, ".explain.html");
const QA_KEY = "app.reviewQa";

// 資料ごとに、前回選んだ添削者を覚えておく
const PICKS_KEY = "app.reviewPicks";
const MAX_PICKS = 200;
const readPicks = () => {
  try { return JSON.parse(localStorage.getItem(PICKS_KEY)) ?? {}; } catch { return {}; }
};
function savePicks(file, ids) {
  const all = readPicks();
  delete all[file];
  all[file] = ids;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PICKS))) delete all[k];
  localStorage.setItem(PICKS_KEY, JSON.stringify(all));
}

const reviewers = () => state.config.catalog.reviewers ?? [];
let picked = new Set();
let editing = null; // 編集中の添削者（新規なら null 以外の空の形）

function loadPicks(file) {
  const saved = file && readPicks()[file];
  const known = new Set(reviewers().map((r) => r.id));
  picked = new Set(saved ? saved.filter((id) => known.has(id)) : reviewers().filter((r) => r.default).map((r) => r.id));
}

function update() {
  const f = currentFile();
  $("rvFile").textContent = f || "未選択";
  $("rvOut").textContent = f ? outputName(f) : "—";
  $("rvQaOut").textContent = f ? qaName(f) : "—";
  const why = !f ? "先に添削するファイルを開いてください" : !picked.size ? "添削者を 1 人以上選んでください" : "";
  $("rvWhy").textContent = why;
  $("rvRun").disabled = Boolean(why);
  $("rvRun").textContent = picked.size ? `${picked.size} 人で添削する` : "添削する";
}

export function fillReviewers() {
  const box = $("rvReviewers");
  box.innerHTML = "";
  reviewers().forEach((r, i) => {
    const input = el("input");
    input.type = "checkbox";
    input.value = r.id;
    input.checked = picked.has(r.id);
    input.addEventListener("change", () => {
      if (input.checked) picked.add(r.id);
      else picked.delete(r.id);
      update();
    });
    const card = el("label", "reviewer");
    card.title = [r.persona, r.focus].filter(Boolean).join("\n");
    const name = el("b", "", r.label);
    if (!r.builtin) name.append(el("small", "tag", "追加"));
    else if (r.edited) name.append(el("small", "tag", "編集済み"));
    if (r.sheet) name.append(el("small", "tag", "解説シート"));
    const edit = el("button", "rv-edit");
    edit.type = "button";
    edit.title = "人物像を編集";
    edit.setAttribute("aria-label", `${r.label}の人物像を編集`);
    edit.innerHTML = PENCIL;
    edit.addEventListener("click", (e) => {
      e.preventDefault();
      openEditor(r);
    });
    card.append(input, bot(botColor(i)), name, el("span", "rv-desc", r.persona || r.focus), edit);
    box.append(card);
  });
  const add = el("button", "reviewer rv-add");
  add.type = "button";
  add.append(el("span", "plus", "＋"), el("b", "", "添削者を追加"), el("span", "rv-desc", "人物像を決めて作る"));
  add.addEventListener("click", () => openEditor(null));
  box.append(add);
  update();
}

// ---- 添削者の編集 ----
function openEditor(r) {
  editing = r ?? { id: "", builtin: false, edited: false };
  $("rdTitle").textContent = r ? `添削者を編集: ${r.label}` : "添削者を追加";
  $("rdLabel").value = r?.label ?? "";
  $("rdPersona").value = r?.persona ?? "";
  $("rdFocus").value = r?.focus ?? "";
  $("rdDefault").checked = Boolean(r?.default);
  $("rdRemove").hidden = !r || (r.builtin && !r.edited);
  $("rdExport").hidden = !r;
  $("rdRemove").textContent = r?.builtin ? "最初の設定に戻す" : "削除";
  showMsg($("rdError"), "", true);
  $("reviewerDialog").showModal();
  $("rdLabel").focus();
}

async function saveReviewers(list) {
  try {
    state.config = await api.put("/settings", { ...structuredClone(state.config.settings), reviewers: list });
    $("reviewerDialog").close();
    emit("config");
  } catch (e) {
    showMsg($("rdError"), e.message, true);
  }
}

function saveEditor() {
  const mine = state.config.settings.reviewers ?? [];
  const id = editing.id || `my-${Date.now().toString(36)}`;
  const prev = mine.find((r) => r.id === id);
  const entry = {
    id,
    label: $("rdLabel").value.trim(),
    persona: $("rdPersona").value.trim(),
    focus: $("rdFocus").value.trim(),
    default: $("rdDefault").checked,
    ...(prev?.skills ? { skills: prev.skills } : {}),
  };
  if (!entry.label || !entry.focus) return showMsg($("rdError"), "名前と見るところを書いてください", true);
  if (!editing.id) picked.add(id);
  saveReviewers(prev ? mine.map((r) => (r.id === id ? entry : r)) : [...mine, entry]);
}

function removeEditor() {
  const mine = state.config.settings.reviewers ?? [];
  if (!editing.builtin) picked.delete(editing.id);
  saveReviewers(mine.filter((r) => r.id !== editing.id));
}

// ---- テンプレートとして書き出す・読み込む ----
const MAX_TEMPLATE_BYTES = 1_000_000;

function showMsg(box, text, isError = false) {
  box.textContent = text;
  box.classList.toggle("err", isError);
  box.classList.toggle("done", !isError);
}
const shareMsg = (text, isError) => showMsg($("rvShareMsg"), text, isError);

async function exportReviewers(ids, box) {
  try {
    const { path } = await api.post("/reviewers/export", { ids });
    showMsg(box, `書き出しました: ${path}`);
  } catch (e) {
    showMsg(box, e.message, true);
  }
}

async function importTemplate(file) {
  try {
    if (file.size > MAX_TEMPLATE_BYTES) throw new Error("ファイルが大きすぎます");
    let template;
    try { template = JSON.parse(await file.text()); } catch { throw new Error("JSON として読めません"); }
    const r = await api.post("/reviewers/import", { template });
    state.config = await api.get("/config");
    emit("config");
    fillReviewers();
    const parts = [r.added && `${r.added} 人を追加`, r.updated && `${r.updated} 人を更新`, r.skipped && `${r.skipped} 人は同じなので飛ばしました`].filter(Boolean);
    shareMsg(`${file.name} を読み込みました（${parts.join("、")}）`);
  } catch (e) {
    shareMsg(e.message, true);
  }
}

export function openReview() {
  loadPicks(currentFile());
  shareMsg("");
  fillReviewers();
  $("rvQa").checked = localStorage.getItem(QA_KEY) === "1";
  $("reviewDialog").showModal();
}

// 入力欄の下で使う: 添削者と想定問答の選び方（選び直すとすぐ覚える）
export function reviewSetup(file) {
  loadPicks(file);
  return { all: reviewers(), picked, qa: localStorage.getItem(QA_KEY) === "1" };
}
export function togglePick(file, id) {
  loadPicks(file);
  if (picked.has(id)) picked.delete(id);
  else picked.add(id);
  savePicks(file, [...picked]);
}
export const setQa = (on) => localStorage.setItem(QA_KEY, on ? "1" : "0");

// 送る依頼の形（添削者を選んでいなければ null）
export function reviewRequest(file, context, qa = localStorage.getItem(QA_KEY) === "1") {
  loadPicks(file);
  const chosen = reviewers().filter((r) => picked.has(r.id));
  if (!file || !chosen.length) return null;
  savePicks(file, chosen.map((r) => r.id));
  const output = outputName(file);
  return { file, reviewers: chosen.map((r) => r.id), labels: chosen.map((r) => r.label), context, output, qa, qaOutput: qa ? qaName(file) : undefined, sheetOutput: chosen.some((r) => r.sheet) ? sheetName(file) : undefined };
}

export function initReview() {
  // ツールバーの「添削」: 資料を開いているときだけ出す（添削の結果のファイルは除く）
  $("reviewBtn").addEventListener("click", openReview);
  on("file", () => { const f = currentFile(); $("reviewBtn").hidden = !f || isDerived(f); });
  $("rdSave").addEventListener("click", saveEditor);
  $("rdRemove").addEventListener("click", removeEditor);
  $("rdExport").addEventListener("click", () => exportReviewers([editing.id], $("rdError")));
  $("rvExport").addEventListener("click", () => exportReviewers(reviewers().map((r) => r.id), $("rvShareMsg")));
  $("rvImport").addEventListener("click", () => $("rvImportFile").click());
  $("rvImportFile").addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) importTemplate(file);
  });
  $("rvRun").addEventListener("click", () => {
    const file = currentFile();
    if (file) savePicks(file, [...picked]);
    const qa = $("rvQa").checked;
    setQa(qa);
    const review = reviewRequest(file, $("rvContext").value.trim() || undefined, qa);
    if (!review) return note("ファイルと添削者を選んでください", true);
    $("reviewDialog").close();
    send({ review, openWhenReady: review.output });
  });
}
