"""Launch the released Windows PE in an empty directory. CDP is enabled only in the child."""

import argparse, ctypes, hashlib, json, os, shutil, socket, struct, subprocess, tempfile, time, urllib.request, uuid
from ctypes import wintypes as W
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/verification" / ("v" + json.loads((ROOT / "package.json").read_text())["version"])


def check_image(path):
    with path.open("rb") as f:
        assert f.read(2) == b"MZ"
        f.seek(60)
        pe = struct.unpack("<I", f.read(4))[0]
        f.seek(pe)
        assert (
            f.read(4) == b"PE\x00\x00" and struct.unpack("<H", f.read(2))[0] == 0x8664
        )


def invoke(page, name):
    return page.evaluate("(name)=>window.__TAURI_INTERNALS__.invoke(name)", name)


def decorated(pid):
    user32 = ctypes.windll.user32
    found = []

    @ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    def visit(hwnd, _):
        owner = W.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(hwnd):
            style = user32.GetWindowLongW(hwnd, -16)
            found.append(bool(style & 0x00C00000 and style & 0x00040000))
        return True

    user32.EnumWindows(visit, 0)
    return any(found)


def verify(exe, online):
    check_image(exe)
    OUT.mkdir(parents=True, exist_ok=True)
    profile = uuid.uuid4().hex
    appdata = Path(os.environ["APPDATA"]) / "studio.aifactory.desktop"
    user = appdata / "test-profiles" / profile
    user.mkdir(parents=True, exist_ok=False)
    if online and (appdata / "lab.json").is_file():
        shutil.copyfile(appdata / "lab.json", user / "lab.json")
    checks = {}
    errors = []
    with (
        tempfile.TemporaryDirectory(prefix="factory-isolated-") as folder,
        tempfile.TemporaryDirectory(
            prefix="factory-webview-", ignore_cleanup_errors=True
        ) as web,
    ):
        only = Path(folder) / "AI-Factory-Studio.exe"
        shutil.copy2(exe, only)
        assert list(Path(folder).iterdir()) == [only]
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = {
            **os.environ,
            "AI_FACTORY_TEST_PROFILE": profile,
            "WEBVIEW2_USER_DATA_FOLDER": web,
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1",
        }
        app = subprocess.Popen([str(only)], cwd=folder, env=env)
        try:
            for _ in range(120):
                if app.poll() is not None:
                    raise RuntimeError("EXE exited at startup")
                try:
                    with urllib.request.urlopen(
                        f"http://127.0.0.1:{port}/json/version", timeout=0.5
                    ) as r:
                        if r.status == 200:
                            break
                except OSError:
                    time.sleep(0.25)
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
                context = browser.contexts[0]
                page = (
                    context.pages[0]
                    if context.pages
                    else context.wait_for_event("page")
                )
                page.set_default_timeout(20000)
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                page.get_by_text("00:00:00", exact=True).first.wait_for()
                live = page.get_by_role("region", name="世界模型实时预测")
                live.get_by_text("当前快照 · 00:00:00").wait_for()
                assert live.locator(".live-total strong").inner_text().strip() != "— 件"
                checks["native_main_forecast"] = True
                from ui_smoke import vehicle_workflow
                vehicle_workflow(page, model_shot=OUT / "vehicle-jepa.png")
                checks["native_vehicle_line_and_checkpoint"] = True
                checks["native_vehicle_256_delivered"] = 24
                expect(page.locator(".project-button")).to_contain_text("汽车变速器")
                strip = page.get_by_role("region", name="隔圈分规格预测")
                expect(strip).to_contain_text("3.70 mm")
                strip.get_by_role("button").click()
                drawing = page.get_by_role("dialog", name="隔圈图纸与测厚")
                drawing.get_by_role("button", name="GS-370 · 3.700 mm").click()
                expect(drawing.get_by_role("img")).to_have_attribute("aria-label", "GS-370 隔圈试制图，外径 96，内径 62，厚度 3.700 毫米")
                drawing.get_by_role("button", name="关闭对话框").click()
                page.get_by_role("button", name="查看工单与闭环").click()
                circulation = page.get_by_role("dialog", name="生产闭环")
                circulation.get_by_role("button", name="对照", exact=True).click()
                circulation.get_by_role("button", name="运行 20＋8 件示例").click()
                trial = circulation.get_by_role("table", name="隔圈插单排程对照")
                expect(trial).to_contain_text("1890 / 429 s", timeout=30000)
                circulation.get_by_role("button", name="关闭对话框").click()
                checks["native_spacer_drawings_forecast_and_rush_replay"] = True
                cell = page.get_by_role("button", name="聚焦移载台 TR-01")
                cell.click()
                expect(page.locator(".identity strong")).to_have_text("顶升链分流台")
                page.locator(".sort-lanes summary").click()
                expect(page.get_by_role("table", name="分拣支线实况")).to_contain_text("CNC-03")
                page.locator(".sort-lanes summary").click()
                checks["native_transfer_table"] = True
                page.get_by_role("button", name="人工停机", exact=True).click()
                expect(cell).to_contain_text("移载台停机")
                page.get_by_role("button", name="恢复设备", exact=True).click()
                expect(cell).to_contain_text("等待来料")
                checks["native_transfer_table_stop_and_resume"] = True
                table = page.get_by_label("全部生产预测")
                assert not table.is_visible()
                page.locator(".side .forecast-metrics summary").click()
                assert (
                    table.is_visible()
                    and table.locator("tbody tr:has(td)").count() == 27
                )
                expect(page.get_by_label("未来48秒入口平均排队")).to_contain_text("B 线")
                checks["native_forecast_details"] = True
                page.locator(".side .forecast-metrics summary").click()
                page.get_by_role("button", name="新手向导", exact=True).click()
                page.get_by_role("button", name="开始搭线练习").wait_for()
                page.get_by_role("button", name="返回工作台").click()
                page.get_by_role("button", name="查看物理检查").click()
                page.get_by_text("当前布局未发现交接冲突", exact=True).wait_for()
                page.get_by_role("button", name="场景树", exact=True).click()
                checks["native_guide_and_physical_checks"] = True
                checks["origin"] = page.url
                assert page.url.startswith(
                    ("http://tauri.localhost", "https://tauri.localhost")
                )
                assert invoke(page, "plugin:window|is_fullscreen") is True
                checks["native_fullscreen_at_launch"] = True
                assert not page.locator(".webgl-error").count()
                page.screenshot(path=str(OUT / "desktop.png"))
                page.keyboard.press("Escape")
                page.wait_for_function(
                    "async()=>!(await window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen'))"
                )
                for _ in range(15):
                    if decorated(app.pid):
                        break
                    time.sleep(0.1)
                assert decorated(app.pid)
                checks["windowed_with_decorations"] = True
                page.keyboard.press("F11")
                page.wait_for_function(
                    "async()=>await window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen')"
                )
                assert page.get_by_text("00:00:00", exact=True).count() > 0
                checks["fullscreen_preserves_clock"] = True
                page.get_by_role("button", name="单步运行", exact=True).click()
                page.get_by_role("button", name="下达并单步").click()
                page.get_by_text("00:00:01", exact=True).first.wait_for()
                page.get_by_role("button", name="运行仿真", exact=True).click()
                page.get_by_role("button", name="生产工单", exact=True).click()
                dialog = page.get_by_role("dialog", name="生产工单")
                dialog.get_by_role("spinbutton", name="目标数量（件）").fill("24")
                dialog.get_by_role("button", name="应用调整").click()
                expect(page.get_by_role("button", name="查看工单与闭环")).to_contain_text("/ 24")
                page.get_by_role("button", name="暂停仿真", exact=True).click()
                checks["native_order_gate_and_live_edit"] = True
                checks["offline_playback"] = True
                page.get_by_role("button", name="世界模型", exact=True).click()
                page.get_by_text("留出轨迹 · 单步 RMSE", exact=True).wait_for()
                page.get_by_text("circulation-v4-cpu", exact=False).first.wait_for()
                page.get_by_role("button", name="运行未来推演", exact=True).click()
                page.get_by_text("候选策略", exact=True).wait_for()
                checks["offline_checkpoint_inference"] = True
                checks["offline_topology_checkpoint"] = True
                if online:
                    page.get_by_role("button", name="实验室连接", exact=True).click()
                    page.get_by_role("button", name="连接实验室", exact=True).click()
                    page.get_by_text("dell", exact=True).wait_for(timeout=30000)
                    page.get_by_text("GPU 3", exact=True).wait_for()
                    checks["authenticated_ssh_gpu_status"] = True
                    page.get_by_role("button",name="加载 topology-v3-cpu",exact=True).click()
                    page.get_by_role("button", name="关闭对话框", exact=True).click()
                    page.get_by_role("checkbox", name="同时运行服务器检查点").check()
                    page.get_by_role("button", name="运行未来推演", exact=True).click()
                    page.get_by_text("远端 topology-v3-cpu", exact=False).wait_for(
                        timeout=30000
                    )
                    checks["native_remote_topology_forecast"] = True
                    page.get_by_role("button", name="实验室连接", exact=True).click()
                    page.get_by_role(
                        "button", name="断开实验室连接", exact=True
                    ).click()
                    page.get_by_role("button", name="关闭对话框", exact=True).click()
                page.get_by_role("button", name="仿真工作台", exact=True).click()
                page.get_by_role("spinbutton", name="工作周期", exact=True).fill("18")
                page.get_by_role("spinbutton", name="工作周期", exact=True).press(
                    "Enter"
                )
                page.wait_for_timeout(750)
                recovery = user / "recovery.json"
                saved = json.loads(recovery.read_text(encoding="utf8"))
                assert saved["dirty"] and saved["p"]["order"] == 24
                assert saved["p"]["orders"][0]["drawing"] == "GS-350"
                assert [(o["id"], o["quantity"]) for o in saved["p"]["orders"]] == [("WO-20", 24)]
                checks["native_autosave"] = True
                page.get_by_role("button", name="关闭软件", exact=True).click()
                page.get_by_role("dialog", name="保存项目修改？").wait_for()
                page.get_by_role("button", name="取消", exact=True).click()
                checks["unsaved_close_guard"] = True
                page.get_by_role("button", name="关闭软件", exact=True).click()
                page.get_by_role("button", name="放弃这次修改", exact=True).click()
                app.wait(timeout=15)
                checks["native_exit"] = app.returncode == 0
        finally:
            if app.poll() is None:
                app.terminate()
                app.wait(timeout=10)
            # Remove this invocation's test credential before retaining a failure trace.
            (user / "lab.json").unlink(missing_ok=True)
        checks["isolated_directory_files"] = sorted(
            v.name for v in Path(folder).iterdir()
        )
    checks["sha256"] = hashlib.sha256(exe.read_bytes()).hexdigest()
    checks["page_errors"] = errors
    (OUT / "native-tests.json").write_text(
        json.dumps(checks, indent=2, ensure_ascii=False), encoding="utf8"
    )
    assert not errors, errors
    print(json.dumps(checks, ensure_ascii=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("exe", type=Path)
    parser.add_argument("--online", action="store_true")
    a = parser.parse_args()
    verify(a.exe.resolve(), a.online)
