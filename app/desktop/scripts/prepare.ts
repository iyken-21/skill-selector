// アプリに入れるもの（サーバー・画面・カタログ・bun 本体）を src-tauri の下に用意する
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const APP = join(import.meta.dir, "../..");
const TAURI = join(import.meta.dir, "../src-tauri");
const OUT = join(TAURI, "resources");

const host = (await Bun.$`rustc -vV`.text()).match(/host: (\S+)/)?.[1];
if (!host) throw new Error("rustc から対象の環境を判定できませんでした");
const exe = host.includes("windows") ? ".exe" : "";

await rm(OUT, { recursive: true, force: true });
const built = await Bun.build({ entrypoints: [join(APP, "server/index.ts")], target: "bun", outdir: OUT, naming: "server.js" });
if (!built.success) throw new AggregateError(built.logs, "サーバーをまとめられませんでした");
await cp(join(APP, "public"), join(OUT, "public"), { recursive: true });
await cp(join(APP, "catalog"), join(OUT, "catalog"), { recursive: true });
await cp(join(APP, "skills"), join(OUT, "skills"), { recursive: true, filter: (p) => !p.includes("__pycache__") });

// bun build --compile の実行ファイルは macOS で起動直後に止められるので、署名済みの bun 本体を同梱する
await mkdir(join(TAURI, "binaries"), { recursive: true });
await cp(join(import.meta.dir, "../node_modules/bun/bin/bun.exe"), join(TAURI, `binaries/studio-server-${host}${exe}`));
console.log(`prepared for ${host}`);
