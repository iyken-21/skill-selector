import { $, el, state, emit, session, skillPlan, addRecipeOptions } from "./core.js";
import { currentFile, expectFile } from "./preview.js";
import { renderMarkdown } from "./markdown.js";
import { searchable } from "./combo.js";

const log = $("log");
const input = $("input");
const DEFAULT_PLACEHOLDER = input.placeholder;

function add(cls, text) {
  const n = el("div", "msg " + cls, text);
  log.appendChild(n);
  log.scrollTop = log.scrollHeight;
  return n;
}
export const note = (text, isError) => add(isError ? "meta err" : "meta", text);

function showGuide() {
  const g = el("div", "guide");
  g.innerHTML = `<h2>使い方</h2><ol>
    <li>右の「何を作りますか？」から種類を選ぶか、ここに作りたいものを書いて送る</li>
    <li>開いたファイルを整えるときは、入力欄の上でレシピを選んで送る</li>
    <li>一部だけ直すときは「要素を選んで直す」でクリックしてから、どう変えるか書く</li>
    <li>元のファイルを残して別の形にしたいときは「レシピで作り直す…」</li></ol>`;
  log.appendChild(g);
}

export function resetConversation(message) {
  session.clear();
  log.innerHTML = "";
  if (message) note(message);
  else showGuide();
}

// 入力欄の上に出す「選択中の要素」の札と、レシピの行
export function renderChips() {
  const box = $("chips");
  box.innerHTML = "";
  const chip = (label, onClear) => {
    const c = el("div", "chip");
    c.append(el("span", "", label));
    const x = el("button", "", "×");
    x.type = "button";
    x.title = "外す";
    x.onclick = onClear;
    c.append(x);
    box.append(c);
  };
  if (state.selection) chip(`選択: ${state.selection.selector}`, () => { state.selection = null; renderChips(); });
  if (state.config) box.append(planLine());
}

// 入力欄の上で、レシピを選び、この依頼で使うスキルを見せる
function planLine() {
  const { recipes, always } = state.config.catalog;
  const line = el("div", "plan");
  const pick = el("select");
  pick.add(new Option("レシピなし", ""));
  addRecipeOptions(pick, recipes);
  pick.value = state.recipe?.id ?? "";
  pick.title = "選んだレシピの手順で作る・直す";
  pick.onchange = () => {
    const r = recipes.find((x) => x.id === pick.value);
    state.recipe = r ? { id: r.id, label: r.label } : null;
    renderChips();
  };
  line.append(pick);
  searchable(pick);
  const { recipe, skills } = skillPlan(state.recipe?.id);
  const fix = Boolean(recipe) && /\.html?$/i.test(currentFile());
  input.placeholder = fix ? "要望がなければ空のまま送信。このレシピの手順で整えます" : recipe ? "作りたいものを書く" : DEFAULT_PLACEHOLDER;
  const text = el("div", "plan-skills");
  if (recipe) {
    text.append(fix ? "表示中のファイルをこの順で直します: " : "使うスキル: ");
    skills.forEach((s, i) => {
      if (i) text.append(" → ");
      text.append(el("code", "", s));
    });
  } else {
    text.append(`使ってよいスキル ${skills.length} 個からエージェントが選びます`);
    if (always.length) text.append(`（いつも使う: ${always.join("、")}）`);
  }
  text.title = "設定の「スキル」「レシピ」で変えられます";
  line.append(text);
  return line;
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
  } else if (ev.type === "notice") {
    note(ev.message);
  } else if (ev.type === "done") {
    if (ev.sessionId) session.set(ctx.engine, ev.sessionId);
    const cost = typeof ev.costUsd === "number" ? ` · $${ev.costUsd.toFixed(3)}` : "";
    note(`${ev.error ?? "完了"}${cost}`, ev.isError);
  } else if (ev.type === "error") {
    note(ev.message, true);
  }
}

// 依頼を送り、返ってくる行（NDJSON）を順に表示する
export async function send({ message = "", remake, openWhenReady } = {}) {
  if (state.running) return;
  const summary = remake ? `作り直し: ${remake.base} → ${remake.recipeLabel}${remake.theme ? " / " + remake.theme : ""}` : message || "（このレシピの手順で整える）";
  const tags = [state.recipe && `レシピ: ${state.recipe.label}`, state.selection && `選択: ${state.selection.selector}`].filter(Boolean);
  add("user", summary + (tags.length ? `\n[${tags.join(" / ")}]` : ""));
  if (openWhenReady) expectFile(openWhenReady);
  const { engine, id } = session.get();
  state.running = new AbortController();
  $("send").textContent = "停止";
  status.start("依頼を送りました");
  const ctx = { engine, current: null };
  try {
    const res = await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        sessionId: id,
        engine,
        file: currentFile() || undefined,
        selection: state.selection ?? undefined,
        recipe: state.recipe?.id,
        remake: remake && { base: remake.base, recipe: remake.recipe, theme: remake.theme, extra: remake.extra },
      }),
      signal: state.running.signal,
    });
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
  } catch (e) {
    if (e.name === "AbortError") note("停止しました");
    else note(e.message || String(e), true);
  } finally {
    state.running = null;
    status.stop();
    $("send").textContent = "送信";
    state.selection = null;
    state.recipe = null;
    renderChips();
    emit("chat:done");
  }
}

export function setDraft(text, recipe) {
  state.recipe = recipe ?? null;
  input.value = text;
  renderChips();
  input.focus();
  input.setSelectionRange(input.value.indexOf("：") + 1 || input.value.length, input.value.indexOf("：") + 1 || input.value.length);
}

export function initChat() {
  $("form").addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.running) return state.running.abort();
    const text = input.value.trim();
    if (!text && !state.recipe) return;
    input.value = "";
    send({ message: text });
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("form").requestSubmit();
  });
  $("newChat").addEventListener("click", () => resetConversation("新しい会話を始めます（ファイルはそのまま）"));
  if (session.get().id) note("前回の会話の続きです（「会話をリセット」で最初から）");
  else showGuide();
}
