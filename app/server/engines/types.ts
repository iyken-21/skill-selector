// 裏で動かすエージェント（Claude Code / Codex など）の共通インターフェース
import type { SubAgent } from "../prompt.ts";

export type EngineId = "claude" | "codex";

export type EngineEvent =
  | { type: "init"; sessionId: string; model?: string }
  | { type: "text"; text: string }
  | { type: "thinking" }
  | { type: "tool"; name: string; detail: string }
  // サブエージェント（添削の観点ごとのエージェントなど）の動き。id は呼び出しごとに振られる
  | { type: "agent"; id: string; name: string; task: string }
  | { type: "agent_text"; id: string; text: string }
  | { type: "agent_tool"; id: string; name: string; detail: string }
  | { type: "agent_done"; id: string }
  | { type: "notice"; message: string }
  | { type: "done"; sessionId?: string; isError: boolean; costUsd?: number; subscription?: boolean; error?: string }
  | { type: "error"; message: string };

export interface ModelOption {
  id: string;
  label: string;
  description: string;
  efforts: string[];
}

export interface EngineStatus {
  installed: boolean;
  version?: string;
  loggedIn: boolean;
  account?: string; // ログイン方法やプラン。メールアドレスは含めない
}

export interface RunOptions {
  prompt: string;
  cwd: string;
  model: string;
  effort: string;
  sessionId?: string;
  skills: string[];
  agents?: Record<string, SubAgent>; // 依頼の中で呼べるサブエージェント
  systemAppend: string;
  images?: string[]; // 会話に添えた画像（絶対パス）。Claude は依頼文のパスを Read で開く
  signal: AbortSignal;
}

export interface Engine {
  id: EngineId;
  label: string;
  status(): Promise<EngineStatus>;
  models(): Promise<ModelOption[]>;
  run(opts: RunOptions): AsyncIterable<EngineEvent>;
  login?(): Promise<boolean>; // ブラウザでログインする。終わるまで待つ
}
