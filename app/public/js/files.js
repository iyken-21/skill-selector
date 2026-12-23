import { $, el, state, api, emit, ago, tildePath } from "./core.js";
import { currentFile, folderFiles, loadFile } from "./preview.js";
import { newTab } from "./tabs.js";

let recentFiles = null;
let browsing = "";
let browseSeq = 0;

export async function loadRecent() {
  if (recentFiles) return recentFiles;
  const res = await fetch("/recent");
  if (!res.ok) throw new Error(await res.text());
  recentFiles = await res.json();
  return recentFiles;
}

export function recentItem(f) {
  const li = el("li");
  li.append(el("span", "name", f.name), el("span", "where", tildePath(f.dir)), el("time", "", ago(f.mtime)));
  li.title = f.path;
  li.onclick = () => openPath(f.path);
  return li;
}

// 絞り込み欄に貼ったファイルのパス（引用符で囲んであってもよい。Windows の C:\ も）。パスでなければ空
const typedPath = () => {
  const t = $("recentFilter").value.trim().replace(/^["']|["']$/g, "");
  return /^(~[\\/]|\/|[a-z]:[\\/])/i.test(t) && /\.(html?|md|markdown|txt)$/i.test(t) ? t : "";
};

async function renderRecent() {
  const list = $("recentList");
  let files;
  try { files = await loadRecent(); } catch (e) {
    list.innerHTML = "";
    return list.append(el("li", "none", e.message));
  }
  const path = typedPath();
  const q = (path || $("recentFilter").value.trim()).toLowerCase();
  const hits = files.filter((f) => !q || f.path.toLowerCase().includes(q));
  list.innerHTML = "";
  if (path && !hits.length) {
    const li = el("li");
    li.append(el("span", "name", "このパスのファイルを開く"), el("span", "where", tildePath(path)));
    li.onclick = () => openPath(path);
    list.append(li);
  } else if (!hits.length) list.append(el("li", "none", "見つかりません"));
  for (const f of hits) list.append(recentItem(f));
}

async function browse(dir) {
  const seq = ++browseSeq;
  const res = await fetch("/browse" + (dir ? "?dir=" + encodeURIComponent(dir) : ""));
  if (!res.ok || seq !== browseSeq) return;
  const data = await res.json();
  if (seq !== browseSeq) return;
  browsing = data.dir;
  $("dirPath").textContent = tildePath(data.dir);
  $("upDir").disabled = !data.parent;
  $("upDir").onclick = () => browse(data.parent);
  const list = $("dirList");
  list.innerHTML = "";
  if (!data.entries.length) list.append(el("li", "none", "フォルダも対象のファイルもありません"));
  for (const e of data.entries) {
    const li = el("li", e.dir ? "dir" : "", e.name);
    const path = data.dir + "/" + e.name;
    li.onclick = () => (e.dir ? browse(path) : openPath(path));
    list.append(li);
  }
}

// 選んだファイルのフォルダを作業フォルダにして、そのファイルを作り変えの元にする
export async function openPath(path) {
  try {
    const { workDir, file, copied } = await api.post("/open", { path });
    $("fileDialog").close();
    if (state.running) newTab(); // 応答中の会話はそのタブで続け、新しいタブで開く
    emit("workspace", { workDir, file });
    if (copied) emit("note", { text: "ホームフォルダの外にあるファイルなので、新しいフォルダに写して開きました。直すのは写しのほうです" });
  } catch (e) {
    emit("note", { text: e.message, error: true });
  }
}

export function openFileDialog() {
  renderRecent();
  browse(browsing || state.workDir);
  $("fileDialog").showModal();
  $("recentFilter").focus();
}

// 上のファイル名を押すと出るメニュー: フォルダのファイルを切り替える・開く・履歴・見た目
function renderMenu() {
  const list = $("fmFiles");
  list.innerHTML = "";
  const files = folderFiles();
  if (!files.length) list.append(el("div", "fm-none", "まだファイルがありません"));
  for (const f of files) {
    const now = f === currentFile();
    const b = el("button", now ? "on" : "", f);
    if (now) b.append(el("small", "", "表示中"));
    b.onclick = () => loadFile(f);
    list.append(b);
  }
}

function initMenu() {
  const menu = $("fileMenu");
  const close = () => { menu.hidden = true; };
  $("fileBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    if (menu.hidden) renderMenu();
    menu.hidden = !menu.hidden;
  });
  menu.addEventListener("click", (e) => { if (e.target.closest("button")) close(); });
  document.addEventListener("click", (e) => { if (!menu.contains(e.target)) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}

export function initFiles() {
  initMenu();
  $("recentFilter").addEventListener("input", renderRecent);
  $("recentFilter").addEventListener("keydown", (e) => e.key === "Enter" && typedPath() && openPath(typedPath()));
  $("openBtn").addEventListener("click", openFileDialog);
}
