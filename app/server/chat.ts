import { ENGINES, type EngineEvent } from "./engines/index.ts";
import { resolveCatalog, recipeIds, type ResolvedCatalog } from "./catalog.ts";
import { buildPrompt, skillsFor, systemAppend, type ChatInput } from "./prompt.ts";
import { loadSettings } from "./settings.ts";
import { getWorkDir } from "./workspace.ts";

const SESSION_ID = /^[\w-]{1,100}$/;

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

// 画面から届いた依頼を検査する
export function parseChat(body: unknown, c: ResolvedCatalog): { input: ChatInput; engine?: string; sessionId?: string } {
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
  if (!input.message && !input.remake && !input.recipe) throw new Error("依頼を書いてください");
  const sessionId = typeof b.sessionId === "string" && SESSION_ID.test(b.sessionId) ? b.sessionId : undefined;
  return { input, engine: str(b.engine, 20), sessionId };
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
  const engine = ENGINES[settings.engine];
  const choice = settings.engines[settings.engine];
  // 会話はエンジンごとに別物なので、切り替わっていたら新しい会話にする
  const sameEngine = parsed.engine === engine.id;
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream({
    async start(controller) {
      const send = (ev: EngineEvent | { type: "engine"; id: string; label: string }) =>
        controller.enqueue(new TextEncoder().encode(JSON.stringify(ev) + "\n"));
      send({ type: "engine", id: engine.id, label: engine.label });
      if (parsed.sessionId && !sameEngine) send({ type: "notice", message: `${engine.label} に切り替わったので、新しい会話として始めます` });
      try {
        for await (const ev of engine.run({
          prompt: buildPrompt(parsed.input, catalog),
          cwd: getWorkDir(),
          model: choice.model,
          effort: choice.effort,
          sessionId: sameEngine ? parsed.sessionId : undefined,
          skills: skillsFor(parsed.input, catalog),
          systemAppend: systemAppend(catalog),
          signal: abort.signal,
        })) send(ev);
      } catch (e) {
        if (!abort.signal.aborted) send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
}
