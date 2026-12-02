#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};
type Result<T> = std::result::Result<T, String>;
const LIMIT: usize = 24 * 1024 * 1024;

#[derive(Default)]
struct Session(Mutex<Option<PathBuf>>, Mutex<Option<PathBuf>>);
#[derive(Serialize, Deserialize)]
struct Document {
    path: String,
    content: String,
}
fn root(app: &AppHandle) -> Result<PathBuf> {
    let mut p = app.path().app_data_dir().map_err(|e| e.to_string())?;
    if let Ok(name) = std::env::var("AI_FACTORY_TEST_PROFILE") {
        if name.len() == 32 && name.bytes().all(|c| c.is_ascii_hexdigit()) {
            p = p.join("test-profiles").join(name);
        }
    }
    fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    Ok(p)
}
fn atomic(path: &Path, content: &[u8]) -> Result<()> {
    let mut f = tempfile::NamedTempFile::new_in(path.parent().ok_or("文件路径无效")?)
        .map_err(|e| e.to_string())?;
    f.write_all(content)
        .and_then(|_| f.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    f.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}
fn checked_read(p: &Path) -> Result<String> {
    if fs::metadata(p).map_err(|e| e.to_string())?.len() > LIMIT as u64 {
        return Err("项目文件过大".into());
    }
    fs::read_to_string(p).map_err(|e| e.to_string())
}
#[tauri::command]
fn recent(app: AppHandle) -> Result<Vec<String>> {
    let p = root(&app)?.join("recent.json");
    Ok(fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default())
}
fn remember(app: &AppHandle, state: &Session, p: &Path) -> Result<()> {
    let s = p.to_string_lossy().into_owned();
    let mut all = recent(app.clone())?;
    all.retain(|x| x != &s);
    all.insert(0, s);
    all.truncate(10);
    atomic(
        &root(app)?.join("recent.json"),
        &serde_json::to_vec(&all).map_err(|e| e.to_string())?,
    )?;
    *state.0.lock().map_err(|e| e.to_string())? = Some(p.into());
    Ok(())
}
#[tauri::command]
async fn open_project(
    app: AppHandle,
    state: State<'_, Session>,
    index: Option<usize>,
) -> Result<Option<Document>> {
    let p = match index {
        Some(n) => PathBuf::from(recent(app.clone())?.get(n).ok_or("最近项目不存在")?),
        None => match rfd::AsyncFileDialog::new()
            .add_filter("AI Factory 项目", &["aifactory", "json"])
            .pick_file()
            .await
        {
            Some(h) => h.path().to_owned(),
            None => return Ok(None),
        },
    };
    let content = checked_read(&p)?;
    let value: serde_json::Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    if value["version"] != 1 || !value["devices"].is_array() {
        return Err("项目格式或版本无效".into());
    }
    // The frontend validates the graph before adopting a new current path.
    let path = p.to_string_lossy().into_owned();
    *state.1.lock().map_err(|e| e.to_string())? = Some(p);
    Ok(Some(Document { path, content }))
}
#[tauri::command]
fn accept_open(app: AppHandle, state: State<Session>) -> Result<()> {
    let pending = state
        .1
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("没有待打开的项目")?;
    remember(&app, &state, &pending)
}
#[tauri::command]
async fn save_project(
    app: AppHandle,
    state: State<'_, Session>,
    content: String,
    save_as: bool,
) -> Result<Option<String>> {
    if content.len() > LIMIT {
        return Err("项目文件过大".into());
    }
    let current = state.0.lock().map_err(|e| e.to_string())?.clone();
    let p = if !save_as && current.is_some() {
        current.unwrap()
    } else {
        match rfd::AsyncFileDialog::new()
            .add_filter("AI Factory 项目", &["aifactory"])
            .set_file_name("产线.aifactory")
            .save_file()
            .await
        {
            Some(h) => h.path().to_owned(),
            None => return Ok(None),
        }
    };
    atomic(&p, content.as_bytes())?;
    remember(&app, &state, &p)?;
    Ok(Some(p.to_string_lossy().into_owned()))
}
#[tauri::command]
fn detach_project(state: State<Session>) -> Result<()> {
    *state.0.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}
#[tauri::command]
fn recovery(app: AppHandle, content: Option<String>) -> Result<Option<String>> {
    let p = root(&app)?.join("recovery.json");
    if let Some(data) = content {
        if data.len() > LIMIT {
            return Err("恢复文件过大".into());
        }
        atomic(&p, data.as_bytes())?;
        return Ok(None);
    }
    if p.exists() {
        Ok(Some(checked_read(&p)?))
    } else {
        Ok(None)
    }
}
#[tauri::command]
async fn export_data(content: String, kind: String) -> Result<bool> {
    let ext = match kind.as_str() {
        "jsonl" => "jsonl",
        "json" => "json",
        "csv" => "csv",
        _ => return Err("未知文件类型".into()),
    };
    if let Some(h) = rfd::AsyncFileDialog::new()
        .add_filter(ext, &[ext])
        .set_file_name(format!("factory-data.{ext}"))
        .save_file()
        .await
    {
        atomic(h.path(), content.as_bytes())?;
        Ok(true)
    } else {
        Ok(false)
    }
}
mod lab;
fn main() {
    let result = tauri::Builder::default()
        .manage(Session::default())
        .manage(lab::Tunnel::default())
        .invoke_handler(tauri::generate_handler![
            recent,
            open_project,
            accept_open,
            save_project,
            detach_project,
            recovery,
            export_data,
            lab::connect_lab,
            lab::disconnect_lab
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        #[cfg(windows)]
        {
            let msg=format!("AI Factory Studio 启动失败。请检查 Microsoft Edge WebView2 Runtime。\nhttps://developer.microsoft.com/microsoft-edge/webview2/\n{}",e);
            let wide: Vec<u16> = msg.encode_utf16().chain(Some(0)).collect();
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
                    std::ptr::null_mut(),
                    wide.as_ptr(),
                    windows_sys::core::w!("AI Factory Studio"),
                    16,
                );
            }
        }
        eprintln!("{e}");
        std::process::exit(1);
    }
}
