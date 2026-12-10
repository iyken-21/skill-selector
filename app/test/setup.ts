import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// テストではアプリのデータを一時フォルダに置く（data/ を汚さない）
process.env.STUDIO_DATA = mkdtempSync(join(tmpdir(), "studio-test-"));
process.env.STUDIO_SETTINGS = join(process.env.STUDIO_DATA, "settings.json");
