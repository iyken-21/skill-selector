import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { toPosix } from "./workspace.ts";

// 元に戻す: AI が書き換える前の中身を、作業フォルダの .studio/versions に残しておく。
// 依頼の前に作業フォルダを丸ごと読んでおき、終わってから比べて、変わったファイルの「前」だけを保存する
const DIR = join(".studio", "versions");
const ID = /^[\w-]{1,40}$/;
const MAX_FILE = 5_000_000;
const MAX_TOTAL = 100_000_000;
const MAX_DEPTH = 3;
const KEEP = 50;

export type Snapshot = Map<string, Buffer>;
export interface Checkpoint {
  id: string;
  at: number;
  label: string;
  changed: string[]; // 中身が変わった・消えたファイル（前の中身を保存してある）
  created: string[]; // 新しくできたファイル（戻すと消す）
}

const hidden = (name: string) => name.startsWith(".") || name === "node_modules";

export function snapshot(root: string): Snapshot {
  const out: Snapshot = new Map();
  let total = 0;
  const walk = (dir: string, depth: number) => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (hidden(name)) continue;
      const p = join(dir, name);
      const st = statSync(p, { throwIfNoEntry: false });
      if (!st) continue;
      if (st.isDirectory()) { if (depth < MAX_DEPTH) walk(p, depth + 1); continue; }
      if (!st.isFile() || st.size > MAX_FILE || total + st.size > MAX_TOTAL) continue;
      total += st.size;
      out.set(toPosix(relative(root, p)), readFileSync(p));
    }
  };
  walk(root, 0);
  return out;
}

const versionsDir = (root: string) => join(root, DIR);
const manifestPath = (root: string, id: string) => join(versionsDir(root), id, "manifest.json");
const savedPath = (root: string, id: string, file: string) => join(versionsDir(root), id, "files", file);

function readManifest(root: string, id: string): Checkpoint | null {
  if (!ID.test(id)) return null;
  try { return JSON.parse(readFileSync(manifestPath(root, id), "utf8")); } catch { return null; }
}

function newId(): string {
  return `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
}

function list(root: string): Checkpoint[] {
  let ids: string[];
  try { ids = readdirSync(versionsDir(root)); } catch { return []; }
  return ids.flatMap((id) => readManifest(root, id) ?? []).sort((a, b) => b.at - a.at);
}

function prune(root: string) {
  for (const old of list(root).slice(KEEP)) rmSync(join(versionsDir(root), old.id), { recursive: true, force: true });
}

// 前後を比べ、変わったものがあれば「前」の中身を保存して記録する。何も変わっていなければ null
function record(root: string, before: Snapshot, after: Snapshot, label: string): Checkpoint | null {
  const changed = [...before.keys()].filter((f) => !after.get(f)?.equals(before.get(f)!)).sort();
  const created = [...after.keys()].filter((f) => !before.has(f)).sort();
  if (!changed.length && !created.length) return null;
  const cp: Checkpoint = { id: newId(), at: Date.now(), label: label.slice(0, 200), changed, created };
  for (const f of changed) {
    const p = savedPath(root, cp.id, f);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, before.get(f)!);
  }
  mkdirSync(dirname(manifestPath(root, cp.id)), { recursive: true });
  writeFileSync(manifestPath(root, cp.id), JSON.stringify(cp));
  prune(root);
  return cp;
}

// 依頼の前に撮った snapshot と今の作業フォルダを比べて記録する
export function checkpoint(root: string, before: Snapshot, label: string): Checkpoint | null {
  return record(root, before, snapshot(root), label);
}

function snapshotOf(root: string, files: string[]): Snapshot {
  const out: Snapshot = new Map();
  for (const f of files) {
    const p = join(root, f);
    if (existsSync(p)) out.set(f, readFileSync(p));
  }
  return out;
}

// files だけを対象に、作業の前後を記録する（作業フォルダ全体は読まない）
export function withCheckpoint(root: string, files: string[], label: string, work: () => void): Checkpoint | null {
  const before = snapshotOf(root, files);
  work();
  return record(root, before, snapshotOf(root, files), label);
}

// 記録した時点に戻す。戻す前の状態も記録するので、戻したことをさらに戻せる（やり直す）
// 指定の時刻より後の、いちばん新しい記録（停止して結果を受け取れなかった依頼のため）
export function latestSince(root: string, since: number): Checkpoint | null {
  return list(root).find((c) => c.at >= since) ?? null;
}

export function restore(root: string, id: string): Checkpoint | null {
  const cp = readManifest(root, id);
  if (!cp) throw new Error("この時点の記録は残っていません");
  const files = [...cp.changed, ...cp.created];
  if (files.some((f) => f.startsWith("..") || f.split(/[\\/]/).some(hidden))) throw new Error("記録が壊れています");
  return withCheckpoint(root, files, `「${cp.label}」を元に戻す`, () => {
    for (const f of cp.changed) {
      const p = join(root, f);
      if (!existsSync(dirname(p))) mkdirSync(dirname(p), { recursive: true }); // 作業フォルダ直下なら作らない（workspace.ts の setWorkDir と同じ理由）
      copyFileSync(savedPath(root, cp.id, f), p);
    }
    for (const f of cp.created) rmSync(join(root, f), { force: true });
  });
}
