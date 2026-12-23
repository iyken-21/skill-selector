// Markdown の文字を直接直す: 画面の文字から元の行を探し、印（## や - など）は残して中身だけ書き換える
const STRIP_TAGS = /<[^>]*>/g;
const FENCE = /^\s*(```|~~~)/;
// 段落の切れ目になる行（空行・見出し・箇条書き・引用・表・区切り線など）
const BOUNDARY = /^\s*$|^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|(=+|-+|\*+|_+)\s*$)/;
const PREFIX = /^(\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?)(.*?)(\s+#+)?\s*$/;
const TABLE_RULE = /^\s*\|?[\s:|-]+\|?\s*$/;
const CANNOT_WRITE = "この書き方は Markdown の記号と重なるため、直接は直せません。入力欄から頼んでください";

interface Spot {
  start: number;
  end: number;
  text: string; // 画面での文字（空白を除く）
  rebuild: (content: string) => string;
  view?: (content: string) => string; // 書き戻したあとの見え方を確かめるための Markdown（表のセルは行だけでは表にならない）
}

export function editMarkdownSource(src: string, before: string, html: string, nth: number, count: number,
  norm: (s: string) => string, notFound: string): string {
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const lines = src.split(/\r?\n/);
  const rendered = (md: string) => norm(Bun.markdown.html(md).replace(STRIP_TAGS, ""));
  const matches = spots(lines, rendered).filter((s) => s.text === norm(before));
  const spot = matches[nth];
  if (!spot || matches.length !== count) throw new Error(notFound);
  const want = norm(html.replace(STRIP_TAGS, ""));
  const content = [toMarkdown(html, false), toMarkdown(html, true)].find((c) => rendered((spot.view ?? spot.rebuild)(c)) === want);
  if (content === undefined) throw new Error(CANNOT_WRITE);
  return [...lines.slice(0, spot.start), spot.rebuild(content), ...lines.slice(spot.end + 1)].join(eol);
}

function spots(lines: string[], rendered: (md: string) => string): Spot[] {
  const out: Spot[] = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) { fence = !fence; continue; }
    if (fence || !line.trim()) continue;
    if (/^\s*\|/.test(line)) { out.push(...tableCells(line, i, rendered)); continue; }
    if (!BOUNDARY.test(line)) { // 段落: 続く行もまとめて一つにする
      let j = i;
      while (j + 1 < lines.length && !BOUNDARY.test(lines[j + 1]!)) j++;
      const indent = line.match(/^\s*/)![0];
      out.push({ start: i, end: j, text: rendered(lines.slice(i, j + 1).join("\n")), rebuild: (c) => indent + c });
      i = j;
      continue;
    }
    const m = line.match(PREFIX);
    if (m?.[2]) out.push({ start: i, end: i, text: rendered(line), rebuild: (c) => m[1] + c + (m[3] ?? "") });
  }
  return out;
}

function tableCells(line: string, i: number, rendered: (md: string) => string): Spot[] {
  if (TABLE_RULE.test(line) && line.includes("-")) return [];
  const cells = line.split(/(?<!\\)\|/);
  const escaped = (c: string) => c.replace(/(?<!\\)\|/g, "\\|");
  return cells.flatMap((cell, k) => k === 0 || !cell.trim() ? [] : [{
    start: i, end: i, text: rendered(`| ${cell.trim()} |\n| --- |`), view: (c: string) => `| ${escaped(c)} |\n| --- |`,
    rebuild: (c: string) => cells.map((x, n) => n === k ? ` ${escaped(c)} ` : x).join("|"),
  }]);
}

// 画面で直した中身（HTML）を Markdown の書き方に戻す。escape なら文字の * や _ も記号として読まれないようにする
function toMarkdown(html: string, escape: boolean): string {
  const text = escape ? html.replace(/(^|>)([^<]*)/g, (_, a: string, t: string) => a + t.replace(/[\\`*_[\]~]/g, "\\$&")) : html;
  return text
    .replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<(del|s)>([\s\S]*?)<\/\1>/gi, "~~$2~~")
    .replace(/<code>([\s\S]*?)<\/code>/gi, "`$1`")
    .replace(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)")
    .replace(/<br\s*\/?>/gi, "<br>")
    .replace(/\s*\n\s*/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .trim();
}
