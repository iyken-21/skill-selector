// 裏で動かすエージェント（Claude Code / Codex など）の共通インターフェース

export type EngineId = "claude" | "codex";

export type EngineEvent =
  | { type: "init"; sessionId: string; model?: string }
  | { type: "text"; text: string }
  | { type: "thinking" }
  | { type: "tool"; name: string; detail: string }
  | { type: "notice"; message: string }
  | { type: "done"; sessionId?: string; isError: boolean; costUsd?: number; error?: string }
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
  systemAppend: string;
  signal: AbortSignal;
}

export interface Engine {
  id: EngineId;
  label: string;
  status(): Promise<EngineStatus>;
  models(): Promise<ModelOption[]>;
  run(opts: RunOptions): AsyncIterable<EngineEvent>;
}
