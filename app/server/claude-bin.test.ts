import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chosenBin, desktopRoots, findDesktopClaude, setChosenBins } from "./engines/claude-bin.ts";

const EXE = process.platform === "win32" ? "claude.exe" : "claude";

function place(root: string, ver: string, id: string, rel: string): string {
  const p = join(root, ver, id, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, "");
  return p;
}

describe("デスクトップアプリの Claude Code", () => {
  test("いちばん新しい版の本体を選ぶ", () => {
    const root = mkdtempSync(join(tmpdir(), "claude-bin-"));
    place(root, "2.1.9", "a", EXE);
    const newest = place(root, "2.1.10", "b", "claude.app/Contents/MacOS/claude");
    expect(findDesktopClaude([root])).toBe(newest);
  });
  test("本体のない版は飛ばし、なければ null", () => {
    const root = mkdtempSync(join(tmpdir(), "claude-bin-"));
    mkdirSync(join(root, "3.0.0", "x"), { recursive: true });
    const old = place(root, "2.0.0", "y", EXE);
    expect(findDesktopClaude([root])).toBe(old);
    expect(findDesktopClaude([join(root, "none")])).toBeNull();
  });
  test.if(process.platform === "win32")("Windows は AppData と Store 版の置き場所を見る", () => {
    const local = mkdtempSync(join(tmpdir(), "claude-bin-"));
    mkdirSync(join(local, "Packages", "Claude_abc123"), { recursive: true });
    mkdirSync(join(local, "Claude-Data", "claude_abc123"), { recursive: true });
    expect(desktopRoots({ APPDATA: "C:\\R", LOCALAPPDATA: local }, "C:\\H")).toEqual([
      join("C:\\R", "Claude/claude-code"),
      join(local, "Claude-Data", "claude_abc123", "claude-code"),
      join(local, "Packages", "Claude_abc123", "LocalCache/Roaming/Claude/claude-code"),
    ]);
  });
  test("選んだ本体は、アプリの更新で版が変わっても最新を追う", () => {
    const root = join(mkdtempSync(join(tmpdir(), "claude-bin-")), "claude-code");
    const picked = place(root, "2.1.354", "a", EXE);
    const updated = place(root, "2.1.400", "b", EXE);
    rmSync(join(root, "2.1.354"), { recursive: true });
    setChosenBins({ claude: picked, codex: "/nowhere/codex" });
    expect(chosenBin("claude")).toBe(updated);
    expect(chosenBin("codex")).toBeUndefined();
    setChosenBins({});
  });
});
