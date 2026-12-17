import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Reviewer } from "./catalog.ts";
import { HOME, getWorkDir } from "./workspace.ts";

// 添削者をほかの人と分け合うためのファイルの形
export const TEMPLATE_FORMAT = "studio-reviewers";
const MAX_TEMPLATE = 50;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

type Shared = Pick<Reviewer, "id" | "label" | "persona" | "focus" | "default">;
export interface ImportResult {
  reviewers: Reviewer[]; // 設定に保存する新しい一覧
  added: number;
  updated: number;
  skipped: number;
}

// スキルは使う人の環境に依存するので書き出さない
const shared = (r: Reviewer): Shared => ({ id: r.id, label: r.label, ...(r.persona ? { persona: r.persona } : {}), focus: r.focus, default: Boolean(r.default) });
const same = (a: Reviewer, b: Reviewer) => a.label === b.label && (a.persona ?? "") === (b.persona ?? "") && a.focus === b.focus && Boolean(a.default) === Boolean(b.default);

export function toTemplate(list: Reviewer[]) {
  return { format: TEMPLATE_FORMAT, version: 1, reviewers: list.map(shared) };
}

export function parseTemplate(v: unknown): Shared[] {
  const t = v as { format?: unknown; reviewers?: unknown } | undefined;
  if (t?.format !== TEMPLATE_FORMAT || !Array.isArray(t.reviewers)) throw new Error("添削者のテンプレートではありません");
  if (!t.reviewers.length || t.reviewers.length > MAX_TEMPLATE) throw new Error(`添削者は 1〜${MAX_TEMPLATE} 人にしてください`);
  return t.reviewers.map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string).trim() : "");
    if (!str("label") || !str("focus")) throw new Error("名前と見るところがない添削者があります");
    return { id: str("id"), label: str("label"), ...(str("persona") ? { persona: str("persona") } : {}), focus: str("focus"), default: o.default === true };
  });
}

// 同じ id の同梱の添削者は書き換えとして、自分で足した添削者は差し替えとして取り込む。中身が同じものは飛ばす
export function importReviewers(base: Reviewer[], mine: Reviewer[], incoming: Shared[]): ImportResult {
  let list = [...mine];
  let added = 0, updated = 0, skipped = 0;
  const current = () => [...base.map((b) => list.find((m) => m.id === b.id) ?? b), ...list.filter((m) => !base.some((b) => b.id === m.id))];
  for (const t of incoming) {
    const exists = current().find((r) => r.id === t.id);
    const builtin = base.find((b) => b.id === t.id);
    if (current().some((r) => same(r, t as Reviewer)) || (builtin && same(builtin, t as Reviewer))) {
      skipped++;
    } else if (exists) {
      const prev = list.find((m) => m.id === t.id);
      const entry = { ...t, ...(prev?.skills ? { skills: prev.skills } : {}) } as Reviewer;
      list = prev ? list.map((m) => (m.id === t.id ? entry : m)) : [...list, entry];
      updated++;
    } else {
      const id = ID.test(t.id) ? t.id : `my-${Date.now().toString(36)}-${added}`;
      list = [...list, { ...t, id } as Reviewer];
      added++;
    }
  }
  return { reviewers: list, added, updated, skipped };
}

// ダウンロードのフォルダに書き出す（なければ作業フォルダ）。同じ名前があれば番号を付ける
export async function writeTemplate(list: Reviewer[]): Promise<string> {
  const downloads = join(HOME, "Downloads");
  const dir = existsSync(downloads) ? downloads : getWorkDir();
  const only = list.length === 1 ? list[0] : undefined;
  const stem = only ? `添削者-${only.label.replace(/[\\/:*?"<>|\s]+/g, "-")}` : "添削者";
  let path = join(dir, `${stem}.reviewers.json`);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${stem} (${n}).reviewers.json`);
  await Bun.write(path, JSON.stringify(toTemplate(list), null, 2) + "\n");
  return path;
}
