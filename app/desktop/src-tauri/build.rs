fn main() {
    // 画面は 127.0.0.1 のサーバーから読む（リモート扱い）ので、アプリの命令も権限に載せないと呼べない
    let manifest = tauri_build::AppManifest::new().commands(&["check_for_update"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("tauri の設定を読めませんでした");
}
