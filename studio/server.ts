import { query } from "@anthropic-ai/claude-agent-sdk";
import { watch, mkdirSync, readdirSync, statSync, type FSWatcher } from "node:fs";
import { resolve, join, relative, sep, dirname, basename } from "node:path";
import { homedir } from "node:os";

const PORT = Number(process.env.PORT ?? 4300);
const HOME = homedir();
const MODEL = process.env.STUDIO_MODEL ?? "claude-opus-5-5";
const CATALOG = join(import.meta.dir, "../skill/catalog.yaml");
const LIST_DEPTH = 3;
const SOURCE_EXT = /\.(html?|md|markdown|txt)$/i; // ベースにできるファイル
const TEXT_EXT = /\.(md|markdown|txt)$/i;
const PROJECTS = join(HOME, ".claude/projects"); // Claude Code のセッション記録
const RECENT_DAYS = 30;
const RECENT_LIMIT = 100;
const RECENT_TTL_MS = 30_000;
const WRITE_RE = String.raw`"name":"(Write|Edit|MultiEdit)","input":\{"file_path":"[^"]+\.(html?|md|markdown|txt)"`;
let workDir = resolve(process.argv[2] ?? join(import.meta.dir, "work"));
mkdirSync(workDir, { recursive: true });

const inside = (root: string, p: string) => p === root || p.startsWith(root + sep);

const SYSTEM_APPEND = `
あなたはローカルの資料制作スタジオで動いている。ユーザーは左の チャット と右の プレビュー（作業ディレクトリ内の HTML を iframe 表示、保存で自動リロード）を使っている。
- 成果物は作業ディレクトリ直下に、単体で開ける HTML として作る（CSS/JS はインライン可。外部 CDN は最小限）。スライドは 1 ファイル内に複数スライドを縦に並べる形を基本にする。
- 新しい資料を作り始めるときは、まず skill-selector スキルでスキル構成を決めてから進める。確認は AskUserQuestion ではなく、チャット本文で短く聞く。
- 依頼に「選択中の要素」が付いていたら、その要素を対象に変更する。関係ない箇所は変えない。
- 変更後は何を変えたかを 1〜3 行で報告する。長い説明はしない。
- 「ベース」を元に作り変える依頼では、ベースのファイルは書き換えず、指定された新しいファイルに出力する。事実・数値・固有名詞・主張は変えない。構成・見出しの立て方・分量・見た目はレシピに合わせて組み替えてよい。レシピが指定されているので skill-selector の確認は省略し、catalog のそのレシピの steps のスキルを順に使う。
- 表示中のファイルやベースが Markdown / テキストのときは、それを素材として読み、新しい HTML を作る。元のファイルは書き換えない。
- PDF / PPTX への書き出しを頼まれたら、既存のスキル（pdf, pptx など）を使って作業ディレクトリに出力する。
`.trim();

type Selection = { file?: string; selector?: string; html?: string };

function buildPrompt(message: string, file?: string, sel?: Selection): string {
  const ctx: string[] = [];
  if (file) ctx.push(`表示中のファイル: ${file}`);
  if (sel?.selector) {
    ctx.push(`選択中の要素: ${sel.selector}`);
    if (sel.html) ctx.push("要素の HTML（抜粋）:\n```html\n" + sel.html + "\n```");
  }
  return ctx.length ? `${ctx.join("\n")}\n\n${message}` : message;
}

function toolDetail(input: Record<string, unknown>): string {
  const v = input.file_path ?? input.skill ?? input.command ?? input.pattern ?? input.url ?? "";
  const s = String(v).replace(workDir + sep, "");
  return s.length > 120 ? s.slice(0, 120) + "…" : s;
}

function listFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) depth < LIST_DEPTH && walk(p, depth + 1);
      else if (/\.(html?|pdf|md|markdown|txt)$/i.test(name)) out.push(relative(workDir, p));
    }
  };
  walk(workDir, 0);
  return out.sort();
}

type ChatBody = { message: string; sessionId?: string; file?: string; selection?: Selection };

function chat(req: Request, body: ChatBody) {
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(new TextEncoder().encode(JSON.stringify(obj) + "\n"));
      try {
        const q = query({
          prompt: buildPrompt(body.message, body.file, body.selection),
          options: {
            cwd: workDir,
            model: MODEL,
            resume: body.sessionId || undefined,
            abortController: abort,
            includePartialMessages: true,
            settingSources: ["user", "project"],
            skills: "all",
            permissionMode: "acceptEdits",
            allowedTools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "WebFetch", "WebSearch"],
            disallowedTools: ["AskUserQuestion"],
            systemPrompt: { type: "preset", preset: "claude_code", append: SYSTEM_APPEND, snapshot: true },
          },
        });
        for await (const m of q) {
          if (m.type === "system" && m.subtype === "init") {
            send({ type: "init", sessionId: m.session_id, model: m.model, apiKeySource: m.apiKeySource });
          } else if (m.type === "stream_event" && m.parent_tool_use_id === null) {
            const ev = m.event;
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") send({ type: "text", text: ev.delta.text });
          } else if (m.type === "assistant" && m.parent_tool_use_id === null) {
            for (const block of m.message.content) {
              if (block.type === "tool_use") send({ type: "tool", name: block.name, detail: toolDetail(block.input as Record<string, unknown>) });
            }
          } else if (m.type === "result") {
            send({
              type: "done",
              sessionId: m.session_id,
              isError: m.is_error,
              costUsd: m.total_cost_usd,
              error: m.subtype === "success" ? undefined : m.subtype,
            });
          }
        }
      } catch (e) {
        if (!abort.signal.aborted) send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
}

type Catalog = {
  recipes: { id: string; label: string; steps: string[] }[];
  skills: { name: string; themes?: Record<string, string> }[];
};

async function config() {
  const cat = Bun.YAML.parse(await Bun.file(CATALOG).text()) as Catalog;
  const themes = cat.skills.find((s) => s.themes)?.themes ?? {};
  return Response.json({
    workDir,
    recipes: cat.recipes.map(({ id, label, steps }) => ({ id, label, steps })),
    themes: Object.entries(themes).map(([id, label]) => ({ id, label })),
  });
}

// ファイル変更をプレビューへ通知（WebSocket。SSE はブラウザの同一ホスト 6 接続の枠を占有するため使わない）
let watcher: FSWatcher;
function watchWorkDir() {
  watcher?.close();
  watcher = watch(workDir, { recursive: true }, (_ev, name) => {
    if (name && !name.split(sep).some((p) => p.startsWith(".") || p === "node_modules")) server.publish("files", JSON.stringify({ file: name }));
  });
}

// ファイル選択ダイアログ用: ホーム配下のフォルダと、ベースにできるファイルを返す
function browse(dirParam: string | null) {
  const dir = resolve(dirParam || workDir);
  if (!inside(HOME, dir)) return new Response("forbidden", { status: 403 });
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith(".") && e.name !== "node_modules")
    .filter((e) => e.isDirectory() || SOURCE_EXT.test(e.name))
    .map((e) => ({ name: e.name, dir: e.isDirectory() }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return Response.json({ dir, parent: dir === HOME ? null : dirname(dir), entries });
}

// 別のセッションで Claude Code が書いた HTML / Markdown / テキストを、更新の新しい順に返す。
// セッション記録は合計で GB 単位になるので、走査は ripgrep に任せて結果を少しの間使い回す
type RecentFile = { path: string; name: string; dir: string; mtime: number };
let recentCache: { at: number; files: Promise<RecentFile[]> } | null = null;

async function scanRecent(): Promise<RecentFile[]> {
  const cutoff = Date.now() - RECENT_DAYS * 86_400_000;
  const logs = (readdirSync(PROJECTS, { recursive: true }) as string[])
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
    if (inside(join(import.meta.dir, "public"), p)) continue; // Studio 自身の画面は出さない
    const st = statSync(p, { throwIfNoEntry: false });
    if (st?.isFile()) files.push({ path: p, name: basename(p), dir: dirname(p), mtime: st.mtimeMs });
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, RECENT_LIMIT);
}

async function recent() {
  if (!recentCache || Date.now() - recentCache.at > RECENT_TTL_MS) {
    recentCache = { at: Date.now(), files: scanRecent() };
  }
  try {
    return Response.json(await recentCache.files);
  } catch (e) {
    recentCache = null;
    console.error("recent:", e);
    return new Response("最近のファイルを読み込めませんでした（ripgrep が必要です）", { status: 500 });
  }
}

// 選んだファイルのフォルダを作業ディレクトリにする
function open(path: string) {
  const file = resolve(path);
  if (!inside(HOME, file) || !SOURCE_EXT.test(file) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    return new Response("HTML / Markdown / テキストのファイルを選んでください", { status: 400 });
  }
  workDir = dirname(file);
  watchWorkDir();
  return Response.json({ workDir, file: basename(file) });
}

function preview(path: string) {
  const file = resolve(workDir, decodeURIComponent(path));
  if (!inside(workDir, file)) return new Response("forbidden", { status: 403 });
  const f = Bun.file(file);
  // Markdown はそのままだとダウンロードになるので、プレーンテキストとして表示する
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (TEXT_EXT.test(file)) headers["Content-Type"] = "text/plain; charset=utf-8";
  return f.exists().then((ok) => (ok ? new Response(f, { headers }) : new Response("not found", { status: 404 })));
}

const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  websocket: {
    open: (ws) => { ws.subscribe("files"); },
    message: () => {},
  },
  async fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === "/") return new Response(Bun.file(join(import.meta.dir, "public/index.html")));
    if (url.pathname === "/files") return Response.json(listFiles());
    if (url.pathname === "/config") return config();
    if (url.pathname === "/events") return server.upgrade(req) ? undefined : new Response("websocket only", { status: 400 });
    if (url.pathname === "/browse") return browse(url.searchParams.get("dir"));
    if (url.pathname === "/recent") return recent();
    if (url.pathname === "/open" && req.method === "POST") return open(((await req.json()) as { path: string }).path);
    if (url.pathname.startsWith("/preview/")) return preview(url.pathname.slice("/preview/".length));
    if (url.pathname === "/chat" && req.method === "POST") return chat(req, (await req.json()) as ChatBody);
    return new Response("not found", { status: 404 });
  },
});

watchWorkDir();
console.log(`studio: http://127.0.0.1:${PORT}  (work dir: ${workDir})`);
