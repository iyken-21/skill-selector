import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// claude コマンドの場所。PATH になければ、Claude のデスクトップアプリが入れた Claude Code を使う
// （デスクトップアプリだけを入れた人でも動くように）

const WIN = process.platform === "win32";
const EXE = WIN ? "claude.exe" : "claude";

// デスクトップアプリが Claude Code を置くフォルダ。中は <版>/<識別子>/ に本体がある
export function desktopRoots(env: Record<string, string | undefined> = process.env, home = homedir()): string[] {
  if (process.platform === "darwin") return [join(home, "Library/Application Support/Claude/claude-code")];
  if (!WIN) return [join(home, ".config/Claude/claude-code")];
  const roots = env.APPDATA ? [join(env.APPDATA, "Claude/claude-code")] : [];
  // Microsoft Store 版は AppData\Local\Claude-Data\<パッケージ名>\ に置く（古い版は箱の中）
  const local = (sub: string) => (env.LOCALAPPDATA ? join(env.LOCALAPPDATA, sub) : "");
  const data = local("Claude-Data");
  for (const pkg of list(data)) roots.push(join(data, pkg, "claude-code"));
  const packages = local("Packages");
  for (const pkg of list(packages).filter((n) => /claude/i.test(n))) roots.push(join(packages, pkg, "LocalCache/Roaming/Claude/claude-code"));
  return roots;
}

function list(dir: string): string[] {
  try { return dir ? readdirSync(dir) : []; } catch { return []; }
}

const newer = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });

// 版の新しい順に見て、本体が見つかった最初のもの
export function findDesktopClaude(roots: string[]): string | null {
  for (const root of roots) {
    for (const ver of list(root).sort(newer)) {
      for (const id of list(join(root, ver))) {
        const dir = join(root, ver, id);
        const bin = [join(dir, "claude.app/Contents/MacOS/claude"), join(dir, EXE)].find((p) => existsSync(p));
        if (bin) return bin;
      }
    }
  }
  return null;
}

// 設定画面で利用者が選んだ本体。空なら自動で探す
let chosen: Record<string, string> = {};
export function setChosenBins(paths: Record<string, string>): void {
  chosen = { ...paths };
}
export const chosenBin = (id: string): string | undefined => (chosen[id] ? follow(chosen[id]) : undefined);

// デスクトップアプリの置き場所（claude-code/<版>/<識別子>/）で選んだなら、アプリの更新で版が変わっても最新を使う。
// それ以外で本体が消えていたら、選ばなかったことにして自動で探す
function follow(path: string): string | undefined {
  const root = path.match(/^(.*[\\/]claude-code)[\\/][^\\/]+[\\/][^\\/]+[\\/]/)?.[1];
  return (root && findDesktopClaude([root])) || (existsSync(path) ? path : undefined);
}

export function claudeBin(): string | null {
  return chosenBin("claude") ?? Bun.which("claude") ?? [join(homedir(), ".local/bin", EXE)].find((p) => existsSync(p)) ?? findDesktopClaude(desktopRoots());
}
