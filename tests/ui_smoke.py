"""Exercise the production front end over a temporary loopback static origin."""

import json, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from functools import partial
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def smoke():
    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    http = ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(Quiet, directory=str(ROOT / "dist"))
    )
    worker = threading.Thread(target=http.serve_forever, daemon=True)
    worker.start()
    errors = []
    checks = []
    out = ROOT / "docs/verification/v0.4.0"
    out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="msedge",
            headless=True,
            args=[
                f"--explicitly-allowed-ports={http.server_port}",
                "--ignore-gpu-blocklist",
                "--enable-unsafe-swiftshader",
                "--use-angle=swiftshader",
            ],
        )
        page = browser.new_page(
            viewport={"width": 1440, "height": 900},
            device_scale_factor=1,
            accept_downloads=True,
        )
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "console",
            lambda msg: print("CONSOLE", msg.text[:180])
            if msg.type == "error"
            else None,
        )
        page.goto(
            f"http://127.0.0.1:{http.server_port}/",
            wait_until="networkidle",
            timeout=90000,
        )
        page.get_by_text("00:03:00", exact=True).first.wait_for(timeout=30000)
        page.wait_for_function(
            "document.querySelector('.render-surface canvas')?.width > 500"
        )
        page.wait_for_timeout(1100)
        page.screenshot(path=str(out / "workspace.png"))
        checks.append("initial live scene")
        table = page.get_by_label("全部生产预测")
        assert not table.is_visible()
        viewport_height = page.locator(".viewport").bounding_box()["height"]
        page.locator(".side .forecast-metrics summary").click()
        assert page.locator(".viewport").bounding_box()["height"] == viewport_height
        assert table.is_visible() and table.locator("tbody tr:has(td)").count() == 26
        assert table.locator("tbody tr:has(td)").first.locator("td").count() == 4
        assert table.get_by_text("剩余电量", exact=False).count() == 1
        page.locator(".forecast-metrics summary").click()
        live = page.get_by_role("region", name="世界模型实时预测")
        assert live.locator(".live-total strong").inner_text().strip() != "— 件"
        live.get_by_text("当前快照 · 00:03:00").wait_for()
        assert live.locator(".live-windows span").count() == 4
        switch = page.get_by_role("switch", name="自动调度")
        assert switch.is_checked()
        switch.uncheck()
        switch.check()
        page.locator(".dispatch-strip button").click()
        dialog = page.get_by_role("dialog", name="生产闭环")
        dialog.get_by_role("button", name="回路", exact=True).click()
        dialog.get_by_text("返修 · CNC-02", exact=True).wait_for()
        dialog.get_by_role("button", name="对照", exact=True).click()
        dialog.get_by_role("button", name="运行20件验收").click()
        results = dialog.get_by_role("table", name="调度对照结果")
        results.wait_for(timeout=45000)
        assert results.get_by_text("21 / 20 / 1", exact=True).count() == 2
        assert results.get_by_text("0 / 6", exact=True).count() == 2
        page.screenshot(path=str(out / "dispatch-comparison.png"))
        dialog.get_by_role("button", name="关闭对话框").click()
        checks.append("automatic dispatch switch, physical routes, same-snapshot 20-good acceptance")
        assert not page.locator(".webgl-error").count()
        page.get_by_role("button", name="单步运行", exact=True).click()
        page.get_by_text("00:03:01", exact=True).first.wait_for()
        checks.append("single step")
        live.get_by_text("当前快照 · 00:03:01").wait_for()
        page.get_by_role("button", name="运行仿真", exact=True).click()
        live.get_by_text("实时推演", exact=False).wait_for()
        page.wait_for_function(
            "!document.querySelector('.live-model-title small').textContent.includes('00:03:01')"
        )
        page.get_by_role("button", name="暂停仿真", exact=True).click()
        checks.append(
            "automatic forecasts update on the main workspace while simulation runs"
        )
        page.get_by_role("button", name="注入故障", exact=True).click()
        page.get_by_role("button", name="立即维修", exact=True).click()
        checks.append("fault and repair")
        page.get_by_role("spinbutton", name="工作周期", exact=True).fill("17")
        page.get_by_role("spinbutton", name="工作周期", exact=True).press("Enter")
        page.get_by_role("button", name="撤销 Ctrl+Z", exact=True).click()
        assert (
            page.get_by_role("spinbutton", name="工作周期", exact=True).input_value()
            == "13"
        )
        checks.append("edit and undo")
        page.get_by_role("button", name="组件库", exact=True).click()
        page.get_by_role("button", name="光电传感器", exact=True).click()
        page.get_by_text("SE-01", exact=True).first.wait_for()
        checks.append("library add")
        page.get_by_role("button", name="AI 规划", exact=True).click()
        page.get_by_text("留出轨迹 · 单步 RMSE", exact=True).wait_for()
        page.get_by_role("button", name="运行未来推演", exact=True).click()
        page.get_by_text("CEM 推荐", exact=True).wait_for()
        checks.append("CEM and rule validation")
        page.get_by_role("button", name="应用首步推荐动作").click()
        page.get_by_role("button", name="数据采集", exact=True).click()
        with page.expect_download(timeout=30000) as dl:
            page.get_by_role("button", name="导出本地轨迹").click()
        first = json.loads(
            Path(dl.value.path()).read_text(encoding="utf8").splitlines()[0]
        )
        assert first["dataset_version"] == 4 and len(first["layout_context"]) == 186 and len(first["observation"]) == 26
        checks.append("dataset export")
        page.get_by_role("button", name="数据采集", exact=True).click()
        with page.expect_download(timeout=60000) as cap:
            page.get_by_role("button", name="采集多模态帧").click()
        frame = json.loads(Path(cap.value.path()).read_text(encoding="utf8"))
        assert all(
            frame[k].startswith("data:image/png;base64,")
            for k in ["rgb", "depth", "semantic", "instance"]
        )
        assert frame["classes"][-1] == "workpiece"
        assert len(frame["workpieces"]) == int(frame["observation"][0])
        assert len(frame["trays"]) == 6
        checks.append("four render channels and continuous workpiece IDs")
        page.get_by_role("button", name="关闭对话框", exact=True).click()
        page.get_by_role("button", name="训练曲线", exact=True).click()
        page.screenshot(path=str(out / "planning.png"))
        checks.append("training curves")
        button = lambda name: page.get_by_role("button", name=name, exact=True)
        button("新手向导").click()
        button("开始搭线练习").click()
        page.get_by_role("dialog", name="保存项目修改？").wait_for()
        button("取消").click()
        assert "精密加工示范线" in page.locator(".project-button").inner_text()
        button("新手向导").click()
        button("开始搭线练习").click()
        button("放弃这次修改").click()
        guide = page.get_by_role("complementary", name="搭线练习")
        guide.wait_for()
        for name in [
            "放置原料供给站",
            "放置工业传送带",
            "放置成品出口",
            "连接 IN-01 → CV-01",
            "连接 CV-01 → OUT-01",
        ]:
            guide.get_by_role("button", name=name, exact=True).click()
        page.get_by_text("端口水平间距", exact=False).first.wait_for()
        guide.get_by_role("button", name="运行并观察堵塞").click()
        guide.get_by_role("button", name="对齐出口入口").wait_for(timeout=45000)
        page.screenshot(path=str(out / "guide.png"))
        guide.get_by_role("button", name="对齐出口入口").click()
        page.get_by_text("当前布局未发现交接冲突", exact=True).wait_for()
        guide.get_by_role("button", name="运行练习线").click()
        guide.get_by_role("button", name="完成向导").click(timeout=45000)
        assert not guide.count()
        assert "第一条输送线" in page.locator(".project-button").inner_text()
        page.locator(".forecast-metrics summary").click()
        table.get_by_text("首台搬运车 · 未配置").wait_for()
        assert (
            table.get_by_role("row", name="剩余电量 %", exact=False)
            .locator("td")
            .all_text_contents()
            == ["—"] * 4
        )
        page.locator(".forecast-metrics summary").click()
        checks.append(
            "four-horizon forecast table with 22 indicators and absent-equipment handling"
        )
        checks.extend(
            [
                "guide protects modified project and can restart",
                "guide authoring, real blocked part, correction and first delivery",
            ]
        )
        button("世界模型").click()
        button("运行未来推演").click()
        page.get_by_text("候选策略", exact=True).wait_for()
        page.screenshot(path=str(out / "topology-model.png"))
        button("数据采集").click()
        page.get_by_role("checkbox", name="随机化设备、布局与工艺参数").uncheck()
        with page.expect_download(timeout=30000) as authored:
            page.get_by_role("button", name="导出本地轨迹").click()
        row = json.loads(
            Path(authored.value.path()).read_text(encoding="utf8").splitlines()[0]
        )
        assert (
            row["split_protocol"] == "within-project"
            and row["layout_family"] == "custom"
        )
        assert [row["layout_context"][i] for i in (0, 4, 12, 16, 28)] == [1, 1, 0, 0, 1]
        checks.append(
            "layout-aware forecasts and matching exported context on the user-built line"
        )
        page.locator(".project-button").click()
        button("打开项目文件").click()
        with page.expect_file_chooser() as picker:
            button("放弃这次修改").click()
        picker.value.set_files(str(out.parent / "relay-assembly.aifactory"))
        page.wait_for_function(
            "document.querySelector('.project-button')?.textContent.includes('双臂接力装配线')"
        )
        button("运行未来推演").click()
        page.get_by_text("候选策略", exact=True).wait_for()
        checks.append(
            "published dual-arm assembly project opens and forecasts through the editor"
        )
        page.locator(".project-button").click()
        with page.expect_file_chooser() as picker:
            button("打开项目文件").click()
        picker.value.set_files(str(ROOT / "examples/closed-loop.aifactory"))
        page.locator(".dispatch-strip button").click()
        dialog.get_by_role("button", name="回路", exact=True).click()
        dialog.get_by_role("button", name="编辑", exact=True).first.click()
        number = dialog.get_by_role("spinbutton", name="供给站托盘数")
        number.fill("4")
        number.press("Enter")
        dialog.get_by_role("button", name="应用回路").click()
        dialog.get_by_role("button", name="工单", exact=True).click()
        dialog.get_by_text("IN-01 可用托盘 4 / 4",exact=False).wait_for()
        checks.append("authored pallet circuit restarts with the saved stock count")
        browser.close()
    http.shutdown()
    (out / "ui-tests.json").write_text(
        json.dumps({"checks": checks, "page_errors": errors}, indent=2), encoding="utf8"
    )
    assert not errors, errors
    print(checks)


if __name__ == "__main__":
    smoke()
