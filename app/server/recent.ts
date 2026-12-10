import { readdirSync, statSync } from "node:fs";
import { join, relative, sep, dirname, basename } from "node:path";
import { HOME, inside } from "./workspace.ts";
import { ROOT } from "./paths.ts";

// 別のセッションで Claude Code が書いた HTML / Markdown / テキストを、更新の新しい順に返す。
// セッション記録は合計で GB 単位になるので、走査は ripgrep に任せて結果を少しの間使い回す
const PROJECTS = join(HOME, ".claude/projects");
const RECENT_DAYS = 30;
const RECENT_LIMIT = 100;
const RECENT_TTL_MS = 30_000;
const WRITE_RE = String.raw`"name":"(Write|Edit|MultiEdit)","input":\{"file_path":"[^"]+\.(html?|md|markdown|txt)"`;
const OWN_UI = join(ROOT, "public");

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
  const proc = Bun.spawn(["rg", "-o", "--no-filename", "-N", WRITE_RE, ...logs], { stdout: "pipe", stderr: "ignore" });
  const paths = new Set<string>();
  for (const line of (await new Response(proc.stdout).text()).split("\n")) {
    const m = line.match(/"file_path":("[^"]+")$/);
    if (m?.[1]) paths.add(JSON.parse(m[1]));
  }
  const files: RecentFile[] = [];
  for (const p of paths) {
    // ドットで始まるフォルダ（~/.claude のメモや計画など）は除く
    if (!inside(HOME, p) || relative(HOME, p).split(sep).some((s) => s.startsWith("."))) continue;
    if (inside(OWN_UI, p)) continue;
    const st = statSync(p, { throwIfNoEntry: false });
    if (st?.isFile()) files.push({ path: p, name: basename(p), dir: dirname(p), mtime: st.mtimeMs });
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, RECENT_LIMIT);
}

export async function recent(): Promise<Response> {
  if (!Bun.which("rg")) return new Response("最近のファイルを探すには ripgrep (rg) が必要です", { status: 500 });
  if (!cache || Date.now() - cache.at > RECENT_TTL_MS) cache = { at: Date.now(), files: scan() };
  try {
    return Response.json(await cache.files);
  } catch (e) {
    cache = null;
    console.error("recent:", e);
    return new Response("最近のファイルを読み込めませんでした", { status: 500 });
  }
}
