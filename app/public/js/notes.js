import { $, el, on, state } from "./core.js";
import { currentFile, pickNode } from "./preview.js";
import { revealSlideOf } from "./outline.js";
import { bot, botColor } from "./crew.js";

// 添削の指摘（元の名前.review.json）を、プレビューの該当する要素に吹き出しで重ねる
const frame = $("frame");
const wrap = $("frameWrap");
const layer = $("notesLayer");
const panel = $("notesPanel");
const SHOW_KEY = "app.notesShow"; // "0" なら印を出さない
const OPEN_KEY = "app.notesOpen"; // "1" なら吹き出しを全部開く
const PRIORITIES = ["高", "中", "低"];
const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
const PIN = 28; // 印の大きさの目安
const MIN_QUOTE = 4;
const SPLIT_QUOTE = 16; // これより長い引用は、見つからなければ前半・後半でも探す

let notes = [];
let groups = []; // { node, notes, pin, color }
let box = null; // 印に指したとき、指摘先の要素を囲む枠
let hovered = null;
let loop = 0;
let loadSeq = 0;

const notesName = (file) => file.replace(/\.html?$/i, "") + ".review.json";
const squash = (s) => String(s ?? "").replace(/\s+/g, "");
const showing = () => localStorage.getItem(SHOW_KEY) !== "0";
const openAll = () => localStorage.getItem(OPEN_KEY) === "1";
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function who(id) {
  const all = state.config.catalog.reviewers ?? [];
  const i = all.findIndex((r) => r.id === id);
  return { label: all[i]?.label ?? id ?? "添削者", color: botColor(i) };
}

function normalize(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.notes) ? raw.notes : [];
  return list
    .filter((n) => n && typeof n === "object" && (n.problem || n.fix))
    .map((n, i) => ({
      no: Number.isFinite(n.no) ? n.no : i + 1,
      reviewers: (Array.isArray(n.reviewers) ? n.reviewers : [n.reviewer]).filter((r) => typeof r === "string" && r),
      priority: PRIORITIES.includes(n.priority) ? n.priority : "",
      quote: typeof n.quote === "string" ? n.quote.trim() : "",
      problem: String(n.problem ?? ""),
      fix: String(n.fix ?? ""),
      node: null,
    }));
}

// 引用の文字を含む、いちばん内側の要素を探す。言い回しが少し違うときに備え、長い引用は前半・後半でも探す
function attempts(q) {
  if (q.length < MIN_QUOTE) return [];
  if (q.length < SPLIT_QUOTE) return [q];
  const half = Math.ceil(q.length / 2);
  return [q, q.slice(0, half), q.slice(-half)];
}
function locate(doc, quote) {
  const all = squash(doc.body?.textContent);
  for (const q of attempts(squash(quote))) {
    if (!all.includes(q)) continue;
    let n = doc.body;
    for (;;) {
      const next = [...n.children].find((c) => !SKIP.has(c.tagName) && squash(c.textContent).includes(q));
      if (!next) return n === doc.body ? null : n;
      n = next;
    }
  }
  return null;
}

// 表示中で、プレビューの見えている範囲にある要素だけ印を出す
function visibleRect(node, win) {
  if (!node.isConnected) return null;
  if (node.checkVisibility && !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  // 見出しなどは横幅いっぱいに広がるので、文字のある範囲に合わせる
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  const t = range.getBoundingClientRect();
  const r = t.width && t.height ? t : node.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  if (r.bottom < 0 || r.right < 0 || r.top > win.innerHeight || r.left > win.innerWidth) return null;
  return r;
}

function layout() {
  const win = frame.contentWindow;
  if (!win) return;
  const fr = frame.getBoundingClientRect();
  const wr = wrap.getBoundingClientRect();
  const ox = fr.left - wr.left + wrap.scrollLeft + frame.clientLeft;
  const oy = fr.top - wr.top + wrap.scrollTop + frame.clientTop;
  for (const g of groups) {
    const r = visibleRect(g.node, win);
    if (g.pin.hidden !== !r) g.pin.hidden = !r;
    if (!r) continue;
    const x = clamp(r.right + 4, 4, win.innerWidth - PIN - 4);
    const y = clamp(r.top + (Math.min(r.height, PIN) - PIN) / 2, 4, win.innerHeight - PIN - 4); // 1 行目の高さにそろえる
    const left = `${Math.round(ox + x)}px`;
    const top = `${Math.round(oy + y)}px`;
    if (g.pin.style.left !== left) g.pin.style.left = left;
    if (g.pin.style.top !== top) g.pin.style.top = top;
    g.pin.classList.toggle("flip", x > win.innerWidth / 2);
    g.pin.classList.toggle("up", y > win.innerHeight * 0.55);
  }
  const r = hovered && visibleRect(hovered.node, win);
  box.hidden = !r;
  if (r) Object.assign(box.style, { left: `${ox + r.left - 3}px`, top: `${oy + r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
  if (hovered) box.style.setProperty("--c", hovered.color);
}

function run() {
  const want = groups.length > 0 && showing();
  layer.hidden = !want;
  if (want && !loop) {
    const tick = () => { loop = requestAnimationFrame(tick); layout(); };
    tick();
  } else if (!want && loop) {
    cancelAnimationFrame(loop);
    loop = 0;
  }
}

function fixHere(n) {
  if (n.node?.isConnected) pickNode(n.node);
  const input = $("input");
  if (!input.value.trim()) {
    input.value = `この指摘を直して: ${n.problem}${n.fix ? `（案: ${n.fix}）` : ""}`;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  input.focus();
}

function noteBody(n) {
  const item = el("div", "note-item");
  const head = el("div", "note-who");
  const [first, ...rest] = n.reviewers.length ? n.reviewers : [""];
  const w = who(first);
  head.append(bot(w.color), el("b", "", w.label));
  if (rest.length) head.append(el("small", "", `ほか ${rest.map((id) => who(id).label).join("・")}`));
  if (n.priority) head.append(el("span", `prio prio-${PRIORITIES.indexOf(n.priority)}`, n.priority));
  head.append(el("span", "note-no", `#${n.no}`));
  item.append(head, el("p", "note-problem", n.problem));
  if (n.fix) item.append(el("p", "note-fix", `直し方: ${n.fix}`));
  const act = el("button", "note-act", n.node ? "ここを直す" : "これを直す");
  act.type = "button";
  act.title = n.node ? "この要素を選んで、指摘の内容を入力欄に入れる" : "指摘の内容を入力欄に入れる";
  act.addEventListener("click", (e) => { e.stopPropagation(); fixHere(n); });
  item.append(act);
  return item;
}

function setOpen(g, open) {
  g.pin.classList.toggle("open", open);
  g.pin.querySelector(".note-bubble").hidden = !open;
}

function makePin(g) {
  const pin = el("div", "note-pin");
  pin.style.setProperty("--c", g.color);
  const head = el("button", "note-head");
  head.type = "button";
  head.title = "押すと指摘を開く・閉じる";
  head.append(bot(g.color), el("span", "", g.notes.map((n) => n.no).join("・")));
  const bubble = el("div", "note-bubble");
  bubble.append(...g.notes.map(noteBody));
  pin.append(head, bubble);
  head.addEventListener("click", () => {
    setOpen(g, bubble.hidden);
    frame.contentWindow?.focus(); // 開いたあとも ← → でスライドを送れるように
  });
  pin.addEventListener("mouseenter", () => { hovered = g; });
  pin.addEventListener("mouseleave", () => { if (hovered === g) hovered = null; });
  return pin;
}

function renderPins() {
  layer.replaceChildren();
  hovered = null;
  box = el("div", "note-box");
  box.hidden = true;
  layer.append(box);
  const byNode = new Map();
  for (const n of notes.filter((n) => n.node)) {
    if (!byNode.has(n.node)) byNode.set(n.node, []);
    byNode.get(n.node).push(n);
  }
  groups = [...byNode].map(([node, list]) => {
    const g = { node, notes: list, color: who(list[0].reviewers[0]).color };
    g.pin = makePin(g);
    g.pin.hidden = true;
    setOpen(g, openAll());
    layer.append(g.pin);
    return g;
  });
  run();
}

async function reveal(n) {
  panel.hidden = true;
  await revealSlideOf(n.node);
  const g = groups.find((x) => x.notes.includes(n));
  if (!g) return;
  if (!showing()) toggleShow(true);
  setOpen(g, true);
}

function section(title, list, hint) {
  if (!list.length) return [];
  const h = el("h4", "", title);
  if (hint) h.title = hint;
  return [h, ...list.map((n) => {
    const row = el("div", "note-row");
    row.append(noteBody(n));
    if (n.node) {
      const go = el("button", "note-go", "場所を見る");
      go.type = "button";
      go.addEventListener("click", () => reveal(n));
      row.querySelector(".note-who").append(go);
    }
    return row;
  })];
}

function check(label, checked, onChange) {
  const box = el("label", "note-check");
  const input = el("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  box.append(input, label);
  return box;
}

function toggleShow(show) {
  localStorage.setItem(SHOW_KEY, show ? "1" : "0");
  run();
  renderPanel();
}

function renderPanel() {
  const placed = notes.filter((n) => n.node);
  const whole = notes.filter((n) => !n.quote);
  const lost = notes.filter((n) => n.quote && !n.node);
  panel.replaceChildren(
    el("div", "note-summary", `指摘 ${notes.length} 件（プレビューに印 ${placed.length} 件）`),
    check("プレビューに印を出す", showing(), toggleShow),
    check("吹き出しを全部開く", openAll(), (on) => {
      localStorage.setItem(OPEN_KEY, on ? "1" : "0");
      for (const g of groups) setOpen(g, on);
    }),
    ...section("場所のある指摘", placed),
    ...section("資料全体への指摘", whole),
    ...section("場所が見つからない指摘", lost, "引用された文字が資料に見つかりません。もう直したか、引用が資料と少し違います"),
  );
}

function render() {
  const btn = $("notesBtn");
  btn.hidden = notes.length === 0;
  btn.textContent = `指摘 ${notes.length}`;
  if (!notes.length) panel.hidden = true;
  renderPins();
  renderPanel();
}

function clear() {
  loadSeq++;
  notes = [];
  render();
}

async function load() {
  const seq = ++loadSeq;
  const file = currentFile();
  notes = [];
  if (/\.html?$/i.test(file)) {
    const path = notesName(file).split("/").map(encodeURIComponent).join("/");
    try {
      const res = await fetch(`/preview/${path}?t=${Date.now()}`);
      if (res.ok) notes = normalize(await res.json());
    } catch (e) {
      console.warn("指摘の一覧を読めませんでした", e);
    }
  }
  if (seq !== loadSeq) return;
  let doc;
  try { doc = frame.contentDocument; } catch {}
  if (doc?.body) for (const n of notes) n.node = n.quote ? locate(doc, n.quote) : null;
  render();
}

export function initNotes() {
  $("notesBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    panel.hidden = !panel.hidden;
  });
  panel.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => { panel.hidden = true; });
  on("file", clear);
  on("preview", load);
}
