import { $, el, api, emit, on, state, tabs, tabKey } from "./core.js";
import { historyId, newLog, note, placeOf, renderQueue, renderSendButton, renderStatus, resetConversation } from "./chat.js";
import { showCrew } from "./crew.js";
import { renderComposer } from "./intent.js";

// 並行して進める作業のタブ。タブごとに会話・作業フォルダ・ファイルを持ち、
// 応答中でも別のタブに切り替えて、別のファイルの依頼を進められる
const LIST_KEY = "app.tabs";
const ACTIVE_KEY = "app.tab";
const TAB_KEYS = ["app.session", "app.chatlog", "app.historyId", "app.crew"];

// タブにつけられる色（見分けやすいように、彩りの違うものを少しだけ）
const COLORS = ["#4f46e5", "#0891b2", "#16a34a", "#ca8a04", "#ea580c", "#dc2626", "#db2777", "#64748b"];
const NAME_MAX = 30;

const makeTab = ({ id, workDir, file, base, name = "", color = "" }) => ({ id, workDir, file, base, name, color, log: newLog(), running: null, queue: [], paused: false, status: null, crew: null, unseen: false });

// 表示中のタブには、画面の作業フォルダとファイルを書き戻しておく
function remember() {
  const t = tabs.current;
  if (t) Object.assign(t, placeOf(t));
}

function persist() {
  remember();
  save();
}
function save() {
  localStorage.setItem(LIST_KEY, JSON.stringify(tabs.all.map(({ id, workDir, file, base, name, color }) => ({ id, workDir, file, base, name, color }))));
  localStorage.setItem(ACTIVE_KEY, tabs.current.id);
}

// 名前をつけていなければ、開いているファイル名を出す
function fileTitle(t) {
  const { file } = placeOf(t);
  return file ? file.split("/").pop() : "新しい作業";
}
const title = (t) => t.name || fileTitle(t);

function tabButton(t) {
  const b = el("button", "tab" + (t === tabs.current ? " on" : ""));
  b.type = "button";
  b.dataset.id = t.id;
  if (t.color) b.style.setProperty("--tab-color", t.color);
  if (t.running || t.unseen) b.append(el("span", t.running ? "tab-dot run" : "tab-dot done"));
  b.append(el("span", "tab-name", title(t)));
  b.title = `${title(t)}${t.running ? "（応答中）" : t.unseen ? "（応答が終わりました）" : ""}\nダブルクリックで名前と色を変える`;
  b.onclick = () => { if (t !== tabs.current) switchTab(t); }; // 表示中のタブは描き直さない（ダブルクリックを受けるため）
  if (tabs.all.length > 1 && !t.running) {
    const x = el("span", "tab-x", "×");
    x.title = "このタブを閉じる（会話は履歴に残ります）";
    x.onclick = (e) => { e.stopPropagation(); closeTab(t); };
    b.append(x);
  }
  return b;
}

export function renderTabs() {
  const plus = el("button", "tab-new", "＋");
  plus.type = "button";
  plus.title = "新しいタブで別の作業を始める（いまの作業は続きます）";
  plus.onclick = () => newTab();
  $("tabs").replaceChildren(...tabs.all.map(tabButton), plus);
}

// タブの名前と色を変える小さな枠。タブの下に出し、外を押すか Enter・Esc で閉じる
let editor = null;
function closeEditor() {
  editor?.remove();
  editor = null;
}
function editTab(t, anchor) {
  closeEditor();
  const box = el("div", "tab-edit");
  const name = el("input");
  name.value = t.name;
  name.placeholder = fileTitle(t);
  name.maxLength = NAME_MAX;
  name.setAttribute("aria-label", "タブの名前");
  name.oninput = () => { t.name = name.value.trim(); save(); renderTabs(); };
  name.onkeydown = (e) => { if (e.key === "Enter" || e.key === "Escape") closeEditor(); };
  const swatches = el("div", "tab-colors");
  for (const c of ["", ...COLORS]) {
    const sw = el("button", "tab-swatch" + (c === t.color ? " on" : ""));
    sw.type = "button";
    sw.title = c ? "この色にする" : "色をつけない";
    if (c) sw.style.background = c;
    sw.onclick = () => {
      t.color = c;
      save();
      renderTabs();
      for (const x of swatches.children) x.classList.toggle("on", x === sw);
    };
    swatches.append(sw);
  }
  box.append(el("label", "", "タブの名前"), name, el("label", "", "色"), swatches);
  const r = anchor.getBoundingClientRect();
  Object.assign(box.style, { left: `${r.left}px`, top: `${r.bottom + 4}px` });
  document.body.append(box);
  editor = box;
  name.focus();
  name.select();
}

// 会話の表示・状態バー・順番待ち・添削の様子を、そのタブのものに入れ替える
function show(t) {
  const prev = tabs.current;
  if (prev) {
    prev.scroll = prev.log.scrollTop;
    prev.log.hidden = true;
  }
  tabs.current = t;
  t.unseen = false;
  t.log.hidden = false;
  t.log.scrollTop = t.scroll ?? t.log.scrollHeight;
  state.selection = null; // 選んだ要素は前のタブのプレビューのもの
  emit("selection");
  renderStatus();
  renderQueue();
  renderSendButton();
  renderComposer();
  showCrew(t);
}

// 同じ作業フォルダ・ファイルのまま、新しい会話のタブを開く
export function newTab() {
  remember();
  const t = makeTab({ id: crypto.randomUUID().slice(0, 8), ...placeOf(tabs.current) });
  tabs.all.push(t);
  resetConversation(undefined, t);
  show(t);
  persist();
  renderTabs();
  return t;
}

export async function switchTab(t) {
  if (t === tabs.current) return;
  remember();
  try {
    if (t.workDir !== state.workDir) await api.post("/workdir", { dir: t.workDir });
  } catch (e) {
    if (tabs.current) return note(`このタブの作業フォルダを開けませんでした: ${e.message}`, true);
  }
  show(t);
  emit("tab", t); // 画面の作業フォルダとファイルをこのタブのものにする（ファイルは読み込んでから）
  save();
  renderTabs();
}

function closeTab(t) {
  if (t.running || tabs.all.length < 2) return;
  const i = tabs.all.indexOf(t);
  tabs.all = tabs.all.filter((x) => x !== t);
  for (const k of TAB_KEYS) localStorage.removeItem(tabKey(k, t));
  t.log.remove();
  if (t !== tabs.current) return void (persist(), renderTabs());
  tabs.current = null;
  switchTab(tabs.all[Math.max(0, i - 1)]);
}

// 前回のタブを戻す（初めてのときは、これまでの会話を最初のタブにする）
export function initTabs() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(LIST_KEY)) ?? []; } catch {}
  if (!saved.length) saved = [{ id: "", workDir: state.workDir, file: "", base: state.base }];
  tabs.all = saved.map(makeTab);
  show(tabs.all.find((t) => t.id === localStorage.getItem(ACTIVE_KEY)) ?? tabs.all[0]);
  renderTabs();
  on("file", () => { persist(); renderTabs(); });
  $("tabs").addEventListener("dblclick", (e) => {
    const b = e.target.closest(".tab");
    const t = b && tabs.all.find((x) => x.id === b.dataset.id);
    if (t) editTab(t, b);
  });
  document.addEventListener("mousedown", (e) => { if (editor && !editor.contains(e.target)) closeEditor(); });
  window.addEventListener("pagehide", persist);
}

// 履歴の会話を開いているタブ
export const tabOf = (id) => tabs.all.find((t) => historyId(t) === id);
