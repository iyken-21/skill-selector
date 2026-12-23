import { $, state, api, emit, on, openExternal } from "./core.js";
import { note, addUndo } from "./chat.js";

const frame = $("frame");
let files = [];
let current = "";
let backTo = ""; // 添削のまとめなど、資料から作ったファイルを見ているときの戻り先
let pendingOpen = null; // 作り変えなどで、できあがったら開きたいファイル
let reloadTimer;

export const currentFile = () => current;
export const folderFiles = () => files;
export const expectFile = (file) => { pendingOpen = file; };

// 資料から作った副産物（添削のまとめ・想定問答集・解説シート）
export const isDerived = (f) => /\.(review|qa)\.md$|\.explain\.html$/i.test(f);

// ファイルがないときは「何をしますか？」を出す
function showStart(on) {
  $("start").hidden = !on;
  if (on) $("tasteBar").hidden = true;
  $("frameWrap").hidden = on;
  $("popout").disabled = on;
}

function renderName() {
  $("viewName").textContent = current;
  $("fileName").textContent = current ? current.split("/").pop() : "ファイルなし";
  $("fileBtn").title = current ? `${current}（押すと切り替え・開く・履歴）` : "ファイルを開く・履歴";
  $("backBtn").hidden = !backTo;
  $("backBtn").textContent = backTo ? `← ${backTo.split("/").pop()} に戻る` : "";
}

export async function refreshFiles() {
  files = await api.get("/files");
  const saved = current || localStorage.getItem("app.file");
  current = files.includes(saved) ? saved : files[0] ?? "";
  if (backTo && !files.includes(backTo)) backTo = "";
  showStart(files.length === 0);
  renderName();
  return files;
}

export function loadFile(file, keepScroll) {
  if (file && file !== current) {
    backTo = !isDerived(file) ? "" : current && !isDerived(current) ? current : backTo;
    current = file;
  }
  if (!current) return;
  localStorage.setItem("app.file", current);
  renderName();
  emit("file");
  let y = 0;
  try { y = keepScroll ? frame.contentWindow.scrollY : 0; } catch {}
  frame.onload = () => {
    try { frame.contentWindow.scrollTo(0, y); } catch {}
    attachPicker();
    emit("preview");
  };
  frame.src = "/preview/" + current.split("/").map(encodeURIComponent).join("/") + "?t=" + Date.now();
}

let changed = new Set(); // 間引きのあいだに変わったファイル（元に戻すなどで一度に複数変わる）
async function onFileEvent(e) {
  const { file } = JSON.parse(e.data);
  changed.add(file);
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    const seen = changed;
    changed = new Set();
    const before = current;
    const list = await refreshFiles();
    if (pendingOpen && seen.has(pendingOpen) && list.includes(pendingOpen)) { loadFile(pendingOpen); pendingOpen = null; }
    else if (!before && list.length) loadFile(list.includes(file) ? file : list[0]);
    else if (/\.(md|markdown|txt)$/i.test(before) && /\.html?$/i.test(file) && list.includes(file)) loadFile(file); // 素材から HTML ができたら切り替える
    else if (seen.has(before)) loadFile(null, true);
  }, 300);
}

function connectEvents() {
  const ws = new WebSocket(`ws://${location.host}/events`);
  ws.onmessage = onFileEvent;
  ws.onclose = () => setTimeout(connectEvents, 2000); // サーバー再起動に追従
}

// ---- プレビューを押すと、その要素を直す対象にする ----
function cssPath(node) {
  const parts = [];
  while (node && node.nodeType === 1 && node.tagName !== "HTML") {
    if (node.id) { parts.unshift("#" + CSS.escape(node.id)); break; }
    let part = node.tagName.toLowerCase();
    const cls = [...node.classList].filter((c) => !c.startsWith("__app_")).slice(0, 2);
    if (cls.length) part += "." + cls.map(CSS.escape).join(".");
    const sibs = node.parentElement ? [...node.parentElement.children].filter((s) => s.tagName === node.tagName) : [];
    if (sibs.length > 1) part += `:nth-of-type(${sibs.indexOf(node) + 1})`;
    parts.unshift(part);
    node = node.parentElement;
  }
  return parts.join(" > ");
}

const KINDS = { H1: "見出し", H2: "見出し", H3: "見出し", H4: "見出し", P: "段落", LI: "項目", UL: "箇条書き", OL: "箇条書き", IMG: "画像", TABLE: "表", TR: "表の行", TD: "表のセル", TH: "表のセル", SVG: "図", FIGURE: "図", SECTION: "まとまり", ARTICLE: "まとまり" };
function describe(node) {
  const kind = KINDS[node.tagName.toUpperCase()] ?? "部分";
  const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
  return text ? `${kind}「${text.length > 20 ? text.slice(0, 20) + "…" : text}」` : kind;
}

// リンクやボタンなど、資料の中で操作するものは押しても選ばない
const INTERACTIVE = "a[href], button, input, select, textarea, label, summary, [onclick], [contenteditable]";
const pickable = (doc, node) => node.nodeType === 1 && node !== doc.body && node !== doc.documentElement && !node.closest(INTERACTIVE);
const stripMarks = (html) => html.replace(/ ?__app_(hover|picked)/g, "").replace(/ class=""/g, "");

// ---- 文字を直接直す（ダブルクリック、または札の「文字を直す」） ----
// ファイルの同じ要素を探せるよう、タグと順番だけで道筋を書く（スクリプトが足すクラスなどは使わない）
function tagPath(node) {
  const parts = [];
  for (; node && node.nodeType === 1 && node.tagName !== "HTML"; node = node.parentElement) {
    const tag = node.tagName.toLowerCase();
    const sibs = node.parentElement ? [...node.parentElement.children].filter((s) => s.tagName === node.tagName) : [node];
    parts.unshift(tag === "body" ? tag : `${tag}:nth-of-type(${sibs.indexOf(node) + 1})`);
  }
  return parts.join(" > ");
}

// 文字だけのまとまり（見出し・段落・項目など）なら直せる。中に段落や図を含む大きなまとまりは直さない
const BLOCKS = "address, article, aside, blockquote, canvas, dd, div, dl, dt, fieldset, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, iframe, img, li, main, nav, ol, p, pre, section, svg, table, ul, video";
// Markdown は行ごとに書き戻すので、太字などの中を押しても、その行のまとまり全体を直す
const MD_FILE = /\.(md|markdown)$/i;
const MD_BLOCKS = "h1, h2, h3, h4, h5, h6, p, li, td, th";
const textKey = (node) => (node.textContent ?? "").replace(/\s+/g, "");
const editable = (node) => !node.matches("img, svg, table, video, canvas, iframe, script, style") && !node.querySelector(BLOCKS) && (node.textContent ?? "").trim() !== "";

const PEEK = "押すと、そこだけ頼めます。ダブルクリックで文字を直接直せます";
const KEY_EVENTS = ["keydown", "keypress", "keyup"];
let peekTimer;
function flashPeek(msg) {
  const peek = $("peek");
  peek.textContent = msg;
  peek.hidden = false;
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => { peek.hidden = true; }, 2500);
}

function startEdit(node) {
  const md = MD_FILE.test(current);
  if (!md && !/\.html?$/i.test(current)) return;
  if (md) node = node.closest(MD_BLOCKS);
  if (!node || !editable(node)) { flashPeek("ここは文字だけの部分ではないので、直接は直せません"); return; }
  const doc = node.ownerDocument;
  const win = doc.defaultView;
  const file = current;
  const selector = tagPath(node);
  const before = node.textContent;
  const beforeHtml = node.innerHTML;
  const label = describe(node);
  // Markdown: 同じ文字の部分がいくつあり、そのうち何番目か（ファイルの中の行を決めるため）
  const same = md ? [...doc.querySelectorAll(MD_BLOCKS)].filter((n) => editable(n) && textKey(n) === textKey(node)) : [];
  const place = md ? { nth: same.indexOf(node), count: same.length } : {};
  // plaintext-only は編集中だけ空白をそのまま見せる（pre-wrap）ため、保存後の見た目とずれる。
  // 通常の編集にして、書式や貼り付けは下の onInput で文字だけに絞る
  node.contentEditable = "true";
  node.classList.remove("__app_hover");
  node.classList.add("__app_editing");
  node.focus();
  if (!doc.getSelection()?.containsNode(node, true)) doc.getSelection()?.selectAllChildren(node);
  flashPeek("Enter で確定、Esc でやめる（改行は Shift + Enter）");
  const finish = async (save) => {
    for (const type of KEY_EVENTS) win.removeEventListener(type, onKey, true);
    node.removeEventListener("beforeinput", onInput);
    node.removeEventListener("blur", onBlur);
    node.removeAttribute("contenteditable");
    node.classList.remove("__app_editing");
    $("peek").hidden = true;
    const html = stripMarks(node.innerHTML);
    if (!save || html === stripMarks(beforeHtml)) { node.innerHTML = beforeHtml; return; }
    try {
      const r = await api.post("/edit", { file, selector, before, html, label, ...place });
      note(`${label} の文字を直しました`);
      if (r.id) addUndo(r.id, r.files);
      state.selection = null;
      emit("selection");
      onPicked?.();
      win.focus(); // 直したあとも ← → などのキーはページ（スライド送り）へ
    } catch (e) {
      node.innerHTML = beforeHtml;
      note(e.message, true);
    }
  };
  // ページ側のキー操作（スライド送りなど）より先に受け取り、ページへは渡さない
  const onKey = (e) => {
    if (!node.contains(e.target)) return;
    e.stopImmediatePropagation();
    if (e.type !== "keydown" || e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); finish(false); }
    else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); }
    else if (e.key === "Enter") { e.preventDefault(); doc.execCommand("insertLineBreak"); }
  };
  // 太字などの書式は付けず、貼り付けや持ち込みは文字だけにする
  const onInput = (e) => {
    if (e.inputType.startsWith("format") || e.inputType === "insertParagraph") { e.preventDefault(); return; }
    if (e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop") {
      e.preventDefault();
      const text = (e.dataTransfer?.getData("text/plain") ?? "").replace(/\s*\n\s*/g, " ");
      if (text) doc.execCommand("insertText", false, text);
    }
  };
  const onBlur = () => finish(true);
  for (const type of KEY_EVENTS) win.addEventListener(type, onKey, true);
  node.addEventListener("beforeinput", onInput);
  node.addEventListener("blur", onBlur);
}

// 入力欄が空のときの ← → などは、プレビューのページへ回す（スライド送りなど）。以降のキーもページに届くよう、フォーカスも移す
const PAGE_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown"];
const KEY_CODES = { PageUp: 33, PageDown: 34, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
export function previewKey(e) {
  if (!PAGE_KEYS.includes(e.key) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return false;
  return pressKey(e.key);
}

// プレビューのページへキーを押したことにする
export function pressKey(key) {
  try {
    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    if (!win || !doc?.body) return false;
    win.focus();
    const init = { key, code: key, keyCode: KEY_CODES[key], which: KEY_CODES[key], bubbles: true, cancelable: true };
    const target = doc.activeElement ?? doc.body;
    target.dispatchEvent(new win.KeyboardEvent("keydown", init));
    target.dispatchEvent(new win.KeyboardEvent("keyup", init));
    return true;
  } catch {
    return false;
  }
}

// 札の「文字を直す」: 選んでいる部分を直接直す
export function editPicked() {
  try {
    const node = frame.contentDocument?.querySelector(".__app_picked");
    if (node) startEdit(node);
  } catch {}
}

function attachPicker() {
  let doc;
  try { doc = frame.contentDocument; } catch { return; }
  if (!doc?.head) return;
  $("peek").textContent = PEEK;
  $("peek").hidden = Boolean(localStorage.getItem("app.peekSeen")) || !/\.html?$/i.test(current);
  if (doc.__appPicker) return;
  doc.__appPicker = true;
  const style = doc.createElement("style");
  style.textContent = ".__app_hover{outline:2px dashed #fdba74 !important;outline-offset:2px;cursor:pointer !important}.__app_picked{outline:2px solid #f97316 !important;outline-offset:2px}.__app_editing{outline:2px solid #16a34a !important;outline-offset:2px;box-shadow:0 0 0 6px rgba(22,163,74,.18) !important;cursor:text !important}";
  doc.head.appendChild(style);
  let last = null;
  doc.addEventListener("mouseover", (e) => {
    last?.classList.remove("__app_hover");
    last = pickable(doc, e.target) ? e.target : null;
    last?.classList.add("__app_hover");
  }, true);
  doc.addEventListener("mouseout", () => last?.classList.remove("__app_hover"), true);
  doc.addEventListener("click", (e) => {
    if (!pickable(doc, e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.detail > 1) return; // ダブルクリックの二度目では選び直さない
    if (!e.target.classList.contains("__app_picked")) return pick(e.target);
    clearPicked();
    state.selection = null;
    onPicked?.();
  }, true);
  doc.addEventListener("dblclick", (e) => {
    if (!pickable(doc, e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    startEdit(e.target);
  }, true);
}

function pick(target) {
  clearPicked();
  target.classList.add("__app_picked");
  const html = stripMarks(target.outerHTML);
  state.selection = { selector: cssPath(target), html: html.length > 1500 ? html.slice(0, 1500) + "…" : html, label: describe(target) };
  localStorage.setItem("app.peekSeen", "1");
  $("peek").hidden = true;
  onPicked?.();
}

// 吹き出しなど、プレビューの外から要素を直す対象にする。選べない部品の中なら、外側の要素を選ぶ
export function pickNode(node) {
  const doc = node.ownerDocument;
  let n = node;
  while (n && !pickable(doc, n)) n = n.parentElement;
  if (n) pick(n);
}

function clearPicked() {
  try { frame.contentDocument?.querySelectorAll(".__app_picked").forEach((n) => n.classList.remove("__app_picked")); } catch {}
}

let onPicked;

function setView(mobile) {
  $("frameWrap").classList.toggle("mobile", mobile);
  $("viewMobile").classList.toggle("on", mobile);
  $("viewDesktop").classList.toggle("on", !mobile);
  localStorage.setItem("app.view", mobile ? "mobile" : "desktop");
}

export async function initPreview({ picked }) {
  onPicked = picked;
  if (state.config.app) Object.assign($("popout"), { textContent: "ブラウザで開く", title: "表示中のファイルを既定のブラウザで開く" });
  $("popout").addEventListener("click", () => frame.src && openExternal(frame.src));
  $("backBtn").addEventListener("click", () => backTo && loadFile(backTo));
  $("viewDesktop").addEventListener("click", () => setView(false));
  $("viewMobile").addEventListener("click", () => setView(true));
  setView(localStorage.getItem("app.view") === "mobile");
  on("selection", () => { if (!state.selection) clearPicked(); });
  connectEvents();
  const list = await refreshFiles();
  if (list.length) loadFile(current || list[0]);
}
