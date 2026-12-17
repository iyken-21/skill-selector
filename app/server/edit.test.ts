import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editText } from "./edit.ts";
import { restore } from "./versions.ts";

const SRC = `<!doctype html>
<html><body>
  <section><h1>新サービス  提案</h1><p>売上 &amp; 利益</p><p>二つ目</p></section>
</body></html>`;

function tempDir(fn: (dir: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "edit-"));
    try {
      writeFileSync(join(dir, "deck.html"), SRC);
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
const read = (dir: string) => readFileSync(join(dir, "deck.html"), "utf8");
const req = (over: Record<string, string>) => ({ file: "deck.html", selector: "body > section:nth-of-type(1) > h1:nth-of-type(1)", before: "新サービス 提案", html: "新しい題", label: "見出し", ...over });

describe("文字を直接直す", () => {
  test("選んだ要素の中身だけを書き換え、ほかは一字も変えない。元に戻せる", tempDir(async (dir) => {
    const cp = await editText(dir, req({}));
    expect(read(dir)).toBe(SRC.replace("新サービス  提案", "新しい題"));
    expect(cp?.changed).toEqual(["deck.html"]);
    restore(dir, cp!.id);
    expect(read(dir)).toBe(SRC);
  }));

  test("文字の参照（&amp; など）は、画面の文字と同じものとして比べる", tempDir(async (dir) => {
    await editText(dir, req({ selector: "body > section:nth-of-type(1) > p:nth-of-type(1)", before: "売上 & 利益", html: "売上だけ" }));
    expect(read(dir)).toContain("<p>売上だけ</p><p>二つ目</p>");
  }));

  test("画面とファイルで文字が違う・要素が一つに決まらないときは書き換えない", tempDir(async (dir) => {
    await expect(editText(dir, req({ before: "スクリプトが変えた文字" }))).rejects.toThrow("見つからない");
    await expect(editText(dir, req({ selector: "p", before: "二つ目" }))).rejects.toThrow("見つからない");
    await expect(editText(dir, req({ selector: "p:::" }))).rejects.toThrow("見つからない");
    expect(read(dir)).toBe(SRC);
  }));

  test("作業フォルダの外や HTML 以外のファイルは直さない", tempDir(async (dir) => {
    await expect(editText(dir, req({ file: "../deck.html" }))).rejects.toThrow("HTML のファイル");
    await expect(editText(dir, req({ file: "notes.md" }))).rejects.toThrow("HTML のファイル");
  }));
});
