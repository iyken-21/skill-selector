// ほかのサイトからの命令（CSRF）と DNS リバインディングを防ぐ。
// - Host は自分のアドレスだけ
// - 変更を伴うリクエストと WebSocket は、自分の画面（Origin）からだけ
// - POST / PUT の本文は JSON だけ（フォーム送信などの「単純リクエスト」を通さない）

export function allowedHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

export function checkRequest(req: Request, port: number): string | null {
  const hosts = allowedHosts(port);
  if (!hosts.includes(req.headers.get("host") ?? "")) return "host";
  const isWs = req.headers.get("upgrade")?.toLowerCase() === "websocket";
  const mutating = !["GET", "HEAD"].includes(req.method);
  if (isWs || mutating) {
    const origin = req.headers.get("origin");
    if (!origin || !hosts.some((h) => origin === `http://${h}`)) return "origin";
  }
  if (["POST", "PUT"].includes(req.method) && !req.headers.get("content-type")?.startsWith("application/json")) {
    return "content-type";
  }
  return null;
}
