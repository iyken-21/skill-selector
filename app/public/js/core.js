// 画面全体で共有する状態と小さな道具

export const $ = (id) => document.getElementById(id);

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// レシピを group ごとの <optgroup> にまとめて select に足す。
// group の順はカタログに出てくる順で、show で外したレシピしかない group は出さない
export function addRecipeOptions(select, recipes, show = () => true) {
  const groups = new Map();
  for (const r of recipes) {
    const name = r.group ?? "その他";
    if (!groups.has(name)) groups.set(name, Object.assign(el("optgroup"), { label: name }));
    if (show(r)) groups.get(name).append(new Option(r.label, r.id));
  }
  select.append(...[...groups.values()].filter((g) => g.children.length));
}

// 並行して進める作業のタブ。会話と作業フォルダ・ファイルをタブごとに持つ（切り替えは tabs.js）
export const tabs = { all: [], current: null };
// タブごとの保存先。最初のタブは id が空で、これまでの保存先をそのまま使う
export const tabKey = (name, tab = tabs.current) => (tab.id ? `${name}.${tab.id}` : name);

export const state = {
  config: null, // GET /config の結果（設定・カタログ・作業フォルダ）
  engines: [], // GET /engines の結果（状態・モデル一覧）
  workDir: "",
  base: "", // 作り変えの元にするファイル（作業フォルダからの相対パス）
  selection: null, // 選んだ要素 { selector, html }
  recipe: null, // 最初のボタンで選んだレシピ { id, label }
  get running() { return tabs.current?.running ?? null; }, // 表示中のタブの応答（AbortController）
};

const listeners = {};
export const on = (ev, fn) => (listeners[ev] ??= []).push(fn);
export const emit = (ev, data) => (listeners[ev] ?? []).forEach((fn) => fn(data));

async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.text()) || `${res.status}`);
  return res.json();
}
export const api = {
  get: (url) => request("GET", url),
  post: (url, body = {}) => request("POST", url, body),
  put: (url, body) => request("PUT", url, body),
};

export const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 60 ? `${m} 分前` : m < 1440 ? `${Math.round(m / 60)} 時間前` : `${Math.round(m / 1440)} 日前`;
};

export const tildePath = (p) => p.replace(/^\/Users\/[^/]+/, "~");

// 会話はエンジンごとに別物なので、どのエンジンの会話かも一緒に覚える
export const session = {
  get(tab = tabs.current) {
    try { return JSON.parse(localStorage.getItem(tabKey("app.session", tab))) ?? {}; } catch { return {}; }
  },
  set(engine, id, tab = tabs.current) { localStorage.setItem(tabKey("app.session", tab), JSON.stringify({ engine, id })); },
  clear(tab = tabs.current) { localStorage.removeItem(tabKey("app.session", tab)); },
};

// 別のウィンドウで見るページを開く。アプリの画面は新しいウィンドウを開けないので、既定のブラウザに頼む
export function openExternal(url) {
  if (!state.config?.app) return void window.open(url, "_blank", "noopener");
  api.post("/external", { url: new URL(url, location.href).href }).catch((e) => emit("note", { text: e.message, error: true }));
}

// ダイアログの「閉じる」ボタンをまとめて配線する
export function wireDialogs() {
  for (const btn of document.querySelectorAll("dialog [data-close]")) {
    btn.addEventListener("click", () => btn.closest("dialog").close());
  }
}

// この依頼でエージェントに渡すスキル（server/prompt.ts の skillsFor と同じ決め方）
export function skillPlan(recipeId, theme) {
  const { recipes, always, disabled, pool } = state.config.catalog;
  const recipe = recipes.find((r) => r.id === recipeId);
  if (!recipe) return { recipe: null, skills: pool };
  const extra = theme ? ["example-skills:theme-factory"] : [];
  return { recipe, skills: [...new Set([...recipe.steps, ...extra, ...always])].filter((n) => !disabled.includes(n)) };
}
