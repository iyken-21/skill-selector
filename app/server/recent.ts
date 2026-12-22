import { readdirSync, statSync } from "node:fs";
import { join, relative, sep, dirname, basename } from "node:path";
import { HOME, inside } from "./workspace.ts";
import { ROOT } from "./paths.ts";

// 別のセッションで Claude Code が書いた HTML / Markdown / テキストを、更新の新しい順に返す。
// Bash で作ったり名前を変えたりしたファイルは file_path に残らないので、Bash のコマンドに出てくるパスも拾う。
// セッション記録は合計で GB 単位になるので、走査はできるだけ ripgrep に任せて結果を少しの間使い回す
const PROJECTS = join(HOME, ".claude/projects");
const RECENT_DAYS = 30;
const RECENT_LIMIT = 100;
const RECENT_TTL_MS = 30_000;
const EXT_RE = String.raw`\.(html?|md|markdown|txt)`;
const WRITE_RE = String.raw`"name":"(Write|Edit|MultiEdit)","input":\{"file_path":"[^"]+${EXT_RE}"`;
const BASH_RE = String.raw`"name":"Bash","input":\{"command":"(?:[^"\\]|\\.)*${EXT_RE}(?:[^"\\]|\\.)*"`;
// 引用符で囲んだパス（空白や ! を含んでよい）と、囲まずに書いたパス（\ でのエスケープを戻す）
const PATH_IN_CMD = /(["'])(~?\/[^"'\n]*?\.(?:html?|md|markdown|txt))\1|(?<![\w/.~-])(~?\/(?:\\.|[^\s"'<>|;&()`\\])+?\.(?:html?|md|markdown|txt))(?![\w./-])/gi;
const OWN_UI = join(ROOT, "public");

export function pathsInCommand(cmd: string): string[] {
  return [...cmd.matchAll(PATH_IN_CMD)].map((m) => {
    const p = m[2] ?? (m[3] ?? "").replace(/\\(.)/g, "$1");
    return p.startsWith("~/") ? join(HOME, p.slice(2)) : p;
  });
}

type RecentFile = { path: string; name: string; dir: string; mtime: number };
let cache: { at: number; files: Promise<RecentFile[]> } | null = null;

async function scan(): Promise<RecentFile[]> {
  const cutoff = Date.now() - RECENT_DAYS * 86_400_000;
  let names: string[];
  try {
    names = readdirSync(PROJECTS, { recursive: true }) as string[];
  } catch {
    return []; // Claude Code を使っていない環境
  }
  const logs = names
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => join(PROJECTS, f))
    .filter((f) => (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0) > cutoff);
  if (!logs.length) return [];
  const written = new Set<string>();
  const mentioned = new Set<string>();
  for (const line of await grepLogs(logs)) {
    const w = line.match(/"file_path":("[^"]+")$/);
    if (w?.[1]) written.add(JSON.parse(w[1]));
    const b = line.match(/"command":("(?:[^"\\]|\\.)*")$/);
    if (b?.[1]) for (const p of pathsInCommand(JSON.parse(b[1]))) mentioned.add(p);
  }
  const files: RecentFile[] = [];
  for (const p of new Set([...written, ...mentioned])) {
    // ドットで始まるフォルダ（~/.claude のメモや計画など）と node_modules は除く
    if (!inside(HOME, p) || relative(HOME, p).split(sep).some((s) => s.startsWith(".") || s === "node_modules")) continue;
    if (inside(OWN_UI, p)) continue;
    const st = statSync(p, { throwIfNoEntry: false });
    // コマンドに出てきただけのファイルは、読んだだけの古いものを除くため、最近更新されたものに限る
    if (!st?.isFile() || (!written.has(p) && st.mtimeMs < cutoff)) continue;
    files.push({ path: p, name: basename(p), dir: dirname(p), mtime: st.mtimeMs });
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, RECENT_LIMIT);
}

// 記録から、ファイルを書いた所と Bash のコマンドを抜き出す。
// ripgrep がない環境（Windows など）では、記録を一つずつ読んで同じ所を拾う（遅いが結果は同じ）
export async function grepLogs(logs: string[], rg = Bun.which("rg")): Promise<string[]> {
  if (rg) {
    const proc = Bun.spawn([rg, "-o", "--no-filename", "-N", "-e", WRITE_RE, "-e", BASH_RE, ...logs], { stdout: "pipe", stderr: "ignore" });
    return (await new Response(proc.stdout).text()).split("\n").filter(Boolean);
  }
  const re = new RegExp(`${WRITE_RE}|${BASH_RE}`, "g");
  const lines: string[] = [];
  for (const log of logs) lines.push(...((await Bun.file(log).text()).match(re) ?? []));
  return lines;
}

export async function recent(): Promise<Response> {
  if (!cache || Date.now() - cache.at > RECENT_TTL_MS) cache = { at: Date.now(), files: scan() };
  try {
    return Response.json(await cache.files);
  } catch (e) {
    cache = null;
    console.error("recent:", e);
    return new Response("最近のファイルを読み込めませんでした", { status: 500 });
  }
}
