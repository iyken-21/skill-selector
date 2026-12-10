import { watch, mkdirSync, readdirSync, statSync, type FSWatcher } from "node:fs";
import { resolve, join, relative, sep, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { ROOT } from "./paths.ts";

// 作業フォルダ（成果物を置く場所）の管理。今は 1 サーバーに 1 つ
export const HOME = homedir();
export const SOURCE_EXT = /\.(html?|md|markdown|txt)$/i; // 元にできるファイル
const TEXT_EXT = /\.(md|markdown|txt)$/i;
const LIST_EXT = /\.(html?|pdf|md|markdown|txt)$/i;
const LIST_DEPTH = 3;
const PROJECTS_ROOT = resolve(process.env.STUDIO_WORK ?? join(ROOT, "work"));

export const inside = (root: string, p: string) => p === root || p.startsWith(root + sep);
const hidden = (name: string) => name.startsWith(".") || name === "node_modules";

let workDir = PROJECTS_ROOT;
let watcher: FSWatcher | undefined;
let onChange: (file: string) => void = () => {};

export const getWorkDir = () => workDir;

function setWorkDir(dir: string) {
  workDir = dir;
  mkdirSync(workDir, { recursive: true });
  watcher?.close();
  watcher = watch(workDir, { recursive: true }, (_ev, name) => {
    if (name && !name.split(sep).some(hidden)) onChange(name);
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
      else if (LIST_EXT.test(name)) out.push(relative(workDir, p));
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
  const file = resolve(path);
  if (!inside(HOME, file) || !SOURCE_EXT.test(file) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    return new Response("HTML / Markdown / テキストのファイルを選んでください", { status: 400 });
  }
  setWorkDir(dirname(file));
  return Response.json({ workDir, file: basename(file) });
}

export async function preview(path: string): Promise<Response> {
  const file = resolve(workDir, decodeURIComponent(path));
  if (!inside(workDir, file)) return new Response("forbidden", { status: 403 });
  const f = Bun.file(file);
  if (!(await f.exists())) return new Response("not found", { status: 404 });
  // Markdown はそのままだとダウンロードになるので、プレーンテキストとして表示する
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (TEXT_EXT.test(file)) headers["Content-Type"] = "text/plain; charset=utf-8";
  return new Response(f, { headers });
}
