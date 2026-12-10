import { $, state, api, emit } from "./core.js";
import { searchable } from "./combo.js";

const frame = $("frame");
const filesSel = $("files");
let picking = false;
let pendingOpen = null; // 作り変えなどで、できあがったら開きたいファイル
let reloadTimer;

export const currentFile = () => filesSel.value;
export const expectFile = (file) => { pendingOpen = file; };

// ファイルがないときは「何を作りますか？」を出す
function showStart(on) {
  $("start").hidden = !on;
  $("frameWrap").hidden = on;
  for (const id of ["files", "pick", "remakeBtn", "reload", "popout"]) $(id).disabled = on;
}

export async function refreshFiles() {
  const files = await api.get("/files");
  const cur = filesSel.value || localStorage.getItem("app.file");
  filesSel.innerHTML = "";
  for (const f of files) filesSel.add(new Option(f, f));
  if (files.includes(cur)) filesSel.value = cur;
  showStart(files.length === 0);
  return files;
}

export function loadFile(file, keepScroll) {
  if (file) filesSel.value = file;
  if (!filesSel.value) return;
  localStorage.setItem("app.file", filesSel.value);
  emit("file");
  let y = 0;
  try { y = keepScroll ? frame.contentWindow.scrollY : 0; } catch {}
  frame.onload = () => {
    try { frame.contentWindow.scrollTo(0, y); } catch {}
    if (picking) attachPicker();
  };
  frame.src = "/preview/" + filesSel.value.split("/").map(encodeURIComponent).join("/") + "?t=" + Date.now();
}

async function onFileEvent(e) {
  const { file } = JSON.parse(e.data);
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    const before = filesSel.value;
    const files = await refreshFiles();
    if (pendingOpen && file === pendingOpen && files.includes(file)) { pendingOpen = null; loadFile(file); }
    else if (!before && files.length) loadFile(files.includes(file) ? file : files[0]);
    else if (/\.(md|markdown|txt)$/i.test(before) && /\.html?$/i.test(file) && files.includes(file)) loadFile(file); // 素材から HTML ができたら切り替える
    else if (file === before) loadFile(null, true);
  }, 300);
}

function connectEvents() {
  const ws = new WebSocket(`ws://${location.host}/events`);
  ws.onmessage = onFileEvent;
  ws.onclose = () => setTimeout(connectEvents, 2000); // サーバー再起動に追従
}

// ---- 要素を選ぶ ----
function cssPath(node) {
  const parts = [];
  while (node && node.nodeType === 1 && node.tagName !== "HTML") {
    if (node.id) { parts.unshift("#" + CSS.escape(node.id)); break; }
    let part = node.tagName.toLowerCase();
    const cls = [...node.classList].filter((c) => c !== "__app_hover").slice(0, 2);
    if (cls.length) part += "." + cls.map(CSS.escape).join(".");
    const sibs = node.parentElement ? [...node.parentElement.children].filter((s) => s.tagName === node.tagName) : [];
    if (sibs.length > 1) part += `:nth-of-type(${sibs.indexOf(node) + 1})`;
    parts.unshift(part);
    node = node.parentElement;
  }
  return parts.join(" > ");
}

function attachPicker() {
  const doc = frame.contentDocument;
  if (!doc || doc.__appPicker) return;
  doc.__appPicker = true;
  const style = doc.createElement("style");
  style.textContent = ".__app_hover{outline:2px solid #4f46e5 !important;outline-offset:2px;cursor:crosshair !important}";
  doc.head.appendChild(style);
  let last = null;
  doc.addEventListener("mouseover", (e) => {
    if (!picking) return;
    last?.classList.remove("__app_hover");
    last = e.target;
    last.classList.add("__app_hover");
  }, true);
  doc.addEventListener("click", (e) => {
    if (!picking) return;
    e.preventDefault();
    e.stopPropagation();
    last?.classList.remove("__app_hover");
    const html = e.target.outerHTML;
    state.selection = { selector: cssPath(e.target), html: html.length > 1500 ? html.slice(0, 1500) + "…" : html };
    setPicking(false);
    onPicked?.();
  }, true);
}

let onPicked;
function setPicking(on) {
  picking = on;
  $("pick").classList.toggle("on", on);
  $("pickHint").textContent = on ? "直したい所をクリック（もう一度押すと取りやめ）" : "";
  if (on) attachPicker();
  else frame.contentDocument?.querySelectorAll(".__app_hover").forEach((n) => n.classList.remove("__app_hover"));
}

function setView(mobile) {
  $("frameWrap").classList.toggle("mobile", mobile);
  $("viewMobile").classList.toggle("on", mobile);
  $("viewDesktop").classList.toggle("on", !mobile);
  localStorage.setItem("app.view", mobile ? "mobile" : "desktop");
}

export async function initPreview({ picked }) {
  onPicked = picked;
  searchable(filesSel);
  filesSel.addEventListener("change", () => loadFile());
  $("reload").addEventListener("click", () => loadFile(null, true));
  $("popout").addEventListener("click", () => frame.src && window.open(frame.src, "_blank", "noopener"));
  $("pick").addEventListener("click", () => setPicking(!picking));
  $("viewDesktop").addEventListener("click", () => setView(false));
  $("viewMobile").addEventListener("click", () => setView(true));
  setView(localStorage.getItem("app.view") === "mobile");
  connectEvents();
  const files = await refreshFiles();
  if (files.length) loadFile();
}
