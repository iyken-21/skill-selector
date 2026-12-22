import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { homedir } from "node:os";
import { inside } from "./workspace.ts";
import { DATA_DIR, ROOT } from "./paths.ts";

// 手元のスキル一覧と、GitHub から入れるアプリ専用スキル
// アプリ専用スキルは data/skills-plugin をローカルプラグインとして渡すので、~/.claude には書かない
const HOME = homedir();
const DATA = DATA_DIR;
export const APP_PLUGIN = "studio";
export const APP_PLUGIN_DIR = join(DATA, "skills-plugin");
const APP_SKILLS = join(APP_PLUGIN_DIR, "skills");
const SOURCES = join(APP_PLUGIN_DIR, "sources.json");
const BUNDLED = join(ROOT, "skills"); // アプリに同梱するスキル
const SEEDED = join(APP_PLUGIN_DIR, "bundled-hashes.json"); // 同梱スキルのうち一度入れたものと、そのときの中身の指紋
const LOCAL_DIRS: { dir: string; source: LocalSkill["source"] }[] = [
  { dir: join(HOME, ".claude/skills"), source: "claude" },
  { dir: join(HOME, ".codex/skills"), source: "codex" },
];

export interface LocalSkill {
  name: string; // エージェントに渡す名前（アプリ専用は studio:名前）
  description: string;
  source: "claude" | "codex" | "app";
  url?: string; // GitHub から入れたときの元
}

const SKILL_NAME = /^[A-Za-z0-9][\w.-]{0,63}$/;

function frontmatter(file: string): { name?: string; description?: string } {
  try {
    const text = readFileSync(file, "utf8").slice(0, 8000);
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!m) return {};
    const fm = Bun.YAML.parse(m[1]!) as Record<string, unknown>;
    return {
      name: typeof fm.name === "string" ? fm.name : undefined,
      description: typeof fm.description === "string" ? fm.description.trim() : undefined,
    };
  } catch {
    return {};
  }
}

function skillDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith("."))
      .map((e) => e.name)
      .filter((name) => existsSync(join(dir, name, "SKILL.md")));
  } catch {
    return []; // そのフォルダがない環境もある
  }
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

type Sources = Record<string, { url: string; installedAt: string }>;
const readSources = () => readJson<Sources>(SOURCES, {});

let cache: LocalSkill[] | null = null;
export function localSkills(): LocalSkill[] {
  if (cache) return cache;
  const byName = new Map<string, LocalSkill>();
  for (const { dir, source } of LOCAL_DIRS) {
    for (const name of skillDirs(dir)) {
      if (byName.has(name)) continue;
      byName.set(name, { name, description: frontmatter(join(dir, name, "SKILL.md")).description ?? "", source });
    }
  }
  const sources = readSources();
  for (const name of skillDirs(APP_SKILLS)) {
    const full = `${APP_PLUGIN}:${name}`;
    byName.set(full, { name: full, description: frontmatter(join(APP_SKILLS, name, "SKILL.md")).description ?? "", source: "app", url: sources[name]?.url });
  }
  cache = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  return cache;
}

// Codex 用: スキル名から SKILL.md の場所を探す
export function skillFile(name: string): string | undefined {
  if (name.startsWith(`${APP_PLUGIN}:`)) {
    const p = join(APP_SKILLS, name.slice(APP_PLUGIN.length + 1), "SKILL.md");
    return existsSync(p) ? p : undefined;
  }
  return LOCAL_DIRS.map(({ dir }) => join(dir, name, "SKILL.md")).find((p) => existsSync(p));
}

// スキルのフォルダ（手元にないスキルなら undefined）
export function skillDir(name: string): string | undefined {
  const file = skillFile(name);
  return file && dirname(file);
}

export function hasAppSkills(): boolean {
  return skillDirs(APP_SKILLS).length > 0;
}

export interface GithubRef {
  repo: string; // owner/name
  ref?: string;
  path: string; // リポジトリ内のフォルダ（空ならルート）
}

// 受け付ける形: github.com/OWNER/REPO, …/tree/REF/PATH, …/blob/REF/PATH/SKILL.md
export function parseGithubUrl(input: string): GithubRef {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("URL の形式が正しくありません");
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com") throw new Error("https://github.com/ の URL を指定してください");
  const parts = url.pathname.split("/").filter(Boolean);
  const [owner, rawRepo, kind, ref, ...rest] = parts;
  const seg = /^[\w.-]+$/;
  const repo = rawRepo?.replace(/\.git$/, "");
  if (!owner || !repo || !seg.test(owner) || !seg.test(repo)) throw new Error("リポジトリの URL を指定してください（例: https://github.com/OWNER/REPO）");
  if (kind === undefined) return { repo: `${owner}/${repo}`, path: "" };
  if ((kind !== "tree" && kind !== "blob") || !ref || !seg.test(ref)) throw new Error("…/tree/ブランチ名/フォルダ の形の URL を指定してください");
  if (rest.some((s) => s === ".." || s === "." || !/^[\w .@+-]+$/.test(s))) throw new Error("フォルダの指定が正しくありません");
  const path = kind === "blob" && rest.at(-1) === "SKILL.md" ? rest.slice(0, -1) : rest;
  return { repo: `${owner}/${repo}`, ref, path: path.join("/") };
}

function findSkills(root: string, rel = "", depth = 0): string[] {
  const dir = join(root, rel);
  if (existsSync(join(dir, "SKILL.md"))) return [rel];
  if (depth >= 3) return [];
  let entries: string[] = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);
  } catch {
    return [];
  }
  return entries.flatMap((e) => findSkills(root, rel ? `${rel}/${e}` : e, depth + 1));
}

async function clone(remote: string, ref: string | undefined, dest: string): Promise<void> {
  const args = ["git", "clone", "--depth", "1", ...(ref ? ["--branch", ref] : []), "--", remote, dest];
  const proc = Bun.spawn(args, { stdin: "ignore", stdout: "ignore", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const timer = setTimeout(() => proc.kill(), 60_000);
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  clearTimeout(timer);
  if (code !== 0) {
    console.error("skills: git clone に失敗:", err.trim());
    throw new Error("リポジトリを取得できませんでした。URL・ブランチ名と、公開リポジトリかどうかを確かめてください");
  }
}

// GitHub からスキルのフォルダを一時的に取ってきて use に渡す。終わったら消す
// remote はテストでローカルのリポジトリを使うための差し替え口
export async function fetchSkill<T>(input: string, remote: string | undefined, use: (f: { name: string; src: string }) => T): Promise<T> {
  const gh = parseGithubUrl(input);
  if (!Bun.which("git")) throw new Error("git が見つかりません");
  mkdirSync(DATA, { recursive: true });
  const tmp = mkdtempSync(join(DATA, ".clone-"));
  try {
    await clone(remote ?? `https://github.com/${gh.repo}.git`, gh.ref, tmp);
    const src = join(tmp, gh.path);
    if (!inside(tmp, src) || !existsSync(src)) throw new Error("指定したフォルダがリポジトリにありません");
    if (!existsSync(join(src, "SKILL.md"))) {
      const found = findSkills(src).slice(0, 8);
      if (!found.length) throw new Error("SKILL.md が見つかりません。スキルのフォルダを指す URL を指定してください");
      const base = `https://github.com/${gh.repo}/tree/${gh.ref ?? "main"}/`;
      throw new Error(`この場所にはスキルが複数あります。1 つを選んで URL を指定してください:\n${found.map((f) => base + [gh.path, f].filter(Boolean).join("/")).join("\n")}`);
    }
    const fm = frontmatter(join(src, "SKILL.md"));
    const name = fm.name && SKILL_NAME.test(fm.name) ? fm.name : basename(src === tmp ? gh.repo : src);
    if (!SKILL_NAME.test(name)) throw new Error(`スキル名が正しくありません: ${name}`);
    return use({ name, src });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// GitHub のスキルを data/skills-plugin/skills/<名前> に入れる。同じ名前があれば上書きする
// 手元にだけあるファイル（natural-slides が保存する brand.md など）は残す
export async function installFromGithub(input: string, remote?: string): Promise<LocalSkill> {
  return fetchSkill(input, remote, ({ name, src }) => {
    const full = placeSkill(src, name, { url: input.trim(), mode: "merge" });
    if (updates) updates = { ...updates, result: updates.result.then((r) => ({ ...r, [full]: "latest" as const })) };
    return localSkills().find((s) => s.name === full)!;
  });
}

// SKILL.md の先頭にある name: を書き換える（別の名前で入れるとき）
function renameInSkillFile(file: string, name: string): void {
  const text = readFileSync(file, "utf8");
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return writeFileSync(file, `---\nname: ${name}\n---\n${text}`);
  const body = /^name:.*$/m.test(m[1]!) ? m[1]!.replace(/^name:.*$/m, `name: ${name}`) : `name: ${name}\n${m[1]}`;
  writeFileSync(file, `---\n${body}\n---${text.slice(m[0].length)}`);
}

export interface Placement {
  url?: string; // GitHub の元。別の名前で入れるときは更新の確認から外すので使わない
  as?: string; // 別の名前で入れる
  mode: "new" | "merge" | "replace"; // new: 同じ名前があれば入れない / merge: 上書きし手元だけのファイルは残す / replace: 消してから入れる
}

// 受け取ったスキルのフォルダを data/skills-plugin/skills に入れ、エージェントに渡す名前（studio:名前）を返す
export function placeSkill(src: string, name: string, p: Placement): string {
  const target = p.as ?? name;
  if (!SKILL_NAME.test(target)) throw new Error(`スキル名が正しくありません: ${target}`);
  const dest = join(APP_SKILLS, target);
  if (existsSync(dest) && p.mode === "new") throw new Error(`同じ名前のスキルがすでにあります: ${target}`);
  if (p.mode === "replace") rmSync(dest, { recursive: true, force: true });
  mkdirSync(APP_SKILLS, { recursive: true });
  // .git とシンボリックリンクは持ち込まない。Bun の cpSync は filter を付けると既存のファイルを上書きしないので force を明示する
  cpSync(src, dest, { recursive: true, force: true, filter: (f) => basename(f) !== ".git" && !lstatSync(f).isSymbolicLink() });
  if (p.as) renameInSkillFile(join(dest, "SKILL.md"), target);
  writePluginManifest();
  const { [target]: _, ...rest } = readSources();
  const url = p.as ? undefined : p.url;
  writeFileSync(SOURCES, JSON.stringify(url ? { ...rest, [target]: { url, installedAt: new Date().toISOString() } } : rest, null, 2) + "\n");
  cache = null;
  return `${APP_PLUGIN}:${target}`;
}

// 同じ名前のスキルがどこにあるか。アプリに入れたものを先に見る
export function sameNameSkill(name: string): { dir: string; where: "app" | "local" } | undefined {
  const app = join(APP_SKILLS, name);
  if (existsSync(join(app, "SKILL.md"))) return { dir: app, where: "app" };
  const local = LOCAL_DIRS.map(({ dir }) => join(dir, name)).find((d) => existsSync(join(d, "SKILL.md")));
  return local ? { dir: local, where: "local" } : undefined;
}

// 別の名前の候補（name-2, name-3 …）。どこにもない名前を選ぶ
export function freeName(name: string): string {
  for (let n = 2; ; n++) {
    const candidate = `${name.slice(0, 60)}-${n}`;
    if (!sameNameSkill(candidate)) return candidate;
  }
}

// 入れたときと同じく .git とシンボリックリンクを除いた、ファイルごとの中身の一覧
function snapshot(dir: string): Map<string, bigint | number> {
  const out = new Map<string, bigint | number>();
  for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
    if (rel.split(sep).includes(".git")) continue;
    const p = join(dir, rel);
    if (lstatSync(p).isFile()) out.set(rel, Bun.hash(readFileSync(p)));
  }
  return out;
}

// GitHub にあるファイルが、手元にすべて同じ中身であるか。手元にだけあるファイル（同梱時に足した LICENSE など）は見ない
// remote のファイルがすべて local に同じ中身であるか
export function sameFiles(remote: string, local: string): boolean {
  const mine = snapshot(local);
  return [...snapshot(remote)].every(([k, v]) => mine.get(k) === v);
}

// 更新の有無: GitHub の今の中身と、入れてある中身を比べる（手で直した場合も「更新あり」になる）
export type UpdateState = "update" | "latest" | "error";
const UPDATE_TTL_MS = 60 * 60_000;
let updates: { at: number; result: Promise<Record<string, UpdateState>> } | null = null;

export async function skillUpdate(name: string, url: string, remote?: string): Promise<UpdateState> {
  try {
    return await fetchSkill(url, remote, ({ src }) => (sameFiles(src, join(APP_SKILLS, name)) ? "latest" : "update"));
  } catch (e) {
    console.error(`skills: ${name} の更新を確かめられませんでした:`, e);
    return "error";
  }
}

async function scanUpdates(): Promise<Record<string, UpdateState>> {
  const entries = Object.entries(readSources()).filter(([name]) => existsSync(join(APP_SKILLS, name)));
  return Object.fromEntries(await Promise.all(entries.map(async ([name, s]) => [`${APP_PLUGIN}:${name}`, await skillUpdate(name, s.url)])));
}

// GitHub から入れたスキルの更新を確かめる。毎回取りに行くと遅いので、1 時間は前の結果を使う
export function checkUpdates(refresh = false): Promise<Record<string, UpdateState>> {
  if (refresh || !updates || Date.now() - updates.at > UPDATE_TTL_MS) updates = { at: Date.now(), result: scanUpdates() };
  return updates.result;
}

// フォルダの中身をまとめた指紋。同梱スキルがアプリの更新で変わったかを見るのに使う
function dirHash(dir: string): string {
  const entries = [...snapshot(dir)].sort(([a], [b]) => a.localeCompare(b));
  return String(Bun.hash(entries.map(([k, v]) => `${k}:${v}`).join("\n")));
}

// 同梱スキルを data/skills-plugin/skills に入れる。初めて見たものは、まだ入っていなければ入れる。
// 前に入れたものは、アプリの更新で中身が変わっていれば入れ直す（手元にだけあるファイルは残す）。ユーザーが外したものは戻さない
export function seedBundledSkills(from = BUNDLED): string[] {
  const seeded = readJson<Record<string, string>>(SEEDED, {});
  const changed = skillDirs(from).map((name) => ({ name, hash: dirHash(join(from, name)) })).filter((b) => seeded[b.name] !== b.hash);
  if (!changed.length) return [];
  const installed = (name: string) => existsSync(join(APP_SKILLS, name));
  const copied = changed.filter((b) => (Object.hasOwn(seeded, b.name) ? installed(b.name) : !installed(b.name))).map((b) => b.name);
  const origins = readJson<Record<string, { url: string }>>(join(from, "sources.json"), {});
  const now = new Date().toISOString();
  mkdirSync(APP_SKILLS, { recursive: true });
  for (const name of copied) cpSync(join(from, name), join(APP_SKILLS, name), { recursive: true, force: true });
  const entries = Object.fromEntries(copied.filter((n) => origins[n]).map((n) => [n, { url: origins[n]!.url, installedAt: now }]));
  writePluginManifest();
  writeFileSync(SOURCES, JSON.stringify({ ...readSources(), ...entries }, null, 2) + "\n");
  writeFileSync(SEEDED, JSON.stringify({ ...seeded, ...Object.fromEntries(changed.map((b) => [b.name, b.hash])) }, null, 2) + "\n");
  cache = null;
  return copied;
}

export function removeAppSkill(fullName: string): void {
  const name = fullName.startsWith(`${APP_PLUGIN}:`) ? fullName.slice(APP_PLUGIN.length + 1) : "";
  if (!SKILL_NAME.test(name) || !existsSync(join(APP_SKILLS, name))) throw new Error("アプリで入れたスキルではありません");
  rmSync(join(APP_SKILLS, name), { recursive: true, force: true });
  const { [name]: _, ...rest } = readSources();
  writeFileSync(SOURCES, JSON.stringify(rest, null, 2) + "\n");
  cache = null;
}

function writePluginManifest(): void {
  const dir = join(APP_PLUGIN_DIR, ".claude-plugin");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({ name: APP_PLUGIN, description: "Studio で GitHub から入れたスキル" }, null, 2) + "\n");
}
