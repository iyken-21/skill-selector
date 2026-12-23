import { $, el, state, tabs, tabKey } from "./core.js";
import { renderMarkdown } from "./markdown.js";
import { fixFromReview, outputButtons } from "./chat.js";
import { loadFile } from "./preview.js";

// 添削の様子を右のペインに出す。観点ごとのエージェントを bot として並べ、
// それぞれの発言を吹き出しで流し、最後にまとめ役がまとめる。
// 様子はタブごとに持ち、表示中のタブのものだけペインに入れる（裏のタブでも進み続ける）
const COLORS = ["#6366f1", "#0ea5e9", "#f59e0b", "#ef4444", "#10b981", "#8b5cf6", "#ec4899"];
export const botColor = (i) => COLORS[i % COLORS.length] ?? COLORS[0];
const BOT = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="4" r="2.2"/><rect x="15" y="5" width="2" height="4"/><rect x="5" y="9" width="22" height="18" rx="7"/><circle class="eye" cx="12" cy="18" r="2.6"/><circle class="eye" cx="20" cy="18" r="2.6"/></svg>`;
const CREW_KEY = "app.crew";
const LEAD = "lead";

const pane = $("crew");
const feedHost = $("crewFeed");
const stripHost = $("crewMembers");
let shown = null; // ペインに入っている様子

// members: 観点 id → { label, color, card, feed, queue }、calls: サブエージェントの呼び出し id → 観点 id
const newCrew = () => ({ members: new Map(), calls: new Map(), strip: el("div", "crew-part"), feed: el("div", "crew-part"), open: false });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function bot(color) {
  const b = el("span", "bot");
  b.style.setProperty("--c", color);
  b.innerHTML = BOT;
  return b;
}

function addMember(c, id, label, color) {
  const card = el("div", "member");
  card.append(bot(color), el("b", "", label), el("span", "st", "待機中"));
  c.strip.append(card);
  const m = { label, color, card, feed: c.feed, queue: Promise.resolve() };
  c.members.set(id, m);
  return m;
}

function setStatus(m, text, kind = "") {
  m.card.querySelector(".st").textContent = text;
  m.card.dataset.kind = kind;
}

// 吹き出しを 1 つ出す。入力中の「…」を少し見せてから中身に差し替える。
// 同じ bot の発言は順に、別の bot とは並行して出る
function say(m, fill, cls = "") {
  m.queue = m.queue.then(async () => {
    const row = el("div", "say");
    row.style.setProperty("--c", m.color);
    const body = el("div", "body");
    const bubble = el("div", "bubble typing");
    bubble.innerHTML = "<i></i><i></i><i></i>";
    body.append(el("div", "who", m.label), bubble);
    row.append(bot(m.color), body);
    m.feed.append(row);
    scrollFeed(m);
    await wait(350 + Math.random() * 650);
    bubble.className = "bubble " + cls;
    bubble.textContent = "";
    fill(bubble);
    scrollFeed(m);
  });
  return m.queue;
}
const scrollFeed = (m) => { if (shown?.feed === m.feed) feedHost.scrollTop = feedHost.scrollHeight; };
const sayText = (m, text) => say(m, (b) => (b.textContent = text));

// サブエージェントの発言から、意見（「意見: 」で始まる行と「## 意見」の中身）と「## 指摘」以降の報告を取り出す。
// 何を読む・どこを探すといった作業の段取りは出さない
const OPINION = /^意見\s*[:：]\s*/;
function splitReport(text) {
  const at = text.search(/^##\s*指摘/m);
  const chat = at < 0 ? text : text.slice(0, at);
  const lines = [];
  let inOpinions = false;
  for (const raw of chat.split("\n")) {
    const l = raw.replace(/^\s*[-*・>]\s*/, "").trim();
    if (l.startsWith("#")) inOpinions = /意見|つぶやき/.test(l);
    else if (OPINION.test(l)) lines.push(l.replace(OPINION, ""));
    else if (inOpinions && l) lines.push(l);
  }
  return { lines, report: at < 0 ? "" : text.slice(at) };
}

const reviewersDone = (c) => [...c.members.entries()].every(([id, m]) => id === LEAD || m.card.dataset.kind === "done");

// タブの添削の様子をペインに入れる（なければ空にして閉じる）
export function showCrew(tab = tabs.current) {
  shown = tab.crew;
  stripHost.replaceChildren(...(shown ? [shown.strip] : []));
  feedHost.replaceChildren(...(shown ? [shown.feed] : []));
  pane.hidden = !shown?.open;
}

export function startCrew(review, tab) {
  const c = newCrew();
  const all = state.config.catalog.reviewers ?? [];
  const lead = addMember(c, LEAD, "まとめ役", "#374151");
  for (const id of review.reviewers) {
    const r = all.find((v) => v.id === id);
    addMember(c, id, r?.label ?? id, botColor(all.indexOf(r)));
  }
  setStatus(lead, "段取り中", "working");
  c.open = true;
  tab.crew = c;
  if (tab === tabs.current) showCrew(tab);
  sayText(lead, `${review.file} を、${review.labels.join("・")} の ${review.reviewers.length} 人で見ていきます。`);
  return c;
}

export function crewEvent(c, ev) {
  if (ev.type === "agent") {
    const id = ev.name.replace(/^reviewer-/, "");
    const m = c.members.get(id) ?? addMember(c, id, ev.task || ev.name, COLORS[c.members.size % COLORS.length]);
    c.calls.set(ev.id, id);
    setStatus(m, "読んでいます", "working");
    setStatus(c.members.get(LEAD), "みんなを待っています", "waiting");
    return;
  }
  const m = c.members.get(c.calls.get(ev.id));
  if (!m) return;
  if (ev.type === "agent_tool") {
    setStatus(m, ev.name === "Read" ? "資料を読んでいます" : `${ev.name} を使っています`, "working");
  } else if (ev.type === "agent_text") {
    const { lines, report } = splitReport(ev.text);
    for (const line of lines) sayText(m, line);
    if (report) {
      say(m, (b) => {
        const d = el("details");
        const md = el("div", "md");
        md.innerHTML = renderMarkdown(report);
        d.append(el("summary", "", "指摘を提出しました（開く）"), md);
        b.append(d);
      }, "report");
    }
  } else if (ev.type === "agent_done") {
    m.queue.then(() => {
      setStatus(m, "提出済み", "done");
      if (reviewersDone(c)) setStatus(c.members.get(LEAD), "まとめています", "working");
    });
  }
}

// まとめ役の最後の発言（メインのエージェントの返答）と、直すボタンを出す
export async function finishCrew(c, { summary, failed, review }, tab) {
  const lead = c.members.get(LEAD);
  if (!lead) return;
  await Promise.all([...c.members.values()].map((m) => m.queue));
  for (const [id, m] of c.members) if (id !== LEAD && m.card.dataset.kind !== "done") setStatus(m, failed ? "中断" : "—");
  if (failed) {
    setStatus(lead, "中断", "");
    await sayText(lead, "途中で止まりました。チャットのメッセージを確認してください。");
  } else {
    await say(lead, (b) => {
      b.innerHTML = renderMarkdown(summary || "まとめました。");
      const fix = el("button", "fix-review primary", "このまとめで直す");
      Object.assign(fix.dataset, { file: review.file, review: review.output });
      b.append(...outputButtons(review), fix);
    }, "md summary");
    setStatus(lead, "完了", "done");
  }
  saveCrew(tab);
}

export function saveCrew(tab = tabs.current) {
  const c = tab.crew;
  const key = tabKey(CREW_KEY, tab);
  if (!c?.strip.children.length) return localStorage.removeItem(key);
  const strip = c.strip.cloneNode(true);
  const feed = c.feed.cloneNode(true);
  feed.querySelectorAll(".bubble.typing").forEach((b) => b.closest(".say").remove());
  strip.querySelectorAll('.member[data-kind="working"], .member[data-kind="waiting"]').forEach((m) => (m.dataset.kind = ""));
  try {
    localStorage.setItem(key, JSON.stringify({ members: strip.innerHTML, feed: feed.innerHTML }));
  } catch {
    localStorage.removeItem(key);
  }
}

export const savedCrew = (tab = tabs.current) => localStorage.getItem(tabKey(CREW_KEY, tab)) ?? "";

export function restoreCrew(tab = tabs.current, raw = savedCrew(tab)) {
  let saved = null;
  try { saved = JSON.parse(raw); } catch {}
  if (!saved) return;
  const c = newCrew();
  c.strip.innerHTML = saved.members;
  c.feed.innerHTML = saved.feed;
  tab.crew = c;
  if (tab === tabs.current) showCrew(tab);
}

export function clearCrew(tab = tabs.current) {
  tab.crew = null;
  localStorage.removeItem(tabKey(CREW_KEY, tab));
  if (tab === tabs.current) showCrew(tab);
}

export function openCrew() {
  if (!shown?.strip.children.length) return;
  shown.open = true;
  pane.hidden = false;
}

export function initCrew() {
  $("crewClose").addEventListener("click", () => {
    if (shown) shown.open = false;
    pane.hidden = true;
  });
  feedHost.addEventListener("click", (e) => {
    const fix = e.target.closest?.(".fix-review")?.dataset;
    if (fix) fixFromReview(fix.file, fix.review);
    const open = e.target.closest?.(".file-link")?.dataset.file;
    if (open) loadFile(open);
  });
}
