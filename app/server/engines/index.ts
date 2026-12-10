import { claude } from "./claude.ts";
import { codex } from "./codex.ts";
import type { Engine, EngineId, EngineStatus, ModelOption } from "./types.ts";

export const ENGINES: Record<EngineId, Engine> = { claude, codex };
export const ENGINE_IDS = Object.keys(ENGINES) as EngineId[];

// 状態とモデル一覧は CLI を起動して調べるので、しばらく使い回す
const TTL_MS = 5 * 60_000;
type Info = { status: EngineStatus; models: ModelOption[] };
const cache = new Map<EngineId, { at: number; info: Promise<Info> }>();

async function inspect(e: Engine): Promise<Info> {
  const status = await e.status();
  const models = status.installed ? await e.models().catch(() => []) : [];
  return { status, models };
}

export function engineInfo(id: EngineId, refresh = false): Promise<Info> {
  const hit = cache.get(id);
  if (!refresh && hit && Date.now() - hit.at < TTL_MS) return hit.info;
  const info = inspect(ENGINES[id]);
  cache.set(id, { at: Date.now(), info });
  info.catch(() => cache.delete(id));
  return info;
}

export type { Engine, EngineEvent, EngineId, ModelOption } from "./types.ts";
