import { join, extname } from "node:path";
import { checkRequest } from "./guard.ts";
import { chat } from "./chat.ts";
import { ENGINES, ENGINE_IDS, engineInfo } from "./engines/index.ts";
import { recipeIds, resolveCatalog } from "./catalog.ts";
import { installFromGithub, localSkills, removeAppSkill } from "./skills.ts";
import { loadSettings, parseSettings, saveSettings } from "./settings.ts";
import { browse, getWorkDir, initWorkspace, inside, listFiles, newProject, open, preview } from "./workspace.ts";
import { recent } from "./recent.ts";
import { ROOT } from "./paths.ts";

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
    settings,
    engines: ENGINE_IDS.map((id) => ({ id, label: ENGINES[id].label })),
    catalog,
  });
}

async function engines(refresh: boolean): Promise<Response> {
  const list = await Promise.all(ENGINE_IDS.map(async (id) => ({ id, label: ENGINES[id].label, ...(await engineInfo(id, refresh)) })));
  return Response.json(list);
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

async function skillAction(action: () => Promise<unknown> | unknown): Promise<Response> {
  try {
    return Response.json(await action());
  } catch (e) {
    return text(e instanceof Error ? e.message : String(e), 400);
  }
}

function field(body: unknown, key: string): string {
  const v = (body as Record<string, unknown> | undefined)?.[key];
  if (typeof v !== "string" || !v.trim() || v.length > 500) throw new Error(`${key} を指定してください`);
  return v;
}

function staticFile(path: string): Response | Promise<Response> {
  const file = join(PUBLIC, path === "/" ? "index.html" : path);
  if (!inside(PUBLIC, file)) return text("not found", 404);
  const f = Bun.file(file);
  return f.exists().then((ok) => (ok ? new Response(f, { headers: { "Content-Type": MIME[extname(file)] ?? f.type } }) : text("not found", 404)));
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
    const denied = checkRequest(req, PORT);
    if (denied) return text(`forbidden (${denied})`, 403);
    const url = new URL(req.url);
    const p = url.pathname;
    const route = `${req.method} ${p}`;
    switch (route) {
      case "GET /config": return config();
      case "GET /engines": return engines(url.searchParams.has("refresh"));
      case "GET /skills/local": return Response.json(localSkills());
      case "POST /skills/install": { const body = await readJson(req); return skillAction(() => installFromGithub(field(body, "url"))); }
      case "POST /skills/remove": { const body = await readJson(req); return skillAction(() => removeAppSkill(field(body, "name"))); }
      case "PUT /settings": return putSettings(await readJson(req));
      case "GET /files": return Response.json(listFiles());
      case "GET /events": return server.upgrade(req) ? undefined : text("websocket only", 400);
      case "GET /browse": return browse(url.searchParams.get("dir"));
      case "GET /recent": return recent();
      case "POST /open": return open((await readJson(req) as { path?: unknown } | undefined)?.path);
      case "POST /project/new": return Response.json(newProject());
      case "POST /chat": return chat(req, await readJson(req));
    }
    if (req.method === "GET" && p.startsWith("/preview/")) return preview(p.slice("/preview/".length));
    if (req.method === "GET") return staticFile(p);
    return text("not found", 404);
  },
});

initWorkspace((file) => server.publish("files", JSON.stringify({ file })), process.argv[2]);
console.log(`studio app: http://127.0.0.1:${PORT}  (work dir: ${getWorkDir()})`);
// エンジンの状態は調べるのに数秒かかるので、起動時に先に調べておく
for (const id of ENGINE_IDS) engineInfo(id).catch((e) => console.error(`engine ${id}:`, e));
