import { query, type EffortLevel, type PermissionResult, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { capture, shorten } from "./exec.ts";
import { claudeBin } from "./claude-bin.ts";
import { APP_PLUGIN_DIR, hasAppSkills } from "../skills.ts";
import type { Engine, EngineEvent, EngineStatus, ModelOption, RunOptions } from "./types.ts";
import { IN_APP } from "../paths.ts";

// Claude Code（Agent SDK）。ログインは利用者の Claude Code と共有する
// アプリとして動くときは SDK 同梱の本体（約 400MB）を入れず、利用者が入れた claude を使う
const executable = () => (IN_APP ? (claudeBin() ?? undefined) : undefined);

const ALLOWED_TOOLS = ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "WebFetch", "WebSearch", "Skill"];

// ファイルを書き換える道具と、書き先の入力名
const WRITE_TOOLS: Record<string, string> = { Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };
// 作業フォルダの中でも書かせないもの（Git の中身と、Claude Code の権限や MCP を変えてしまう設定）
const isGuarded = (parts: string[]) =>
  parts.includes(".git") || basename(parts.at(-1) ?? "") === ".mcp.json" || (parts.at(-2) === ".claude" && /^settings(\.local)?\.json$/.test(parts.at(-1) ?? ""));

// Claude Code が確認を求めた操作への答え。アプリには確認の画面がないので、ここで決める。
// .claude の中は「保護されたファイル」として acceptEdits でも確認になるが、作業フォルダの中の資料なら書かせる
export function decidePermission(tool: string, input: Record<string, unknown>, cwd: string): PermissionResult {
  const key = WRITE_TOOLS[tool];
  const target = key ? input[key] : undefined;
  if (typeof target === "string" && target) {
    const rel = relative(cwd, resolve(cwd, target));
    const parts = rel.split(sep);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel) && !isGuarded(parts)) return { behavior: "allow", updatedInput: input };
    return { behavior: "deny", message: `Studio では作業フォルダの外と、Git・Claude Code の設定ファイルには書き込めません（${target}）。作業フォルダの中に保存してください。` };
  }
  return { behavior: "deny", message: `Studio には確認の画面がないため、${tool} は使えません。ほかの方法で進めてください。` };
}

type AuthStatus = { loggedIn?: boolean; authMethod?: string; subscriptionType?: string };

async function authStatus(): Promise<AuthStatus | null> {
  const auth = await capture([claudeBin() ?? "claude", "auth", "status", "--json"]);
  try { return JSON.parse(auth.out) as AuthStatus; } catch { return null; }
}

// claude.ai（Pro / Max）でログインしていれば、API キーの環境変数を外してサブスクで動かす。
// ANTHROPIC_API_KEY があると Claude Code はそちらを優先し、従量課金になるため
async function runEnv(): Promise<Record<string, string | undefined> | undefined> {
  const a = await authStatus();
  if (!a?.loggedIn || a.authMethod !== "claude.ai") return undefined;
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, ...env } = process.env;
  return env;
}

async function status(): Promise<EngineStatus> {
  const [ver, a] = await Promise.all([capture([claudeBin() ?? "claude", "--version"]), authStatus()]);
  if (!ver.ok) return { installed: false, loggedIn: Boolean(process.env.ANTHROPIC_API_KEY) };
  const version = ver.out.split(" ")[0];
  if (!a) return { installed: true, version, loggedIn: false };
  const account = [a.authMethod, a.subscriptionType].filter(Boolean).join(" / ");
  return { installed: true, version, loggedIn: Boolean(a.loggedIn), account };
}

// モデル一覧は SDK から取る。プロンプトを送らずにプロセスだけ起こして聞く
async function models(): Promise<ModelOption[]> {
  const abort = new AbortController();
  async function* idle(): AsyncGenerator<never> {
    await new Promise((resolve) => abort.signal.addEventListener("abort", resolve));
  }
  try {
    const q = query({ prompt: idle(), options: { abortController: abort, settingSources: [], pathToClaudeCodeExecutable: executable() } });
    const list = await q.supportedModels();
    return list.map((m) => ({
      id: m.value,
      label: m.displayName,
      description: m.description,
      efforts: m.supportedEffortLevels ?? [],
    }));
  } finally {
    abort.abort();
  }
}

function toolDetail(input: Record<string, unknown>, cwd: string): string {
  const v = input.file_path ?? input.skill ?? input.command ?? input.pattern ?? input.url ?? input.description ?? "";
  return shorten(String(v).replace(cwd + sep, ""));
}

// サブエージェントの呼び出し・発言・道具・完了を、画面に出せるイベントにする
function* agentEvents(m: SDKMessage, agents: Set<string>, cwd: string): Generator<EngineEvent> {
  if (m.type === "assistant" && m.parent_tool_use_id === null) {
    for (const b of m.message.content) {
      if (b.type !== "tool_use" || (b.name !== "Agent" && b.name !== "Task")) continue;
      const input = b.input as Record<string, unknown>;
      agents.add(b.id);
      yield { type: "agent", id: b.id, name: String(input.subagent_type ?? ""), task: String(input.description ?? "") };
    }
  } else if (m.type === "assistant" && m.parent_tool_use_id && agents.has(m.parent_tool_use_id)) {
    const id = m.parent_tool_use_id;
    for (const b of m.message.content) {
      if (b.type === "text" && b.text.trim()) yield { type: "agent_text", id, text: b.text };
      else if (b.type === "tool_use") yield { type: "agent_tool", id, name: b.name, detail: toolDetail(b.input as Record<string, unknown>, cwd) };
    }
  } else if (m.type === "user" && m.parent_tool_use_id === null && Array.isArray(m.message.content)) {
    for (const b of m.message.content) {
      if (b.type === "tool_result" && agents.has(b.tool_use_id)) yield { type: "agent_done", id: b.tool_use_id };
    }
  }
}

async function* run(o: RunOptions): AsyncIterable<EngineEvent> {
  const abort = new AbortController();
  o.signal.addEventListener("abort", () => abort.abort());
  const hasAgents = Boolean(o.agents && Object.keys(o.agents).length);
  const auth = await runEnv();
  // 添削者は前景で動かす。背景で動かすと途中経過が届かず、終わるたびに完了が別の回として返る
  const env = hasAgents ? { ...(auth ?? process.env), CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" } : auth;
  const q = query({
    prompt: o.prompt,
    options: {
      cwd: o.cwd,
      env,
      pathToClaudeCodeExecutable: executable(),
      model: o.model || undefined,
      effort: (o.effort || undefined) as EffortLevel | undefined,
      resume: o.sessionId,
      abortController: abort,
      includePartialMessages: true,
      forwardSubagentText: true,
      settingSources: ["user", "project"],
      skills: o.skills,
      plugins: hasAppSkills() ? [{ type: "local", path: APP_PLUGIN_DIR }] : [],
      permissionMode: "acceptEdits",
      canUseTool: async (tool, input) => decidePermission(tool, input, o.cwd),
      agents: o.agents,
      allowedTools: hasAgents ? [...ALLOWED_TOOLS, "Agent"] : ALLOWED_TOOLS,
      disallowedTools: ["AskUserQuestion"],
      systemPrompt: { type: "preset", preset: "claude_code", append: o.systemAppend },
    },
  });
  let subscription = false;
  const agents = new Set<string>();
  for await (const m of q) {
    yield* agentEvents(m, agents, o.cwd);
    if (m.type === "system" && m.subtype === "init") {
      subscription = !m.apiKeySource || m.apiKeySource === "none"; // API キーを使っていない＝ claude.ai のログインで動いている
      yield { type: "init", sessionId: m.session_id, model: m.model };
    } else if (m.type === "stream_event" && m.parent_tool_use_id === null) {
      const ev = m.event;
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield { type: "text", text: ev.delta.text };
      else if (ev.type === "content_block_start" && ev.content_block.type === "thinking") yield { type: "thinking" };
    } else if (m.type === "assistant" && m.parent_tool_use_id === null) {
      for (const block of m.message.content) {
        if (block.type === "tool_use") {
          yield { type: "tool", name: block.name, detail: toolDetail(block.input as Record<string, unknown>, o.cwd) };
        }
      }
    } else if (m.type === "result") {
      yield {
        type: "done",
        sessionId: m.session_id,
        isError: m.is_error,
        costUsd: m.total_cost_usd,
        subscription,
        error: m.subtype === "success" ? undefined : m.subtype,
      };
    }
  }
}

// ブラウザでログインしてもらう。ターミナルを開けない人向け。ブラウザで済ませると終わる
const LOGIN_TIMEOUT_MS = 10 * 60_000;
async function login(): Promise<boolean> {
  const bin = claudeBin();
  if (!bin) return false;
  const proc = Bun.spawn([bin, "auth", "login", "--claudeai"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  const timer = setTimeout(() => proc.kill(), LOGIN_TIMEOUT_MS);
  const code = await proc.exited;
  clearTimeout(timer);
  return code === 0;
}

export const claude: Engine = { id: "claude", label: "Claude Code", status, models, run, login };
