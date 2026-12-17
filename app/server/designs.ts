import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATA_DIR } from "./paths.ts";

// 保存したデザイン: 資料の CSS をそのまま取っておき、次に作る資料の見た目の手本にする。
// 一覧で見分けられるよう、よく使われている色と書体も拾っておく
const MAX_CSS = 40_000;
const MAX_ITEMS = 30;
const ID = /^[a-z0-9-]{1,40}$/;

export interface Design {
  id: string;
  name: string;
  source: string; // どのファイルから取ったか
  css: string;
  links: string[]; // 外部の書体などの stylesheet
  colors: string[];
  fonts: string[];
  at: number;
}
export type DesignSummary = Omit<Design, "css">;
interface DesignFile {
  current: string; // 新しく作るときに使うデザイン（空なら使わない）
  items: Design[];
}

const hex6 = (c: string) => (c.length === 4 ? "#" + [...c.slice(1)].map((x) => x + x).join("") : c).toLowerCase();

function topColors(css: string): string[] {
  const count = new Map<string, number>();
  for (const m of css.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)) {
    const c = hex6(m[0]);
    count.set(c, (count.get(c) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([c]) => c);
}

function fontNames(css: string): string[] {
  const names = [...css.matchAll(/font-family\s*:\s*([^;}]+)/gi)]
    .map((m) => (m[1] ?? "").split(",")[0]!.trim().replace(/^["']|["']$/g, ""))
    .filter((n) => n && !n.startsWith("var(") && !/^(inherit|initial|sans-serif|serif|monospace)$/i.test(n));
  return [...new Set(names)].slice(0, 3);
}

export function extractDesign(html: string): Pick<Design, "css" | "links" | "colors" | "fonts"> {
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => (m[1] ?? "").trim()).filter(Boolean).join("\n\n");
  if (!css) throw new Error("このファイルには、保存できる見た目（<style>）がありません");
  const links = [...html.matchAll(/<link\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((tag) => /rel=["']?stylesheet/i.test(tag))
    .flatMap((tag) => tag.match(/href=["']?(https:\/\/[^"'\s>]+)/i)?.[1] ?? [])
    .slice(0, 5);
  return { css: css.length > MAX_CSS ? css.slice(0, MAX_CSS) + "\n/* 長いので以下は省略 */" : css, links, colors: topColors(css), fonts: fontNames(css) };
}

const summary = ({ css: _css, ...rest }: Design): DesignSummary => rest;

export function designStore(path: string) {
  const read = (): DesignFile => {
    try {
      const d = JSON.parse(readFileSync(path, "utf8")) as DesignFile;
      return { current: d.current ?? "", items: Array.isArray(d.items) ? d.items : [] };
    } catch {
      return { current: "", items: [] };
    }
  };
  const write = (d: DesignFile) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(d));
  };
  return {
    list(): { current: string; items: DesignSummary[] } {
      const d = read();
      return { current: d.current, items: d.items.map(summary) };
    },
    get(id: string): Design | null {
      return read().items.find((x) => x.id === id) ?? null;
    },
    // 保存したデザインは、そのまま「新しく作るときに使う」ものにする
    save(name: unknown, source: string, html: string): DesignSummary {
      const n = typeof name === "string" ? name.trim() : "";
      if (!n || n.length > 40) throw new Error("デザインの名前は 1〜40 文字で付けてください");
      const d = read();
      const prev = d.items.find((x) => x.name === n); // 同じ名前なら上書き
      const item: Design = { id: prev?.id ?? crypto.randomUUID().slice(0, 8), name: n, source, ...extractDesign(html), at: Date.now() };
      write({ current: item.id, items: [item, ...d.items.filter((x) => x.id !== item.id)].slice(0, MAX_ITEMS) });
      return summary(item);
    },
    setCurrent(id: unknown): { current: string; items: DesignSummary[] } {
      const d = read();
      if (id !== "" && !(typeof id === "string" && d.items.some((x) => x.id === id))) throw new Error("そのデザインは見つかりません");
      write({ ...d, current: id as string });
      return this.list();
    },
    remove(id: unknown): { current: string; items: DesignSummary[] } {
      const d = read();
      if (typeof id !== "string" || !ID.test(id)) throw new Error("デザインの指定が正しくありません");
      write({ current: d.current === id ? "" : d.current, items: d.items.filter((x) => x.id !== id) });
      return this.list();
    },
  };
}

export const designs = designStore(join(DATA_DIR, "designs.json"));
