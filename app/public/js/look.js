import { $, el, api, state, on, emit } from "./core.js";
import { currentFile, loadFile, refreshFiles } from "./preview.js";
import { addUndo, note, send } from "./chat.js";
import { searchable } from "./combo.js";

// 見た目: テイストの案を作って見比べる・見た目をデザインとして保存する
const isHtml = (f) => /\.html?$/i.test(f ?? "");
const isTaste = (f) => /\.taste\.html$/i.test(f ?? "");
// サーバー側の tasteOutput / tasteOriginal と同じ規則（案を表示中なら元を対象にする）
const originalOf = (f) => (isTaste(f) ? f.replace(/\.taste\.html$/i, ".html") : f);
export const tasteOutput = (f) => f.replace(/\.html?$/i, "") + ".taste.html";

export async function loadDesigns() {
  try {
    state.designs = await api.get("/designs");
  } catch (e) {
    note(`保存したデザインを読めませんでした: ${e.message}`, true);
    state.designs = { current: "", items: [] };
  }
  emit("designs");
}

// ---- ダイアログ ----
export function fillStyles(sel = $("lkStyle")) {
  const cur = sel.value;
  sel.innerHTML = "";
  sel.add(new Option("おまかせ（今と違うテイストを 1 つ）", ""));
  const items = state.designs?.items ?? [];
  if (items.length) {
    const g = Object.assign(el("optgroup"), { label: "保存したデザイン" });
    for (const d of items) g.append(new Option(d.name, "design:" + d.id));
    sel.append(g);
  }
  const g = Object.assign(el("optgroup"), { label: "テーマ" });
  for (const t of state.config.catalog.themes) g.append(new Option(`${t.id} — ${t.label}`, "theme:" + t.id));
  sel.append(g);
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
}

function swatches(colors) {
  const box = el("span", "lk-swatches");
  for (const c of colors) {
    const s = el("span", "lk-swatch");
    s.style.background = c;
    s.title = c;
    box.append(s);
  }
  return box;
}

function renderList() {
  const list = $("lkList");
  list.innerHTML = "";
  const { current = "", items = [] } = state.designs ?? {};
  if (!items.length) return list.append(el("li", "none", "まだありません"));
  for (const d of items) {
    const li = el("li", d.id === current ? "on" : "");
    const info = el("div", "lk-info");
    info.append(el("b", "", d.name), el("span", "lk-meta", [d.fonts.join("・"), `元: ${d.source}`].filter(Boolean).join(" / ")));
    const use = el("button", d.id === current ? "on" : "", d.id === current ? "使用中" : "使う");
    use.title = d.id === current ? "押すと使わなくなります" : "新しく作るときにこの見た目に合わせる";
    use.onclick = () => updateDesigns("/designs/current", { id: d.id === current ? "" : d.id });
    const del = el("button", "ghost", "削除");
    del.onclick = () => updateDesigns("/designs/remove", { id: d.id });
    li.append(swatches(d.colors), info, use, del);
    list.append(li);
  }
}

async function updateDesigns(url, body) {
  try {
    state.designs = await api.post(url, body);
    emit("designs");
  } catch (e) {
    note(e.message, true);
  }
}

function updateDialog() {
  const file = originalOf(currentFile());
  const html = isHtml(file);
  $("lkFile").textContent = file || "未選択";
  $("lkNotHtml").hidden = html;
  $("lkOut").textContent = html ? tasteOutput(file) : "—";
  $("lkTry").disabled = !html;
  $("lkSave").disabled = !html;
  if (!$("lkName").value && html) $("lkName").value = file.split("/").pop().replace(/\.html?$/i, "").slice(0, 40);
  fillStyles();
  renderList();
}

export function openLook() {
  $("lkName").value = "";
  updateDialog();
  $("lookDialog").showModal();
}

// 選んだテイスト（option）から、送る依頼の形を作る
export function tasteRequest(opt, extra) {
  const file = originalOf(currentFile());
  const [kind, id] = opt?.value.split(":") ?? [];
  return {
    file,
    theme: kind === "theme" ? id : undefined,
    design: kind === "design" ? id : undefined,
    label: opt?.value ? opt.textContent : "おまかせ",
    extra: extra || undefined,
  };
}

function tryTaste() {
  const taste = tasteRequest($("lkStyle").selectedOptions[0], $("lkExtra").value.trim());
  $("lookDialog").close();
  $("lkExtra").value = "";
  send({ taste, openWhenReady: tasteOutput(taste.file) });
}

async function saveDesign() {
  const name = $("lkName").value.trim();
  if (!name) return $("lkName").focus();
  try {
    const d = await api.post("/designs", { file: originalOf(currentFile()), name });
    await loadDesigns();
    note(`デザイン「${d.name}」を保存しました。これから新しく作るときは、この見た目に合わせます`);
  } catch (e) {
    note(e.message, true);
  }
}

// ---- 案のバー: 元と案を切り替え、文章が同じかを見せ、採るか捨てるかを決める ----
let pair = null;

async function checkTaste() {
  const file = currentFile();
  pair = null;
  if (isHtml(file)) {
    try {
      const r = await api.get(`/taste?file=${encodeURIComponent(file)}`);
      if (!r.none && file === currentFile()) pair = r;
    } catch (e) {
      note(`案の状態を確かめられませんでした: ${e.message}`, true);
    }
  }
  $("tasteBar").hidden = !pair;
  if (!pair) return;
  const showing = file === pair.variant;
  $("tsVariant").classList.toggle("on", showing);
  $("tsOriginal").classList.toggle("on", !showing);
  const check = $("tsCheck");
  check.className = "ts-check " + (pair.same ? "ok" : "warn");
  check.textContent = pair.same ? "文章は元と同じです" : `文章が変わっています: 「${pair.before}」→「${pair.after}」`;
}

async function decide(action) {
  if (!pair || state.running) return;
  const { original } = pair;
  try {
    const r = await api.post(`/taste/${action}`, { file: original });
    note(action === "adopt" ? `案を ${original} に採りました` : "案をやめました");
    if (r.id) addUndo(r.id, r.files);
    await refreshFiles();
    loadFile(original);
  } catch (e) {
    note(e.message, true);
  }
}

export function initLook() {
  searchable($("lkStyle"));
  $("lookBtn").addEventListener("click", openLook);
  $("tasteBtn").addEventListener("click", openLook);
  on("file", () => { $("tasteBtn").hidden = !isHtml(currentFile()); });
  $("lkTry").addEventListener("click", tryTaste);
  $("lkSave").addEventListener("click", saveDesign);
  $("tsOriginal").addEventListener("click", () => pair && loadFile(pair.original, true));
  $("tsVariant").addEventListener("click", () => pair && loadFile(pair.variant, true));
  $("tsAdopt").addEventListener("click", () => decide("adopt"));
  $("tsDiscard").addEventListener("click", () => decide("discard"));
  on("file", checkTaste);
  on("chat:done", checkTaste);
  on("restored", () => refreshFiles().then(checkTaste));
  on("designs", () => { if ($("lookDialog").open) updateDialog(); });
  return loadDesigns();
}
