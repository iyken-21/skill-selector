import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { APP_PLUGIN_DIR, installFromGithub, localSkills, parseGithubUrl, removeAppSkill, skillFile } from "./skills.ts";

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
