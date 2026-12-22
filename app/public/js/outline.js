import { $, on } from "./core.js";
import { pressKey } from "./preview.js";

// 発表資料などの「構成」: 同じ形で並ぶまとまり（スライドや章）を見出しで一覧にし、押すとそこへ移る
const frame = $("frame");
const SLIDE_CLASS = /slide|page/i;
const MAX_STALLS = 3; // キーを押しても動かないことが続いたら、送るのをやめる
let slides = [];
let moving = 0; // 新しく押されたら、前の移動はやめる
let markQueued = 0;

// 表示中の印（active / on など）は並びの見分けに使わず、slide / page を含む class だけを見る
const slideClass = (el) => [...el.classList].find((c) => SLIDE_CLASS.test(c) && !c.startsWith("__app_")) ?? "";
const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function isShown(el, win) {
  if (!el.getClientRects().length) return false;
  const cs = win.getComputedStyle(el);
  return cs.visibility !== "hidden" && Number(cs.opacity) > 0.1;
}

// 同じ親の下に同じ形で並ぶ section / article / .slide などのうち、いちばん大きな並びをスライドとみなす
function findSlides(doc) {
  const win = doc.defaultView;
  const groups = new Map();
  for (const el of doc.body.querySelectorAll("section, article, div")) {
    const cls = slideClass(el);
    const named = Boolean(cls) || el.hasAttribute("data-slide");
    if (el.tagName === "DIV" && !named) continue;
    if (el.tagName === "DIV" && isShown(el, win) && el.getBoundingClientRect().height < win.innerHeight * 0.4) continue; // カードの並びなど
    const byKey = groups.get(el.parentElement) ?? new Map();
    groups.set(el.parentElement, byKey);
    const key = `${el.tagName}.${cls}`;
    const group = byKey.get(key) ?? { named, els: [] };
    byKey.set(key, group);
    group.els.push(el);
  }
  let best = [];
  let bestScore = 0;
  for (const byKey of groups.values()) {
    for (const { named, els } of byKey.values()) {
      const score = els.length * (named ? 2 : 1);
      if (els.length >= 2 && score > bestScore) { best = els; bestScore = score; }
    }
  }
  return best;
}

function titleOf(el) {
  const text = clean(el.querySelector("h1, h2, h3, h4, h5, h6")?.textContent) || clean(el.textContent);
  if (!text) return "（文字なし）";
  return text.length > 40 ? text.slice(0, 40) + "…" : text;
}

// 画面にいちばん大きく見えているスライド
function currentIndex(win) {
  let best = -1;
  let bestArea = 0;
  slides.forEach((el, i) => {
    if (!isShown(el, win)) return;
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, win.innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, win.innerHeight) - Math.max(r.top, 0);
    const area = w > 0 && h > 0 ? w * h * Number(win.getComputedStyle(el).opacity) : 0; // 重なって切り替わる途中は、濃く見えるほう
    if (area > bestArea) { best = i; bestArea = area; }
  });
  return best;
}

// 縦に並べてスクロールで見る資料か（そうでなければ、キーで送る資料とみなす）
function scrollable(win, el) {
  const hidden = (n) => /hidden|clip/.test(win.getComputedStyle(n).overflowY);
  for (let n = el.parentElement; n && n !== win.document.body; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight + 10 && /auto|scroll/.test(win.getComputedStyle(n).overflowY)) return true;
  }
  const root = win.document.documentElement;
  return !hidden(root) && !hidden(win.document.body) && root.scrollHeight > win.innerHeight + 10;
}

// 押したあと、表示中のスライドが変わり、切り替えの動きが落ち着くまで待つ（動きの途中のキーを無視する資料のため）
const fading = (win) => slides.some((el) => { const o = Number(win.getComputedStyle(el).opacity); return o > 0.01 && o < 0.99; });
async function changedFrom(win, cur, run) {
  for (let t = 0; t < 25 && run === moving; t++) {
    await wait(30);
    if (currentIndex(win) === cur) continue;
    if (!fading(win)) return true;
    for (let u = 0; u < 30 && run === moving && fading(win); u++) await wait(30);
    await wait(120); // 動きが終わってすぐは、まだキーを受け付けない資料が多い
    return true;
  }
  return false;
}

async function goTo(i) {
  const win = frame.contentWindow;
  const el = slides[i];
  if (!win || !el?.isConnected) return;
  const run = ++moving;
  win.focus(); // 移ったあとも ← → でそのまま送れるように
  if (isShown(el, win) && scrollable(win, el)) {
    el.scrollIntoView({ block: "start" });
  } else {
    let stalls = 0;
    while (run === moving && stalls < MAX_STALLS) {
      const cur = currentIndex(win);
      if (cur === i || cur < 0) break;
      pressKey(cur < i ? "ArrowRight" : "ArrowLeft");
      stalls = (await changedFrom(win, cur, run)) ? 0 : stalls + 1;
    }
  }
  mark();
}

function mark() {
  if (markQueued || $("outline").hidden) return;
  markQueued = requestAnimationFrame(() => {
    markQueued = 0;
    const win = frame.contentWindow;
    const cur = win && slides.length ? currentIndex(win) : -1;
    [...$("outlineList").children].forEach((li, i) => {
      li.classList.toggle("on", i === cur);
      if (i === cur) li.scrollIntoView({ block: "nearest" });
    });
  });
}

function item(el, i) {
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  const no = document.createElement("span");
  no.className = "no";
  no.textContent = String(i + 1).padStart(2, "0");
  btn.append(no, titleOf(el));
  btn.addEventListener("click", () => goTo(i));
  li.append(btn);
  return li;
}

function render() {
  let doc;
  try { doc = frame.contentDocument; } catch {}
  slides = doc?.body ? findSlides(doc) : [];
  const has = slides.length >= 2;
  const open = has && localStorage.getItem("app.outline") === "1";
  $("outlineBtn").hidden = !has;
  $("outlineBtn").textContent = `構成 ${slides.length}`;
  $("outlineBtn").classList.toggle("on", open);
  $("outline").hidden = !open;
  $("outlineList").replaceChildren(...slides.map(item));
  mark();
}

function watchPage() {
  let doc;
  try { doc = frame.contentDocument; } catch { return; }
  if (!doc?.body || doc.__appOutline) return;
  doc.__appOutline = true;
  for (const type of ["keyup", "click", "scroll"]) doc.addEventListener(type, mark, true);
}

// 要素の入っているスライドを表示する。スライドのない資料ではその要素まで送る
export async function revealSlideOf(node) {
  const i = slides.findIndex((s) => s.contains(node));
  if (i >= 0) await goTo(i);
  else node.scrollIntoView({ block: "center" });
}

export function initOutline() {
  $("outlineBtn").addEventListener("click", () => {
    localStorage.setItem("app.outline", $("outline").hidden ? "1" : "");
    render(); // 開くたびに読み直す（あとから描かれる資料のため）
  });
  on("preview", () => { watchPage(); render(); });
}
