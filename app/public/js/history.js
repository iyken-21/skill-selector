import { $, el, api, ago, emit, state, tildePath } from "./core.js";
import { historyId, note, resumeConversation, saveHistory } from "./chat.js";

// 直近の会話の一覧。選ぶと、その会話の作業フォルダとファイルに戻り、続きから頼める
let entries = [];

function item(h) {
  const li = el("li");
  const current = h.id === historyId();
  const head = el("div", "hist-head");
  head.append(el("b", "", h.title), el("time", "", ago(h.at)));
  if (current) head.append(el("span", "hist-now", "表示中"));
  li.append(head, el("div", "where", `${h.file || "ファイルなし"} · ${tildePath(h.workDir)}`));
  li.title = `${h.workDir}/${h.file}`;
  li.onclick = () => (current ? $("historyDialog").close() : resume(h.id));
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
  if (state.running) return note("応答中は会話を切り替えられません", true);
  try {
    const entry = await api.get("/history/" + encodeURIComponent(id));
    await saveHistory(); // いまの会話も、戻ってこられるように残しておく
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
