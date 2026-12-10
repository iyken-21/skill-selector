import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { ENGINE_IDS, type EngineId } from "./engines/index.ts";
import { DATA_DIR } from "./paths.ts";

export interface EngineChoice {
  model: string; // 空なら各エンジンの既定
  effort: string; // 空なら既定
}

export interface Settings {
  engine: EngineId;
  engines: Record<EngineId, EngineChoice>;
  skills: { disabled: string[]; extra: string[]; always: string[] }; // 外すもの・足すもの・どの依頼でも使うもの
  recipes: Record<string, string[]>; // レシピの steps を差し替えたもの（id → スキル名）
}

const FILE = process.env.STUDIO_SETTINGS ?? join(DATA_DIR, "settings.json");

export const DEFAULT_SETTINGS: Settings = {
  engine: "claude",
  engines: { claude: { model: "", effort: "" }, codex: { model: "", effort: "" } },
  skills: { disabled: [], extra: [], always: ["yomiyasu"] },
  recipes: {},
};

const NAME = /^[\w.:\-\[\]()=]{1,100}$/; // モデル名・スキル名
const EFFORT = /^[a-z]{0,10}$/;
const MAX_LIST = 3000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function names(v: unknown, field: string): string[] {
  if (!Array.isArray(v) || v.length > MAX_LIST || !v.every((s) => typeof s === "string" && NAME.test(s))) {
    throw new Error(`${field} の形式が正しくありません`);
  }
  return [...new Set(v as string[])];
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
      return [id, { model, effort }];
    }),
  ) as Record<EngineId, EngineChoice>;
  const skillsIn = isObj(input.skills) ? input.skills : {};
  const recipesIn = isObj(input.recipes) ? input.recipes : {};
  const recipes: Record<string, string[]> = {};
  for (const [id, steps] of Object.entries(recipesIn)) {
    if (!recipeIds.includes(id)) throw new Error(`知らないレシピです: ${id}`);
    recipes[id] = names(steps, `レシピ ${id}`);
  }
  return {
    engine: engine as EngineId,
    engines,
    skills: {
      disabled: names(skillsIn.disabled ?? [], "外すスキル"),
      extra: names(skillsIn.extra ?? [], "足すスキル"),
      always: names(skillsIn.always ?? DEFAULT_SETTINGS.skills.always, "いつも使うスキル"),
    },
    recipes,
  };
}

export async function loadSettings(recipeIds: string[]): Promise<Settings> {
  const f = Bun.file(FILE);
  if (!(await f.exists())) return DEFAULT_SETTINGS;
  try {
    return parseSettings(await f.json(), recipeIds);
  } catch (e) {
    console.error("settings: 読み込めなかったので既定値を使います:", e);
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(s: Settings): Promise<void> {
  mkdirSync(dirname(FILE), { recursive: true });
  await Bun.write(FILE, JSON.stringify(s, null, 2) + "\n");
}
