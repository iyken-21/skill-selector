import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DATA_DIR } from "./paths.ts";

// 会話の履歴。一覧に出す見出しと、続きに戻すための画面の記録を、会話ごとに別のファイルに分けて保存する
const ID = /^[\w-]{1,100}$/;
const KEEP = 100;
const MAX_LOG = 4_000_000;
const UNTITLED = "（無題の会話）";

export interface HistoryMeta {
  id: string;
  title: string;
  engine: string;
  sessionId: string;
  workDir: string;
  file: string;
  at: number;
}
export interface HistoryEntry extends HistoryMeta {
  log: string;
  crew: string;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function parseHistory(body: unknown): HistoryEntry {
  const b = (body ?? {}) as Record<string, unknown>;
  const id = str(b.id, 100);
  const sessionId = str(b.sessionId, 100);
  if (!ID.test(id) || !ID.test(sessionId)) throw new Error("会話の ID が正しくありません");
  const workDir = str(b.workDir, 1000);
  if (!isAbsolute(workDir)) throw new Error("作業フォルダが正しくありません");
  const log = str(b.log, MAX_LOG + 1);
  const crew = str(b.crew, MAX_LOG + 1);
  if (log.length > MAX_LOG || crew.length > MAX_LOG) throw new Error("会話が長すぎて保存できません");
  return {
    id,
    sessionId,
    workDir,
    title: str(b.title, 200).trim() || UNTITLED,
    engine: str(b.engine, 20),
    file: str(b.file, 500),
    at: Date.now(),
    log,
    crew,
  };
}

export function historyStore(dir: string) {
  const metaPath = (id: string) => join(dir, `${id}.meta.json`);
  const bodyPath = (id: string) => join(dir, `${id}.json`);
  const readMeta = (id: string): HistoryMeta | null => {
    try { return JSON.parse(readFileSync(metaPath(id), "utf8")); } catch { return null; }
  };
  const list = (): HistoryMeta[] => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return []; }
    return names
      .filter((n) => n.endsWith(".meta.json"))
      .flatMap((n) => readMeta(n.slice(0, -".meta.json".length)) ?? [])
      .sort((a, b) => b.at - a.at);
  };
  return {
    list,
    get(id: string): HistoryEntry | null {
      const meta = ID.test(id) ? readMeta(id) : null;
      if (!meta) return null;
      try {
        return { ...meta, ...JSON.parse(readFileSync(bodyPath(id), "utf8")) };
      } catch {
        return null;
      }
    },
    save(e: HistoryEntry): void {
      mkdirSync(dir, { recursive: true });
      const { log, crew, ...meta } = e;
      // 見出しは最初の依頼で決まる。画面の記録が古い方から削られて依頼が消えても、付けた見出しは残す
      const prev = readMeta(e.id)?.title;
      if (prev && prev !== UNTITLED) meta.title = prev;
      writeFileSync(bodyPath(e.id), JSON.stringify({ log, crew }));
      writeFileSync(metaPath(e.id), JSON.stringify(meta));
      // 古い会話から捨てて、一定の数だけ残す
      for (const old of list().slice(KEEP)) {
        rmSync(metaPath(old.id), { force: true });
        rmSync(bodyPath(old.id), { force: true });
      }
    },
  };
}

const store = historyStore(join(DATA_DIR, "history"));

export function listHistory(): Response {
  return Response.json(store.list());
}

export function getHistory(id: string): Response {
  const e = store.get(id);
  return e ? Response.json(e) : new Response("この会話の記録は残っていません", { status: 404 });
}

export function saveHistory(body: unknown): Response {
  try {
    store.save(parseHistory(body));
    return Response.json({ ok: true });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 400 });
  }
}
