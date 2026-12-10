import { describe, expect, test } from "bun:test";
import { checkRequest } from "./guard.ts";
import { codexArgs, parseCodexLine } from "./engines/codex.ts";
import { DEFAULT_SETTINGS, parseSettings } from "./settings.ts";
import { buildPrompt, skillsFor, remakeOutput } from "./prompt.ts";
import { resolveCatalog } from "./catalog.ts";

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
  test("続きの会話は resume で、依頼文は -- の後ろに置く", () => {
    const args = codexArgs({ model: "m", effort: "high", sessionId: "s1" }, "-p");
    expect(args.slice(0, 3)).toEqual(["codex", "exec", "resume"]);
    expect(args.slice(-3)).toEqual(["--", "s1", "-p"]);
    expect(args).toContain('model_reasoning_effort="high"');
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
  test("空にもできる", () => {
    expect(parseSettings({ engine: "claude", skills: { always: [] } }, []).skills.always).toEqual([]);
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
    expect(skillsFor(input, c)).toEqual(["frontend-design", "yomiyasu"]);
  });
});
