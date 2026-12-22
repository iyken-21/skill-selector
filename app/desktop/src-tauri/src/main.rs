// リリース版の Windows でコンソール窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, Url, WebviewWindow};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};
use tauri_plugin_updater::UpdaterExt;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(20);

struct Server(Mutex<Option<Child>>);

fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind("127.0.0.1:0")?.local_addr()?.port())
}

fn wait_for_port(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let start = Instant::now();
    while start.elapsed() < STARTUP_TIMEOUT {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    false
}

// Finder から開いたアプリには最小限の PATH しか渡らないので、ログインシェルの PATH を使う（claude や codex を見つけるため）
// ログイン直後の自動起動などでシェルの初期化が失敗・停滞することがあるので、時間を区切り、よく使う場所も足す
#[cfg(target_os = "macos")]
const SHELL_TIMEOUT: Duration = Duration::from_secs(5);

#[cfg(target_os = "macos")]
fn shell_path(shell: &str, flags: &str) -> Option<String> {
    use std::io::Read;
    let mut child = Command::new(shell)
        .args([flags, "printf '__PATH__%s__PATH__' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    while child.try_wait().ok()?.is_none() {
        if start.elapsed() > SHELL_TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let mut text = String::new();
    child.stdout.take()?.read_to_string(&mut text).ok()?;
    text.split("__PATH__").nth(1).map(str::to_owned)
}

#[cfg(target_os = "macos")]
fn user_path() -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let home = std::env::var("HOME").unwrap_or_default();
    let user = std::env::var("USER").unwrap_or_default();
    let found = shell_path(&shell, "-lic").or_else(|| shell_path(&shell, "-lc"));
    let known = [
        "/opt/homebrew/bin".to_owned(),
        "/usr/local/bin".to_owned(),
        format!("{home}/.local/bin"),
        format!("{home}/.claude/local"),
        format!("{home}/.bun/bin"),
        format!("{home}/.npm-global/bin"),
        format!("{home}/.volta/bin"),
        format!("{home}/.nix-profile/bin"),
        format!("/etc/profiles/per-user/{user}/bin"),
        "/run/current-system/sw/bin".to_owned(),
    ];
    let current = std::env::var("PATH").unwrap_or_default();
    let mut dirs: Vec<String> = Vec::new();
    let from_shell = found.iter().flat_map(|p| p.split(':')).map(str::to_owned);
    let extra = known.into_iter().filter(|d| Path::new(d).is_dir());
    let base = current.split(':').map(str::to_owned);
    for d in from_shell.chain(extra).chain(base) {
        if !d.is_empty() && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    Some(dirs.join(":"))
}

#[cfg(not(target_os = "macos"))]
fn user_path() -> Option<String> {
    None
}

fn sidecar_path() -> std::io::Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let name = if cfg!(windows) {
        "studio-server.exe"
    } else {
        "studio-server"
    };
    Ok(exe.with_file_name(name))
}

fn spawn_server(app: &tauri::AppHandle, port: u16) -> Result<Child, String> {
    let paths = app.path();
    let root = paths.resource_dir().map_err(|e| e.to_string())?.join("app");
    let data = paths.app_data_dir().map_err(|e| e.to_string())?;
    let work = paths
        .document_dir()
        .map_err(|e| e.to_string())?
        .join("Studio");
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;

    let mut cmd = Command::new(sidecar_path().map_err(|e| e.to_string())?);
    cmd.arg(root.join("server.js"))
        .current_dir(&work)
        .env("STUDIO_APP", "1")
        .env("PORT", port.to_string())
        .env("STUDIO_ROOT", &root)
        .env("STUDIO_DATA", &data)
        .env("STUDIO_WORK", &work)
        .stdin(Stdio::null())
        .stdout(log_file(&data, "server.log"))
        .stderr(log_file(&data, "server.err.log"));
    if let Some(path) = user_path() {
        cmd.env("PATH", path);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .map_err(|e| format!("サーバーを起動できませんでした: {e}"))
}

fn log_file(dir: &Path, name: &str) -> Stdio {
    std::fs::File::create(dir.join(name)).map_or_else(|_| Stdio::null(), Stdio::from)
}

fn show_error(window: &WebviewWindow, message: &str) {
    let js = format!(
        "document.getElementById('msg').textContent = {:?};",
        message
    );
    let _ = window.eval(&js);
}

fn start(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let port = match free_port() {
        Ok(p) => p,
        Err(e) => return show_error(&window, &format!("空いているポートが見つかりません: {e}")),
    };
    match spawn_server(app, port) {
        Ok(child) => *app.state::<Server>().0.lock().unwrap() = Some(child),
        Err(e) => return show_error(&window, &e),
    }
    std::thread::spawn(move || {
        if !wait_for_port(port) {
            return show_error(
                &window,
                "サーバーが起動しませんでした。ログ: アプリのデータフォルダの server.err.log",
            );
        }
        let url = Url::parse(&format!("http://127.0.0.1:{port}/")).expect("固定の形式の URL");
        if let Err(e) = window.navigate(url) {
            show_error(&window, &format!("画面を開けませんでした: {e}"));
        }
    });
}

fn stop(app: &tauri::AppHandle) {
    if let Some(mut child) = app.state::<Server>().0.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

static CHECKING: AtomicBool = AtomicBool::new(false);

// 新しい版を確かめ、あれば更新するか聞く。起動時の確認（manual = false）は、最新のときや
// 確認に失敗したとき（オフラインなど）は何も出さない。設定の「更新を確認」からは結果を必ず伝える
fn check_update(app: tauri::AppHandle, manual: bool) {
    if CHECKING.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        run_update(&app, manual).await;
        CHECKING.store(false, Ordering::SeqCst);
    });
}

async fn run_update(app: &tauri::AppHandle, manual: bool) {
    let update = match app.updater() {
        Ok(updater) => updater.check().await,
        Err(e) => Err(e),
    };
    let update = match update {
        Ok(Some(update)) => update,
        Ok(None) if manual => {
            let now = app.package_info().version.to_string();
            return notify(
                app,
                &format!("いまの版 {now} が最新です。"),
                MessageDialogKind::Info,
            );
        }
        Err(e) if manual => {
            let text = format!("新しい版を確かめられませんでした: {e}");
            return notify(app, &text, MessageDialogKind::Error);
        }
        _ => return,
    };
    let ask = format!(
        "新しい版 {} があります（いまの版は {}）。\n更新して再起動しますか。作業中の依頼は止まります。",
        update.version, update.current_version
    );
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    // 親を付けないと macOS では押す前に「更新する」が返ることがあるので、画面に付けて出す
    let result = app
        .dialog()
        .message(ask)
        .title("Studio の更新")
        .parent(&window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "更新する".into(),
            "あとで".into(),
        ))
        .blocking_show_with_result();
    if !matches!(result, MessageDialogResult::Custom(ref s) if s == "更新する") {
        return;
    }
    let bytes = match update.download(|_, _| {}, || {}).await {
        Ok(b) => b,
        Err(e) => return update_failed(app, &e.to_string()),
    };
    // Windows は install の中でアプリが終わり Exit イベントが来ないので、先にサーバーを止める
    stop(app);
    if let Err(e) = update.install(bytes) {
        update_failed(app, &e.to_string());
    }
    app.restart();
}

#[tauri::command]
fn check_for_update(app: tauri::AppHandle) {
    check_update(app, true);
}

fn notify(app: &tauri::AppHandle, text: &str, kind: MessageDialogKind) {
    let dialog = app.dialog().message(text).title("Studio の更新").kind(kind);
    match app.get_webview_window("main") {
        Some(window) => dialog.parent(&window).blocking_show(),
        None => dialog.blocking_show(),
    };
}

fn update_failed(app: &tauri::AppHandle, reason: &str) {
    notify(
        app,
        &format!("更新できませんでした: {reason}"),
        MessageDialogKind::Error,
    );
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Server(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![check_for_update])
        .setup(|app| {
            start(app.handle());
            check_update(app.handle().clone(), false);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("アプリを初期化できませんでした")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stop(app);
            }
        });
}
