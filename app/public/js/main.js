import { $, state, api, on, tildePath, wireDialogs } from "./core.js";
import { initChat, note, resetConversation } from "./chat.js";
import { initIntent, renderComposer } from "./intent.js";
import { initAttach } from "./attach.js";
import { initPreview, loadFile, refreshFiles } from "./preview.js";
import { initFiles } from "./files.js";
import { initOutline } from "./outline.js";
import { initNotes } from "./notes.js";
import { fillRemakeOptions, initRemake } from "./remake.js";
import { fillReviewers, initReview } from "./review.js";
import { initCrew } from "./crew.js";
import { engineSummary, initSettings, loadEngines } from "./settings.js";
import { initStart, renderStart } from "./start.js";
import { initHistory } from "./history.js";
import { initLook } from "./look.js";

function setWorkDir(dir) {
  state.workDir = dir;
  $("project").textContent = tildePath(dir);
  $("project").title = dir;
}

// 作り変えの元は、作業フォルダとセットで覚える
function setBase(file) {
  state.base = file;
  localStorage.setItem("app.base", JSON.stringify({ dir: state.workDir, file }));
}

async function restoreBase() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("app.base")); } catch {}
  if (!saved?.dir) return;
  if (saved.dir === state.workDir) return void (state.base = saved.file);
  // サーバーの再起動で作業フォルダが戻っていたら、前回のファイルを開き直す
  try {
    const { workDir } = await api.post("/open", { path: saved.dir + "/" + saved.file });
    setWorkDir(workDir);
    state.base = saved.file;
  } catch {
    localStorage.removeItem("app.base");
  }
}

function renderBadge() {
  const { text, ok } = engineSummary();
  $("engineLabel").textContent = text;
  const dot = $("engineBadge").querySelector(".dot");
  dot.classList.toggle("ok", ok === true);
  dot.classList.toggle("ng", ok === false);
  $("engineBadge").title = ok === false ? "エンジンが使えません。クリックして設定を確認" : "エンジンとモデルを変える";
}

on("note", ({ text, error }) => note(text, error));
on("config", () => { renderBadge(); renderStart(); fillRemakeOptions(); fillReviewers(); });
on("engines", renderBadge);
on("designs", renderComposer);
on("file", renderComposer);
on("workspace", async ({ workDir, file }) => {
  // 会話は作業フォルダごとに保存されるので、フォルダが変わったら新しい会話にする
  if (workDir !== state.workDir) resetConversation(`作業フォルダ: ${tildePath(workDir)}`);
  setWorkDir(workDir);
  setBase(file);
  localStorage.setItem("app.file", file);
  await refreshFiles();
  loadFile(file);
});

$("newBtn").addEventListener("click", async () => {
  if (state.running) return note("応答中は新しく始められません", true);
  const { workDir } = await api.post("/project/new");
  setWorkDir(workDir);
  setBase("");
  state.selection = null;
  renderComposer();
  resetConversation();
  localStorage.removeItem("app.file");
  await refreshFiles();
});

async function main() {
  wireDialogs();
  state.config = await api.get("/config");
  setWorkDir(state.config.workDir);
  await restoreBase();
  initChat();
  initIntent();
  initAttach();
  initFiles();
  initOutline();
  initNotes();
  initRemake();
  initReview();
  initCrew();
  initSettings();
  initStart();
  initHistory();
  await initLook();
  fillRemakeOptions();
  fillReviewers();
  renderBadge();
  renderComposer();
  await initPreview({ picked: () => { renderComposer(); $("input").focus(); } });
  loadEngines(false).catch((e) => note(`エンジンの状態を調べられませんでした: ${e.message}`, true));
}

main().catch((e) => note(e.message || String(e), true));
