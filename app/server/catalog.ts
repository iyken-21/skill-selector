import { join } from "node:path";
import type { Settings } from "./settings.ts";
import { ROOT } from "./paths.ts";

// 同梱のカタログ（スキル一覧・レシピ・テーマ）と、設定での差し替えを合わせる
const FILE = join(ROOT, "catalog/catalog.yaml");

export interface CatalogSkill {
  name: string;
  role: string;
  use_when?: string;
  themes?: Record<string, string>;
}
export interface Recipe {
  id: string;
  label: string;
  group?: string; // 画面の一覧で見出しにするカテゴリ
  match?: string[];
  steps: string[];
  note?: string; // このレシピで使うときの指示（スキルのモードなど）
}
export interface Reviewer {
  id: string;
  label: string;
  focus: string; // この観点で何を見るか
  persona?: string; // どんな人物として読むか（口調もこれに合わせる）
  default?: boolean; // 添削の画面で最初から選んでおく
  skills?: string[]; // この観点のサブエージェントに読み込ませるスキル
  sheet?: boolean; // 資料を解説シートに作り直して確かめる（同梱の添削者だけ。書き込みのツールを渡す）
}
interface CatalogFile {
  skills: CatalogSkill[];
  recipes: Recipe[];
  reviewers?: Reviewer[];
}

let raw: CatalogFile | null = null;
async function load(): Promise<CatalogFile> {
  raw ??= Bun.YAML.parse(await Bun.file(FILE).text()) as CatalogFile;
  return raw;
}

export async function baseReviewers(): Promise<Reviewer[]> {
  return (await load()).reviewers ?? [];
}

export async function recipeIds(): Promise<string[]> {
  return (await load()).recipes.map((r) => r.id);
}

// ツール（MCP など）はスキルとして渡せないので除く
const isSkill = (s: CatalogSkill) => s.role !== "tool";

export interface ResolvedCatalog {
  skills: (CatalogSkill & { enabled: boolean })[];
  extra: string[];
  always: string[]; // どの依頼でも渡すスキル
  disabled: string[];
  pool: string[]; // レシピがないときにエージェントへ渡すスキル
  tools: string[]; // レシピの手順に入るが、スキルではないもの（MCP ツールの手順など）
  recipes: (Recipe & { custom: boolean; defaultSteps: string[] })[];
  themes: { id: string; label: string }[];
  reviewers: (Reviewer & { builtin: boolean; edited: boolean })[];
}

export async function resolveCatalog(s: Settings): Promise<ResolvedCatalog> {
  const cat = await load();
  const skills = cat.skills.filter(isSkill).map((sk) => ({ ...sk, enabled: !s.skills.disabled.includes(sk.name) }));
  const always = s.skills.always.filter((n) => !s.skills.disabled.includes(n));
  const pool = [...new Set([...always, ...skills.filter((sk) => sk.enabled).map((sk) => sk.name), ...s.skills.extra])];
  const recipes = cat.recipes.map((r) => {
    const custom = s.recipes[r.id];
    return { ...r, steps: custom ?? r.steps, custom: Boolean(custom), defaultSteps: r.steps };
  });
  const themes = Object.entries(cat.skills.find((sk) => sk.themes)?.themes ?? {}).map(([id, label]) => ({ id, label }));
  const tools = cat.skills.filter((sk) => !isSkill(sk)).map((sk) => sk.name);
  return { skills, extra: s.skills.extra, always, disabled: s.skills.disabled, pool, tools, recipes, themes, reviewers: mergeReviewers(cat.reviewers ?? [], s.reviewers) };
}

// 同梱の添削者に、設定で書き換えたものを重ね、自分で足したものを後ろに並べる
function mergeReviewers(base: Reviewer[], mine: Reviewer[]): ResolvedCatalog["reviewers"] {
  const byId = new Map(mine.map((r) => [r.id, r]));
  const merged = base.map((r) => {
    const m = byId.get(r.id);
    return m ? { ...r, ...m, builtin: true, edited: true } : { ...r, builtin: true, edited: false };
  });
  const added = mine.filter((r) => !base.some((b) => b.id === r.id)).map((r) => ({ ...r, builtin: false, edited: false }));
  return [...merged, ...added];
}

// システムプロンプトに入れる短いレシピ一覧
export function recipeSummary(c: ResolvedCatalog): string {
  return c.recipes.map((r) => `- ${r.id}（${r.label}）: ${r.steps.join(" → ")}${r.note ? `。${r.note}` : ""}`).join("\n");
}
