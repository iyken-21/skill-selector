import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { APP_PLUGIN_DIR, installFromGithub, localSkills, placeSkill, removeAppSkill } from "./skills.ts";
import { SKILLS_FORMAT, importSkills, parseChoices, parseShared, toShared } from "./skillshare.ts";

const template = (skills: unknown[]) => ({ format: SKILLS_FORMAT, version: 1, skills });
const b64 = (s: string) => Buffer.from(s).toString("base64");
const appFile = (rel: string) => join(APP_PLUGIN_DIR, "skills", rel);

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "share-src-"));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

async function repoWith(name: string): Promise<string> {
  const repo = folder({ "SKILL.md": `---\nname: ${name}\ndescription: ${name} のテスト\n---\n本文\n` });
  for (const args of [["init", "-q", "-b", "main"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "init"]]) {
    const p = Bun.spawn(["git", ...args], { cwd: repo, stdout: "ignore", stderr: "ignore" });
    if ((await p.exited) !== 0) throw new Error(`git ${args.join(" ")}`);
  }
  return repo;
}

describe("スキルの共有", () => {
  test("手元で作ったスキルは中身ごと書き出し、読み込むと同じものが入る", async () => {
    placeSkill(folder({ "SKILL.md": "---\nname: mine\n---\n本文\n", "ref/a.md": "参考", ".DS_Store": "x" }), "mine", { mode: "new" });
    const shared = toShared(["studio:mine"]);
    expect(shared).toEqual([{ name: "mine", files: { "SKILL.md": expect.any(String), "ref/a.md": expect.any(String) } }]);
    removeAppSkill("studio:mine");

    const t = parseShared(JSON.parse(JSON.stringify(template(shared))));
    expect(await importSkills(t)).toEqual({ installed: ["studio:mine"], skipped: [], conflicts: [], failed: [] });
    expect(readFileSync(appFile("mine/ref/a.md"), "utf8")).toBe("参考");
    expect(await importSkills(t)).toEqual({ installed: [], skipped: [{ name: "mine", where: "app" }], conflicts: [], failed: [] });
    removeAppSkill("studio:mine");
  });

  test("GitHub から入れたスキルは URL だけを書き出し、入れ済みなら飛ばす", async () => {
    const repo = await repoWith("gh-one");
    const url = "https://github.com/acme/gh-one";
    await installFromGithub(url, repo);
    const shared = toShared(["studio:gh-one"]);
    expect(shared).toEqual([{ name: "gh-one", url }]);
    expect((await importSkills(shared)).skipped).toEqual([{ name: "gh-one", where: "app" }]);
    removeAppSkill("studio:gh-one");
    expect((await importSkills(shared, {}, () => repo)).installed).toEqual(["studio:gh-one"]);
    removeAppSkill("studio:gh-one");
  });

  test("同じ名前で中身が違えば入れずに知らせ、選ばれたら置き換えるか別の名前で入れる", async () => {
    placeSkill(folder({ "SKILL.md": "---\nname: dup\n---\n手元の版\n", "old.md": "古い" }), "dup", { mode: "new" });
    const list = parseShared(template([{ name: "dup", files: { "SKILL.md": b64("---\nname: dup\ndescription: 届いた版\n---\n届いた版\n") } }]));

    expect(await importSkills(list)).toEqual({ installed: [], skipped: [], conflicts: [{ name: "dup", suggested: "dup-2" }], failed: [] });
    expect(readFileSync(appFile("dup/SKILL.md"), "utf8")).toContain("手元の版");

    expect((await importSkills(list, { dup: { action: "rename", as: "dup-2" } })).installed).toEqual(["studio:dup-2"]);
    expect(readFileSync(appFile("dup-2/SKILL.md"), "utf8")).toMatch(/^---\nname: dup-2\ndescription: 届いた版\n---/);
    expect(readFileSync(appFile("dup/SKILL.md"), "utf8")).toContain("手元の版");
    expect((await importSkills(list, { dup: { action: "rename", as: "dup-2" } })).failed[0]?.reason).toMatch(/同じ名前/);

    expect((await importSkills(list, { dup: { action: "replace" } })).installed).toEqual(["studio:dup"]);
    expect(readFileSync(appFile("dup/SKILL.md"), "utf8")).toContain("届いた版");
    expect(existsSync(appFile("dup/old.md"))).toBe(false);
    removeAppSkill("studio:dup");
    removeAppSkill("studio:dup-2");
  });

  test("GitHub のスキルを別の名前で入れたら、更新の確認から外す", async () => {
    const repo = await repoWith("gh-two");
    await installFromGithub("https://github.com/acme/gh-two", repo);
    writeFileSync(appFile("gh-two/SKILL.md"), "---\nname: gh-two\n---\n手元で直した\n");
    const list = parseShared(template([{ name: "gh-two", url: "https://github.com/other/gh-two" }]));
    expect((await importSkills(list, {}, () => repo)).conflicts).toEqual([{ name: "gh-two", suggested: "gh-two-2" }]);
    expect((await importSkills(list, { "gh-two": { action: "rename", as: "gh-two-2" } }, () => repo)).installed).toEqual(["studio:gh-two-2"]);
    expect(localSkills().find((s) => s.name === "studio:gh-two-2")?.url).toBeUndefined();
    removeAppSkill("studio:gh-two");
    removeAppSkill("studio:gh-two-2");
  });

  test("入れられなかったものは理由を残して次へ進む", async () => {
    const missing = join(tmpdir(), "no-such-repo");
    mkdirSync(missing, { recursive: true });
    const list = parseShared(template([
      { name: "broken", url: "https://github.com/acme/broken" },
      { name: "ok", files: { "SKILL.md": b64("---\nname: ok\n---\n") } },
    ]));
    const r = await importSkills(list, {}, () => missing);
    expect(r.installed).toEqual(["studio:ok"]);
    expect(r.failed.map((f) => f.name)).toEqual(["broken"]);
    removeAppSkill("studio:ok");
  });

  test("形の正しくないファイルや選び方は受け付けない", () => {
    const x = b64("x");
    expect(() => parseShared({ format: "studio-reviewers", skills: [] })).toThrow(/共有ファイルではありません/);
    expect(() => parseShared(template([{ name: "x", files: { "SKILL.md": x, "../../evil": x } }]))).toThrow(/場所/);
    expect(() => parseShared(template([{ name: "x", files: { "a.md": x } }]))).toThrow(/SKILL.md/);
    expect(() => parseShared(template([{ name: "../x", files: { "SKILL.md": x } }]))).toThrow(/スキル名/);
    expect(() => parseShared(template([{ name: "x", url: "https://example.com/a/b" }]))).toThrow();
    expect(() => parseChoices({ x: { action: "rename", as: "../evil" } })).toThrow(/別の名前/);
  });
});
