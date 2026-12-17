import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpoint, restore, snapshot } from "./versions.ts";
import { designStore, extractDesign } from "./designs.ts";
import { adoptTaste, compareText, discardTaste, tasteOriginal, tasteOutput, tasteStatus } from "./taste.ts";
import { buildPrompt, skillsFor } from "./prompt.ts";
import { parseChat } from "./chat.ts";
import { resolveCatalog } from "./catalog.ts";
import { parseSettings } from "./settings.ts";

function tempDir(fn: (dir: string) => void | Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "look-"));
    try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
}
const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8");

describe("元に戻す", () => {
  test("依頼の前後を比べ、変わった・できたファイルを戻し、戻したこともさらに戻せる", tempDir((dir) => {
    writeFileSync(join(dir, "deck.html"), "v1");
    writeFileSync(join(dir, "keep.md"), "same");
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, ".git", "HEAD"), "x");
    const before = snapshot(dir);
    expect(before.has(".git/HEAD")).toBe(false);
    writeFileSync(join(dir, "deck.html"), "v2");
    writeFileSync(join(dir, "new.html"), "added");
    const cp = checkpoint(dir, before, "直して")!;
    expect(cp.changed).toEqual(["deck.html"]);
    expect(cp.created).toEqual(["new.html"]);

    const redo = restore(dir, cp.id)!;
    expect(read(dir, "deck.html")).toBe("v1");
    expect(existsSync(join(dir, "new.html"))).toBe(false);
    expect(read(dir, "keep.md")).toBe("same");

    restore(dir, redo.id);
    expect(read(dir, "deck.html")).toBe("v2");
    expect(read(dir, "new.html")).toBe("added");
  }));
  test("何も変わらなければ記録しない。知らない記録や壊れた ID は断る", tempDir((dir) => {
    writeFileSync(join(dir, "a.html"), "x");
    expect(checkpoint(dir, snapshot(dir), "見るだけ")).toBeNull();
    expect(() => restore(dir, "none")).toThrow();
    expect(() => restore(dir, "../x")).toThrow();
  }));
});

describe("デザインの保存", () => {
  const html = `<html><head><link rel="stylesheet" href="https://fonts.example/css?family=Inter">
    <style>:root{--main:#1E3A8A}h1{color:#1e3a8a;font-family:"Noto Sans JP",sans-serif}p{color:#333;background:#fff}a{color:#1e3a8a}</style></head><body><h1>t</h1></body></html>`;
  test("CSS と外部の stylesheet、よく使う色と書体を拾う", () => {
    const d = extractDesign(html);
    expect(d.css).toContain("--main:#1E3A8A");
    expect(d.links).toEqual(["https://fonts.example/css?family=Inter"]);
    expect(d.colors[0]).toBe("#1e3a8a");
    expect(d.colors).toContain("#333333");
    expect(d.fonts).toEqual(["Noto Sans JP"]);
    expect(() => extractDesign("<p>no style</p>")).toThrow();
  });
  test("保存したものを次に使うデザインにし、同じ名前は上書き、消すと外れる", tempDir((dir) => {
    const store = designStore(join(dir, "designs.json"));
    const a = store.save("紺の提案書", "deck.html", html);
    expect(store.list().current).toBe(a.id);
    expect("css" in store.list().items[0]!).toBe(false);
    expect(store.get(a.id)?.css).toContain("h1");
    const again = store.save("紺の提案書", "deck2.html", html);
    expect(again.id).toBe(a.id);
    expect(store.list().items).toHaveLength(1);
    expect(() => store.save("", "x.html", html)).toThrow();
    expect(() => store.setCurrent("unknown")).toThrow();
    store.setCurrent("");
    expect(store.list().current).toBe("");
    store.setCurrent(a.id);
    store.remove(a.id);
    expect(store.list()).toEqual({ current: "", items: [] });
  }));
});

describe("テイストを試す", () => {
  test("案のファイル名と、案から元を求める", () => {
    expect(tasteOutput("deck.html")).toBe("deck.taste.html");
    expect(tasteOriginal("deck.taste.html", (f) => f === "deck.html")).toBe("deck.html");
    expect(tasteOriginal("deck.html", () => true)).toBeNull();
  });
  test("見た目だけの違いは同じとみなし、文章の違いは場所を返す", () => {
    expect(compareText("<style>a{}</style><h1>売上 120%</h1>\n<p>次へ</p>", "<div class=x><h1 style='color:red'>売上  120%</h1><p>次へ</p></div>").same).toBe(true);
    const diff = compareText("<p>売上は 120% 増えた</p>", "<p>売上は 150% 増えた</p>");
    expect(diff.same).toBe(false);
    expect(diff.before).toContain("120");
    expect(diff.after).toContain("150");
  });
  test("案を採ると元が置き換わり、元に戻せる。捨てると案だけ消える", tempDir((dir) => {
    writeFileSync(join(dir, "deck.html"), "<p>本文</p>");
    writeFileSync(join(dir, "deck.taste.html"), "<style>p{color:red}</style><p>本文</p>");
    expect(tasteStatus(dir, "deck.taste.html")).toMatchObject({ original: "deck.html", variant: "deck.taste.html", same: true });
    expect(tasteStatus(dir, "other.html")).toEqual({ none: true });

    const cp = adoptTaste(dir, "deck.html")!;
    expect(read(dir, "deck.html")).toContain("color:red");
    expect(existsSync(join(dir, "deck.taste.html"))).toBe(false);
    restore(dir, cp.id);
    expect(read(dir, "deck.html")).toBe("<p>本文</p>");
    expect(existsSync(join(dir, "deck.taste.html"))).toBe(true);

    discardTaste(dir, "deck.taste.html");
    expect(existsSync(join(dir, "deck.taste.html"))).toBe(false);
    expect(read(dir, "deck.html")).toBe("<p>本文</p>");
    expect(() => adoptTaste(dir, "deck.html")).toThrow();
    expect(() => adoptTaste(dir, "../deck.html")).toThrow();
  }));
  test("依頼文: 元は書き換えず、文章を変えない案を作らせる。テーマなら theme-factory を渡す", async () => {
    const c = await resolveCatalog(parseSettings({ engine: "claude" }, []));
    const { input } = parseChat({ message: "", taste: { file: "deck.html", theme: c.themes[0]!.id } }, c);
    const p = buildPrompt(input, c);
    expect(p).toContain("`deck.taste.html` に保存");
    expect(p).toContain("一字も変えない");
    expect(p).toContain(`${c.themes[0]!.id} テーマ`);
    expect(skillsFor(input, c)).toContain("example-skills:theme-factory");
    expect(() => parseChat({ message: "", taste: { file: "memo.md" } }, c)).toThrow();
    expect(() => parseChat({ message: "", taste: { file: "deck.html", theme: "nope" } }, c)).toThrow();
  });
  test("デザインを指定すると CSS を手本として依頼文に入れる。添削には入れない", async () => {
    const c = await resolveCatalog(parseSettings({ engine: "claude" }, []));
    const design = { name: "紺", css: "h1{color:#123456}", links: [] };
    expect(parseChat({ message: "作って", design: "abc123" }, c).design).toBe("abc123");
    expect(buildPrompt({ message: "作って", design }, c)).toContain("保存したデザイン「紺」");
    expect(buildPrompt({ message: "作って", design }, c)).toContain("h1{color:#123456}");
    const review = { file: "a.html", reviewers: [c.reviewers[0]!.id] };
    expect(buildPrompt({ message: "", review, design }, c)).not.toContain("保存したデザイン");
  });
});
