import { $, el, api, state, emit, session, tabs, tabKey } from "./core.js";
import { currentFile, expectFile, loadFile, previewKey, refreshFiles } from "./preview.js";
import { renderMarkdown } from "./markdown.js";
import { clearCrew, crewEvent, finishCrew, openCrew, restoreCrew, saveCrew, savedCrew, startCrew } from "./crew.js";
import { renderComposer, submit } from "./intent.js";
import { takeImages } from "./attach.js";
import { renderTabs } from "./tabs.js";

const chatBox = $("chat");
const input = $("input");

// 会話の表示はタブごとに持ち、表示中のタブのものだけ見せる
export function newLog() {
  const log = el("div", "log");
  log.hidden = true;
  chatBox.insertBefore(log, $("status"));
  // 状態バーや順番待ちが出てログが縮んだとき、一番下を見ていたなら一番下のままにする
  let height = 0;
  new ResizeObserver(() => {
    const shrunk = height - log.clientHeight;
    height = log.clientHeight;
    const gap = log.scrollHeight - log.clientHeight - log.scrollTop;
    if (!log.hidden && shrunk > 0 && gap - shrunk < 30) log.scrollTop = log.scrollHeight;
  }).observe(log);
  return log;
}

function add(cls, text, tab = tabs.current) {
  const n = el("div", "msg " + cls, text);
  tab.log.appendChild(n);
  tab.log.scrollTop = tab.log.scrollHeight;
  return n;
}
export const note = (text, isError, tab) => add(isError ? "meta err" : "meta", text, tab);

// 返答の中のファイル名（`a.html` など）のうち、作業フォルダにあるものを開けるリンクにする。
// 作業フォルダはタブで違うので、表示中のタブだけ（裏のタブは表に出たときに）
export async function linkFiles(tab = tabs.current) {
  if (tab !== tabs.current) return;
  const files = await refreshFiles();
  for (const code of tab.log.querySelectorAll(".md code:not(.file-link)")) {
    const name = code.textContent.trim();
    const file = files.find((f) => f === name || f.endsWith("/" + name));
    if (file) { code.classList.add("file-link"); code.dataset.file = file; code.title = "プレビューで開く"; }
  }
}
chatBox.addEventListener("click", (e) => {
  if (!e.target.closest?.(".log")) return;
  const file = e.target.closest?.(".file-link")?.dataset.file;
  if (file) loadFile(file);
  const fix = e.target.closest?.(".fix-review")?.dataset;
  if (fix) fixFromReview(fix.file, fix.review);
  if (e.target.closest?.(".show-crew")) openCrew();
  const undo = e.target.closest?.(".undo");
  if (undo && !undo.disabled) undoClick(undo);
  const say = e.target.closest?.("[data-say]")?.dataset.say;
  if (say) {
    input.value = say;
    renderComposer();
    renderSendButton();
    input.focus();
  }
});

// 取り下げると記録の知らせは届かないので、サーバーが残した記録を少し待ってから探す
async function offerUndoAfterStop(since, tab) {
  await new Promise((r) => setTimeout(r, 1500));
  try {
    const r = await api.get(`/undo/latest?since=${since}`);
    if (r.id) addUndo(r.id, r.files, [], tab);
  } catch (e) {
    note(`元に戻すための記録を確かめられませんでした: ${e.message}`, true, tab);
  }
}

// AI やテイストの操作で書き換わったファイルを、その前に戻すボタン（押したあとは「やり直す」になる）。
// 続けてよく頼むこと（押すと入力欄に入る）も並べる
export function addUndo(id, files, next = [], tab = tabs.current) {
  const b = el("button", "undo", "元に戻す");
  b.dataset.undo = id;
  b.title = `元に戻すファイル: ${files.join("、")}`;
  const row = add("actions", "", tab);
  row.append(b);
  for (const [label, say] of next) {
    const n = el("button", "next", label);
    n.dataset.say = say;
    row.append(n);
  }
  saveLog(tab);
}

function nextSteps({ remake, review, taste }, file) {
  if (review || taste || !/\.html?$/i.test(file)) return [];
  return remake ? [["添削する", "添削して"]] : [["添削する", "添削して"], ["テイストを試す", "別のテイストを試して"]];
}

async function undoClick(b) {
  if (state.running) return note("応答中は元に戻せません", true);
  const redo = b.classList.contains("redo");
  b.disabled = true;
  try {
    const r = await api.post("/undo", { id: b.dataset.undo });
    note(redo ? "やり直しました" : "元に戻しました");
    if (r.id) {
      b.dataset.undo = r.id;
      b.textContent = redo ? "元に戻す" : "やり直す";
      b.classList.toggle("redo", !redo);
      b.disabled = false;
    } else b.textContent = "戻すものがありません";
    emit("restored");
  } catch (err) {
    note(err.message, true);
    b.disabled = false;
  }
  saveLog();
}

// 添削のまとめを元のファイルに反映する依頼を、入力欄に書き出す（反映する番号は書き換えられる）
export function fixFromReview(file, review) {
  loadFile(file);
  setDraft(`\`${review}\` の「直す点」を \`${file}\` に反映してください（同じファイルに保存）。反映する番号：すべて`);
}

// 添削で作った想定問答集・解説シートを開くボタン（file-link のクリックでプレビューに開く）
export function outputButtons(review) {
  return [[review.qaOutput, "想定問答集を開く"], [review.sheetOutput, "解説シートを開く"]]
    .filter(([file]) => file)
    .map(([file, label]) => {
      const b = el("button", "file-link", label);
      b.dataset.file = file;
      return b;
    });
}

// 添削が終わったら、様子を見るボタンと直すボタンを出す（会話の保存に残るよう、動きは data 属性で持つ）
function addFixButton(review, tab) {
  const b = el("button", "fix-review", "このまとめで直す");
  Object.assign(b.dataset, { file: review.file, review: review.output });
  b.title = "まとめの指摘を元のファイルに反映する依頼を、入力欄に書き出す";
  add("actions", "", tab).append(el("button", "show-crew", "添削の様子を見る"), ...outputButtons(review), b);
}

function showGuide(tab = tabs.current) {
  const g = el("div", "guide");
  g.innerHTML = `<h2>使い方</h2><ol>
    <li><b>始め方を選ぶ</b><span>右で「新しく作る」か「今ある資料を直す」を選びます</span></li>
    <li><b>下の入力欄に書く</b><span>作りたいもの・直したいことを書いて送ります</span></li>
    <li><b>見ながら直す</b><span>右のプレビューで気になる所を押すと、そこだけ直せます</span></li></ol>
    <p>添削・作り直し・テイストの案も、「添削して」のように書くだけで頼めます。ファイルの切り替えと会話の履歴は、上のファイル名から開きます。</p>`;
  tab.log.appendChild(g);
}

// 会話の表示をブラウザに残し、リロードしても続きと一緒に戻せるようにする。
// 入りきらないときは古いやりとりから捨てる
const LOG_KEY = "app.chatlog";
function saveLog(tab = tabs.current) {
  const key = tabKey(LOG_KEY, tab);
  const nodes = [...tab.log.children].filter((n) => !n.matches(".guide, .resume"));
  while (nodes.length) {
    try {
      localStorage.setItem(key, nodes.map((n) => n.outerHTML).join(""));
      return;
    } catch {
      nodes.shift();
    }
  }
  localStorage.removeItem(key);
}
function restoreLog(tab, html = localStorage.getItem(tabKey(LOG_KEY, tab))) {
  if (!html) return;
  tab.log.innerHTML = html;
  tab.log.scrollTop = tab.log.scrollHeight;
  linkFiles(tab);
}

// 会話の履歴: やりとりが終わるたびに、画面の記録と一緒にサーバーへ残す。
// エンジンの会話 ID は続けると変わることがあるので、履歴には自前の ID を振る
const HISTORY_KEY = "app.historyId";
export const historyId = (tab = tabs.current) => localStorage.getItem(tabKey(HISTORY_KEY, tab));
const TITLE_MAX = 60;

// タブの作業フォルダとファイル（表示中のタブは画面の状態がいちばん新しい）
export const placeOf = (tab) => (tab === tabs.current ? { workDir: state.workDir, file: currentFile(), base: state.base } : { workDir: tab.workDir, file: tab.file, base: tab.base });

export async function saveHistory(tab = tabs.current) {
  const { engine, id } = session.get(tab);
  if (!id) return;
  let hid = historyId(tab);
  if (!hid) {
    hid = crypto.randomUUID();
    localStorage.setItem(tabKey(HISTORY_KEY, tab), hid);
  }
  const first = tab.log.querySelector(".msg.user")?.textContent.split("\n")[0].trim() ?? "";
  const { workDir, file } = placeOf(tab);
  try {
    await api.put("/history", {
      id: hid, engine, sessionId: id, title: first.slice(0, TITLE_MAX), workDir, file,
      log: localStorage.getItem(tabKey(LOG_KEY, tab)) ?? "", crew: savedCrew(tab),
    });
  } catch (e) {
    note(`会話を履歴に残せませんでした: ${e.message}`, true, tab);
  }
}

// 履歴から選んだ会話を、続きから頼める状態に戻す（作業フォルダは呼ぶ側で戻しておく）
export function resumeConversation(entry) {
  const tab = tabs.current;
  clearCrew();
  clearQueue();
  session.set(entry.engine, entry.sessionId);
  localStorage.setItem(tabKey(HISTORY_KEY, tab), entry.id);
  tab.log.innerHTML = "";
  restoreLog(tab, entry.log);
  restoreCrew(tab, entry.crew);
  saveLog();
  saveCrew();
  note(`「${entry.title}」の続きです。このまま頼むと、続きから直せます`).classList.add("resume");
}

export function resetConversation(message, tab = tabs.current) {
  session.clear(tab);
  localStorage.removeItem(tabKey(HISTORY_KEY, tab));
  localStorage.removeItem(tabKey(LOG_KEY, tab));
  clearCrew(tab);
  clearQueue(tab);
  tab.log.innerHTML = "";
  if (message) note(message, false, tab);
  else showGuide(tab);
}

// この依頼で見た目の手本にするデザイン。表示中の HTML を直すだけの依頼には使わない
function designFor({ remake, taste }) {
  if (taste) return taste.design;
  const cur = state.designs?.current;
  if (!cur) return undefined;
  if (remake) return remake.theme ? undefined : cur;
  return state.recipe || !/\.html?$/i.test(currentFile()) ? cur : undefined;
}

// 入力欄の上の状態バー: 考え中・作業中・回答中と経過時間。タブごとに持ち、表示中のタブのものを出す
let ticker = null;
const status = {
  start(tab, label) {
    tab.status = { t0: Date.now(), kind: "thinking", label };
    ticker ??= setInterval(renderStatus, 1000);
    renderStatus();
  },
  set(tab, kind, label) {
    tab.status = { ...tab.status, kind, label };
    if (tab === tabs.current) renderStatus();
  },
  stop(tab) {
    tab.status = null;
    if (!tabs.all.some((t) => t.status)) {
      clearInterval(ticker);
      ticker = null;
    }
    renderStatus();
  },
};
export function renderStatus() {
  const st = tabs.current.status;
  $("status").hidden = !st;
  if (!st) return;
  $("status").dataset.kind = st.kind;
  $("statusText").textContent = st.label;
  const s = Math.floor((Date.now() - st.t0) / 1000);
  $("statusTime").textContent = s < 60 ? `${s}秒` : `${Math.floor(s / 60)}分${s % 60}秒`;
}

// 作業の途中経過（ツールの実行と途中のひとこと）は、折りたたみの「作業履歴」にまとめる
function workLog(ctx) {
  if (!ctx.work) {
    ctx.work = el("details", "work");
    ctx.work.append(el("summary"), el("div", "work-list"));
    ctx.tab.log.appendChild(ctx.work);
  }
  return ctx.work;
}
function addWork(ctx, node) {
  const work = workLog(ctx);
  const list = work.querySelector(".work-list");
  list.append(node);
  ctx.steps = (ctx.steps ?? 0) + (node.classList.contains("work-tool") ? 1 : 0);
  work.querySelector("summary").textContent = `作業履歴（${ctx.steps} 件）`;
  ctx.tab.log.scrollTop = ctx.tab.log.scrollHeight;
}

function handle(ev, ctx) {
  if (ev.type === "engine") {
    ctx.engine = ev.id;
  } else if (ev.type === "init") {
    session.set(ctx.engine, ev.sessionId, ctx.tab);
  } else if (ev.type === "thinking") {
    status.set(ctx.tab, "thinking", "考えています");
  } else if (ev.type === "text") {
    if (!ctx.current) {
      ctx.current = add("assistant md", "", ctx.tab);
      ctx.raw = "";
    }
    ctx.raw += ev.text;
    ctx.current.innerHTML = renderMarkdown(ctx.raw);
    status.set(ctx.tab, "writing", "回答を書いています");
    ctx.tab.log.scrollTop = ctx.tab.log.scrollHeight;
  } else if (ev.type === "tool") {
    if (ctx.current) {
      ctx.current.className = "work-text";
      addWork(ctx, ctx.current);
      ctx.current = null;
    }
    addWork(ctx, el("div", "work-tool", `${ev.name} ${ev.detail}`));
    status.set(ctx.tab, "working", `作業中: ${ev.name} ${ev.detail}`);
  } else if (ev.type === "checkpoint") {
    ctx.checkpoint = ev;
  } else if (ev.type === "notice") {
    note(ev.message, false, ctx.tab);
  } else if (ev.type === "done") {
    if (ev.sessionId) session.set(ctx.engine, ev.sessionId, ctx.tab);
    const usd = typeof ev.costUsd === "number" ? `$${ev.costUsd.toFixed(3)}` : "";
    const cost = !usd ? "" : ev.subscription ? ` · サブスク内（API 換算 ${usd}）` : ` · API 従量課金 ${usd}`;
    note(`${ev.error ?? "完了"}${cost}`, ev.isError, ctx.tab);
    ctx.failed = ev.isError;
    linkFiles(ctx.tab);
  } else if (ev.type === "error") {
    ctx.failed = true;
    note(ev.message, true, ctx.tab);
  } else if (ev.type.startsWith("agent")) {
    if (ctx.crew) crewEvent(ctx.crew, ev);
  }
}

// 応答中に頼んだことはタブの順番待ちにし、いまの作業が終わったら同じ会話の続きとして順に送る。
// 取り下げたときは、続きを送るか取り消すかを選べるように止めておく
export function renderQueue() {
  const tab = tabs.current;
  const box = $("queue");
  box.hidden = !tab.queue.length;
  box.replaceChildren();
  if (!tab.queue.length) return;
  const head = el("div", "queue-head", tab.paused ? `順番待ち ${tab.queue.length} 件（取り下げたので止めています）` : `順番待ち ${tab.queue.length} 件（いまの作業のあとに順に送ります）`);
  if (tab.paused) {
    const go = el("button", "link", "続きを送る");
    go.type = "button";
    go.addEventListener("click", () => { tab.paused = false; next(tab); });
    head.append(" ", go);
  }
  box.append(head);
  tab.queue.forEach((q, i) => {
    const row = el("div", "queued");
    row.append(el("span", "queued-text", q.label));
    const x = el("button", "", "×");
    x.type = "button";
    x.title = "この依頼を取り消す";
    x.addEventListener("click", () => { tab.queue.splice(i, 1); renderQueue(); });
    row.append(x);
    box.append(row);
  });
}

function clearQueue(tab = tabs.current) {
  tab.queue.length = 0;
  tab.paused = false;
  if (tab === tabs.current) renderQueue();
}

function next(tab) {
  if (tab.running || tab.paused || !tab.queue.length) return tab === tabs.current && renderQueue();
  const job = tab.queue.shift();
  if (tab === tabs.current) renderQueue();
  run(tab, job);
}

// 送るボタン: 応答中に書いた依頼は順番待ちに足す（止めるのは状態バーの「取り下げる」）
export function renderSendButton() {
  $("send").textContent = state.running && (input.value.trim() || state.recipe) ? "順番待ちに足す" : "送る";
}

// 依頼を送る。選択・レシピ・画像・ファイルはいま画面にあるものをこの依頼に渡し、応答中なら順番待ちに足す
export async function send(args = {}) {
  const tab = tabs.current;
  const { message = "", remake, review, taste } = args;
  const images = await takeImages();
  const summary = taste ? `テイストを試す: ${taste.file}（${taste.label}）${taste.extra ? "\n要望: " + taste.extra : ""}`
    : remake ? `作り直し: ${remake.base} → ${remake.recipeLabel}${remake.theme ? " / " + remake.theme : ""}`
    : review ? `添削${review.qa ? "と想定問答集" : ""}: ${review.file}（${review.labels.join("・")}）${review.context ? "\n前提: " + review.context : ""}`
    : message || "（このレシピの手順で整える）";
  const tags = [state.recipe && `レシピ: ${state.recipe.label}`, state.selection && `選択: ${state.selection.label ?? state.selection.selector}`, images.length && `画像: ${images.map((p) => p.replace(/^images\//, "")).join(", ")}`].filter(Boolean);
  const job = {
    args, images,
    label: summary + (tags.length ? `\n[${tags.join(" / ")}]` : ""),
    workDir: state.workDir,
    file: args.file ?? currentFile(),
    selection: state.selection,
    recipe: state.recipe,
    design: designFor({ remake, taste }),
  };
  // 選択とレシピはこの依頼に渡したので外す。応答中に選び直せば、次の依頼に使える
  state.selection = null;
  state.recipe = null;
  emit("selection");
  renderComposer();
  if (!tab.running) return run(tab, job);
  tab.queue.push(job);
  renderSendButton();
  renderQueue();
}

// 依頼をサーバーに送り、返ってくる行（NDJSON）をそのタブに表示する。裏のタブでも最後まで進める
async function run(tab, job) {
  const { args, images, selection, recipe } = job;
  const { message = "", remake, review, taste, openWhenReady } = args;
  add("user", job.label, tab);
  if (openWhenReady && tab === tabs.current) expectFile(openWhenReady);
  const { engine, id } = session.get(tab);
  tab.running = new AbortController();
  renderTabs();
  renderSendButton();
  status.start(tab, "依頼を送りました");
  const ctx = { tab, engine, current: null, review, crew: review ? startCrew(review, tab) : null };
  const startedAt = Date.now();
  try {
    const body = JSON.stringify({
      message,
      sessionId: id,
      engine,
      workDir: job.workDir,
      file: job.file || undefined,
      selection: selection ?? undefined,
      recipe: taste ? undefined : recipe?.id,
      remake: remake && { base: remake.base, recipe: remake.recipe, theme: remake.theme, extra: remake.extra },
      review: review && { file: review.file, reviewers: review.reviewers, context: review.context, qa: review.qa },
      taste: taste && { file: taste.file, theme: taste.theme, extra: taste.extra },
      design: job.design,
      images: images.length ? images : undefined,
    });
    const res = await fetch("/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: tab.running.signal });
    if (!res.ok) throw new Error(await res.text());
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) if (line) handle(JSON.parse(line), ctx);
    }
    if (review && !ctx.failed) addFixButton(review, tab);
  } catch (e) {
    ctx.failed = true;
    if (e.name === "AbortError") {
      note("取り下げました", false, tab);
      tab.paused = tab.queue.length > 0;
      offerUndoAfterStop(startedAt, tab);
    }
    else note(e.message || String(e), true, tab);
  } finally {
    tab.running = null;
    tab.unseen = tab !== tabs.current; // 裏で終わったことをタブに出す
    status.stop(tab);
    renderTabs();
    renderComposer();
    renderSendButton();
    if (ctx.checkpoint) addUndo(ctx.checkpoint.id, ctx.checkpoint.files, ctx.failed ? [] : nextSteps({ remake, review, taste }, job.file), tab);
    if (ctx.crew) finishCrew(ctx.crew, { summary: ctx.current ? ctx.raw : "", failed: ctx.failed, review }, tab);
    saveLog(tab);
    saveHistory(tab);
    emit("chat:done");
    next(tab);
  }
}

export function setDraft(text, recipe) {
  state.recipe = recipe ?? null;
  input.value = text;
  renderComposer();
  renderSendButton();
  input.focus();
  $("form").classList.remove("flash");
  void $("form").offsetWidth;
  $("form").classList.add("flash");
  input.setSelectionRange(input.value.indexOf("：") + 1 || input.value.length, input.value.indexOf("：") + 1 || input.value.length);
}

export function initChat() {
  $("form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text && !state.recipe) return;
    if (!submit(text)) return;
    input.value = "";
    renderComposer();
    renderSendButton();
  });
  input.addEventListener("input", renderSendButton);
  $("stopRun").addEventListener("click", () => state.running?.abort());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("form").requestSubmit();
    else if (!input.value && previewKey(e)) e.preventDefault();
  });
  $("newChat").addEventListener("click", () => resetConversation("新しい会話を始めます（ファイルはそのまま）"));
  for (const tab of tabs.all) {
    if (!session.get(tab).id) {
      showGuide(tab);
      continue;
    }
    restoreLog(tab);
    restoreCrew(tab);
    note("前回の会話の続きです（↺ で新しい会話）", false, tab).classList.add("resume");
  }
  // 応答の途中でリロードしたときも、そこまでを残す
  window.addEventListener("pagehide", () => {
    for (const tab of tabs.all) if (session.get(tab).id) { saveLog(tab); saveCrew(tab); }
  });
}

