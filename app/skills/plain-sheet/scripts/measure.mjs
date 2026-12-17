#!/usr/bin/env node
// Measure a plain-sheet HTML in headless Chrome, with the real web fonts loaded.
// 図の箱の上下の余白・右の余白・文字の重なり・ページの横のはみ出しを測る。依存パッケージなし（Node 22 以上と Chrome）。
//
// usage:
//   node scripts/measure.mjs <file.html> [--width 1280] [--shot out.png]
//
// Chrome の場所は自動で探す。見つからないときは環境変数 CHROME_PATH で渡す。
// 結果：全て OK なら終了コード 0、ずれがあれば 1。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2).flatMap(a => a.startsWith('--') && a.includes('=') ? a.split(/=(.*)/s, 2) : [a]);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const valueAt = new Set(['--width', '--shot'].map(k => args.indexOf(k) + 1).filter(i => i > 0));
const file = args.find((a, i) => !a.startsWith('--') && !valueAt.has(i));
if (!file) { console.log('usage: node scripts/measure.mjs <file.html> [--width 1280] [--shot out.png]'); process.exit(0); }
if (!fs.existsSync(file)) { console.log(`ファイルが見つからない：${file}`); process.exit(1); }
const width = +opt('--width', 1280);
if (!(width > 0)) { console.log('--width には数字を渡す（例：--width 375）'); process.exit(1); }
const shot = opt('--shot');
if (typeof WebSocket === 'undefined') { console.log('Node 22 以上で流す（WebSocket を使う）'); process.exit(1); }

const candidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const chrome = candidates.find(p => fs.existsSync(p));
if (!chrome) { console.log('Chrome が見つからない。CHROME_PATH=<chrome の場所> を付けて流す'); process.exit(1); }

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-sheet-'));
const flags = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars'];
if (process.getuid?.() === 0) flags.push('--no-sandbox'); // Linux の root（コンテナなど）では sandbox が起動を止める
const proc = spawn(chrome, [...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let closing = false;
const done = async code => {
  if (closing) return; closing = true;
  const exited = new Promise(r => proc.once('exit', r));
  proc.kill();
  await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  process.exit(code);
};
// 途中で落ちても、止めても、Chrome と一時フォルダを残さない
const fail = msg => { console.log(`止まった：${msg}`); done(2); };
process.on('uncaughtException', e => fail(e.message));
process.on('unhandledRejection', e => fail(e?.message ?? String(e)));
process.on('SIGINT', () => done(130));
setTimeout(() => fail('60 秒で終わらなかった'), 60000).unref();

async function main() {
const wsUrl = await new Promise((res, rej) => {
  let buf = '';
  proc.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) res(m[1]); });
  setTimeout(() => rej(new Error('Chrome が起動しない')), 15000);
});
const port = new URL(wsUrl).port;
const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let seq = 0; const waits = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const id = ++seq; waits.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluate failed');
  return r.result.result.value;
};

await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: width < 768 });
await send('Page.enable');
const nav = await send('Page.navigate', { url: pathToFileURL(path.resolve(file)).href });
if (nav.result?.errorText) throw new Error(`開けない：${nav.result.errorText}`);
await evaluate(`new Promise(r => { const go = () => document.fonts.ready.then(() => setTimeout(r, 300)); document.readyState === 'complete' ? go() : addEventListener('load', go); })`);

const result = await evaluate(`(() => {
  // 書体：文書が実際に使う字ごとに、要る書体が読めているかを見る（英語だけの文書は日本語の書体を読まないので、名前の一覧では判定しない）
  const used = new Map();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const t = n.textContent.trim(); if (!t || !n.parentElement) continue;
    const cs = getComputedStyle(n.parentElement); if (cs.display === 'none') continue;
    const key = cs.fontStyle + ' ' + cs.fontWeight + ' 16px ' + cs.fontFamily;
    used.set(key, (used.get(key) ?? '') + t);
  }
  // 字ごとに、並びの先頭から「その字を持つ Web フォント」を探し、それが読めているかを見る（document.fonts.check は並びの全ての書体を見るので使わない）
  const covers = (f, cp) => f.unicodeRange.split(',').some(r => { const [a, b = a] = r.trim().replace(/^U\\+/i, '').split('-'); const lo = parseInt(a.replace(/\\?/g, '0'), 16), hi = parseInt((b === a ? a.replace(/\\?/g, 'F') : b), 16); return cp >= lo && cp <= hi; });
  const faces = [...document.fonts];
  const unloaded = [];
  for (const [font, text] of used) {
    const fams = font.replace(/^\\S+ \\S+ 16px /, '').split(',').map(f => f.trim().replace(/^["']|["']$/g, ''));
    for (const ch of new Set(text)) {
      const cp = ch.codePointAt(0);
      for (const fam of fams) {
        const hit = faces.filter(f => f.family.replace(/^["']|["']$/g, '') === fam && covers(f, cp));
        if (!hit.length) continue;
        if (!hit.some(f => f.status === 'loaded')) unloaded.push(fam);
        break;
      }
    }
  }
  const errored = [...document.fonts].filter(f => f.status === 'error').map(f => f.family.replace(/"/g, ''));
  const out = { fonts: [...new Set([...unloaded, ...errored])], boxes: [], overlaps: [], overflowX: document.documentElement.scrollWidth - innerWidth };
  document.querySelectorAll('svg').forEach((svg, si) => {
    const fig = svg.closest('figure')?.id || 'svg' + (si + 1);
    const items = [...svg.querySelectorAll('text, rect.chip')];
    svg.querySelectorAll('rect.box, rect.box-person, rect.box-gen, rect.box-note').forEach(r => {
      const x = +r.getAttribute('x'), y = +r.getAttribute('y'), w = +r.getAttribute('width'), h = +r.getAttribute('height');
      const bs = items.map(t => t.getBBox()).filter(b => { const cx = b.x + b.width / 2, cy = b.y + b.height / 2; return cx > x && cx < x + w && cy > y && cy < y + h; });
      if (!bs.length) return;
      const top = Math.min(...bs.map(b => b.y)) - y, bottom = y + h - Math.max(...bs.map(b => b.y + b.height));
      const right = x + w - Math.max(...bs.map(b => b.x + b.width));
      out.boxes.push({ fig, x, y, top: +top.toFixed(2), bottom: +bottom.toFixed(2), right: +right.toFixed(1) });
    });
    const ts = [...svg.querySelectorAll('text')].map(t => ({ s: t.textContent.trim(), b: t.getBBox() }));
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      const a = ts[i].b, b = ts[j].b;
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) out.overlaps.push({ fig, a: ts[i].s, b: ts[j].s });
    }
  });
  return out;
})()`);

let ng = 0;
if (result.fonts.length) { console.log(`NG  書体が読めていない：${result.fonts.join(' ／ ')}（ネットワークを確かめる。代わりの書体で測った値は使わない）`); ng++; }
// 狭い幅では図が縮んで描かれ、文字の寸法が丸めでわずかに変わる。箱の余白は既定の幅で測り、狭い幅でははみ出しと重なりだけを見る
if (width < 768) result.boxes = [];
for (const b of result.boxes) {
  const diff = Math.abs(b.top - b.bottom);
  const ok = diff <= 0.5 && b.right >= 8;
  if (!ok) ng++;
  console.log(`${ok ? 'OK' : 'NG'}  ${b.fig} 箱(${b.x},${b.y})  上 ${b.top} / 下 ${b.bottom}（差 ${diff.toFixed(2)}）  右 ${b.right}`);
}
for (const o of result.overlaps) { console.log(`NG  ${o.fig} 文字が重なる：「${o.a}」と「${o.b}」`); ng++; }
if (result.overflowX > 0) { console.log(`NG  ページが横に ${result.overflowX}px はみ出す（幅 ${width}px）`); ng++; }
console.log(`\n幅 ${width}px・箱 ${result.boxes.length}・重なり ${result.overlaps.length}・ずれ ${ng}`);

if (shot) {
  const { cssContentSize } = (await send('Page.getLayoutMetrics')).result;
  await send('Emulation.setDeviceMetricsOverride', { width, height: Math.ceil(cssContentSize.height), deviceScaleFactor: 2, mobile: width < 768 });
  const { data } = (await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).result;
  fs.writeFileSync(shot, Buffer.from(data, 'base64'));
  console.log(`画像：${shot}`);
}
ws.close();
await done(ng ? 1 : 0);
}
main().catch(e => fail(e.message));
