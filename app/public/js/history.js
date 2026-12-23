import { $, el, api, ago, emit, state, tabs, tildePath } from "./core.js";
import { note, resumeConversation, saveHistory } from "./chat.js";
import { newTab, switchTab, tabOf } from "./tabs.js";

// 直近の会話の一覧。選ぶと、その会話の作業フォルダとファイルに戻り、続きから頼める
let entries = [];

function item(h) {
  const li = el("li");
  const open = tabOf(h.id);
  const head = el("div", "hist-head");
  head.append(el("b", "", h.title), el("time", "", ago(h.at)));
  if (open) head.append(el("span", "hist-now", open === tabs.current ? "表示中" : "タブで開いています"));
  li.append(head, el("div", "where", `${h.file || "ファイルなし"} · ${tildePath(h.workDir)}`));
  li.title = `${h.workDir}/${h.file}`;
  li.onclick = () => {
    if (!open) return resume(h.id);
    $("historyDialog").close();
    switchTab(open);
  };
  return li;
}

function render() {
  const list = $("historyList");
  const q = $("historyFilter").value.trim().toLowerCase();
  const hits = entries.filter((h) => !q || `${h.title} ${h.file} ${h.workDir}`.toLowerCase().includes(q));
  list.innerHTML = "";
  if (!hits.length) list.append(el("li", "none", entries.length ? "見つかりません" : "まだ会話がありません。依頼を送ると、ここに残ります"));
  for (const h of hits) list.append(item(h));
}

async function resume(id) {
  try {
    const entry = await api.get("/history/" + encodeURIComponent(id));
    if (state.running) newTab(); // 応答中の会話はそのタブで続け、新しいタブで開く
    else await saveHistory(); // いまの会話も、戻ってこられるように残しておく
    const { workDir } = await api.post("/workdir", { dir: entry.workDir });
    $("historyDialog").close();
    emit("workspace", { workDir, file: entry.file });
    resumeConversation(entry);
  } catch (e) {
    note(e.message, true);
  }
}

export function initHistory() {
  $("historyBtn").addEventListener("click", async () => {
    $("historyFilter").value = "";
    $("historyList").innerHTML = '<li class="none">読み込み中…</li>';
    $("historyDialog").showModal();
    try {
      entries = await api.get("/history");
      render();
    } catch (e) {
      $("historyList").innerHTML = "";
      $("historyList").append(el("li", "none", e.message));
    }
  });
  $("historyFilter").addEventListener("input", render);
}
