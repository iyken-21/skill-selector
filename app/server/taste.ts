import { copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { withCheckpoint, type Checkpoint } from "./versions.ts";

// テイストを試す: 見た目だけを変えた案を 元の名前.taste.html に作り、元と見比べて、採るか捨てるかを決める
export function tasteOutput(file: string): string {
  return file.replace(/\.html?$/i, "") + ".taste.html";
}

// 案のファイルから、元のファイルの名前を求める（案でなければ null）
export function tasteOriginal(file: string, exists: (f: string) => boolean): string | null {
  if (!/\.taste\.html$/i.test(file)) return null;
  const stem = file.replace(/\.taste\.html$/i, "");
  return [stem + ".html", stem + ".htm"].find(exists) ?? null;
}

// 画面に出る文字だけを取り出す（空白は比べない）
export function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|svg)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, "");
}

export interface TextCheck {
  same: boolean;
  before?: string; // 最初に違った所の前後（元）
  after?: string; // 同じ所（案）
}

// 元と案で、文章が変わっていないかを確かめる
export function compareText(original: string, variant: string): TextCheck {
  const a = visibleText(original);
  const b = visibleText(variant);
  if (a === b) return { same: true };
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const from = Math.max(0, i - 10);
  return { same: false, before: a.slice(from, i + 20), after: b.slice(from, i + 20) };
}

function pair(root: string, file: unknown): { original: string; variant: string } {
  if (typeof file !== "string" || !/\.html?$/i.test(file) || file.includes("..")) throw new Error("ファイルの指定が正しくありません");
  const original = tasteOriginal(file, (f) => existsSync(join(root, f))) ?? file;
  const variant = tasteOutput(original);
  if (!existsSync(join(root, original)) || !existsSync(join(root, variant))) throw new Error("見比べる案が見つかりません");
  return { original, variant };
}

// 表示中のファイル（元でも案でもよい）について、案があるかと、文章が同じかを返す
export function tasteStatus(root: string, file: unknown): ({ original: string; variant: string } & TextCheck) | { none: true } {
  let p: ReturnType<typeof pair>;
  try { p = pair(root, file); } catch { return { none: true }; }
  return { ...p, ...compareText(readFileSync(join(root, p.original), "utf8"), readFileSync(join(root, p.variant), "utf8")) };
}

// 案を採る: 案で元を置き換え、案のファイルは消す。元に戻せるよう記録する
export function adoptTaste(root: string, file: unknown): Checkpoint | null {
  const p = pair(root, file);
  return withCheckpoint(root, [p.original, p.variant], `テイストの案を ${p.original} に採る`, () => {
    copyFileSync(join(root, p.variant), join(root, p.original));
    rmSync(join(root, p.variant));
  });
}

// 案を捨てる
export function discardTaste(root: string, file: unknown): Checkpoint | null {
  const p = pair(root, file);
  return withCheckpoint(root, [p.variant], `テイストの案（${p.variant}）を捨てる`, () => rmSync(join(root, p.variant)));
}
