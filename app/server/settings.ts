import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { ENGINE_IDS, type EngineId } from "./engines/index.ts";
import { setChosenBins } from "./engines/claude-bin.ts";
import { DATA_DIR } from "./paths.ts";
import type { Reviewer } from "./catalog.ts";

export interface EngineChoice {
  model: string; // 空なら各エンジンの既定
  effort: string; // 空なら既定
  path: string; // 利用者が選んだ本体の場所。空なら自動で探す
}

export interface Settings {
  engine: EngineId;
  engines: Record<EngineId, EngineChoice>;
  // 外すもの・足すもの・どの依頼でも使うもの。knownAlways は既定の「いつも使う」のうち、もう加えたもの
  // （アプリの更新で既定が増えたら、まだ加えていないものだけを足す。外したものは戻さない）
  skills: { disabled: string[]; extra: string[]; always: string[]; knownAlways: string[] };
  recipes: Record<string, string[]>; // レシピの steps を差し替えたもの（id → スキル名）
  reviewers: Reviewer[]; // 自分で足した添削者と、同梱の添削者を書き換えたもの（同じ id なら差し替え）
}

const FILE = process.env.STUDIO_SETTINGS ?? join(DATA_DIR, "settings.json");

export const DEFAULT_SETTINGS: Settings = {
  engine: "claude",
  engines: { claude: { model: "", effort: "", path: "" }, codex: { model: "", effort: "", path: "" } },
  skills: { disabled: [], extra: [], always: ["yomiyasu"], knownAlways: ["yomiyasu"] },
  recipes: {},
  reviewers: [],
};

const NAME = /^[\w.:\-\[\]()=]{1,100}$/; // モデル名・スキル名
const EFFORT = /^[a-z]{0,10}$/;
const MAX_LIST = 3000;
const REVIEWER_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_REVIEWERS = 50;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function names(v: unknown, field: string): string[] {
  if (!Array.isArray(v) || v.length > MAX_LIST || !v.every((s) => typeof s === "string" && NAME.test(s))) {
    throw new Error(`${field} の形式が正しくありません`);
  }
  return [...new Set(v as string[])];
}

function text(v: unknown, field: string, max: number, required: boolean): string {
  const s = typeof v === "string" ? v.trim() : "";
  if ((required && !s) || s.length > max) throw new Error(`${field}は${required ? "1〜" : ""}${max} 文字で書いてください`);
  return s;
}

function parseReviewers(v: unknown): Reviewer[] {
  if (!Array.isArray(v) || v.length > MAX_REVIEWERS) throw new Error("添削者の形式が正しくありません");
  const seen = new Set<string>();
  return v.map((r) => {
    if (!isObj(r) || typeof r.id !== "string" || !REVIEWER_ID.test(r.id) || seen.has(r.id)) throw new Error("添削者の id が正しくありません");
    seen.add(r.id);
    const persona = text(r.persona, "人物像", 600, false);
    return {
      id: r.id,
      label: text(r.label, "添削者の名前", 30, true),
      focus: text(r.focus, "見るところ", 600, true),
      ...(persona ? { persona } : {}),
      default: r.default === true,
      ...(r.skills !== undefined ? { skills: names(r.skills, "添削者のスキル") } : {}),
    };
  });
}

// 画面から届いた設定を検査して、正しい形の新しいオブジェクトにする
export function parseSettings(input: unknown, recipeIds: string[]): Settings {
  if (!isObj(input)) throw new Error("設定の形式が正しくありません");
  const engine = input.engine;
  if (typeof engine !== "string" || !ENGINE_IDS.includes(engine as EngineId)) throw new Error("エンジンの指定が正しくありません");
  const enginesIn = isObj(input.engines) ? input.engines : {};
  const engines = Object.fromEntries(
    ENGINE_IDS.map((id) => {
      const c = isObj(enginesIn[id]) ? enginesIn[id] : {};
      const model = typeof c.model === "string" ? c.model : "";
      const effort = typeof c.effort === "string" ? c.effort : "";
      if (model && !NAME.test(model)) throw new Error("モデル名が正しくありません");
      if (!EFFORT.test(effort)) throw new Error("推論の強さの指定が正しくありません");
      const path = typeof c.path === "string" ? c.path.trim() : "";
      if (path && (!isAbsolute(path) || path.length > 1000 || /[\0\r\n]/.test(path))) throw new Error("本体の場所が正しくありません");
      return [id, { model, effort, path }];
    }),
  ) as Record<EngineId, EngineChoice>;
  const skillsIn = isObj(input.skills) ? input.skills : {};
  const recipesIn = isObj(input.recipes) ? input.recipes : {};
  const recipes: Record<string, string[]> = {};
  for (const [id, steps] of Object.entries(recipesIn)) {
    if (!recipeIds.includes(id)) throw new Error(`知らないレシピです: ${id}`);
    recipes[id] = names(steps, `レシピ ${id}`);
  }
  const defaults = DEFAULT_SETTINGS.skills.always;
  const known = names(skillsIn.knownAlways ?? [], "加えた既定のスキル");
  const always = names(skillsIn.always ?? defaults, "いつも使うスキル");
  return {
    engine: engine as EngineId,
    engines,
    skills: {
      disabled: names(skillsIn.disabled ?? [], "外すスキル"),
      extra: names(skillsIn.extra ?? [], "足すスキル"),
      always: [...new Set([...always, ...defaults.filter((n) => !known.includes(n))])],
      knownAlways: defaults,
    },
    recipes,
    reviewers: parseReviewers(input.reviewers ?? []),
  };
}

// エンジンが使う本体の場所を、設定に合わせる
function useSettings(s: Settings): Settings {
  setChosenBins(Object.fromEntries(ENGINE_IDS.map((id) => [id, s.engines[id].path])));
  return s;
}

async function readSettings(recipeIds: string[]): Promise<Settings> {
  const f = Bun.file(FILE);
  if (!(await f.exists())) return DEFAULT_SETTINGS;
  try {
    return parseSettings(await f.json(), recipeIds);
  } catch (e) {
    console.error("settings: 読み込めなかったので既定値を使います:", e);
    return DEFAULT_SETTINGS;
  }
}

export async function loadSettings(recipeIds: string[]): Promise<Settings> {
  return useSettings(await readSettings(recipeIds));
}

export async function saveSettings(s: Settings): Promise<void> {
  mkdirSync(dirname(FILE), { recursive: true });
  await Bun.write(FILE, JSON.stringify(useSettings(s), null, 2) + "\n");
}
