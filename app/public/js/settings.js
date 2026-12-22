import { $, el, state, api, emit, openExternal } from "./core.js";
import { STARTERS } from "./start.js";
import { combo } from "./combo.js";

let draft = null; // 保存前の設定（保存かキャンセルまで画面の中だけで持つ）

const ROLE_LABEL = {
  taste: "方向性", tone: "見た目・トーン", content: "中身づくり", build: "形にする", finish: "仕上げ・確認",
};

export async function loadEngines(refresh) {
  state.engines = await api.get("/engines" + (refresh ? "?refresh=1" : ""));
  emit("engines");
  return state.engines;
}

export function engineSummary() {
  const s = state.config.settings;
  const info = state.engines.find((e) => e.id === s.engine);
  const choice = s.engines[s.engine];
  const model = info?.models.find((m) => m.id === choice.model);
  const label = state.config.engines.find((e) => e.id === s.engine)?.label ?? s.engine;
  const ok = info ? info.status.installed && info.status.loggedIn : null;
  return { text: `${label} · ${model?.label ?? (choice.model || "既定のモデル")}${choice.effort ? " · " + choice.effort : ""}`, ok };
}

function statusText(st, canLogin) {
  if (!st.installed) return { text: "インストールされていません", ng: true };
  if (!st.loggedIn) return { text: `v${st.version ?? "?"} · ログインしていません${canLogin ? "" : "（ターミナルでログインしてください）"}`, ng: true };
  return { text: `v${st.version ?? "?"} · ログイン済み${st.account ? "（" + st.account + "）" : ""}`, ng: false };
}

// ブラウザでログインしてもらい、終わったら状態を調べ直す
function loginButton(info) {
  const btn = el("button", "", "ブラウザでログインする");
  const buttons = el("div", "row-buttons");
  buttons.append(btn);
  const box = field("ログイン", buttons, `ブラウザが開きます。${info.label} で使っているアカウントでログインしてください`);
  const note = box.querySelector(".note");
  btn.onclick = async () => {
    btn.disabled = true;
    note.textContent = "ブラウザでログインを済ませてください。終わると、ここが自動で切り替わります";
    try {
      await api.post("/engines/login", { id: info.id });
      await loadEngines(true);
      renderEngines();
    } catch (e) {
      btn.disabled = false;
      note.textContent = e.message;
    }
  };
  return box;
}

// 本体の場所。自動で見つからないときに、利用者が自分で選べるようにする（デスクトップ版だけ）
function pathField(info) {
  const path = draft.engines[info.id].path;
  const dialog = window.__TAURI__?.dialog;
  // 自動で見つかっていれば出さない（選んだあとは、戻せるように出す）
  if (!path && (!dialog || info.status.installed)) return null;
  const buttons = el("div", "row-buttons");
  const note = path ? `選んだ本体: ${path}` : "自動で見つからないときは、本体（コマンド）を自分で選べます";
  const box = field("本体の場所", buttons, note);
  const msg = box.querySelector(".note");
  const send = async (next, btn) => {
    btn.disabled = true;
    try {
      state.config = await api.post("/engines/path", { id: info.id, path: next });
      draft = { ...draft, engines: { ...draft.engines, [info.id]: { ...draft.engines[info.id], path: next } } };
      await loadEngines(true);
      renderEngines();
    } catch (e) {
      btn.disabled = false;
      msg.textContent = e.message;
    }
  };
  if (dialog) {
    const pick = el("button", "", "選ぶ…");
    pick.onclick = async () => {
      const file = await dialog.open({ multiple: false, directory: false, title: `${info.label} の本体を選ぶ` }).catch((e) => { msg.textContent = String(e); return null; });
      if (typeof file === "string") send(file, pick);
    };
    buttons.append(pick);
  }
  if (path) {
    const auto = el("button", "", "自動で探すのに戻す");
    auto.onclick = () => send("", auto);
    buttons.append(auto);
  }
  return box;
}

function select(options, value, onChange) {
  const s = el("select");
  for (const [v, label] of options) s.add(new Option(label, v));
  s.value = options.some(([v]) => v === value) ? value : options[0]?.[0] ?? "";
  s.onchange = () => onChange(s.value);
  return s;
}

function field(label, control, note) {
  const f = el("div", "field");
  f.append(el("label", "", label), control);
  if (note) f.append(el("div", "note", note));
  return f;
}

function renderEngines() {
  const panel = $("enginePanel");
  panel.innerHTML = "";
  if (!state.engines.length) return panel.append(el("p", "msg meta", "エンジンの状態を調べています…"));
  for (const info of state.engines) {
    const choice = draft.engines[info.id];
    const card = el("div", "engine-card" + (draft.engine === info.id ? " selected" : ""));
    const top = el("div", "top");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "engine";
    radio.checked = draft.engine === info.id;
    radio.disabled = !info.status.installed;
    radio.onchange = () => { draft = { ...draft, engine: info.id }; renderEngines(); };
    const st = statusText(info.status, info.canLogin);
    top.append(radio, el("b", "", info.label), el("span", "engine-state" + (st.ng ? " ng" : ""), st.text));
    card.append(top);
    if (info.status.installed && !info.status.loggedIn && info.canLogin) card.append(loginButton(info));
    const where = pathField(info);
    if (where) card.append(where);
    if (info.status.installed) {
      const setChoice = (patch) => {
        draft = { ...draft, engines: { ...draft.engines, [info.id]: { ...choice, ...patch } } };
        renderEngines();
      };
      const model = info.models.find((m) => m.id === choice.model);
      const models = [["", "既定（CLI の設定に従う）"], ...info.models.map((m) => [m.id, m.label])];
      card.append(field("モデル", select(models, choice.model, (v) => setChoice({ model: v, effort: "" })), model?.description));
      const efforts = model?.efforts ?? [...new Set(info.models.flatMap((m) => m.efforts))];
      if (efforts.length) card.append(field("推論の強さ", select([["", "既定"], ...efforts.map((e) => [e, e])], choice.effort, (v) => setChoice({ effort: v }))));
    }
    panel.append(card);
  }
  const again = el("button", "engine-again", "状態を調べ直す");
  again.onclick = async () => { panel.prepend(el("p", "msg meta", "調べています…")); await loadEngines(true); renderEngines(); };
  panel.append(again);
}

// ---- スキル ----
// 使うかどうか: カタログといつも使うスキルは「外していなければ使う」、それ以外は「足したら使う」
const UPDATE_TITLE = {
  update: "GitHub の中身が変わっています。押すと入れ替えます",
  latest: "GitHub と同じ中身です。押すと入れ直します",
  error: "更新を確かめられませんでした。押すと GitHub から入れ直します",
};
let updateStates = {}; // studio:名前 → "update" | "latest" | "error"
let localSkills = [];
let skillQuery = "";
let skillFilter = "all";

const isCatalog = (name) => state.config.catalog.skills.some((s) => s.name === name);

function isOn(name) {
  const { disabled, extra, always } = draft.skills;
  return !disabled.includes(name) && (isCatalog(name) || extra.includes(name) || always.includes(name));
}

function setOn(name, on) {
  const { disabled, extra, always } = draft.skills;
  const builtIn = isCatalog(name) || always.includes(name);
  draft = {
    ...draft,
    skills: {
      ...draft.skills,
      disabled: on || !builtIn ? disabled.filter((n) => n !== name) : [...new Set([...disabled, name])],
      extra: on && !builtIn ? [...new Set([...extra, name])] : extra.filter((n) => n !== name),
    },
  };
}

function setAlways(name, on) {
  const { always, disabled } = draft.skills;
  draft = {
    ...draft,
    skills: {
      ...draft.skills,
      always: on ? [...new Set([...always, name])] : always.filter((n) => n !== name),
      disabled: on ? disabled.filter((n) => n !== name) : disabled,
    },
  };
}

// 一覧に出すスキル: カタログ（プラグインのものを含む）と、手元に入っているもの
function skillItems() {
  const local = new Map(localSkills.map((s) => [s.name, s]));
  const catalog = state.config.catalog.skills.map((s) => ({
    name: s.name, description: s.use_when ?? local.get(s.name)?.description ?? "", url: local.get(s.name)?.url, tag: `カタログ・${ROLE_LABEL[s.role] ?? s.role}`, kind: "catalog",
  }));
  const rest = localSkills.filter((s) => !isCatalog(s.name)).map((s) => ({
    name: s.name, description: s.description, url: s.url, kind: s.source === "app" ? "app" : "local", tag: s.source === "app" ? "GitHub" : s.source === "codex" ? "Codex" : "",
  }));
  return [...catalog, ...rest];
}

const FILTERS = [["all", "すべて"], ["on", "使ってよい"], ["catalog", "カタログ"], ["app", "GitHub"]];

function matches(item) {
  if (skillFilter === "on" && !isOn(item.name)) return false;
  if (skillFilter === "catalog" && item.kind !== "catalog") return false;
  if (skillFilter === "app" && item.kind !== "app") return false;
  const q = skillQuery.trim().toLowerCase();
  return !q || item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
}

function renderAlways() {
  const box = $("alwaysBox");
  box.innerHTML = "";
  const { always } = draft.skills;
  if (!always.length) box.append(el("span", "msg meta", "なし"));
  for (const name of always) {
    const chip = el("span", "chip");
    const x = el("button", "", "×");
    x.title = "いつも使うスキルから外す";
    x.onclick = () => { setAlways(name, false); renderAlways(); renderSkillList(); };
    chip.append(el("span", "", name), x);
    box.append(chip);
  }
}

function removeButton(item) {
  const btn = el("button", "ghost danger", "削除");
  btn.title = "アプリに入れたこのスキルを削除する";
  btn.onclick = async () => {
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "本当に削除";
      return;
    }
    try {
      await api.post("/skills/remove", { name: item.name });
      setOn(item.name, false);
      setAlways(item.name, false);
      await refreshLocalSkills();
      renderAlways();
      renderSkillList();
    } catch (e) {
      $("settingsError").textContent = e.message;
    }
  };
  return btn;
}

function skillRow(item) {
  const row = el("div", "skill-item");
  const label = el("label", "skill-main");
  const cb = el("input");
  cb.type = "checkbox";
  cb.checked = isOn(item.name);
  cb.onchange = () => { setOn(item.name, cb.checked); renderSkillCount(); };
  label.append(cb, el("code", "", item.name));
  if (item.tag) label.append(el("span", "tag", item.tag));
  const desc = el("span", "desc", item.description);
  desc.title = item.description;
  label.append(desc);
  row.append(label);

  const always = el("button", "ghost always", "いつも");
  always.title = "どの依頼でも使う";
  always.classList.toggle("on", draft.skills.always.includes(item.name));
  always.onclick = () => {
    setAlways(item.name, !draft.skills.always.includes(item.name));
    renderAlways();
    renderSkillList();
  };
  row.append(always);
  if (item.url) {
    const a = el("a", "ghost-link", "GitHub");
    a.href = item.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.onclick = (e) => { e.preventDefault(); openExternal(item.url); };
    const st = updateStates[item.name];
    if (st === "update") label.insertBefore(el("span", "tag update", "更新あり"), desc);
    const update = el("button", st === "update" ? "ghost has-update" : "ghost", st === "update" ? "更新する" : "入れ直す");
    update.title = UPDATE_TITLE[st] ?? "GitHub から入れ直す";
    update.onclick = () => installSkill(item.url, update);
    row.append(a, update);
  }
  if (localSkills.some((s) => s.name === item.name)) {
    const share = el("button", "ghost", "書き出す");
    share.title = "ほかの人に渡すファイルにする（GitHub から入れたものは URL だけ、それ以外は中身ごと）";
    share.onclick = () => exportSkills([item.name], share);
    row.append(share);
  }
  if (item.kind === "app") row.append(removeButton(item));
  return row;
}

const MAX_SHARE_BYTES = 30_000_000;

function shareMsg(text, isError = false) {
  const box = $("shareMsg");
  box.className = isError ? "msg err install-msg" : "msg meta install-msg";
  box.textContent = text;
}

async function exportSkills(names, btn) {
  btn.disabled = true;
  try {
    const { path } = await api.post("/skills/export", { names });
    shareMsg(`書き出しました: ${path}`);
  } catch (e) {
    shareMsg(e.message, true);
  } finally {
    btn.disabled = false;
  }
}

// 共有ファイルを送り、結果を知らせる。choices は同じ名前のスキルがあったときに選んだこと
async function sendImport(template, choices) {
  const r = await api.post("/skills/import", { template, choices });
  await refreshLocalSkills();
  for (const name of r.installed) setOn(name, true);
  const same = r.skipped.filter((s) => s.where === "app").length;
  const local = r.skipped.filter((s) => s.where === "local").map((s) => s.name);
  const parts = [];
  if (r.installed.length) parts.push(`${r.installed.join("、")} を入れて、使うようにしました（保存すると反映されます）`);
  if (same) parts.push(`${same} 個は入れ済みで同じでした`);
  if (local.length) parts.push(`${local.join("、")} は普段の Claude Code に同じものがあるので入れませんでした`);
  if (r.conflicts.length) parts.push(`${r.conflicts.length} 個は同じ名前で中身の違うスキルがあります。下で選んでください`);
  if (r.failed.length) parts.push(`入れられなかったもの: ${r.failed.map((f) => `${f.name}（${f.reason}）`).join("、")}`);
  shareMsg(parts.join("。"), r.failed.length > 0);
  renderSkillList();
  return r;
}

function conflictRow(template, skill, suggested) {
  const row = el("div", "add-row conflict-row");
  row.append(el("span", "", `${skill.name}: 同じ名前のスキルがあり、中身が違います`));
  const as = el("input");
  as.value = suggested;
  as.hidden = true;
  as.title = "別の名前（英数字と - _ . で 64 文字まで）";
  const choose = async (choice, btn) => {
    btn.disabled = true;
    try {
      const r = await sendImport({ ...template, skills: [skill] }, { [skill.name]: choice });
      if (!r.failed.length) row.remove();
    } catch (e) {
      shareMsg(e.message, true);
    } finally {
      btn.disabled = false;
    }
  };
  const replace = el("button", "ghost", "置き換える");
  replace.title = "いまのスキルを消して、届いたものを入れます";
  replace.onclick = () => choose({ action: "replace" }, replace);
  const rename = el("button", "ghost", "別の名前で入れる");
  rename.onclick = () => {
    if (as.hidden) { as.hidden = false; rename.textContent = "この名前で入れる"; as.focus(); return; }
    if (as.value.trim()) choose({ action: "rename", as: as.value.trim() }, rename);
  };
  as.onkeydown = (e) => { if (e.key === "Enter") rename.click(); };
  const skip = el("button", "ghost", "入れない");
  skip.onclick = () => row.remove();
  row.append(as, replace, rename, skip);
  return row;
}

async function importSkills(file) {
  const box = $("shareConflicts");
  box.innerHTML = "";
  try {
    if (file.size > MAX_SHARE_BYTES) throw new Error("ファイルが大きすぎます");
    shareMsg("読み込んでいます…（GitHub のものは取得に少し時間がかかります）");
    const template = JSON.parse(await file.text());
    const r = await sendImport(template);
    for (const c of r.conflicts) {
      const skill = template.skills.find((s) => s.name === c.name);
      if (skill) box.append(conflictRow(template, skill, c.suggested));
    }
  } catch (e) {
    shareMsg(e instanceof SyntaxError ? "JSON のファイルではありません" : e.message, true);
  }
}

function renderSkillCount() {
  const items = skillItems();
  $("skillCount").textContent = `使ってよい ${items.filter((i) => isOn(i.name)).length} / 全 ${items.length}`;
}

function renderSkillList() {
  const box = $("skillList");
  box.innerHTML = "";
  const shown = skillItems().filter(matches);
  if (!shown.length) box.append(el("p", "msg meta", "該当するスキルはありません"));
  for (const item of shown) box.append(skillRow(item));
  renderSkillCount();
}

async function refreshLocalSkills() {
  localSkills = await api.get("/skills/local");
  const list = $("installedSkills");
  list.innerHTML = "";
  for (const s of localSkills) list.append(new Option(s.name));
}

async function loadUpdates(refresh) {
  const btn = $("checkUpdates");
  if (btn) btn.disabled = true;
  try {
    updateStates = await api.get(`/skills/updates${refresh ? "?refresh" : ""}`);
    if ($("skillList")) renderSkillList();
  } catch (e) {
    $("settingsError").textContent = e.message;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function installSkill(url, btn) {
  const updating = localSkills.some((s) => s.url === url);
  const msg = $("installMsg");
  msg.className = "msg meta install-msg";
  msg.textContent = "GitHub から取得しています…";
  btn.disabled = true;
  try {
    const skill = await api.post("/skills/install", { url });
    await refreshLocalSkills();
    updateStates = { ...updateStates, [skill.name]: "latest" };
    if (updating) {
      msg.textContent = `${skill.name} を GitHub の今の中身に入れ替えました`;
    } else {
      setOn(skill.name, true);
      msg.textContent = `${skill.name} を入れて、使うようにしました（保存すると反映されます）`;
    }
    renderSkillList();
  } catch (e) {
    msg.className = "msg err install-msg";
    msg.textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}

function renderSkills() {
  const panel = $("skillsPanel");
  panel.innerHTML = "";

  const flow = el("div", "flow-note");
  flow.append(el("b", "", "エージェントに渡すスキルの決まり方"));
  const ul = el("ul");
  ul.append(
    el("li", "", "レシピを選んだ依頼（最初の画面のボタン・入力欄の上のレシピ・レシピで作り直す）: その種類のレシピのスキル ＋ いつも使うスキル。下の一覧で外したスキルは除きます。"),
    el("li", "", "入力欄に直接書いた依頼: 下の一覧で「使ってよい」にしたスキル全部から、エージェントが選びます。"),
  );
  flow.append(ul);
  panel.append(flow);

  panel.append(el("h4", "", "いつも使うスキル"));
  panel.append(el("p", "msg meta", "レシピの有無にかかわらず、どの依頼でもエージェントに渡します。下の一覧の「いつも」で足せます。"));
  const alwaysBox = el("div", "always-box");
  alwaysBox.id = "alwaysBox";
  panel.append(alwaysBox);

  panel.append(el("h4", "", "GitHub から追加"));
  panel.append(el("p", "msg meta", "スキルのフォルダの URL を貼ります（例: https://github.com/OWNER/REPO/tree/main/skills/NAME）。アプリ専用の場所に入れるので、普段の Claude Code には影響しません。"));
  const add = el("div", "add-row");
  const input = el("input");
  input.placeholder = "https://github.com/…";
  const btn = el("button", "", "追加");
  btn.onclick = () => input.value.trim() && installSkill(input.value.trim(), btn);
  input.onkeydown = (e) => { if (e.key === "Enter") btn.click(); };
  add.append(input, btn);
  const msg = el("p", "msg meta install-msg");
  msg.id = "installMsg";
  panel.append(add, msg);

  panel.append(el("h4", "", "ほかの人と分け合う"));
  panel.append(el("p", "msg meta", "書き出したファイルを渡すと、相手は「読み込む」で同じスキルを入れられます。GitHub から入れたものは URL だけ、自作のものは中身ごと書き出します。一覧の「書き出す」で 1 つずつも書き出せます。"));
  const shareRow = el("div", "add-row");
  const exportAll = el("button", "ghost", "追加したスキルをすべて書き出す");
  exportAll.onclick = () => {
    const names = localSkills.filter((s) => s.source === "app").map((s) => s.name);
    if (!names.length) return shareMsg("アプリに追加したスキルがまだありません", true);
    exportSkills(names, exportAll);
  };
  const file = el("input");
  file.type = "file";
  file.id = "skillImportFile";
  file.accept = ".json,application/json";
  file.hidden = true;
  file.onchange = () => {
    if (file.files?.[0]) importSkills(file.files[0]);
    file.value = "";
  };
  const importBtn = el("button", "ghost", "読み込む");
  importBtn.onclick = () => file.click();
  const shareBox = el("p", "msg meta install-msg");
  shareBox.id = "shareMsg";
  const conflicts = el("div");
  conflicts.id = "shareConflicts";
  shareRow.append(exportAll, importBtn, file);
  panel.append(shareRow, shareBox, conflicts);

  const head = el("div", "skill-head");
  head.append(el("h4", "", "スキル一覧"));
  const count = el("span", "msg meta");
  count.id = "skillCount";
  const check = el("button", "ghost", "更新を確かめる");
  check.id = "checkUpdates";
  check.title = "GitHub から入れたスキルに更新があるか、今すぐ確かめる";
  check.onclick = () => loadUpdates(true);
  const side = el("span");
  side.append(count, check);
  head.append(side);
  panel.append(head);
  panel.append(el("p", "msg meta", "チェックを入れたスキルが「使ってよい」スキルです。外したスキルは、レシピに入っていても使いません。切り替えはこのアプリの中だけで、手元のファイルは変えません。"));

  const tools = el("div", "skill-tools");
  const search = el("input");
  search.placeholder = "名前や説明で絞り込む";
  search.value = skillQuery;
  search.oninput = () => { skillQuery = search.value; renderSkillList(); };
  const seg = el("div", "segmented");
  for (const [id, label] of FILTERS) {
    const b = el("button", id === skillFilter ? "on" : "", label);
    b.onclick = () => {
      skillFilter = id;
      for (const c of seg.children) c.classList.toggle("on", c === b);
      renderSkillList();
    };
    seg.append(b);
  }
  tools.append(search, seg);
  const list = el("div", "skill-list");
  list.id = "skillList";
  panel.append(tools, list);

  renderAlways();
  renderSkillList();
  loadUpdates(false);
}

// レシピに足せるスキル: カタログでオンのものと、追加したもの
function availableSkills() {
  return skillItems().map((i) => i.name).filter(isOn);
}

function setSteps(r, steps) {
  const same = steps.length === r.defaultSteps.length && steps.every((s, i) => s === r.defaultSteps[i]);
  const { [r.id]: _, ...rest } = draft.recipes;
  draft = { ...draft, recipes: same ? rest : { ...rest, [r.id]: steps } };
  renderRecipes();
}

// どの操作からこのレシピが使われるか
function usedFrom(r) {
  const starter = STARTERS.find((x) => x.id === r.id);
  return starter ? `最初の画面のボタン「${starter.title}」` : "最初の画面の「ほかの種類」";
}

function recipeStep(r, steps, i, desc) {
  const name = steps[i];
  const off = draft.skills.disabled.includes(name);
  const li = el("li", off ? "off" : "");
  li.append(el("code", "", name));
  li.append(el("span", "desc", off ? "スキル一覧で外しているので使われません" : desc.get(name) ?? ""));
  const x = el("button", "ghost", "外す");
  x.onclick = () => setSteps(r, steps.filter((_, j) => j !== i));
  li.append(x);
  return li;
}

function renderRecipes() {
  const panel = $("recipesPanel");
  panel.innerHTML = "";
  panel.append(el("p", "msg meta", "レシピは、作るものの種類ごとに「どのスキルをどの順で使うか」を決めた手順です。最初の画面のボタン、入力欄の上のレシピ、「レシピで作り直す…」で選ぶと、エージェントはこの順でスキルを使って作ります。"));
  const always = draft.skills.always.filter((n) => !draft.skills.disabled.includes(n));
  if (always.length) panel.append(el("p", "msg meta", `どのレシピにも、いつも使うスキル（${always.join("、")}）が加わります。`));
  const desc = new Map(skillItems().map((i) => [i.name, i.description]));
  for (const r of state.config.catalog.recipes) {
    const steps = draft.recipes[r.id] ?? r.defaultSteps;
    const row = el("div", "recipe-row");
    const label = el("div", "label");
    label.append(el("b", "", r.label), el("span", "msg meta", usedFrom(r)));
    if (draft.recipes[r.id]) {
      label.append(el("span", "badge", "変更あり"));
      const reset = el("button", "ghost", "元に戻す");
      reset.onclick = () => setSteps(r, r.defaultSteps);
      label.append(reset);
    }
    row.append(label);
    const list = el("ol", "recipe-steps");
    steps.forEach((_, i) => list.append(recipeStep(r, steps, i, desc)));
    row.append(list);
    const options = availableSkills().filter((s) => !steps.includes(s));
    const items = options.map((s) => ({ value: s, label: s, hint: desc.get(s) }));
    row.append(combo("＋ スキルを足す（名前や説明で検索）", items, (v) => setSteps(r, [...steps, v])));
    panel.append(row);
  }
}

const RENDER = { engine: renderEngines, skills: renderSkills, recipes: renderRecipes };

function showTab(tab) {
  for (const b of $("settingsTabs").children) b.classList.toggle("active", b.dataset.tab === tab);
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== tab;
  RENDER[tab]();
}

export async function openSettings(tab = "engine") {
  draft = structuredClone(state.config.settings);
  $("settingsError").textContent = "";
  showTab(tab);
  $("settingsDialog").showModal();
  if (!state.engines.length) {
    await loadEngines(false);
    if (tab === "engine") renderEngines();
  }
}

export function initSettings() {
  $("settingsBtn").addEventListener("click", () => openSettings());
  $("engineBadge").addEventListener("click", () => openSettings("engine"));
  for (const b of $("settingsTabs").children) b.addEventListener("click", () => showTab(b.dataset.tab));
  $("settingsSave").addEventListener("click", async () => {
    try {
      state.config = await api.put("/settings", draft);
      $("settingsDialog").close();
      emit("config");
    } catch (e) {
      $("settingsError").textContent = e.message;
    }
  });
  refreshLocalSkills().catch((e) => console.error("skills:", e));
  initUpdateButton();
}

// デスクトップ版だけ、新しい版があるかをその場で確かめられるようにする（結果はアプリがダイアログで伝える）
function initUpdateButton() {
  const tauri = window.__TAURI__;
  if (!tauri) return;
  const btn = $("updateBtn");
  btn.hidden = false;
  tauri.app.getVersion().then((v) => (btn.textContent = `更新を確認（いまは ${v}）`)).catch((e) => console.error("version:", e));
  btn.addEventListener("click", () => {
    tauri.core.invoke("check_for_update").catch((e) => ($("settingsError").textContent = String(e)));
  });
}
