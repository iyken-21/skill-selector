import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
// CLI を短く呼んで出力を受け取る（状態確認やモデル一覧用）

export async function capture(cmd: string[], timeoutMs = 15_000): Promise<{ ok: boolean; out: string }> {
  if (!(isAbsolute(cmd[0]!) ? existsSync(cmd[0]!) : Bun.which(cmd[0]!))) return { ok: false, out: "" };
  const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  const code = await proc.exited;
  clearTimeout(timer);
  return { ok: code === 0, out: out.trim() || err.trim() };
}

export function shorten(s: string, max = 120): string {
  return s.length > max ? s.slice(0, max) + "…" : s;
}
