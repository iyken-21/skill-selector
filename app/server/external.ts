// アプリの画面（WebView）は新しいウィンドウやタブを開けないので、外で見るページは既定のブラウザで開く
export function openerArgs(url: unknown, platform: string = process.platform): string[] | null {
  if (typeof url !== "string") return null;
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const href = u.href;
  if (platform === "darwin") return ["open", href];
  if (platform === "win32") return ["rundll32", "url.dll,FileProtocolHandler", href]; // cmd の start は & などを解釈してしまう
  return ["xdg-open", href];
}

export function openExternal(url: unknown): Response {
  const args = openerArgs(url);
  if (!args) return new Response("http / https のページだけ開けます", { status: 400 });
  try {
    Bun.spawn(args, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    return Response.json({ ok: true });
  } catch (e) {
    console.error("external:", e);
    return new Response("ブラウザを開けませんでした", { status: 500 });
  }
}
