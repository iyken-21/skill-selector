import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inside } from "./workspace.ts";
import { withCheckpoint, type Checkpoint } from "./versions.ts";
import { editMarkdownSource } from "./mdedit.ts";

// 文字を直接直す: プレビューで書き換えた部分の中身を、ファイルの同じ要素に書き戻す（AI は使わない）
const MAX_HTML = 50_000;
const NOT_FOUND = "この部分はファイルの中で見つからないため、直接は直せません。入力欄から頼んでください";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
  e[0] !== "#" ? ENTITIES[e.toLowerCase()] ?? m : String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
const norm = (s: string) => decode(s).replace(/\s+/g, "");

function str(body: unknown, key: string, max: number): string {
  const v = (body as Record<string, unknown> | undefined)?.[key];
  if (typeof v !== "string" || v.length > max) throw new Error(`${key} の指定が正しくありません`);
  return v;
}

function int(body: unknown, key: string): number {
  const v = (body as Record<string, unknown> | undefined)?.[key];
  if (!Number.isInteger(v) || (v as number) < 0) throw new Error(`${key} の指定が正しくありません`);
  return v as number;
}

async function rewrite(src: string, selector: string, handlers: HTMLRewriterTypes.HTMLRewriterElementContentHandlers): Promise<string> {
  try {
    return await new HTMLRewriter().on(selector, handlers).transform(new Response(src)).text();
  } catch {
    throw new Error(NOT_FOUND);
  }
}

// HTML: selector に当たる要素がファイルにちょうど一つあり、その文字が before と同じときだけ、中身を html に置き換える
// Markdown: 画面で before と同じ文字の部分が count 個あり、その nth 番目（0 から）に当たる行を書き換える
export async function editText(root: string, body: unknown): Promise<Checkpoint | null> {
  const file = str(body, "file", 500);
  const before = str(body, "before", MAX_HTML);
  const html = str(body, "html", MAX_HTML);
  const label = str(body, "label", 200);
  const path = join(root, file);
  if (!inside(root, path) || !/\.(html?|md|markdown)$/i.test(file)) throw new Error("HTML か Markdown のファイルだけ直接直せます");
  const src = readFileSync(path, "utf8");
  const save = (out: string) => withCheckpoint(root, [file], `${label} の文字を直す`, () => writeFileSync(path, out));
  if (/\.(md|markdown)$/i.test(file)) return save(editMarkdownSource(src, before, html, int(body, "nth"), int(body, "count"), norm, NOT_FOUND));
  const selector = str(body, "selector", 1000);
  let count = 0;
  let found = "";
  await rewrite(src, selector, { element: () => { count++; }, text: (t) => { if (count === 1) found += t.text; } });
  if (count !== 1 || norm(found) !== norm(before)) throw new Error(NOT_FOUND);
  const out = await rewrite(src, selector, { element: (e) => { e.setInnerContent(html, { html: true }); } });
  return save(out);
}
