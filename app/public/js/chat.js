import { $, el, api, state, emit, session } from "./core.js";
import { currentFile, expectFile, loadFile, previewKey, refreshFiles } from "./preview.js";
import { renderMarkdown } from "./markdown.js";
import { clearCrew, crewEvent, finishCrew, openCrew, restoreCrew, saveCrew, savedCrew, startCrew } from "./crew.js";
import { renderComposer, submit } from "./intent.js";
import { takeImages } from "./attach.js";

const log = $("log");
const input = $("input");

function add(cls, text) {
  const n = el("div", "msg " + cls, text);
  log.appendChild(n);
  log.scrollTop = log.scrollHeight;
  return n;
}
export const note = (text, isError) => add(isError ? "meta err" : "meta", text);

// 状態バーや順番待ちが出てログが縮んだとき、一番下を見ていたなら一番下のままにする
let logHeight = log.clientHeight;
new ResizeObserver(() => {
  const shrunk = logHeight - log.clientHeight;
  logHeight = log.clientHeight;
  const gap = log.scrollHeight - log.clientHeight - log.scrollTop;
  if (shrunk > 0 && gap - shrunk < 30) log.scrollTop = log.scrollHeight;
}).observe(log);

// 返答の中のファイル名（`a.html` など）のうち、作業フォルダにあるものを開けるリンクにする
async function linkFiles() {
  const files = await refreshFiles();
  for (const code of log.querySelectorAll(".md code:not(.file-link)")) {
    const name = code.textContent.trim();
    const file = files.find((f) => f === name || f.endsWith("/" + name));
    if (file) { code.classList.add("file-link"); code.dataset.file = file; code.title = "プレビューで開く"; }
  }
}
log.addEventListener("click", (e) => {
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
async function offerUndoAfterStop(since) {
  await new Promise((r) => setTimeout(r, 1500));
  try {
    const r = await api.get(`/undo/latest?since=${since}`);
    if (r.id) addUndo(r.id, r.files);
  } catch (e) {
    note(`元に戻すための記録を確かめられませんでした: ${e.message}`, true);
  }
}

// AI やテイストの操作で書き換わったファイルを、その前に戻すボタン（押したあとは「やり直す」になる）。
// 続けてよく頼むこと（押すと入力欄に入る）も並べる
export function addUndo(id, files, next = []) {
  const b = el("button", "undo", "元に戻す");
  b.dataset.undo = id;
  b.title = `元に戻すファイル: ${files.join("、")}`;
  const row = add("actions", "");
  row.append(b);
  for (const [label, say] of next) {
    const n = el("button", "next", label);
    n.dataset.say = say;
    row.append(n);
  }
  saveLog();
}

function nextSteps({ remake, review, taste }) {
  if (review || taste || !/\.html?$/i.test(currentFile())) return [];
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
function addFixButton(review) {
  const b = el("button", "fix-review", "このまとめで直す");
  Object.assign(b.dataset, { file: review.file, review: review.output });
  b.title = "まとめの指摘を元のファイルに反映する依頼を、入力欄に書き出す";
  add("actions", "").append(el("button", "show-crew", "添削の様子を見る"), ...outputButtons(review), b);
}

function showGuide() {
  const g = el("div", "guide");
  g.innerHTML = `<h2>使い方</h2><ol>
    <li><b>始め方を選ぶ</b><span>右で「新しく作る」か「今ある資料を直す」を選びます</span></li>
    <li><b>下の入力欄に書く</b><span>作りたいもの・直したいことを書いて送ります</span></li>
    <li><b>見ながら直す</b><span>右のプレビューで気になる所を押すと、そこだけ直せます</span></li></ol>
    <p>添削・作り直し・テイストの案も、「添削して」のように書くだけで頼めます。ファイルの切り替えと会話の履歴は、上のファイル名から開きます。</p>`;
  log.appendChild(g);
}

// 会話の表示をブラウザに残し、リロードしても続きと一緒に戻せるようにする。
// 入りきらないときは古いやりとりから捨てる
const LOG_KEY = "app.chatlog";
function saveLog() {
  const nodes = [...log.children].filter((n) => !n.matches(".guide, .resume"));
  while (nodes.length) {
    try {
      localStorage.setItem(LOG_KEY, nodes.map((n) => n.outerHTML).join(""));
      return;
    } catch {
      nodes.shift();
    }
  }
  localStorage.removeItem(LOG_KEY);
}
function restoreLog(html = localStorage.getItem(LOG_KEY)) {
  if (!html) return;
  log.innerHTML = html;
  log.scrollTop = log.scrollHeight;
  linkFiles();
}

// 会話の履歴: やりとりが終わるたびに、画面の記録と一緒にサーバーへ残す。
// エンジンの会話 ID は続けると変わることがあるので、履歴には自前の ID を振る
const HISTORY_KEY = "app.historyId";
export const historyId = () => localStorage.getItem(HISTORY_KEY);
const TITLE_MAX = 60;

export async function saveHistory() {
  const { engine, id } = session.get();
  if (!id) return;
  let hid = historyId();
  if (!hid) {
    hid = crypto.randomUUID();
    localStorage.setItem(HISTORY_KEY, hid);
  }
  const first = log.querySelector(".msg.user")?.textContent.split("\n")[0].trim() ?? "";
  try {
    await api.put("/history", {
      id: hid, engine, sessionId: id, title: first.slice(0, TITLE_MAX), workDir: state.workDir, file: currentFile(),
      log: localStorage.getItem(LOG_KEY) ?? "", crew: savedCrew(),
    });
  } catch (e) {
    note(`会話を履歴に残せませんでした: ${e.message}`, true);
  }
}

// 履歴から選んだ会話を、続きから頼める状態に戻す（作業フォルダは呼ぶ側で戻しておく）
export function resumeConversation(entry) {
  clearCrew();
  clearQueue();
  session.set(entry.engine, entry.sessionId);
  localStorage.setItem(HISTORY_KEY, entry.id);
  log.innerHTML = "";
  restoreLog(entry.log);
  restoreCrew(entry.crew);
  saveLog();
  saveCrew();
  note(`「${entry.title}」の続きです。このまま頼むと、続きから直せます`).classList.add("resume");
}

export function resetConversation(message) {
  session.clear();
  localStorage.removeItem(HISTORY_KEY);
  localStorage.removeItem(LOG_KEY);
  clearCrew();
  clearQueue();
  log.innerHTML = "";
  if (message) note(message);
  else showGuide();
}

// この依頼で見た目の手本にするデザイン。表示中の HTML を直すだけの依頼には使わない
function designFor({ remake, taste }) {
  if (taste) return taste.design;
  const cur = state.designs?.current;
  if (!cur) return undefined;
  if (remake) return remake.theme ? undefined : cur;
  return state.recipe || !/\.html?$/i.test(currentFile()) ? cur : undefined;
}

// 入力欄の上の状態バー: 考え中・作業中・回答中と経過時間
const status = {
  timer: null,
  start(label) {
    this.t0 = Date.now();
    this.set("thinking", label);
    $("status").hidden = false;
    this.tick();
    this.timer = setInterval(() => this.tick(), 1000);
  },
  set(kind, label) {
    $("status").dataset.kind = kind;
    $("statusText").textContent = label;
  },
  tick() {
    const s = Math.floor((Date.now() - this.t0) / 1000);
    $("statusTime").textContent = s < 60 ? `${s}秒` : `${Math.floor(s / 60)}分${s % 60}秒`;
  },
  stop() {
    clearInterval(this.timer);
    $("status").hidden = true;
  },
};

// 作業の途中経過（ツールの実行と途中のひとこと）は、折りたたみの「作業履歴」にまとめる
function workLog(ctx) {
  if (!ctx.work) {
    ctx.work = el("details", "work");
    ctx.work.append(el("summary"), el("div", "work-list"));
    log.appendChild(ctx.work);
  }
  return ctx.work;
}
function addWork(ctx, node) {
  const work = workLog(ctx);
  const list = work.querySelector(".work-list");
  list.append(node);
  ctx.steps = (ctx.steps ?? 0) + (node.classList.contains("work-tool") ? 1 : 0);
  work.querySelector("summary").textContent = `作業履歴（${ctx.steps} 件）`;
  log.scrollTop = log.scrollHeight;
}

function handle(ev, ctx) {
  if (ev.type === "engine") {
    ctx.engine = ev.id;
  } else if (ev.type === "init") {
    session.set(ctx.engine, ev.sessionId);
  } else if (ev.type === "thinking") {
    status.set("thinking", "考えています");
  } else if (ev.type === "text") {
    if (!ctx.current) {
      ctx.current = add("assistant md", "");
      ctx.raw = "";
    }
    ctx.raw += ev.text;
    ctx.current.innerHTML = renderMarkdown(ctx.raw);
    status.set("writing", "回答を書いています");
    log.scrollTop = log.scrollHeight;
  } else if (ev.type === "tool") {
    if (ctx.current) {
      ctx.current.className = "work-text";
      addWork(ctx, ctx.current);
      ctx.current = null;
    }
    addWork(ctx, el("div", "work-tool", `${ev.name} ${ev.detail}`));
    status.set("working", `作業中: ${ev.name} ${ev.detail}`);
  } else if (ev.type === "checkpoint") {
    ctx.checkpoint = ev;
  } else if (ev.type === "notice") {
    note(ev.message);
  } else if (ev.type === "done") {
    if (ev.sessionId) session.set(ctx.engine, ev.sessionId);
    const usd = typeof ev.costUsd === "number" ? `$${ev.costUsd.toFixed(3)}` : "";
    const cost = !usd ? "" : ev.subscription ? ` · サブスク内（API 換算 ${usd}）` : ` · API 従量課金 ${usd}`;
    note(`${ev.error ?? "完了"}${cost}`, ev.isError);
    ctx.failed = ev.isError;
    linkFiles();
  } else if (ev.type === "error") {
    ctx.failed = true;
    note(ev.message, true);
  } else if (ev.type.startsWith("agent")) {
    if (ctx.review) crewEvent(ev);
  }
}

// 応答中に頼んだことは順番待ちにし、いまの作業が終わったら同じ会話の続きとして順に送る。
// 取り下げたときは、続きを送るか取り消すかを選べるように止めておく
const queue = [];
let paused = false;

function renderQueue() {
  const box = $("queue");
  box.hidden = !queue.length;
  box.replaceChildren();
  if (!queue.length) return;
  const head = el("div", "queue-head", paused ? `順番待ち ${queue.length} 件（取り下げたので止めています）` : `順番待ち ${queue.length} 件（いまの作業のあとに順に送ります）`);
  if (paused) {
    const go = el("button", "link", "続きを送る");
    go.type = "button";
    go.addEventListener("click", () => { paused = false; next(); });
    head.append(" ", go);
  }
  box.append(head);
  queue.forEach((q, i) => {
    const row = el("div", "queued");
    row.append(el("span", "queued-text", q.label));
    const x = el("button", "", "×");
    x.type = "button";
    x.title = "この依頼を取り消す";
    x.addEventListener("click", () => { queue.splice(i, 1); renderQueue(); });
    row.append(x);
    box.append(row);
  });
}

function clearQueue() {
  queue.length = 0;
  paused = false;
  renderQueue();
}

function next() {
  if (state.running || paused || !queue.length) return renderQueue();
  const q = queue.shift();
  renderQueue();
  state.selection = q.selection;
  state.recipe = q.recipe;
  send(q.args);
}

// 送るボタン: 応答中に書いた依頼は順番待ちに足す（止めるのは状態バーの「取り下げる」）
function renderSendButton() {
  $("send").textContent = state.running && (input.value.trim() || state.recipe) ? "順番待ちに足す" : "送る";
}

// 依頼を送り、返ってくる行（NDJSON）を順に表示する
export async function send(args = {}) {
  const { message = "", remake, review, taste, openWhenReady } = args;
  const images = args.images ?? await takeImages(); // 順番待ちから送るときは、足したときの画像を使う
  const summary = taste ? `テイストを試す: ${taste.file}（${taste.label}）${taste.extra ? "\n要望: " + taste.extra : ""}`
    : remake ? `作り直し: ${remake.base} → ${remake.recipeLabel}${remake.theme ? " / " + remake.theme : ""}`
    : review ? `添削${review.qa ? "と想定問答集" : ""}: ${review.file}（${review.labels.join("・")}）${review.context ? "\n前提: " + review.context : ""}`
    : message || "（このレシピの手順で整える）";
  const tags = [state.recipe && `レシピ: ${state.recipe.label}`, state.selection && `選択: ${state.selection.label ?? state.selection.selector}`, images.length && `画像: ${images.map((p) => p.replace(/^images\//, "")).join(", ")}`].filter(Boolean);
  const label = summary + (tags.length ? `\n[${tags.join(" / ")}]` : "");
  if (state.running) {
    queue.push({ args: { ...args, images, file: args.file ?? currentFile() }, selection: state.selection, recipe: state.recipe, label });
    state.selection = null;
    state.recipe = null;
    emit("selection");
    renderComposer();
    renderSendButton();
    return renderQueue();
  }
  add("user", label);
  if (openWhenReady) expectFile(openWhenReady);
  const { engine, id } = session.get();
  state.running = new AbortController();
  renderSendButton();
  status.start("依頼を送りました");
  const ctx = { engine, current: null, review };
  const startedAt = Date.now();
  if (review) startCrew(review);
  try {
    const body = JSON.stringify({
      message,
      sessionId: id,
      engine,
      file: (args.file ?? currentFile()) || undefined,
      selection: state.selection ?? undefined,
      recipe: taste ? undefined : state.recipe?.id,
      remake: remake && { base: remake.base, recipe: remake.recipe, theme: remake.theme, extra: remake.extra },
      review: review && { file: review.file, reviewers: review.reviewers, context: review.context, qa: review.qa },
      taste: taste && { file: taste.file, theme: taste.theme, extra: taste.extra },
      design: designFor({ remake, taste }),
      images: images.length ? images : undefined,
    });
    // 選択とレシピはこの依頼に渡したので外す。応答中に選び直せば、次の依頼に使える
    state.selection = null;
    state.recipe = null;
    emit("selection");
    renderComposer();
    const res = await fetch("/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: state.running.signal });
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
    if (review && !ctx.failed) addFixButton(review);
  } catch (e) {
    ctx.failed = true;
    if (e.name === "AbortError") {
      note("取り下げました");
      paused = queue.length > 0;
      offerUndoAfterStop(startedAt);
    }
    else note(e.message || String(e), true);
  } finally {
    state.running = null;
    status.stop();
    renderComposer();
    renderSendButton();
    if (ctx.checkpoint) addUndo(ctx.checkpoint.id, ctx.checkpoint.files, ctx.failed ? [] : nextSteps({ remake, review, taste }));
    if (review) finishCrew({ summary: ctx.current ? ctx.raw : "", failed: ctx.failed, review });
    saveLog();
    saveHistory();
    emit("chat:done");
    next();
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
  if (session.get().id) {
    restoreLog();
    restoreCrew();
    note("前回の会話の続きです（↺ で新しい会話）").classList.add("resume");
  } else showGuide();
  window.addEventListener("pagehide", () => { if (session.get().id) { saveLog(); saveCrew(); } }); // 応答の途中でリロードしたときも、そこまでを残す
}
