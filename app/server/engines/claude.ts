import { query, type EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import { sep } from "node:path";
import { capture, shorten } from "./exec.ts";
import { APP_PLUGIN_DIR, hasAppSkills } from "../skills.ts";
import type { Engine, EngineEvent, EngineStatus, ModelOption, RunOptions } from "./types.ts";
import { IN_APP } from "../paths.ts";

// Claude Code（Agent SDK）。ログインは利用者の Claude Code と共有する
// アプリとして動くときは SDK 同梱の本体（約 400MB）を入れず、利用者が入れた claude を使う
const executable = () => (IN_APP ? (Bun.which("claude") ?? undefined) : undefined);

const ALLOWED_TOOLS = ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "WebFetch", "WebSearch", "Skill"];

async function status(): Promise<EngineStatus> {
  const [ver, auth] = await Promise.all([capture(["claude", "--version"]), capture(["claude", "auth", "status", "--json"])]);
  if (!ver.ok) return { installed: false, loggedIn: Boolean(process.env.ANTHROPIC_API_KEY) };
  try {
    const a = JSON.parse(auth.out) as { loggedIn?: boolean; authMethod?: string; subscriptionType?: string };
    const account = [a.authMethod, a.subscriptionType].filter(Boolean).join(" / ");
    return { installed: true, version: ver.out.split(" ")[0], loggedIn: Boolean(a.loggedIn), account };
  } catch {
    return { installed: true, version: ver.out.split(" ")[0], loggedIn: false };
  }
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
  const v = input.file_path ?? input.skill ?? input.command ?? input.pattern ?? input.url ?? "";
  return shorten(String(v).replace(cwd + sep, ""));
}

async function* run(o: RunOptions): AsyncIterable<EngineEvent> {
  const abort = new AbortController();
  o.signal.addEventListener("abort", () => abort.abort());
  const q = query({
    prompt: o.prompt,
    options: {
      cwd: o.cwd,
      pathToClaudeCodeExecutable: executable(),
      model: o.model || undefined,
      effort: (o.effort || undefined) as EffortLevel | undefined,
      resume: o.sessionId,
      abortController: abort,
      includePartialMessages: true,
      settingSources: ["user", "project"],
      skills: o.skills,
      plugins: hasAppSkills() ? [{ type: "local", path: APP_PLUGIN_DIR }] : [],
      permissionMode: "acceptEdits",
      allowedTools: ALLOWED_TOOLS,
      disallowedTools: ["AskUserQuestion"],
      systemPrompt: { type: "preset", preset: "claude_code", append: o.systemAppend },
    },
  });
  for await (const m of q) {
    if (m.type === "system" && m.subtype === "init") {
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
        error: m.subtype === "success" ? undefined : m.subtype,
      };
    }
  }
}

export const claude: Engine = { id: "claude", label: "Claude Code", status, models, run };
