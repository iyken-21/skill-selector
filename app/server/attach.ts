import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// 会話に添えた画像は、作業フォルダの images/ に置く。資料に差し込むときも、参考に見せるときも、ここのファイルを使う
export const IMAGES_DIR = "images";
export const IMAGE_PATH = /^images\/[^/\\]+\.(png|jpe?g|gif|webp)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const MAX_BYTES = 20_000_000;

// 画面から届いた画像（base64）を保存し、作業フォルダからの相対パスを返す。同じ名前があれば番号を付ける
export async function saveImage(root: string, body: unknown): Promise<{ path: string }> {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.split(/[\\/]/).pop()!.trim() : "";
  if (!IMAGE_EXT.test(name)) throw new Error("PNG・JPEG・GIF・WebP の画像を選んでください");
  if (typeof b.data !== "string" || !b.data) throw new Error("画像を読み込めませんでした");
  const bytes = Buffer.from(b.data, "base64");
  if (!bytes.length) throw new Error("画像を読み込めませんでした");
  if (bytes.length > MAX_BYTES) throw new Error("画像が大きすぎます（20MB まで）");
  const ext = name.match(IMAGE_EXT)![0].toLowerCase();
  const stem = name.slice(0, -ext.length).replace(/[\s:*?"<>|#%]+/g, "-").replace(/^[.-]+/, "").slice(0, 60) || "image";
  const dir = join(root, IMAGES_DIR);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  let file = `${stem}${ext}`;
  for (let n = 2; existsSync(join(dir, file)); n++) file = `${stem}-${n}${ext}`;
  await Bun.write(join(dir, file), bytes);
  return { path: `${IMAGES_DIR}/${file}` };
}
