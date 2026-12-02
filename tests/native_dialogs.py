"""Native dialog round-trip; a UI driver enters the displayed unique sample path."""

import json, os, shutil, socket, subprocess, tempfile, time, urllib.request, uuid
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/verification"


def main():
    case = uuid.uuid4().hex
    profile = (
        Path(os.environ["APPDATA"])
        / "studio.aifactory.desktop"
        / "test-profiles"
        / case
    )
    profile.mkdir(parents=True)
    scratch = Path(tempfile.mkdtemp(prefix="factory-dialogs-"))
    dest = scratch / "装配线-往返.aifactory"
    exe = scratch / "AI-Factory-Studio.exe"
    shutil.copy2(ROOT / "release/AI-Factory-Studio.exe", exe)
    print("Test project path", str(dest), flush=True)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {
        **os.environ,
        "AI_FACTORY_TEST_PROFILE": case,
        "WEBVIEW2_USER_DATA_FOLDER": str(scratch / "test-webview"),
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": f"--remote-debugging-address=127.0.0.1 --remote-debugging-port={port}",
    }
    app = subprocess.Popen([str(exe)], cwd=scratch, env=env)
    try:
        for _ in range(100):
            try:
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{port}/json/version", timeout=0.5
                ) as r:
                    if r.status == 200:
                        break
            except OSError:
                time.sleep(0.2)
        with sync_playwright() as pw:
            b = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
            p = b.contexts[0].pages[0]
            p.get_by_text("00:03:00", exact=True).first.wait_for()
            box = p.get_by_role("spinbutton", name="工作周期", exact=True)
            box.fill("19")
            box.press("Enter")
            p.locator(".viewport-head strong").click()
            p.keyboard.press("Control+Shift+s")
            for _ in range(900):
                if dest.exists():
                    break
                if app.poll() is not None:
                    raise AssertionError("Application closed unexpectedly")
                time.sleep(0.4)
            data = json.loads(dest.read_text(encoding="utf8"))
            assert [d for d in data["devices"] if d["id"] == "CNC-01"][0]["cycle"] == 19
            p.keyboard.press("Control+n")
            p.get_by_text("选择设备以查看属性").wait_for()
            p.locator(".viewport-head strong").click()
            p.keyboard.press("Control+o")
            p.get_by_role("button", name="放弃这次修改", exact=True).click()
            p.locator('.tree-row[title="数控加工中心 · CNC-01"]').wait_for(
                timeout=360000
            )
            p.locator('.tree-row[title="数控加工中心 · CNC-01"]').click()
            assert box.input_value() == "19"
            box.fill("21")
            box.press("Enter")
            p.locator(".viewport-head strong").click()
            p.keyboard.press("Control+s")
            p.wait_for_timeout(550)
            data = json.loads(dest.read_text(encoding="utf8"))
            assert [d for d in data["devices"] if d["id"] == "CNC-01"][0]["cycle"] == 21
            p.get_by_role("button", name="关闭软件", exact=True).click()
            app.wait(timeout=15)
            (OUT / "native-dialogs.json").write_text(
                json.dumps(
                    {
                        "native_save_as": True,
                        "native_open": True,
                        "unicode_filename": True,
                        "save_to_selected_path": True,
                        "parameters_roundtrip": [19, 21],
                    }
                )
            )
            print("Native save / open / save verified", flush=True)
    finally:
        if app.poll() is None:
            app.terminate()
            app.wait(timeout=5)


if __name__ == "__main__":
    main()
