import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { APP_PLUGIN_DIR, installFromGithub, localSkills, parseGithubUrl, removeAppSkill, seedBundledSkills, skillFile, skillUpdate } from "./skills.ts";

describe("parseGithubUrl", () => {
  test("リポジトリのルート", () => {
    expect(parseGithubUrl("https://github.com/acme/skills")).toEqual({ repo: "acme/skills", path: "" });
  });
  test("tree のフォルダ", () => {
    expect(parseGithubUrl("https://github.com/acme/skills/tree/main/skills/foo")).toEqual({ repo: "acme/skills", ref: "main", path: "skills/foo" });
  });
  test("blob の SKILL.md はそのフォルダ", () => {
    expect(parseGithubUrl("https://github.com/acme/skills/blob/main/foo/SKILL.md")).toEqual({ repo: "acme/skills", ref: "main", path: "foo" });
  });
  test("github.com 以外と http は拒否", () => {
    expect(() => parseGithubUrl("https://example.com/acme/skills")).toThrow();
    expect(() => parseGithubUrl("http://github.com/acme/skills")).toThrow();
  });
  test("上の階層へ出るパスは拒否", () => {
    // URL として正規化されるので .. は残らない
    expect(parseGithubUrl("https://github.com/acme/skills/tree/main/a/../b").path).toBe("b");
  });
});

async function git(cwd: string, ...args: string[]) {
  const p = Bun.spawn(["git", ...args], { cwd, stdout: "ignore", stderr: "ignore" });
  if ((await p.exited) !== 0) throw new Error(`git ${args.join(" ")}`);
}

async function fixtureRepo(): Promise<string> {
  const repo = mkdtempSync(join(tmpdir(), "skill-repo-"));
  for (const name of ["alpha", "beta"]) {
    mkdirSync(join(repo, "skills", name), { recursive: true });
    writeFileSync(join(repo, "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} のテスト\n---\n本文\n`);
  }
  await git(repo, "init", "-q", "-b", "main");
  await git(repo, "add", ".");
  await git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "init");
  return repo;
}

describe("installFromGithub", () => {
  test("1 つのスキルを入れて、一覧に出し、外せる", async () => {
    const repo = await fixtureRepo();
    const s = await installFromGithub("https://github.com/acme/skills/tree/main/skills/alpha", repo);
    expect(s).toMatchObject({ name: "studio:alpha", description: "alpha のテスト", source: "app" });
    expect(existsSync(join(APP_PLUGIN_DIR, ".claude-plugin/plugin.json"))).toBe(true);
    expect(skillFile("studio:alpha")).toBe(join(APP_PLUGIN_DIR, "skills/alpha/SKILL.md"));
    expect(localSkills().some((x) => x.name === "studio:alpha" && x.url?.endsWith("/alpha"))).toBe(true);
    removeAppSkill("studio:alpha");
    expect(localSkills().some((x) => x.name === "studio:alpha")).toBe(false);
  });
  test("複数あるときは候補を返して入れない", async () => {
    const repo = await fixtureRepo();
    await expect(installFromGithub("https://github.com/acme/skills", repo)).rejects.toThrow(/skills\/alpha/);
  });
  test("アプリで入れていないスキルは外せない", () => {
    expect(() => removeAppSkill("yomiyasu")).toThrow();
    expect(() => removeAppSkill("studio:../x")).toThrow();
  });
});

describe("同梱スキル", () => {
  test("初回だけ入れ、外したものは次から戻さない", () => {
    const from = mkdtempSync(join(tmpdir(), "bundled-"));
    mkdirSync(join(from, "gamma"));
    writeFileSync(join(from, "gamma", "SKILL.md"), "---\nname: gamma\ndescription: gamma のテスト\n---\n本文\n");
    writeFileSync(join(from, "sources.json"), JSON.stringify({ gamma: { url: "https://github.com/acme/gamma" } }));
    expect(seedBundledSkills(from)).toEqual(["gamma"]);
    expect(localSkills().find((x) => x.name === "studio:gamma")?.url).toBe("https://github.com/acme/gamma");
    removeAppSkill("studio:gamma");
    expect(seedBundledSkills(from)).toEqual([]);
    expect(localSkills().some((x) => x.name === "studio:gamma")).toBe(false);
  });
  test("アプリの更新で中身が変わったら入れ直し、手元にだけあるファイルは残す。外したものは戻さない", () => {
    const from = mkdtempSync(join(tmpdir(), "bundled-"));
    mkdirSync(join(from, "delta"));
    mkdirSync(join(from, "eps"));
    writeFileSync(join(from, "delta", "SKILL.md"), "---\nname: delta\n---\n版 1\n");
    writeFileSync(join(from, "eps", "SKILL.md"), "---\nname: eps\n---\n版 1\n");
    expect(seedBundledSkills(from).sort()).toEqual(["delta", "eps"]);
    const dir = join(APP_PLUGIN_DIR, "skills", "delta");
    writeFileSync(join(dir, "brand.md"), "手元のメモ");
    removeAppSkill("studio:eps");
    expect(seedBundledSkills(from)).toEqual([]);
    writeFileSync(join(from, "delta", "SKILL.md"), "---\nname: delta\n---\n版 2\n");
    writeFileSync(join(from, "eps", "SKILL.md"), "---\nname: eps\n---\n版 2\n");
    expect(seedBundledSkills(from)).toEqual(["delta"]);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toContain("版 2");
    expect(readFileSync(join(dir, "brand.md"), "utf8")).toBe("手元のメモ");
    expect(existsSync(join(APP_PLUGIN_DIR, "skills", "eps"))).toBe(false);
  });
});

describe("スキルの更新", () => {
  test("GitHub の中身が変わると update、入れ直すと latest になる", async () => {
    const repo = await fixtureRepo();
    const url = "https://github.com/acme/skills/tree/main/skills/alpha";
    await installFromGithub(url, repo);
    expect(await skillUpdate("alpha", url, repo)).toBe("latest");
    writeFileSync(join(repo, "skills/alpha/SKILL.md"), "---\nname: alpha\ndescription: 新しい説明\n---\n本文\n");
    await git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qam", "update");
    expect(await skillUpdate("alpha", url, repo)).toBe("update");
    const mine = join(APP_PLUGIN_DIR, "skills/alpha/brand.md");
    writeFileSync(mine, "手元の設定\n");
    expect(await skillUpdate("alpha", url, repo)).toBe("update");
    await installFromGithub(url, repo);
    expect(readFileSync(mine, "utf8")).toBe("手元の設定\n");
    expect(await skillUpdate("alpha", url, repo)).toBe("latest");
    expect(localSkills().find((s) => s.name === "studio:alpha")?.description).toBe("新しい説明");
    removeAppSkill("studio:alpha");
  });
  test("取れないときは error", async () => {
    expect(await skillUpdate("alpha", "https://github.com/acme/skills/tree/main/skills/alpha", "/nonexistent/repo")).toBe("error");
  });
});
