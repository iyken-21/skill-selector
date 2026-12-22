import { sep } from "node:path";
import { skillFile } from "../skills.ts";
import { capture, shorten } from "./exec.ts";
import { chosenBin } from "./claude-bin.ts";
import type { Engine, EngineEvent, EngineStatus, ModelOption, RunOptions } from "./types.ts";

// Codex CLI（codex exec --json）。ログインは利用者の Codex と共有する
const NOISE = /Exceeded skills context budget/;
const codexBin = () => chosenBin("codex") ?? "codex";

async function status(): Promise<EngineStatus> {
  const [ver, login] = await Promise.all([capture([codexBin(), "--version"]), capture([codexBin(), "login", "status"])]);
  if (!ver.ok) return { installed: false, loggedIn: false };
  const loggedIn = login.ok && /logged in/i.test(login.out);
  return { installed: true, version: ver.out.split(" ").pop(), loggedIn, account: loggedIn ? login.out.replace(/^Logged in using /i, "") : undefined };
}

type CodexModel = { slug: string; display_name: string; description?: string; visibility?: string; supported_reasoning_levels?: { effort: string }[] };

async function models(): Promise<ModelOption[]> {
  const r = await capture([codexBin(), "debug", "models"]);
  if (!r.ok) return [];
  const { models } = JSON.parse(r.out) as { models: CodexModel[] };
  return models
    .filter((m) => m.visibility === "list")
    .map((m) => ({
      id: m.slug,
      label: m.display_name,
      description: m.description ?? "",
      efforts: (m.supported_reasoning_levels ?? []).map((l) => l.effort),
    }));
}

// Codex には Skill の絞り込みがないので、使うスキルの SKILL.md の場所をプロンプトで渡す
function skillGuide(skills: string[]): string {
  const lines = skills.map((name) => {
    const path = skillFile(name);
    return path ? `- ${name}: ${path}` : null;
  }).filter(Boolean);
  return lines.length ? `\n\n使ってよいスキル（必要なときに SKILL.md を読んで従う）:\n${lines.join("\n")}` : "";
}

type CodexItem = { type: string; text?: string; message?: string; command?: string; query?: string; server?: string; tool?: string; changes?: { path: string }[] };
type CodexLine = { type: string; thread_id?: string; item?: CodexItem; message?: string; error?: { message?: string } };

// codex exec --json の 1 行を共通イベントに変える
export function parseCodexLine(line: string, cwd: string): EngineEvent[] {
  let ev: CodexLine;
  try {
    ev = JSON.parse(line) as CodexLine;
  } catch {
    return [];
  }
  // Windows では区切りが \ と / のどちらで来ても作業フォルダからの相対にする
  const rel = (p: string) => ([sep, "/"].some((s) => p.startsWith(cwd + s)) ? p.slice(cwd.length + 1) : p);
  const item = ev.item;
  switch (ev.type) {
    case "thread.started":
      return ev.thread_id ? [{ type: "init", sessionId: ev.thread_id }] : [];
    case "item.started":
      if (item?.type === "command_execution") return [{ type: "tool", name: "Bash", detail: shorten(item.command ?? "") }];
      if (item?.type === "web_search") return [{ type: "tool", name: "WebSearch", detail: shorten(item.query ?? "") }];
      if (item?.type === "mcp_tool_call") return [{ type: "tool", name: "MCP", detail: `${item.server}.${item.tool}` }];
      return [];
    case "item.completed":
      if (item?.type === "agent_message" && item.text) return [{ type: "text", text: item.text + "\n" }];
      if (item?.type === "file_change") return [{ type: "tool", name: "Edit", detail: shorten((item.changes ?? []).map((c) => rel(c.path)).join(", ")) }];
      if (item?.type === "error" && item.message && !NOISE.test(item.message)) return [{ type: "notice", message: item.message }];
      return [];
    case "turn.completed":
      return [{ type: "done", isError: false }];
    case "turn.failed":
      return [{ type: "done", isError: true, error: ev.error?.message ?? "失敗しました" }];
    case "error":
      return [{ type: "error", message: ev.message ?? "Codex でエラーが起きました" }];
    default:
      return [];
  }
}

// 依頼文は標準入力で渡す（Windows の codex.cmd 経由だと、引数の改行で依頼文が切れるため）
export function codexArgs(o: Pick<RunOptions, "model" | "effort" | "sessionId" | "images">): string[] {
  const flags = ["--json", "--skip-git-repo-check", "-c", 'sandbox_mode="workspace-write"'];
  if (o.model) flags.push("-m", o.model);
  for (const img of o.images ?? []) flags.push("-i", img); // 添えた画像を依頼と一緒に見せる
  if (o.effort) flags.push("-c", `model_reasoning_effort="${o.effort}"`);
  return o.sessionId
    ? [codexBin(), "exec", "resume", ...flags, "--", o.sessionId, "-"]
    : [codexBin(), "exec", ...flags, "--", "-"];
}

async function* run(o: RunOptions): AsyncIterable<EngineEvent> {
  // 指示は会話の最初にだけ付ける（続きは Codex 側が覚えている）
  const prompt = o.sessionId ? o.prompt : `${o.systemAppend}${skillGuide(o.skills)}\n\n---\n\n${o.prompt}`;
  const proc = Bun.spawn(codexArgs(o), { cwd: o.cwd, stdin: new Response(prompt), stdout: "pipe", stderr: "pipe" });
  const kill = () => proc.kill();
  o.signal.addEventListener("abort", kill);
  let sessionId = o.sessionId;
  let finished = false;
  try {
    let buf = "";
    for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
      buf += chunk;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        for (const ev of parseCodexLine(line, o.cwd)) {
          if (ev.type === "init") sessionId = ev.sessionId;
          if (ev.type === "done") {
            finished = true;
            yield { ...ev, sessionId };
          } else yield ev;
        }
      }
    }
    const code = await proc.exited;
    if (!finished && !o.signal.aborted) {
      const err = (await new Response(proc.stderr).text()).trim().split("\n").filter((l) => !/^Reading additional input/.test(l)).pop();
      yield { type: "done", sessionId, isError: true, error: err || `codex が終了しました (code ${code})` };
    }
  } finally {
    o.signal.removeEventListener("abort", kill);
  }
}

export const codex: Engine = { id: "codex", label: "Codex", status, models, run };
