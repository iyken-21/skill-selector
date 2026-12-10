// リリース版の Windows でコンソール窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, Url, WebviewWindow};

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
#[cfg(target_os = "macos")]
fn user_path() -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let out = Command::new(shell)
        .args(["-lic", "printf '__PATH__%s__PATH__' \"$PATH\""])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    text.split("__PATH__").nth(1).map(str::to_owned)
}

#[cfg(not(target_os = "macos"))]
fn user_path() -> Option<String> {
    None
}

fn sidecar_path() -> std::io::Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let name = if cfg!(windows) { "studio-server.exe" } else { "studio-server" };
    Ok(exe.with_file_name(name))
}

fn spawn_server(app: &tauri::AppHandle, port: u16) -> Result<Child, String> {
    let paths = app.path();
    let root = paths.resource_dir().map_err(|e| e.to_string())?.join("app");
    let data = paths.app_data_dir().map_err(|e| e.to_string())?;
    let work = paths.document_dir().map_err(|e| e.to_string())?.join("Studio");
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
    cmd.spawn().map_err(|e| format!("サーバーを起動できませんでした: {e}"))
}

fn log_file(dir: &Path, name: &str) -> Stdio {
    std::fs::File::create(dir.join(name)).map_or_else(|_| Stdio::null(), Stdio::from)
}

fn show_error(window: &WebviewWindow, message: &str) {
    let js = format!("document.getElementById('msg').textContent = {:?};", message);
    let _ = window.eval(&js);
}

fn start(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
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
            return show_error(&window, "サーバーが起動しませんでした。ログ: アプリのデータフォルダの server.err.log");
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

fn main() {
    tauri::Builder::default()
        .manage(Server(Mutex::new(None)))
        .setup(|app| {
            start(app.handle());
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
