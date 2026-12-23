import { describe, expect, test } from "bun:test";
import { checkRequest } from "./guard.ts";
import { codexArgs, parseCodexLine } from "./engines/codex.ts";
import { decidePermission } from "./engines/claude.ts";
import { DEFAULT_SETTINGS, parseSettings } from "./settings.ts";
import { buildPrompt, explainOutput, skillsFor, qaOutput, remakeOutput, reviewAgents, reviewNotesOutput, reviewOutput, systemAppend } from "./prompt.ts";
import { parseChat } from "./chat.ts";
import { resolveCatalog } from "./catalog.ts";
import { importReviewers, parseTemplate, toTemplate } from "./reviewers.ts";
import { historyStore, parseHistory } from "./history.ts";
import { openerArgs } from "./external.ts";
import { grepLogs, pathsInCommand } from "./recent.ts";
import { saveImage } from "./attach.ts";
import { open, workDirOf } from "./workspace.ts";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 4310;
const req = (method: string, headers: Record<string, string>) =>
  new Request(`http://127.0.0.1:${PORT}/chat`, { method, headers: { host: `127.0.0.1:${PORT}`, ...headers } });

describe("guard", () => {
  test("自分の画面からの JSON は通す", () => {
    expect(checkRequest(req("POST", { origin: `http://127.0.0.1:${PORT}`, "content-type": "application/json" }), PORT)).toBeNull();
  });
  test("ほかのサイトからの POST は断る", () => {
    expect(checkRequest(req("POST", { origin: "https://evil.example", "content-type": "application/json" }), PORT)).toBe("origin");
  });
  test("Origin のない POST は断る", () => {
    expect(checkRequest(req("POST", { "content-type": "application/json" }), PORT)).toBe("origin");
  });
  test("text/plain の本文は断る", () => {
    expect(checkRequest(req("POST", { origin: `http://127.0.0.1:${PORT}`, "content-type": "text/plain" }), PORT)).toBe("content-type");
  });
  test("知らない Host は断る", () => {
    expect(checkRequest(new Request("http://evil.example/", { headers: { host: "evil.example" } }), PORT)).toBe("host");
  });
  test("ほかのサイトからの WebSocket は断る", () => {
    expect(checkRequest(req("GET", { upgrade: "websocket", origin: "https://evil.example" }), PORT)).toBe("origin");
  });
});

describe("codex", () => {
  const cwd = "/w";
  test("会話の開始・本文・ファイル変更・完了を読み取る", () => {
    expect(parseCodexLine('{"type":"thread.started","thread_id":"t1"}', cwd)).toEqual([{ type: "init", sessionId: "t1" }]);
    expect(parseCodexLine('{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}', cwd)).toEqual([{ type: "text", text: "OK\n" }]);
    expect(parseCodexLine('{"type":"item.completed","item":{"type":"file_change","changes":[{"path":"/w/a.html"}]}}', cwd)).toEqual([
      { type: "tool", name: "Edit", detail: "a.html" },
    ]);
    expect(parseCodexLine('{"type":"turn.completed","usage":{}}', cwd)).toEqual([{ type: "done", isError: false }]);
  });
  test("スキル数超過の警告は出さない", () => {
    expect(parseCodexLine('{"type":"item.completed","item":{"type":"error","message":"Exceeded skills context budget. x"}}', cwd)).toEqual([]);
  });
  test("壊れた行は無視する", () => {
    expect(parseCodexLine("not json", cwd)).toEqual([]);
  });
  test("続きの会話は resume で、依頼文は標準入力から読ませる", () => {
    const args = codexArgs({ model: "m", effort: "high", sessionId: "s1" });
    expect(args.slice(0, 3)).toEqual(["codex", "exec", "resume"]);
    expect(args.slice(-3)).toEqual(["--", "s1", "-"]);
    expect(args).toContain('model_reasoning_effort="high"');
  });
});

describe("確認を求められた操作", () => {
  const cwd = "/w/.claude/features";
  const allowed = (tool: string, input: Record<string, unknown>) => decidePermission(tool, input, cwd).behavior === "allow";
  test("作業フォルダの中への書き込みは、.claude の中でも通す", () => {
    expect(allowed("Write", { file_path: "/w/.claude/features/deck.review.md" })).toBe(true);
    expect(allowed("Edit", { file_path: "sub/deck.html" })).toBe(true);
    expect(allowed("NotebookEdit", { notebook_path: "/w/.claude/features/a.ipynb" })).toBe(true);
  });
  test("作業フォルダの外・.git・Claude Code の設定ファイルと、ほかの道具は断る", () => {
    expect(allowed("Write", { file_path: "/w/.claude/settings.json" })).toBe(false);
    expect(allowed("Write", { file_path: "../other.md" })).toBe(false);
    expect(allowed("Write", { file_path: "/w/.claude/features/.git/config" })).toBe(false);
    expect(allowed("Write", { file_path: "/w/.claude/features/.claude/settings.local.json" })).toBe(false);
    expect(allowed("Write", { file_path: "/w/.claude/features/.mcp.json" })).toBe(false);
    expect(allowed("Write", { file_path: cwd })).toBe(false);
    expect(allowed("Write", {})).toBe(false);
    expect(allowed("Bash", { command: "ls" })).toBe(false);
    expect(decidePermission("mcp__x__y", {}, cwd)).toMatchObject({ behavior: "deny", message: expect.stringContaining("mcp__x__y") });
  });
});

describe("settings", () => {
  test("既定値はそのまま通る", () => {
    expect(parseSettings(DEFAULT_SETTINGS, [])).toEqual(DEFAULT_SETTINGS);
  });
  test("知らないエンジンは断る", () => {
    expect(() => parseSettings({ ...DEFAULT_SETTINGS, engine: "x" }, [])).toThrow();
  });
  test("おかしなモデル名は断る", () => {
    expect(() => parseSettings({ ...DEFAULT_SETTINGS, engines: { claude: { model: 'a" b', effort: "" } } }, [])).toThrow();
  });
  test("本体の場所は絶対パスだけ受け付ける", () => {
    const withPath = (path: string) => ({ ...DEFAULT_SETTINGS, engines: { ...DEFAULT_SETTINGS.engines, claude: { model: "", effort: "", path } } });
    expect(parseSettings(withPath("/opt/claude"), []).engines.claude.path).toBe("/opt/claude");
    expect(() => parseSettings(withPath("claude"), [])).toThrow();
    expect(() => parseSettings(withPath("/opt/claude\nx"), [])).toThrow();
  });
  test("知らないレシピの差し替えは断る", () => {
    expect(() => parseSettings({ ...DEFAULT_SETTINGS, recipes: { nope: ["a"] } }, ["exec-deck"])).toThrow();
  });
});

test("作り変えの出力ファイル名", () => {
  expect(remakeOutput({ base: "memo.md", recipe: "exec-deck", theme: "ocean-depths" })).toBe("memo.exec-deck.ocean-depths.html");
  expect(remakeOutput({ base: "a.html", recipe: "article" })).toBe("a.article.html");
});

describe("いつも使うスキル", () => {
  test("既定で yomiyasu が入る", () => {
    expect(parseSettings({ engine: "claude" }, []).skills.always).toEqual(["yomiyasu"]);
  });
  test("空にもできる（外した既定は戻さない）", () => {
    expect(parseSettings({ engine: "claude", skills: { always: [], knownAlways: ["yomiyasu"] } }, []).skills.always).toEqual([]);
  });
  test("アプリの更新で増えた既定は、まだ加えていなければ足す", () => {
    const s = parseSettings({ engine: "claude", skills: { always: ["dataviz"], knownAlways: [] } }, []);
    expect(s.skills.always).toEqual(["dataviz", "yomiyasu"]);
    expect(s.skills.knownAlways).toEqual(["yomiyasu"]);
  });
});

describe("レシピ付きの依頼", () => {
  const catalog = (skills = {}) => resolveCatalog(parseSettings({ engine: "claude", skills }, []));

  test("表示中のファイルがあれば、そのファイルをレシピの手順で直すよう頼む", async () => {
    const p = buildPrompt({ message: "整えて", file: "page.html", recipe: "explainer-page" }, await catalog());
    expect(p).toContain("`page.html` をこのレシピの手順で直す");
  });
  test("使うスキルは外したものを除き、いつも使うスキルを最後に足す", async () => {
    const c = await catalog({ disabled: ["dataviz"], always: ["yomiyasu"] });
    const p = buildPrompt({ message: "", recipe: "exec-deck" }, c);
    expect(p).toContain("使うスキル（順に）: consulting-pptx-skill, yomiyasu");
  });
  test("ツールの手順は依頼文には残すが、スキルとしては渡さない", async () => {
    const c = await catalog({ always: ["yomiyasu"] });
    const input = { message: "", recipe: "explainer-page" };
    expect(buildPrompt(input, c)).toContain("claude-artifacts:guide(topic=design)");
    expect(skillsFor(input, c)).toEqual(["frontend-design", "yomiyasu", "studio:line-fit"]);
  });
  test("レシピの note は依頼文とレシピ一覧に入る", async () => {
    const c = await catalog();
    expect(buildPrompt({ message: "", recipe: "storyline" }, c)).toContain("deck_flow");
    expect(systemAppend(c)).toMatch(/storyline（[^\n]*deck_flow/);
  });
  test("文書の骨格のレシピは本文を書かず outline.html にまとめる", async () => {
    const c = await catalog();
    const input = { message: "", recipe: "doc-outline" };
    expect(skillsFor(input, c)).toContain("example-skills:doc-coauthoring");
    expect(buildPrompt(input, c)).toContain("-outline.html");
  });
});

describe("添削", () => {
  const catalog = () => resolveCatalog(parseSettings({ engine: "claude", skills: {} }, []));

  test("観点はカタログから選び、知らない観点は受け付けない", async () => {
    const c = await catalog();
    const ids = c.reviewers.map((r) => r.id);
    const ok = parseChat({ review: { file: "deck.html", reviewers: ids.slice(0, 2), context: "役員会" } }, c);
    expect(ok.input.review).toEqual({ file: "deck.html", reviewers: ids.slice(0, 2), context: "役員会" });
    expect(() => parseChat({ review: { file: "deck.html", reviewers: ["nope"] } }, c)).toThrow();
    expect(() => parseChat({ review: { file: "deck.html", reviewers: [] } }, c)).toThrow();
  });
  test("観点ごとにサブエージェントを作り、まとめの保存先を依頼文に入れる", async () => {
    const c = await catalog();
    const [a, b] = c.reviewers;
    const input = { message: "", review: { file: "deck.html", reviewers: [a!.id, b!.id] } };
    const agents = reviewAgents(input, c);
    expect(Object.keys(agents)).toEqual([`reviewer-${a!.id}`, `reviewer-${b!.id}`]);
    expect(agents[`reviewer-${a!.id}`]!.prompt).toContain(a!.label);
    expect(agents[`reviewer-${a!.id}`]!.prompt).toContain("「意見: 」で始める");
    const p = buildPrompt(input, c);
    expect(reviewOutput("deck.html")).toBe("deck.review.md");
    expect(p).toContain("`deck.review.md`");
    expect(reviewNotesOutput("deck.html")).toBe("deck.review.json");
    expect(p).toContain("`deck.review.json`");
    expect(agents[`reviewer-${a!.id}`]!.prompt).toContain("「引用: 」");
    expect(p).toContain(`reviewer-${b!.id}`);
    expect(skillsFor(input, c)).toEqual(c.always);
    expect(p).not.toContain("想定問答集");
    expect(agents[`reviewer-${a!.id}`]!.prompt).not.toContain("想定質問");
  });
  test("想定問答集を頼むと、添削者に質問を出させ、問答集の保存先を依頼文に入れる", async () => {
    const c = await catalog();
    expect(c.reviewers.some((r) => r.id === "expert")).toBe(true);
    const parsed = parseChat({ review: { file: "deck.html", reviewers: ["expert"], qa: true } }, c);
    expect(parsed.input.review?.qa).toBe(true);
    expect(parseChat({ review: { file: "deck.html", reviewers: ["expert"], qa: "yes" } }, c).input.review?.qa).toBeUndefined();
    expect(qaOutput("deck.html")).toBe("deck.qa.md");
    expect(reviewAgents(parsed.input, c)["reviewer-expert"]!.prompt).toContain("## 想定質問");
    const p = buildPrompt(parsed.input, c);
    expect(p).toContain("`deck.qa.md`");
    expect(p).toContain("要準備");
  });
  test("解説役は解説シートだけを書けるようにし、保存先を依頼文に入れる", async () => {
    const c = await catalog();
    const input = { message: "", review: { file: "deck.html", reviewers: ["explain", "logic"] } };
    const agents = reviewAgents(input, c);
    expect(explainOutput("deck.html")).toBe("deck.explain.html");
    expect(agents["reviewer-explain"]).toMatchObject({ skills: ["studio:plain-sheet"] });
    expect(agents["reviewer-explain"]!.tools).toContain("Write");
    expect(agents["reviewer-explain"]!.prompt).toContain("書いてよいのは解説シート `deck.explain.html` だけ");
    expect(agents["reviewer-logic"]!.tools).not.toContain("Write");
    expect(buildPrompt(input, c)).toContain("`deck.explain.html`");
    expect(buildPrompt({ message: "", review: { file: "deck.html", reviewers: ["logic"] } }, c)).not.toContain("解説シート");
  });
  test("設定で添削者を書き換え・追加でき、人物像をサブエージェントに渡す", async () => {
    const mine = [
      { id: "audience", label: "新人", focus: "分からない言葉を探す", persona: "入社 1 年目", default: false },
      { id: "my-cfo", label: "CFO", focus: "費用対効果を見る", persona: "数字に厳しい財務責任者", default: true },
    ];
    const c = await resolveCatalog(parseSettings({ engine: "claude", reviewers: mine }, []));
    const audience = c.reviewers.find((r) => r.id === "audience")!;
    expect(audience).toMatchObject({ label: "新人", persona: "入社 1 年目", default: false, builtin: true, edited: true });
    expect(c.reviewers.at(-1)).toMatchObject({ id: "my-cfo", builtin: false, default: true });
    expect(c.reviewers.find((r) => r.id === "logic")).toMatchObject({ builtin: true, edited: false });
    const agents = reviewAgents({ message: "", review: { file: "deck.html", reviewers: ["my-cfo"] } }, c);
    expect(agents["reviewer-my-cfo"]!.prompt).toContain("数字に厳しい財務責任者");
    expect(parseChat({ review: { file: "deck.html", reviewers: ["my-cfo"] } }, c).input.review?.reviewers).toEqual(["my-cfo"]);
  });
  test("添削者の設定は id・名前・長さを検査する", () => {
    const one = (r: object) => parseSettings({ engine: "claude", reviewers: [r] }, []);
    expect(() => one({ id: "Bad Id", label: "a", focus: "b" })).toThrow();
    expect(() => one({ id: "x", label: "", focus: "b" })).toThrow();
    expect(() => one({ id: "x", label: "a", focus: "b".repeat(601) })).toThrow();
    const dup = { id: "x", label: "a", focus: "b" };
    expect(() => parseSettings({ engine: "claude", reviewers: [dup, dup] }, [])).toThrow();
    expect(one({ id: "x", label: " a ", focus: "b" }).reviewers).toEqual([{ id: "x", label: "a", focus: "b", default: false }]);
  });
});

describe("添削者のテンプレート", () => {
  const base = [{ id: "listener", label: "聞き手", focus: "前提知識", default: true }];
  const mine = [{ id: "my-cfo", label: "CFO", focus: "費用対効果", default: false, skills: ["xlsx"] }];

  test("書き出したものを読み込むと、同じ中身は飛ばす", () => {
    const t = parseTemplate(JSON.parse(JSON.stringify(toTemplate([...base, ...mine]))));
    expect(t[1]).not.toHaveProperty("skills");
    const r = importReviewers(base, mine, t);
    expect([r.added, r.updated, r.skipped]).toEqual([0, 0, 2]);
    expect(r.reviewers).toEqual(mine);
  });

  test("知らない添削者は足し、同じ id は書き換える。自分のスキルは残す", () => {
    const r = importReviewers(base, mine, [
      { id: "listener", label: "聞き手", focus: "専門用語", default: true },
      { id: "my-cfo", label: "CFO", focus: "回収時期", default: false },
      { id: "", label: "法務", focus: "契約の条項", default: false },
    ]);
    expect([r.added, r.updated, r.skipped]).toEqual([1, 2, 0]);
    expect(r.reviewers.find((v) => v.id === "listener")?.focus).toBe("専門用語");
    expect(r.reviewers.find((v) => v.id === "my-cfo")).toMatchObject({ focus: "回収時期", skills: ["xlsx"] });
    expect(r.reviewers.find((v) => v.label === "法務")?.id).toMatch(/^my-/);
  });

  test("形式の違うファイルは受け付けない", () => {
    expect(() => parseTemplate({ reviewers: [] })).toThrow("テンプレートではありません");
    expect(() => parseTemplate({ format: "studio-reviewers", reviewers: [{ label: "x" }] })).toThrow("見るところ");
  });
});

describe("history", () => {
  const body = { id: "h-1", sessionId: "s-1", engine: "claude", title: "  提案書を作る  ", workDir: "/Users/x/work/a", file: "deck.html", log: "<div>log</div>", crew: "" };
  test("会話の記録を読み取り、見出しを整える", () => {
    const e = parseHistory(body);
    expect(e.title).toBe("提案書を作る");
    expect(e.at).toBeGreaterThan(0);
    expect(parseHistory({ ...body, title: "" }).title).toBe("（無題の会話）");
  });
  test("ID や作業フォルダがおかしい記録は断る", () => {
    expect(() => parseHistory({ ...body, id: "../x" })).toThrow();
    expect(() => parseHistory({ ...body, sessionId: undefined })).toThrow();
    expect(() => parseHistory({ ...body, workDir: "work/a" })).toThrow();
  });
  test("保存した会話を新しい順に一覧し、中身ごと読み戻せる", async () => {
    const dir = mkdtempSync(join(tmpdir(), "history-"));
    try {
      const store = historyStore(dir);
      store.save(parseHistory(body));
      await Bun.sleep(5);
      store.save(parseHistory({ ...body, id: "h-2", title: "別の会話" }));
      const list = store.list();
      expect(list.map((h) => h.id)).toEqual(["h-2", "h-1"]);
      expect("log" in list[0]!).toBe(false);
      expect(store.get("h-1")?.log).toBe("<div>log</div>");
      expect(store.get("../h-1")).toBeNull();
      expect(store.get("none")).toBeNull();
      store.save(parseHistory({ ...body, title: "" }));
      expect(store.get("h-1")?.title).toBe("提案書を作る");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("external", () => {
  test("http / https のページだけ、OS ごとのやり方でブラウザに渡す", () => {
    const url = "http://127.0.0.1:4310/preview/a.html?t=1&x=2";
    expect(openerArgs(url, "darwin")).toEqual(["open", url]);
    expect(openerArgs(url, "win32")).toEqual(["rundll32", "url.dll,FileProtocolHandler", url]);
    expect(openerArgs(url, "linux")).toEqual(["xdg-open", url]);
    expect(openerArgs("file:///etc/passwd", "darwin")).toBeNull();
    expect(openerArgs("javascript:alert(1)", "darwin")).toBeNull();
    expect(openerArgs("not a url", "darwin")).toBeNull();
    expect(openerArgs(undefined, "darwin")).toBeNull();
  });
});

describe("recent", () => {
  test("Bash のコマンドから、引用符付き・エスケープ付きのパスを拾う", () => {
    const cmd = 'cd "/Users/me/!data/A/" && mv "旧.html" new.html && open "/Users/me/!data/A/new.html"; cat /Users/me/a\\ b/c.md > /tmp/x.txt';
    expect(pathsInCommand(cmd)).toEqual(["/Users/me/!data/A/new.html", "/Users/me/a b/c.md", "/tmp/x.txt"]);
    expect(pathsInCommand("ls ~/docs/plan.md src/rel.md")).toEqual([join(homedir(), "docs/plan.md")]);
  });

  test("ripgrep がなくても、記録から同じ所を拾う", async () => {
    const dir = mkdtempSync(join(tmpdir(), "studio-recent-"));
    const log = join(dir, "s.jsonl");
    writeFileSync(log, [
      JSON.stringify({ message: { content: [{ type: "tool_use", name: "Write", input: { file_path: "C:\\Users\\me\\a.md", content: "x" } }] } }),
      JSON.stringify({ message: { content: [{ type: "tool_use", name: "Bash", input: { command: 'open "/Users/me/b c.html"' } }] } }),
      JSON.stringify({ message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/Users/me/d.md" } }] } }),
    ].join("\n"));
    const own = await grepLogs([log], null);
    expect(own).toHaveLength(2);
    expect(own[0]).toContain("a.md");
    expect(own[1]).toContain("b c.html");
    if (Bun.which("rg")) expect(await grepLogs([log])).toEqual(own);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("添えた画像", () => {
  const catalog = () => resolveCatalog(parseSettings({ engine: "claude" }, []));
  const png = Buffer.from("fake-png").toString("base64");

  test("images/ に保存し、同じ名前なら番号を付ける。危ない名前は整える", async () => {
    const root = mkdtempSync(join(tmpdir(), "studio-attach-"));
    try {
      expect(await saveImage(root, { name: "ロゴ.png", data: png })).toEqual({ path: "images/ロゴ.png" });
      expect(await saveImage(root, { name: "ロゴ.png", data: png })).toEqual({ path: "images/ロゴ-2.png" });
      expect(await saveImage(root, { name: "../../a b?.JPG", data: png })).toEqual({ path: "images/a-b-.jpg" });
      expect(readFileSync(join(root, "images", "ロゴ.png"), "utf8")).toBe("fake-png");
      expect(existsSync(join(root, "a b?.JPG"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("画像でないもの・空・大きすぎるものは受け取らない", async () => {
    const root = mkdtempSync(join(tmpdir(), "studio-attach-"));
    try {
      await expect(saveImage(root, { name: "a.svg", data: png })).rejects.toThrow("PNG");
      await expect(saveImage(root, { name: "a.png", data: "" })).rejects.toThrow();
      await expect(saveImage(root, { name: "a.png", data: Buffer.alloc(20_000_001).toString("base64") })).rejects.toThrow("大きすぎ");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("依頼に添えられるのは images/ の画像だけ", async () => {
    const c = await catalog();
    expect(parseChat({ message: "入れて", images: ["images/a.png", "images/a.png"] }, c).input.images).toEqual(["images/a.png"]);
    expect(parseChat({ message: "入れて", images: [] }, c).input.images).toBeUndefined();
    for (const bad of [["../a.png"], ["images/../a.png"], ["a.png"], ["images/a.html"], "images/a.png"]) {
      expect(() => parseChat({ message: "入れて", images: bad }, c)).toThrow();
    }
  });
  test("依頼文で画像の場所を伝え、Codex には -i で見せる", async () => {
    const p = buildPrompt({ message: "このロゴを表紙に入れて", images: ["images/logo.png"] }, await catalog());
    expect(p).toContain("`images/logo.png`");
    expect(p).toEndWith("このロゴを表紙に入れて");
    const args = codexArgs({ model: "", effort: "", images: ["/w/images/logo.png"] });
    expect(args.slice(args.indexOf("-i"), args.indexOf("-i") + 2)).toEqual(["-i", "/w/images/logo.png"]);
    expect(args.slice(-2)).toEqual(["--", "-"]);
  });
});

describe("タブ", () => {
  test("タブの作業フォルダは、ホームの中にいまあるフォルダだけ使う", () => {
    const dir = mkdtempSync(join(homedir(), ".studio-tab-"));
    try {
      expect(workDirOf(dir)).toBe(dir);
      expect(workDirOf(join(dir, "nope"))).toBeUndefined();
      expect(workDirOf("/etc")).toBeUndefined();
      writeFileSync(join(dir, "a.txt"), "");
      expect(workDirOf(join(dir, "a.txt"))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ファイルを開く", () => {
  test("ホームの外（一時フォルダなど）のファイルは、新しい作業フォルダに写して開く", async () => {
    const src = mkdtempSync(join(tmpdir(), "studio-open-"));
    const path = join(src, "explain.html");
    writeFileSync(path, "<h1>hi</h1>");
    let workDir = "";
    try {
      const res = open(path);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { workDir: string; file: string; copied?: boolean };
      workDir = body.workDir;
      expect(body.file).toBe("explain.html");
      expect(body.copied).toBe(true);
      expect(readFileSync(join(workDir, "explain.html"), "utf8")).toBe("<h1>hi</h1>");
    } finally {
      rmSync(src, { recursive: true, force: true });
      if (workDir) rmSync(workDir, { recursive: true, force: true });
    }
  });
  test("ないファイルと、扱えない種類のファイルは、それぞれ理由を返す", async () => {
    const missing = open(join(tmpdir(), "studio-nope", "a.html"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("見つかりません");
    expect(await open("/etc/hosts").text()).toContain("HTML / Markdown / テキスト");
  });
});
