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

  test("作業フォルダの外や HTML・Markdown 以外のファイルは直さない", tempDir(async (dir) => {
    await expect(editText(dir, req({ file: "../deck.html" }))).rejects.toThrow("HTML か Markdown");
    await expect(editText(dir, req({ file: "notes.txt" }))).rejects.toThrow("HTML か Markdown");
  }));
});

const MD = ["# 使い方", "", "最初の段落は", "二行あります。", "", "- **太字** と [リンク](http://a.test)", "- 同じ", "- 同じ", "", "> 引用です", "", "| 列 | 値 |", "| --- | --- |", "| a | 1 |", "", "```", "同じ", "```", ""].join("\n");

describe("Markdown の文字を直接直す", () => {
  const mdReq = (before: string, html: string, nth = 0, count = 1) => ({ file: "notes.md", before, html, label: "部分", nth, count });
  const edit = async (body: Record<string, unknown>, src = MD) => {
    const dir = mkdtempSync(join(tmpdir(), "edit-"));
    try {
      writeFileSync(join(dir, "notes.md"), src);
      const cp = await editText(dir, body);
      return { out: readFileSync(join(dir, "notes.md"), "utf8"), cp };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test("見出し・段落・引用・表のセルは、印を残して中身だけ書き換える", async () => {
    expect((await edit(mdReq("使い方", "はじめに"))).out).toBe(MD.replace("# 使い方", "# はじめに"));
    expect((await edit(mdReq("最初の段落は\n二行あります。", "一行にしました。"))).out).toBe(MD.replace("最初の段落は\n二行あります。", "一行にしました。"));
    expect((await edit(mdReq("引用です", "引用を直した"))).out).toContain("\n> 引用を直した\n");
    expect((await edit(mdReq("a", "b|c"))).out).toContain("\n| b\\|c | 1 |\n");
  });

  test("太字やリンクは Markdown の書き方に戻す。記号として読まれる文字は打ち消す", async () => {
    const { out, cp } = await edit(mdReq("太字 と リンク", '<strong>太字</strong> と <a href="http://a.test">リンク先</a>'));
    expect(out).toContain("\n- **太字** と [リンク先](http://a.test)\n");
    expect(cp?.changed).toEqual(["notes.md"]);
    expect((await edit(mdReq("使い方", "a*b*c"))).out).toContain("# a\\*b\\*c\n");
  });

  test("同じ文字が並ぶときは、何番目かで行を決める。数が合わないときやコードの中は直さない", async () => {
    expect((await edit(mdReq("同じ", "二つ目", 1, 2))).out).toContain("- 同じ\n- 二つ目\n");
    await expect(edit(mdReq("同じ", "x", 0, 3))).rejects.toThrow("見つからない");
    await expect(edit(mdReq("ない文字", "x"))).rejects.toThrow("見つからない");
    await expect(edit({ ...mdReq("同じ", "x"), nth: -1 })).rejects.toThrow("nth");
  });

  test("改行が CRLF のファイルは CRLF のまま保つ", async () => {
    const { out } = await edit(mdReq("使い方", "はじめに"), MD.replaceAll("\n", "\r\n"));
    expect(out).toBe(MD.replace("# 使い方", "# はじめに").replaceAll("\n", "\r\n"));
  });
});
