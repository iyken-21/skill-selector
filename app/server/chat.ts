import { ENGINES, type EngineEvent } from "./engines/index.ts";
import { resolveCatalog, recipeIds, type ResolvedCatalog } from "./catalog.ts";
import { buildPrompt, reviewAgents, skillsFor, systemAppend, type ChatInput } from "./prompt.ts";
import { loadSettings } from "./settings.ts";
import { getWorkDir, workDirOf } from "./workspace.ts";
import { designs } from "./designs.ts";
import { checkpoint, snapshot } from "./versions.ts";
import { IMAGE_PATH } from "./attach.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";

const SESSION_ID = /^[\w-]{1,100}$/;

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

// 画面から届いた依頼を検査する
export function parseChat(body: unknown, c: ResolvedCatalog): { input: ChatInput; engine?: string; sessionId?: string; design?: string; workDir?: string } {
  const b = obj(body);
  if (!b) throw new Error("依頼の形式が正しくありません");
  const message = str(b.message ?? "", 20_000);
  if (message === undefined) throw new Error("依頼の文章が長すぎます");
  const recipeOk = (id: unknown) => typeof id === "string" && c.recipes.some((r) => r.id === id);
  const input: ChatInput = { message: message.trim(), file: str(b.file, 500) };
  const sel = obj(b.selection);
  if (sel && str(sel.selector, 1_000)) input.selection = { selector: sel.selector as string, html: str(sel.html, 3_000) };
  if (b.recipe !== undefined) {
    if (!recipeOk(b.recipe)) throw new Error("レシピの指定が正しくありません");
    input.recipe = b.recipe as string;
  }
  const rm = obj(b.remake);
  if (rm) {
    const base = str(rm.base, 500);
    const theme = str(rm.theme ?? "", 50);
    if (!base || !recipeOk(rm.recipe)) throw new Error("作り変えの指定が正しくありません");
    if (theme && !c.themes.some((t) => t.id === theme)) throw new Error("テーマの指定が正しくありません");
    input.remake = { base, recipe: rm.recipe as string, theme: theme || undefined, extra: str(rm.extra, 2_000) };
  }
  const rv = obj(b.review);
  if (rv) {
    const file = str(rv.file, 500);
    const ids = Array.isArray(rv.reviewers) ? rv.reviewers : [];
    const known = (id: unknown) => typeof id === "string" && c.reviewers.some((v) => v.id === id);
    if (!file || !ids.length || !ids.every(known)) throw new Error("添削の指定が正しくありません");
    input.review = { file, reviewers: [...new Set(ids as string[])], context: str(rv.context, 2_000)?.trim() || undefined, qa: rv.qa === true || undefined };
  }
  const ts = obj(b.taste);
  if (ts) {
    const file = str(ts.file, 500);
    const theme = str(ts.theme ?? "", 50);
    if (!file || !/\.html?$/i.test(file)) throw new Error("テイストを試すファイルは HTML を選んでください");
    if (theme && !c.themes.some((t) => t.id === theme)) throw new Error("テーマの指定が正しくありません");
    input.taste = { file, theme: theme || undefined, extra: str(ts.extra, 2_000)?.trim() || undefined };
  }
  if (b.images !== undefined) {
    const imgs: unknown[] = Array.isArray(b.images) ? b.images : [null];
    if (imgs.length > 10 || !imgs.every((p) => typeof p === "string" && IMAGE_PATH.test(p))) throw new Error("添えた画像の指定が正しくありません");
    if (imgs.length) input.images = [...new Set(imgs as string[])];
  }
  if (!input.message && !input.remake && !input.recipe && !input.review && !input.taste) throw new Error("依頼を書いてください");
  const sessionId = typeof b.sessionId === "string" && SESSION_ID.test(b.sessionId) ? b.sessionId : undefined;
  return { input, engine: str(b.engine, 20), sessionId, design: str(b.design, 40) || undefined, workDir: str(b.workDir, 1_000) || undefined };
}

export async function chat(req: Request, body: unknown): Promise<Response> {
  const settings = await loadSettings(await recipeIds());
  const catalog = await resolveCatalog(settings);
  let parsed: ReturnType<typeof parseChat>;
  try {
    parsed = parseChat(body, catalog);
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 400 });
  }
  if (parsed.design) {
    const d = designs.get(parsed.design);
    if (!d) return new Response("そのデザインは見つかりません。デザインを選び直してください", { status: 400 });
    parsed.input.design = { name: d.name, css: d.css, links: d.links };
  }
  // タブごとに作業フォルダが違うので、依頼を出したタブのフォルダで作業する
  const cwd = parsed.workDir ? workDirOf(parsed.workDir) : getWorkDir();
  if (!cwd) return new Response("この会話の作業フォルダが見つかりません", { status: 400 });
  const missing = parsed.input.images?.find((p) => !existsSync(join(cwd, p)));
  if (missing) return new Response(`添えた画像 ${missing} が作業フォルダにありません。添え直してください`, { status: 400 });
  const engine = ENGINES[settings.engine];
  const choice = settings.engines[settings.engine];
  // 会話はエンジンごとに別物なので、切り替わっていたら新しい会話にする
  const sameEngine = parsed.engine === engine.id;
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream({
    async start(controller) {
      const send = (ev: EngineEvent | { type: "engine"; id: string; label: string } | { type: "checkpoint"; id: string; files: string[] }) =>
{
        try { controller.enqueue(new TextEncoder().encode(JSON.stringify(ev) + "\n")); } catch {} // 停止されたあとは送り先がない
      };
      send({ type: "engine", id: engine.id, label: engine.label });
      if (parsed.sessionId && !sameEngine) send({ type: "notice", message: `${engine.label} に切り替わったので、新しい会話として始めます` });
      // 書き換わったファイルを元に戻せるよう、依頼の前の状態を読んでおく
      const before = snapshot(cwd);
      try {
        for await (const ev of engine.run({
          prompt: buildPrompt(parsed.input, catalog),
          cwd,
          model: choice.model,
          effort: choice.effort,
          sessionId: sameEngine ? parsed.sessionId : undefined,
          skills: skillsFor(parsed.input, catalog),
          agents: reviewAgents(parsed.input, catalog),
          systemAppend: systemAppend(catalog),
          images: parsed.input.images?.map((p) => join(cwd, p)),
          signal: abort.signal,
        })) send(ev);
      } catch (e) {
        if (!abort.signal.aborted) send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        try {
          const cp = checkpoint(cwd, before, parsed.input.message || "依頼");
          if (cp) send({ type: "checkpoint", id: cp.id, files: [...cp.changed, ...cp.created] });
        } catch (e) {
          send({ type: "notice", message: `元に戻すための記録を残せませんでした: ${e instanceof Error ? e.message : String(e)}` });
        }
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
}
