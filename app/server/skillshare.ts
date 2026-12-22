import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATA_DIR } from "./paths.ts";
import { APP_PLUGIN, fetchSkill, freeName, localSkills, parseGithubUrl, placeSkill, sameFiles, sameNameSkill, skillDir } from "./skills.ts";
import { inside, writeToDownloads } from "./workspace.ts";

// 追加したスキルをほかの人と分け合うためのファイルの形。
// GitHub から入れたものは URL だけを、手元で作ったものは中身（相対パス → base64）を入れる
export const SKILLS_FORMAT = "studio-skills";
const MAX_SKILLS = 50;
const MAX_FILES = 300;
const MAX_BYTES = 5_000_000; // 1 つのスキルの中身の上限
const NAME = /^[A-Za-z0-9][\w.-]{0,63}$/;
const SEGMENT = /^[^\\/:*?"<>|\0]+$/;

export type SharedSkill = { name: string; url: string } | { name: string; files: Record<string, string> };
// 同じ名前のスキルがあって中身が違うときに、利用者が選んだこと
export type ImportChoice = { action: "replace" } | { action: "rename"; as: string };
export interface SkillImport {
  installed: string[]; // 入れたスキルの名前（studio:名前）
  skipped: { name: string; where: "app" | "local" }[]; // 同じものがすでにある（アプリ / 普段の Claude Code・Codex）
  conflicts: { name: string; suggested: string }[]; // アプリに同じ名前で中身の違うものがある。入れずに選んでもらう
  failed: { name: string; reason: string }[];
}

const bare = (name: string) => (name.startsWith(`${APP_PLUGIN}:`) ? name.slice(APP_PLUGIN.length + 1) : name);

// フォルダの中のファイルを / 区切りの相対パスで並べる。隠しファイルとシンボリックリンクは入れない
function walk(root: string, rel = ""): string[] {
  return readdirSync(join(root, rel), { withFileTypes: true })
    .filter((e) => !e.name.startsWith(".") && !e.isSymbolicLink())
    .flatMap((e) => {
      const r = rel ? `${rel}/${e.name}` : e.name;
      return e.isDirectory() ? walk(root, r) : e.isFile() ? [r] : [];
    });
}

function readFiles(name: string, dir: string): Record<string, string> {
  const rels = walk(dir);
  if (rels.length > MAX_FILES) throw new Error(`${name} はファイルが多すぎて書き出せません（${MAX_FILES} 個まで）`);
  let total = 0;
  const out: Record<string, string> = {};
  for (const rel of rels) {
    const data = readFileSync(join(dir, rel));
    total += data.length;
    if (total > MAX_BYTES) throw new Error(`${name} は大きすぎて書き出せません（5 MB まで）`);
    out[rel] = data.toString("base64");
  }
  return out;
}

export function toShared(names: string[]): SharedSkill[] {
  const all = localSkills();
  return names.map((n) => {
    const skill = all.find((s) => s.name === n);
    const dir = skillDir(n);
    if (!skill || !dir) throw new Error(`手元にないスキルです: ${n}`);
    return skill.url ? { name: bare(n), url: skill.url } : { name: bare(n), files: readFiles(n, dir) };
  });
}

// 書き出す。1 つだけならスキル名をファイル名に入れる
export function writeSkills(names: string[]): Promise<string> {
  const skills = toShared(names);
  const stem = skills.length === 1 ? `スキル-${skills[0]!.name}` : "スキル";
  return writeToDownloads(stem, ".skills.json", { format: SKILLS_FORMAT, version: 1, skills });
}

function parseFiles(name: string, v: unknown): Record<string, string> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`${name} の中身がありません`);
  const entries = Object.entries(v);
  if (!entries.length || entries.length > MAX_FILES) throw new Error(`${name} のファイルは 1〜${MAX_FILES} 個にしてください`);
  let total = 0;
  for (const [rel, data] of entries) {
    const parts = rel.split("/");
    if (parts.some((p) => p === "." || p === ".." || !SEGMENT.test(p))) throw new Error(`${name} のファイルの場所が正しくありません: ${rel}`);
    if (typeof data !== "string") throw new Error(`${name} のファイルの中身が正しくありません: ${rel}`);
    total += Math.floor((data.length * 3) / 4);
  }
  if (total > MAX_BYTES) throw new Error(`${name} は大きすぎます（5 MB まで）`);
  if (!entries.some(([rel]) => rel === "SKILL.md")) throw new Error(`${name} に SKILL.md がありません`);
  return Object.fromEntries(entries) as Record<string, string>;
}

export function parseShared(v: unknown): SharedSkill[] {
  const t = v as { format?: unknown; skills?: unknown } | undefined;
  if (t?.format !== SKILLS_FORMAT || !Array.isArray(t.skills)) throw new Error("スキルの共有ファイルではありません");
  if (!t.skills.length || t.skills.length > MAX_SKILLS) throw new Error(`スキルは 1〜${MAX_SKILLS} 個にしてください`);
  return t.skills.map((raw) => {
    const o = (raw ?? {}) as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name : "";
    if (!NAME.test(name)) throw new Error(`スキル名が正しくありません: ${name}`);
    if (typeof o.url === "string") {
      parseGithubUrl(o.url);
      return { name, url: o.url.trim() };
    }
    return { name, files: parseFiles(name, o.files) };
  });
}

export function parseChoices(v: unknown): Record<string, ImportChoice> {
  if (v === undefined) return {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("選んだ内容が正しくありません");
  return Object.fromEntries(Object.entries(v).map(([name, c]) => {
    const o = (c ?? {}) as Record<string, unknown>;
    if (o.action === "replace") return [name, { action: "replace" }];
    if (o.action === "rename" && typeof o.as === "string" && NAME.test(o.as.trim())) return [name, { action: "rename", as: o.as.trim() }];
    throw new Error(`別の名前が正しくありません（英数字と - _ . で 64 文字まで）: ${String(o.as ?? "")}`);
  }));
}

// 中身ごと渡されたスキルを、比べたり入れたりできるよう一時フォルダに置く
function withFiles<T>(files: Record<string, string>, use: (dir: string) => T): T {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = mkdtempSync(join(DATA_DIR, ".share-"));
  try {
    for (const [rel, b64] of Object.entries(files)) {
      const path = join(tmp, rel);
      if (path === tmp || !inside(tmp, path)) throw new Error(`ファイルの場所が正しくありません: ${rel}`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, Buffer.from(b64, "base64"));
    }
    return use(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

type Outcome =
  | { kind: "installed"; name: string }
  | { kind: "skipped"; where: "app" | "local" }
  | { kind: "conflict"; suggested: string };

// 受け取ったスキル（src）をどう扱うか決めて、入れるなら入れる
function settle(src: string, name: string, url: string | undefined, choice: ImportChoice | undefined): Outcome {
  if (choice?.action === "rename") return { kind: "installed", name: placeSkill(src, name, { as: choice.as, mode: "new" }) };
  if (choice?.action === "replace") return { kind: "installed", name: placeSkill(src, name, { url, mode: "replace" }) };
  const existing = sameNameSkill(name);
  if (existing && sameFiles(src, existing.dir)) return { kind: "skipped", where: existing.where };
  if (existing?.where === "app") return { kind: "conflict", suggested: freeName(name) };
  return { kind: "installed", name: placeSkill(src, name, { url, mode: "new" }) };
}

// 1 つずつ入れる。失敗したものは理由を残して次へ進む
// remote はテストでローカルのリポジトリを使うための差し替え口
export async function importSkills(list: SharedSkill[], choices: Record<string, ImportChoice> = {}, remote?: (url: string) => string): Promise<SkillImport> {
  const result: SkillImport = { installed: [], skipped: [], conflicts: [], failed: [] };
  for (const s of list) {
    const choice = choices[s.name];
    try {
      let outcome: Outcome;
      if (!("url" in s)) outcome = withFiles(s.files, (dir) => settle(dir, s.name, undefined, choice));
      else if (!choice && localSkills().some((x) => x.url === s.url)) outcome = { kind: "skipped", where: "app" };
      else outcome = await fetchSkill(s.url, remote?.(s.url), ({ src }) => settle(src, s.name, s.url, choice));
      if (outcome.kind === "installed") result.installed.push(outcome.name);
      else if (outcome.kind === "skipped") result.skipped.push({ name: s.name, where: outcome.where });
      else result.conflicts.push({ name: s.name, suggested: outcome.suggested });
    } catch (e) {
      result.failed.push({ name: s.name, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}
