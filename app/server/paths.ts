import { join } from "node:path";

// デスクトップアプリから起動されたときは、画面やカタログの場所とデータの置き場所を外から渡す
export const IN_APP = process.env.STUDIO_APP === "1";
export const ROOT = process.env.STUDIO_ROOT ?? join(import.meta.dir, "..");
export const DATA_DIR = process.env.STUDIO_DATA ?? join(ROOT, "data");
// スキルが使う Python のライブラリはこの venv に入れる（OS 全体には入れない）
export const PYTHON_VENV = join(DATA_DIR, "python");
// venv を作るときの Python。Windows では python3 という名前がないことが多い
export const PYTHON3 = process.platform === "win32" ? "python" : "python3";
export const PYTHON = join(PYTHON_VENV, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
