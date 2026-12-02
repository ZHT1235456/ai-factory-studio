use crate::{root, Result};
use serde::{Deserialize, Serialize};
use std::{
    net::{TcpListener, TcpStream},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, State};
#[derive(Default)]
pub struct Tunnel(Mutex<Option<Child>>);
impl Drop for Tunnel {
    fn drop(&mut self) {
        if let Ok(child) = self.0.get_mut() {
            if let Some(p) = child.as_mut() {
                let _ = p.kill();
                let _ = p.wait();
            }
        }
    }
}
#[derive(Deserialize)]
struct Profile {
    alias: String,
    port: u16,
    token: String,
}
#[derive(Serialize)]
pub struct Connection {
    url: String,
    token: String,
}
#[tauri::command]
pub fn disconnect_lab(tunnel: State<Tunnel>) -> Result<()> {
    if let Some(mut child) = tunnel.0.lock().map_err(|e| e.to_string())?.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    Ok(())
}
#[tauri::command]
pub async fn connect_lab(
    app: AppHandle,
    tunnel: State<'_, Tunnel>,
    alias: Option<String>,
) -> Result<Connection> {
    let p = root(&app)?.join("lab.json");
    let config: Profile = serde_json::from_str(
        &std::fs::read_to_string(p).map_err(|_| "本机尚未配置实验室连接，可使用手动 SSH 隧道")?,
    )
    .map_err(|e| e.to_string())?;
    let alias = alias.unwrap_or(config.alias);
    if !["lab-zht", "lab-zht-wifi"].contains(&alias.as_str())
        || config.port == 0
        || config.token.len() < 24
    {
        return Err("实验室配置无效".into());
    }
    let local = TcpListener::bind(("127.0.0.1", 0))
        .and_then(|s| s.local_addr())
        .map_err(|e| e.to_string())?
        .port();
    let bind = format!("127.0.0.1:{local}:127.0.0.1:{}", config.port);
    let mut cmd = Command::new("ssh.exe");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .args([
            "-N",
            "-T",
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "ConnectTimeout=6",
            "-o",
            "ExitOnForwardFailure=yes",
            "-o",
            "ServerAliveInterval=30",
            "-L",
            &bind,
            &alias,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let ready = tauri::async_runtime::spawn_blocking(move || {
        for _ in 0..75 {
            if child.try_wait().ok().flatten().is_some() {
                return Err("SSH 隧道启动失败，请检查校园网或 WiFi_609".to_owned());
            }
            if TcpStream::connect(("127.0.0.1", local)).is_ok() {
                return Ok(child);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
        Err("SSH 连接超时".into())
    })
    .await
    .map_err(|e| e.to_string())??;
    let mut guard = tunnel.0.lock().map_err(|e| e.to_string())?;
    if let Some(mut old) = guard.replace(ready) {
        let _ = old.kill();
        let _ = old.wait();
    }
    Ok(Connection {
        url: format!("http://127.0.0.1:{local}"),
        token: config.token,
    })
}
