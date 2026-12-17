#!/usr/bin/env node
// 日本語の文の折り返しを、実際の画面の大きさで測る
// 使い方: node measure.mjs <HTML のパスか URL> [--size 1920x1080,1280x720] [--body-lines 3] [--css "<足す CSS>"] [--all] [--json]
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "使い方: node measure.mjs <HTML のパスか URL> [--size 1920x1080,1280x720] [--body-lines 3] [--css \"...\"] [--all] [--json]";
const LOAD_TIMEOUT_MS = 30_000;

function parseArgs(argv) {
  const opts = { sizes: "1920x1080,1280x720", bodyLines: 3, css: "", all: false, json: false, target: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--size") opts.sizes = argv[++i] ?? "";
    else if (a === "--body-lines") opts.bodyLines = Number(argv[++i]);
    else if (a === "--css") opts.css = argv[++i] ?? "";
    else if (a === "--all") opts.all = true;
    else if (a === "--json") opts.json = true;
    else if (!a.startsWith("--") && !opts.target) opts.target = a;
    else throw new Error(`わからない引数です: ${a}\n${USAGE}`);
  }
  if (!opts.target) throw new Error(USAGE);
  if (!Number.isInteger(opts.bodyLines) || opts.bodyLines < 1) throw new Error("--body-lines には 1 以上の整数を渡してください");
  const sizes = opts.sizes.split(",").map((s) => s.trim().match(/^(\d+)x(\d+)$/));
  if (sizes.some((m) => !m)) throw new Error("--size は 1920x1080,1280x720 の形で渡してください");
  return { ...opts, sizes: sizes.map((m) => ({ width: Number(m[1]), height: Number(m[2]) })) };
}

function toUrl(target) {
  if (/^(https?|file):\/\//.test(target)) return target;
  const path = resolve(target);
  if (!existsSync(path)) throw new Error(`ファイルが見つかりません: ${path}`);
  return pathToFileURL(path).href;
}

const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];
const CHROME_COMMANDS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"];

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const found = CHROME_PATHS.find((p) => existsSync(p));
  if (found) return found;
  for (const cmd of CHROME_COMMANDS) {
    try {
      return execFileSync("which", [cmd], { encoding: "utf8" }).trim();
    } catch {
      // 次の候補を探す
    }
  }
  throw new Error("Chrome が見つかりません。環境変数 CHROME に Chrome（Chromium・Edge でも可）の実行ファイルを指定してください");
}

function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), "line-fit-"));
  const proc = spawn(findChrome(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  // Chrome が終わってから一時プロファイルを消す（終わる前だと中身を書き足されて消しきれない）
  const exited = new Promise((res) => proc.on("exit", res));
  const stop = async () => {
    proc.kill();
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  };
  const ws = new Promise((res, rej) => {
    let err = "";
    const timer = setTimeout(() => rej(new Error(`Chrome が起動しませんでした\n${err}`)), LOAD_TIMEOUT_MS);
    proc.stderr.on("data", (d) => {
      err += d;
      const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        res(m[1]);
      }
    });
    proc.on("exit", () => rej(new Error(`Chrome が途中で終わりました\n${err}`)));
  });
  return { ws, stop };
}

function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  const listeners = new Set();
  let id = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (p) {
      pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message));
      else p.res(m.result);
    } else listeners.forEach((f) => f(m));
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    pending.set(++id, { res, rej });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const once = (method, sessionId) => new Promise((res) => {
    const f = (m) => {
      if (m.method !== method || m.sessionId !== sessionId) return;
      listeners.delete(f);
      res(m.params);
    };
    listeners.add(f);
  });
  return new Promise((res, rej) => {
    ws.onopen = () => res({ send, once, close: () => ws.close() });
    ws.onerror = () => rej(new Error("Chrome につながりませんでした"));
  });
}

// ここから下の measurePage はブラウザの中で動く
async function measurePage({ bodyLines, css }) {
  if (css) document.head.append(Object.assign(document.createElement("style"), { textContent: css }));
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
  const PUNCT = "、。，．,.!?！？」』）)";
  const DANGLING = new RegExp(`[${PUNCT}]([^${PUNCT}]{1,2})$`);
  const PUNCT_ALL = new RegExp(`[${PUNCT}]`, "g");
  const SKIP = "svg, script, style, noscript, template, canvas, math";
  const isFlow = (cs) => cs.display.startsWith("inline") || cs.display === "contents" || cs.display.startsWith("ruby");
  const round = (n) => Math.round(n * 10) / 10;

  function selector(el) {
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 4; e = e.parentElement) {
      if (e.id) {
        parts.unshift(`${e.tagName.toLowerCase()}#${e.id}`);
        break;
      }
      const same = [...(e.parentElement?.children ?? [])].filter((x) => x.tagName === e.tagName);
      const nth = same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : "";
      parts.unshift(e.tagName.toLowerCase() + [...e.classList].slice(0, 2).map((c) => `.${c}`).join("") + nth);
    }
    return parts.join(" > ");
  }

  // 自分の中に直接文字を持つ箱（中の箱は別に測る）
  const blocks = [...document.body.querySelectorAll("*")].filter((el) => {
    if (el.closest(SKIP)) return false;
    const cs = getComputedStyle(el);
    if (isFlow(cs) || cs.display === "none" || cs.visibility === "hidden") return false;
    return [...el.childNodes].some((n) => (n.nodeType === 3 && n.textContent.trim()) || (n.nodeType === 1 && isFlow(getComputedStyle(n)) && n.textContent.trim()));
  });

  // 描かれた 1 文字ずつの位置。<br> の直後には forced を付ける
  function charsOf(block) {
    const out = [];
    let forced = false;
    const range = document.createRange();
    const walk = (node) => {
      for (const n of node.childNodes) {
        if (n.nodeType === 1) {
          if (n.tagName === "BR") forced = true;
          else if (!n.matches(SKIP) && isFlow(getComputedStyle(n))) walk(n);
          continue;
        }
        if (n.nodeType !== 3) continue;
        const fontSize = parseFloat(getComputedStyle(n.parentElement).fontSize);
        let i = 0;
        for (const ch of n.textContent) {
          range.setStart(n, i);
          range.setEnd(n, i + ch.length);
          i += ch.length;
          const r = range.getClientRects()[0];
          if (!r || r.width === 0) continue;
          out.push({ ch: /\s/.test(ch) ? " " : ch, top: r.top, bottom: r.bottom, left: r.left, right: r.right, fontSize, forced });
          forced = false;
        }
      }
    };
    walk(block);
    return out;
  }

  function linesOf(chars) {
    const lines = [];
    for (const c of chars) {
      const cur = lines.at(-1);
      const prev = cur?.at(-1);
      if (!prev || c.forced || (c.top >= prev.top + (prev.bottom - prev.top) / 2 && c.left < prev.right)) lines.push([c]);
      else cur.push(c);
    }
    return lines.map((l) => ({ chars: l, text: l.map((c) => c.ch).join("").trim(), forced: l[0].forced, left: Math.min(...l.map((c) => c.left)), right: Math.max(...l.map((c) => c.right)) }));
  }

  function check(block) {
    const chars = charsOf(block);
    if (!chars.length) return null;
    const lines = linesOf(chars);
    const rect = block.getBoundingClientRect();
    const cs = getComputedStyle(block);
    const scale = block.offsetWidth ? rect.width / block.offsetWidth : 1;
    const inner = (parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)) * scale;
    const contentWidth = rect.width - inner;
    const em = parseFloat(cs.fontSize) * scale;
    const text = chars.map((c) => c.ch).join("");
    const segments = [...segmenter.segment(text)];
    const issues = [];
    const body = lines.length > bodyLines;

    let offset = 0;
    const starts = lines.map((l) => {
      const s = offset;
      offset += l.chars.reduce((n, c) => n + c.ch.length, 0);
      return s;
    });

    for (let k = 0; k + 1 < lines.length; k++) {
      const line = lines[k];
      const next = lines[k + 1];
      if (next.forced) continue;
      const at = starts[k + 1];
      const seg = segments.find((s) => s.index < at && at < s.index + s.segment.length);
      const around = `${text.slice(Math.max(0, at - 6), at).trimStart()}｜${text.slice(at, at + 6).trimEnd()}`;
      const midWord = seg?.isWordLike && seg.segment.length >= 2;
      if (!body && midWord) issues.push({ kind: "mid-word", line: k + 1, message: `${k + 1} 行目の終わりで語「${seg.segment}」が割れている: ${around}` });
      // 句読点でない語の切れ目で改行したのに、次の語がまるごと入る余白が残っている（text-wrap: balance などで起きる）
      // 「（」など行末に置けない記号は、続く語といっしょに次の行へ送られる
      const i = segments.findIndex((s) => s.index === at);
      const word = segments[i] && !segments[i].isWordLike && segments[i + 1] ? { segment: segments[i].segment + segments[i + 1].segment } : segments[i];
      const wordChars = word ? next.chars.slice(0, [...word.segment].length) : [];
      const wordWidth = wordChars.length ? Math.max(...wordChars.map((c) => c.right)) - Math.min(...wordChars.map((c) => c.left)) : 0;
      const free = contentWidth - (line.right - line.left);
      const atPunct = PUNCT.includes(line.text.at(-1));
      if (!midWord && !atPunct && wordWidth > 0 && free >= wordWidth + em * 0.25) issues.push({ kind: "early-break", line: k + 1, message: `${k + 1} 行目は ${round(free / em)} 字分空いているのに改行している（次の「${word.segment}」が入る）: ${around}` });
      const tail = line.text.match(DANGLING);
      if (!body && tail) issues.push({ kind: "dangling", line: k + 1, message: `${k + 1} 行目が句読点のあと「${tail[1]}」だけで改行している: ${around}` });
    }
    const last = lines.at(-1);
    const lastLen = [...last.text.replace(PUNCT_ALL, "")].length;
    if (lines.length >= 2 && lastLen <= 2 && !last.forced) issues.push({ kind: "short-last", line: lines.length, message: `最後の行が「${last.text}」の ${lastLen} 字だけ` });
    if (block.scrollWidth > block.clientWidth + 1 && cs.overflowX !== "visible") issues.push({ kind: "overflow", line: 0, message: "文字が箱の幅からはみ出している" });

    return {
      selector: selector(block),
      tag: block.tagName.toLowerCase(),
      page: Math.floor((rect.top + scrollY) / innerHeight) + 1,
      fontSize: round(em),
      perLine: Math.floor(contentWidth / em),
      lines: lines.map((l) => ({ text: l.text, room: round((contentWidth - (l.right - l.left)) / em) })),
      textWrap: cs.textWrap || cs.textWrapStyle || "",
      wordBreak: cs.wordBreak,
      issues,
    };
  }

  return blocks.map(check).filter(Boolean);
}

async function measure(cdp, url, size, opts) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  try {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false }, sessionId);
    await cdp.send("Page.enable", {}, sessionId);
    const loaded = cdp.once("Page.loadEventFired", sessionId);
    await cdp.send("Page.navigate", { url }, sessionId);
    await Promise.race([loaded, new Promise((_, rej) => setTimeout(() => rej(new Error("ページの読み込みが終わりませんでした")), LOAD_TIMEOUT_MS))]);
    const expression = `(${measurePage})(${JSON.stringify({ bodyLines: opts.bodyLines, css: opts.css })})`;
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(`測る途中でエラー: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value;
  } finally {
    await cdp.send("Target.closeTarget", { targetId });
  }
}

function report(results, all) {
  const out = [];
  for (const { size, blocks } of results) {
    const shown = all ? blocks : blocks.filter((b) => b.issues.length);
    const count = blocks.reduce((n, b) => n + b.issues.length, 0);
    out.push(`== ${size.width}x${size.height}: 文字のある箱 ${blocks.length} 個、問題 ${count} 件`);
    for (const b of shown) {
      const wrap = [b.textWrap && !/^(wrap|auto)$/.test(b.textWrap) ? `text-wrap: ${b.textWrap}` : "", b.wordBreak !== "normal" ? `word-break: ${b.wordBreak}` : ""].filter(Boolean).join(", ");
      out.push("", `[${b.page} 画面目] ${b.selector}（${b.fontSize}px、1 行 ${b.perLine} 字${wrap ? `、${wrap}` : ""}）`);
      b.lines.forEach((l, i) => out.push(`  ${i + 1}: ${l.text}  （残り ${l.room} 字）`));
      b.issues.forEach((x) => out.push(`  ! ${x.message}`));
    }
    out.push("");
  }
  return out.join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const url = toUrl(opts.target);
  const chrome = launchChrome();
  try {
    const cdp = await connect(await chrome.ws);
    const results = [];
    for (const size of opts.sizes) results.push({ size, blocks: await measure(cdp, url, size, opts) });
    cdp.close();
    console.log(opts.json ? JSON.stringify(results, null, 2) : report(results, opts.all));
    return results.some((r) => r.blocks.some((b) => b.issues.length)) ? 1 : 0;
  } finally {
    await chrome.stop();
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e.message);
    process.exit(2);
  },
);
