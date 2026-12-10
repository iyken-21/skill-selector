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
}
interface CatalogFile {
  skills: CatalogSkill[];
  recipes: Recipe[];
}

let raw: CatalogFile | null = null;
async function load(): Promise<CatalogFile> {
  raw ??= Bun.YAML.parse(await Bun.file(FILE).text()) as CatalogFile;
  return raw;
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
  return { skills, extra: s.skills.extra, always, disabled: s.skills.disabled, pool, tools, recipes, themes };
}

// システムプロンプトに入れる短いレシピ一覧
export function recipeSummary(c: ResolvedCatalog): string {
  return c.recipes.map((r) => `- ${r.id}（${r.label}）: ${r.steps.join(" → ")}`).join("\n");
}
