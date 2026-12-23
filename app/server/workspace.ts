import { copyFileSync, existsSync, watch, mkdirSync, readdirSync, statSync, type FSWatcher } from "node:fs";
import { resolve, join, relative, sep, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { ROOT } from "./paths.ts";

// 作業フォルダ（成果物を置く場所）の管理。今は 1 サーバーに 1 つ
export const HOME = homedir();
export const SOURCE_EXT = /\.(html?|md|markdown|txt)$/i; // 元にできるファイル
const TEXT_EXT = /\.txt$/i;
const MD_EXT = /\.(md|markdown)$/i;
const LIST_EXT = /\.(html?|pdf|md|markdown|txt)$/i;
const LIST_DEPTH = 3;
const PROJECTS_ROOT = resolve(process.env.STUDIO_WORK ?? join(ROOT, "work"));

export const inside = (root: string, p: string) => p === root || p.startsWith(root + sep);

// ほかの人に渡すファイルをダウンロードのフォルダに書き出す（なければ作業フォルダ）。同じ名前があれば番号を付ける
export async function writeToDownloads(stem: string, ext: string, data: unknown): Promise<string> {
  const downloads = join(HOME, "Downloads");
  const dir = existsSync(downloads) ? downloads : getWorkDir();
  let path = join(dir, `${stem}${ext}`);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${stem} (${n})${ext}`);
  await Bun.write(path, JSON.stringify(data, null, 2) + "\n");
  return path;
}
// 画面とやりとりするパスは OS によらず / で区切る（Windows の \ を画面側で扱わなくて済むように）
export const toPosix = (p: string) => p.split(sep).join("/");
const hidden = (name: string) => name.startsWith(".") || name === "node_modules";

let workDir = PROJECTS_ROOT;
let watcher: FSWatcher | undefined;
let onChange: (file: string) => void = () => {};

export const getWorkDir = () => workDir;

function setWorkDir(dir: string) {
  workDir = dir;
  // Windows の「ダウンロード」など特別なフォルダは、あっても recursive の mkdir が EEXIST で失敗するので、ないときだけ作る
  if (!existsSync(workDir)) mkdirSync(workDir, { recursive: true });
  watcher?.close();
  watcher = watch(workDir, { recursive: true }, (_ev, name) => {
    if (name && !name.split(sep).some(hidden)) onChange(toPosix(name));
  });
}

export function initWorkspace(notify: (file: string) => void, dir?: string) {
  onChange = notify;
  setWorkDir(resolve(dir ?? PROJECTS_ROOT));
}

export function listFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const name of readdirSync(dir)) {
      if (hidden(name)) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) depth < LIST_DEPTH && walk(p, depth + 1);
      else if (LIST_EXT.test(name)) out.push(toPosix(relative(workDir, p)));
    }
  };
  walk(workDir, 0);
  return out.sort();
}

// 新しく作るときは、作品ごとにフォルダを分ける
export function newProject(): { workDir: string } {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  setWorkDir(join(PROJECTS_ROOT, stamp));
  return { workDir };
}

export function browse(dirParam: string | null): Response {
  const dir = resolve(dirParam || workDir);
  if (!inside(HOME, dir)) return new Response("ホームフォルダの外は開けません", { status: 403 });
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((e) => !hidden(e.name))
    .filter((e) => e.isDirectory() || SOURCE_EXT.test(e.name))
    .map((e) => ({ name: e.name, dir: e.isDirectory() }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return Response.json({ dir, parent: dir === HOME ? null : dirname(dir), entries });
}

// 選んだファイルのフォルダを作業フォルダにする
export function open(path: unknown): Response {
  if (typeof path !== "string") return new Response("ファイルを指定してください", { status: 400 });
  const file = resolve(/^~[\\/]/.test(path) ? join(HOME, path.slice(2)) : path);
  if (!SOURCE_EXT.test(file)) return new Response("HTML / Markdown / テキストのファイルを選んでください", { status: 400 });
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return new Response("ファイルが見つかりません", { status: 404 });
  if (inside(HOME, file)) {
    setWorkDir(dirname(file));
    return Response.json({ workDir, file: basename(file) });
  }
  // 一時フォルダなどホームの外のファイルは、そのフォルダを作業場所にせず、新しい作品のフォルダに写して開く
  newProject();
  copyFileSync(file, join(workDir, basename(file)));
  return Response.json({ workDir, file: basename(file), copied: true });
}

// 履歴の会話に戻るときは、その会話をしたときの作業フォルダに戻す（会話の記録はフォルダごとに分かれている）
// 作業フォルダにしてよいフォルダか（ホームの中か、新しく作るときのフォルダの中で、いまもある）
export function workDirOf(dir: string): string | undefined {
  const d = resolve(dir);
  return (inside(HOME, d) || inside(PROJECTS_ROOT, d)) && statSync(d, { throwIfNoEntry: false })?.isDirectory() ? d : undefined;
}

export function openDir(dir: unknown): Response {
  if (typeof dir !== "string") return new Response("フォルダを指定してください", { status: 400 });
  const d = workDirOf(dir);
  if (!d) return new Response("この会話の作業フォルダが見つかりません", { status: 404 });
  setWorkDir(d);
  return Response.json({ workDir });
}

export async function preview(path: string): Promise<Response> {
  const file = resolve(workDir, decodeURIComponent(path));
  if (!inside(workDir, file)) return new Response("forbidden", { status: 403 });
  const f = Bun.file(file);
  if (!(await f.exists())) return new Response("not found", { status: 404 });
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  // Markdown は読める形に整えて出す。テキストはそのままだとダウンロードになるので、プレーンテキストとして表示する
  if (MD_EXT.test(file)) return new Response(markdownPage(await f.text()), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
  if (TEXT_EXT.test(file)) headers["Content-Type"] = "text/plain; charset=utf-8";
  return new Response(f, { headers });
}

const MD_STYLE = `body{max-width:860px;margin:0 auto;padding:32px 28px 64px;font:15px/1.8 -apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif;color:#1f2937}
h1{font-size:24px;border-bottom:1px solid #e5e7eb;padding-bottom:8px}h2{font-size:19px;margin-top:2em}h3{font-size:16px;margin-top:1.6em}
table{border-collapse:collapse;margin:1em 0;font-size:14px}th,td{border:1px solid #e5e7eb;padding:6px 10px;text-align:left;vertical-align:top}th{background:#f9fafb}
code{font:13px ui-monospace,Menlo,monospace;background:#f3f4f6;border-radius:4px;padding:1px 4px}pre{background:#f3f4f6;padding:12px;border-radius:8px;overflow:auto}pre code{background:none;padding:0}
li+li{margin-top:4px}blockquote{margin:1em 0;padding-left:12px;border-left:3px solid #e5e7eb;color:#4b5563}`;

function markdownPage(md: string): string {
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><style>${MD_STYLE}</style></head><body>${Bun.markdown.html(md)}</body></html>`;
}
