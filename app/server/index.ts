import { join, extname } from "node:path";
import { readFileSync } from "node:fs";
import { checkRequest } from "./guard.ts";
import { chat } from "./chat.ts";
import { ENGINES, ENGINE_IDS, engineInfo, type EngineId } from "./engines/index.ts";
import { capture } from "./engines/exec.ts";
import { baseReviewers, recipeIds, resolveCatalog } from "./catalog.ts";
import { importReviewers, parseTemplate, writeTemplate } from "./reviewers.ts";
import { checkUpdates, installFromGithub, localSkills, removeAppSkill, seedBundledSkills } from "./skills.ts";
import { importSkills, parseChoices, parseShared, writeSkills } from "./skillshare.ts";
import { loadSettings, parseSettings, saveSettings } from "./settings.ts";
import { browse, getWorkDir, initWorkspace, inside, listFiles, newProject, open, openDir, preview } from "./workspace.ts";
import { recent } from "./recent.ts";
import { getHistory, listHistory, saveHistory } from "./history.ts";
import { IN_APP, ROOT } from "./paths.ts";
import { openExternal } from "./external.ts";
import { latestSince, restore, type Checkpoint } from "./versions.ts";
import { designs } from "./designs.ts";
import { adoptTaste, discardTaste, tasteStatus } from "./taste.ts";
import { editText } from "./edit.ts";
import { saveImage } from "./attach.ts";

const PORT = Number(process.env.PORT ?? 4310);
const PUBLIC = join(ROOT, "public");
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

const text = (msg: string, status: number) => new Response(msg, { status });

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

async function config(): Promise<Response> {
  const settings = await loadSettings(await recipeIds());
  const catalog = await resolveCatalog(settings);
  return Response.json({
    workDir: getWorkDir(),
    app: IN_APP,
    settings,
    engines: ENGINE_IDS.map((id) => ({ id, label: ENGINES[id].label })),
    catalog,
  });
}

async function engines(refresh: boolean): Promise<Response> {
  const list = await Promise.all(ENGINE_IDS.map(async (id) => ({ id, label: ENGINES[id].label, canLogin: Boolean(ENGINES[id].login), ...(await engineInfo(id, refresh)) })));
  return Response.json(list);
}

async function login(body: unknown): Promise<Response> {
  const id = (body as { id?: unknown } | undefined)?.id;
  const engine = ENGINE_IDS.includes(id as EngineId) ? ENGINES[id as EngineId] : undefined;
  if (!engine?.login) return text("このエンジンはここからログインできません", 400);
  return (await engine.login()) ? Response.json({ ok: true }) : text("ログインできませんでした。もう一度試してください", 500);
}

// 利用者が選んだ本体を確かめてから設定に入れる。空なら自動で探すのに戻す
const BIN_NAME: Record<EngineId, { label: string; mark: RegExp }> = {
  claude: { label: "Claude Code", mark: /Claude Code/ },
  codex: { label: "Codex", mark: /codex/i },
};

async function setEnginePath(body: unknown): Promise<Response> {
  const { id, path } = (body ?? {}) as { id?: unknown; path?: unknown };
  if (!ENGINE_IDS.includes(id as EngineId) || typeof path !== "string") return text("エンジンの指定が正しくありません", 400);
  const engine = id as EngineId;
  if (path) {
    const ver = await capture([path, "--version"], 10_000);
    if (!ver.ok || !BIN_NAME[engine].mark.test(ver.out)) {
      return text(`${BIN_NAME[engine].label} の本体ではないようです。デスクトップアプリそのものではなく、中に入っているコマンドを選んでください`, 400);
    }
  }
  try {
    const ids = await recipeIds();
    const s = await loadSettings(ids);
    await saveSettings(parseSettings({ ...s, engines: { ...s.engines, [engine]: { ...s.engines[engine], path } } }, ids));
  } catch (e) {
    return text(e instanceof Error ? e.message : String(e), 400);
  }
  await engineInfo(engine, true);
  return config();
}

async function putSettings(body: unknown): Promise<Response> {
  try {
    const s = parseSettings(body, await recipeIds());
    await saveSettings(s);
    return config();
  } catch (e) {
    return text(e instanceof Error ? e.message : String(e), 400);
  }
}

// 選んだ添削者をテンプレートのファイルに書き出す
async function exportReviewers(body: unknown): Promise<Response> {
  const ids = (body as { ids?: unknown } | undefined)?.ids;
  if (!Array.isArray(ids)) return text("ids を指定してください", 400);
  const all = (await resolveCatalog(await loadSettings(await recipeIds()))).reviewers;
  const list = all.filter((r) => ids.includes(r.id));
  if (!list.length) return text("書き出す添削者がありません", 400);
  return Response.json({ path: await writeTemplate(list) });
}

// テンプレートの添削者を設定に取り込む
async function importTemplate(body: unknown): Promise<Response> {
  try {
    const incoming = parseTemplate((body as { template?: unknown } | undefined)?.template);
    const ids = await recipeIds();
    const settings = await loadSettings(ids);
    const r = importReviewers(await baseReviewers(), settings.reviewers, incoming);
    await saveSettings(parseSettings({ ...settings, reviewers: r.reviewers }, ids));
    return Response.json({ added: r.added, updated: r.updated, skipped: r.skipped });
  } catch (e) {
    return text(e instanceof Error ? e.message : String(e), 400);
  }
}

async function skillAction(action: () => Promise<unknown> | unknown): Promise<Response> {
  try {
    return Response.json((await action()) ?? null);
  } catch (e) {
    return text(e instanceof Error ? e.message : String(e), 400);
  }
}

function skillNames(body: unknown): string[] {
  const v = (body as { names?: unknown } | undefined)?.names;
  if (!Array.isArray(v) || !v.length || v.length > 200 || !v.every((n) => typeof n === "string")) throw new Error("書き出すスキルを選んでください");
  return v as string[];
}

function field(body: unknown, key: string): string {
  const v = (body as Record<string, unknown> | undefined)?.[key];
  if (typeof v !== "string" || !v.trim() || v.length > 500) throw new Error(`${key} を指定してください`);
  return v;
}

const undoInfo = (cp: Checkpoint | null) => ({ id: cp?.id ?? null, files: cp ? [...cp.changed, ...cp.created] : [] });

// 作業フォルダの HTML を読んで、デザインとして保存する
function saveDesign(body: unknown) {
  const file = field(body, "file");
  const path = join(getWorkDir(), file);
  if (!inside(getWorkDir(), path) || !/\.html?$/i.test(file)) throw new Error("HTML のファイルを選んでください");
  return designs.save((body as Record<string, unknown>).name, file, readFileSync(path, "utf8"));
}

function staticFile(path: string): Response | Promise<Response> {
  const file = join(PUBLIC, path === "/" ? "index.html" : path);
  if (!inside(PUBLIC, file)) return text("not found", 404);
  const f = Bun.file(file);
  return f.exists().then((ok) => (ok ? new Response(f, { headers: { "Content-Type": MIME[extname(file)] ?? f.type, "Cache-Control": "no-cache" } }) : text("not found", 404)));
}

const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  // 処理中に投げられたエラーは、Bun のデバッグ用ページ（HTML）ではなく短い文で返す。画面はそれをそのまま見せる
  error(e) {
    console.error(e);
    return text(`うまく処理できませんでした: ${e.message}`, 500);
  },
  websocket: {
    open: (ws) => { ws.subscribe("files"); },
    message: () => {},
  },
  async fetch(req, server) {
    const denied = checkRequest(req, PORT);
    if (denied) return text(`forbidden (${denied})`, 403);
    const url = new URL(req.url);
    const p = url.pathname;
    const route = `${req.method} ${p}`;
    switch (route) {
      case "GET /config": return config();
      case "GET /engines": return engines(url.searchParams.has("refresh"));
      case "POST /engines/login": return login(await readJson(req));
      case "POST /engines/path": return setEnginePath(await readJson(req));
      case "GET /skills/local": return Response.json(localSkills());
      case "GET /skills/updates": return Response.json(await checkUpdates(url.searchParams.has("refresh")));
      case "POST /skills/install": { const body = await readJson(req); return skillAction(() => installFromGithub(field(body, "url"))); }
      case "POST /skills/remove": { const body = await readJson(req); return skillAction(() => removeAppSkill(field(body, "name"))); }
      case "POST /skills/export": { const body = await readJson(req); return skillAction(async () => ({ path: await writeSkills(skillNames(body)) })); }
      case "POST /skills/import": { const body = await readJson(req); const b = body as { template?: unknown; choices?: unknown } | undefined; return skillAction(() => importSkills(parseShared(b?.template), parseChoices(b?.choices))); }
      case "PUT /settings": return putSettings(await readJson(req));
      case "POST /reviewers/export": return exportReviewers(await readJson(req));
      case "POST /reviewers/import": return importTemplate(await readJson(req));
      case "GET /files": return Response.json(listFiles());
      case "GET /events": return server.upgrade(req) ? undefined : text("websocket only", 400);
      case "GET /browse": return browse(url.searchParams.get("dir"));
      case "GET /recent": return recent();
      case "POST /open": return open((await readJson(req) as { path?: unknown } | undefined)?.path);
      case "POST /project/new": return Response.json(newProject());
      case "POST /workdir": return openDir((await readJson(req) as { dir?: unknown } | undefined)?.dir);
      case "POST /external": return openExternal((await readJson(req) as { url?: unknown } | undefined)?.url);
      case "GET /history": return listHistory();
      case "PUT /history": return saveHistory(await readJson(req));
      case "POST /chat": return chat(req, await readJson(req));
      case "POST /attach": { const body = await readJson(req); return skillAction(() => saveImage(getWorkDir(), body)); }
      case "POST /undo": { const body = await readJson(req); return skillAction(() => undoInfo(restore(getWorkDir(), field(body, "id")))); }
      case "GET /undo/latest": return Response.json(undoInfo(latestSince(getWorkDir(), Number(url.searchParams.get("since")) || Date.now())));
      case "POST /edit": { const body = await readJson(req); return skillAction(async () => undoInfo(await editText(getWorkDir(), body))); }
      case "GET /taste": return Response.json(tasteStatus(getWorkDir(), url.searchParams.get("file")));
      case "POST /taste/adopt": { const body = await readJson(req); return skillAction(() => undoInfo(adoptTaste(getWorkDir(), field(body, "file")))); }
      case "POST /taste/discard": { const body = await readJson(req); return skillAction(() => undoInfo(discardTaste(getWorkDir(), field(body, "file")))); }
      case "GET /designs": return Response.json(designs.list());
      case "POST /designs": { const body = await readJson(req); return skillAction(() => saveDesign(body)); }
      case "POST /designs/current": { const body = await readJson(req); return skillAction(() => designs.setCurrent((body as Record<string, unknown> | undefined)?.id ?? "")); }
      case "POST /designs/remove": { const body = await readJson(req); return skillAction(() => designs.remove((body as Record<string, unknown> | undefined)?.id)); }
    }
    if (req.method === "GET" && p.startsWith("/history/")) return getHistory(decodeURIComponent(p.slice("/history/".length)));
    if (req.method === "GET" && p.startsWith("/preview/")) return preview(p.slice("/preview/".length));
    if (req.method === "GET") return staticFile(p);
    return text("not found", 404);
  },
});

seedBundledSkills();
await loadSettings(await recipeIds());
initWorkspace((file) => server.publish("files", JSON.stringify({ file })), process.argv[2]);
console.log(`studio app: http://127.0.0.1:${PORT}  (work dir: ${getWorkDir()})`);
// エンジンの状態は調べるのに数秒かかるので、起動時に先に調べておく
for (const id of ENGINE_IDS) engineInfo(id).catch((e) => console.error(`engine ${id}:`, e));
