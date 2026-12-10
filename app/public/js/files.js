import { $, el, state, api, emit, ago, tildePath } from "./core.js";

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

async function renderRecent() {
  const list = $("recentList");
  let files;
  try { files = await loadRecent(); } catch (e) {
    list.innerHTML = "";
    return list.append(el("li", "none", e.message));
  }
  const q = $("recentFilter").value.trim().toLowerCase();
  const hits = files.filter((f) => !q || f.path.toLowerCase().includes(q));
  list.innerHTML = "";
  if (!hits.length) list.append(el("li", "none", "見つかりません"));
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
  if (state.running) return emit("note", { text: "応答中はファイルを切り替えられません", error: true });
  try {
    const { workDir, file } = await api.post("/open", { path });
    $("fileDialog").close();
    emit("workspace", { workDir, file });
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

export function initFiles() {
  $("recentFilter").addEventListener("input", renderRecent);
  $("openBtn").addEventListener("click", openFileDialog);
}
