"""Exercise the production front end over a temporary loopback static origin."""

import json, os, re, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from functools import partial
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def replay_controls(page):
    button = lambda name: page.get_by_role('button', name=name, exact=True)
    switch = page.get_by_role('switch', name='自动调度')
    slider = page.get_by_role('slider', name='仿真回放时间')
    clock = page.locator('.terminal-head > code')
    button('重置仿真').click()
    if not switch.is_checked():
        switch.click()
        expect(switch).to_be_checked()
    button('单步运行').click()
    button('下达并单步').click()
    expect(clock).to_have_text('00:00:01')
    button('单步运行').click()
    expect(clock).to_have_text('00:00:02')
    switch.click()
    expect(switch).not_to_be_checked()
    button('单步运行').click()
    expect(clock).to_have_text('00:00:03')

    page.locator('.project-button').click()
    name = page.get_by_label('项目名称', exact=True)
    name.fill(name.input_value() + ' · 回放')
    name.press('Tab')
    button('关闭对话框').click()
    expect(clock).to_have_text('00:00:03')
    expect(switch).to_be_enabled()
    expect(slider).to_have_attribute('min', '0')
    expect(slider).to_have_attribute('max', '3')

    for key, stamp, enabled in [('Home', '00:00:00', True), ('End', '00:00:03', False)]:
        slider.press(key)
        expect(clock).to_have_text(stamp)
        if enabled:
            expect(switch).to_be_checked()
        else:
            expect(switch).not_to_be_checked()
        with page.expect_download() as saved:
            button('保存项目 Ctrl+S').click()
        project = json.loads(Path(saved.value.path()).read_text(encoding='utf8'))
        assert project.get('autoDispatch', False) == enabled, '保存的调度方式与回放画面不符'

    slider.press('Home')
    slider.press('ArrowRight')
    expect(clock).to_have_text('00:00:01')
    button('注入故障').click()
    expect(button('立即维修')).to_be_visible()
    expect(slider).to_have_attribute('max', '1')
    slider.press('End')
    expect(clock).to_have_text('00:00:01')
    button('单步运行').click()
    expect(clock).to_have_text('00:00:02')
    expect(button('立即维修')).to_be_visible()
    button('立即维修').click()
    expect(button('注入故障')).to_be_visible()
    button('人工停机').click()
    expect(button('恢复设备')).to_be_visible()
    button('注入故障').click()
    button('立即维修').click()
    expect(button('注入故障')).to_be_visible()
    expect(button('恢复设备')).to_be_visible()
    button('恢复设备').click()


def recover_unsaved_project(page):
    button = lambda name: page.get_by_role('button', name=name, exact=True)
    current, previous = '当前未保存的产线', '恢复文件中的产线'
    page.locator('.project-button').click()
    field = page.get_by_label('项目名称', exact=True)
    field.fill(current)
    field.press('Tab')
    button('关闭对话框').click()
    key = 'factory-studio-recovery-v1'
    page.wait_for_function('([k,n]) => JSON.parse(localStorage.getItem(k))?.p.name === n', arg=[key,current])
    # Supply an older intact recovery record, as can occur between an edit and its autosave.
    page.evaluate('([k,n]) => {const d=JSON.parse(localStorage.getItem(k)); d.p.name=n; localStorage.setItem(k, JSON.stringify(d));}', [key,previous])
    button('工作台设置').click()
    button('恢复自动保存').click()
    button('取消').click()
    expect(page.get_by_role('heading', level=1)).to_have_text(current)
    button('工作台设置').click()
    button('恢复自动保存').click()
    with page.expect_download() as saved:
        button('保存并继续').click()
    assert json.loads(Path(saved.value.path()).read_text(encoding='utf8'))['name'] == current
    expect(page.get_by_role('heading', level=1)).to_have_text(previous)
    page.wait_for_function('([k,n]) => JSON.parse(localStorage.getItem(k))?.p.name === n', arg=[key,previous])


def order_workflow(page, out, settlement_timeout=65000):
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    dialog = page.get_by_role("dialog", name="生产工单")
    clock = page.locator(".terminal-head > code")
    summary = page.get_by_role("button", name="查看工单与闭环")
    target = "目标数量（件）"
    button("重置仿真").click()
    button("开工填单").wait_for()
    page.get_by_label("时间倍率").select_option("1")
    page.locator(".viewport-head strong").click()
    page.keyboard.press("Space")
    dialog.get_by_role("spinbutton", name=target).fill("9")
    button("取消").click()
    assert clock.inner_text() == "00:00:00"
    assert "/ 20" in summary.inner_text()
    button("开工填单").click()
    first = dialog.get_by_role("group").first
    first.get_by_role("textbox", name="工单号").fill("试制-A")
    first.get_by_role("spinbutton", name=target).fill("8")
    first.get_by_role("spinbutton", name="可投料时间（秒）").fill("30")
    page.screenshot(path=str(out / "order-start.png"))
    button("下达并开工").click()
    button("暂停仿真").click()
    assert "在制 0" in page.locator(".dispatch-strip").inner_text()
    page.get_by_label("时间倍率").select_option("8")
    button("运行仿真").click()
    page.wait_for_function("Number(document.querySelector('.kpis > div:nth-child(2) b').innerText.match(/\\d+/)[0]) >= 2")
    button("生产工单").click()
    stamp = clock.inner_text()
    page.wait_for_function("v => document.querySelector('.terminal-head > code').textContent !== v", arg=stamp)
    assert first.get_by_role("textbox", name="工单号").get_attribute("readonly") is not None
    first.get_by_role("spinbutton", name=target).fill("1")
    button("应用调整").click()
    expect(dialog.get_by_role("alert")).to_contain_text("目标至少")
    first.get_by_role("spinbutton", name=target).fill("12")
    button("添加工单").click()
    rush = dialog.get_by_role("group").nth(1)
    rush.get_by_role("textbox", name="工单号").fill("RUSH")
    rush.get_by_role("spinbutton", name=target).fill("2")
    rush.get_by_role("spinbutton", name="优先级（0–10）").fill("10")
    page.screenshot(path=str(out / "order-live.png"))
    button("应用调整").click()
    expect(summary).to_contain_text("/ 14")
    button("暂停仿真").click()
    button("运行仿真").wait_for()
    paused = clock.inner_text()
    button("生产工单").click()
    first.get_by_role("spinbutton", name=target).fill("13")
    button("应用调整").click()
    expect(summary).to_contain_text("/ 15")
    assert clock.inner_text() == paused and button("运行仿真").is_visible()
    button("撤销 Ctrl+Z").click()
    expect(summary).to_contain_text("/ 14")
    button("重做 Ctrl+Y").click()
    expect(summary).to_contain_text("/ 15")
    assert clock.inner_text() == paused
    slider = page.get_by_role("slider", name="仿真回放时间")
    slider.press("Home")
    expect(summary).to_contain_text("/ 8")
    assert clock.inner_text() == "00:00:00"
    slider.press("End")
    expect(summary).to_contain_text("/ 15")
    assert clock.inner_text() == paused
    page.get_by_label("时间倍率").select_option("64")
    button("运行仿真").click()
    button("追加工单").wait_for(timeout=settlement_timeout)
    assert "15 / 15" in summary.inner_text()
    expect(page.locator('.live-windows span')).to_have_text(['0.0'] * 4)
    page.screenshot(path=str(out / 'completed-order.png'))
    button("追加工单").click()
    button("添加工单").click()
    button("追加并开工").click()
    expect(dialog).not_to_be_visible()
    expect(summary).to_contain_text("16 / 16", timeout=65000)
    button("追加工单").wait_for(timeout=65000)
    button("重置仿真").click()
    button("开工填单").wait_for()
    assert "0 / 16" in summary.inner_text()
    assert clock.inner_text() == "00:00:00"
    with page.expect_download() as saved:
        button("保存项目 Ctrl+S").click()
    project = json.loads(Path(saved.value.path()).read_text(encoding="utf8"))
    assert project["order"] == 16
    assert [(o["id"], o["quantity"]) for o in project["orders"]] == [("试制-A", 13), ("RUSH", 2), ("WO-1", 1)]


def vehicle_workflow(page, out=None, model_shot=None):
    def button(name):
        return page.get_by_role("button", name=name, exact=True)
    def shot(name):
        if out:
            page.screenshot(path=str(out / name))
    board=page.get_by_role("dialog",name="整车总装与配套")
    strip=page.get_by_role("region",name="整车总装概况")
    opener=strip.get_by_role("button")
    expect(page.locator(".project-button")).to_contain_text("整车总装工厂")
    expect(strip).to_contain_text("预计待料")
    opener.click()
    supplies=board.get_by_role("table",name="八路模块配套")
    expect(supplies.locator("tbody tr")).to_have_count(8)
    button("暂停动力电池包备料").click()
    button("恢复动力电池包备料").click()
    button("主线工位").click()
    expect(board.locator(".vehicle-route li")).to_have_count(14)
    button("关闭对话框").click()
    button("单步运行").click()
    expect(page.get_by_label("目标数量（辆）")).to_have_value("24")
    button("下达并单步").click()
    expect(page.locator(".terminal-head > code")).to_have_text("00:00:01")
    opener.click()
    button("推进到首辆装上车轮").click()
    expect(button("推进到首辆装上车轮")).to_have_count(0,timeout=60000)
    shot("vehicle-supply.png")
    button("查看线上首车").click()
    expect(board.locator(".traveler-head")).to_contain_text("EV-00001")
    expect(board.locator(".vehicle-build-sheet [data-fitted=true]")).to_have_count(8)
    shot("vehicle-traveler.png")
    button("关闭对话框").click()
    shot("vehicle-line.png")
    opener.click()
    button("查看线上首车").click()
    board.get_by_role("button",name="定位这辆车").click()
    expect(page.locator(".identity strong")).to_have_text("四轮紧固")
    page.wait_for_timeout(200)
    shot("vehicle-built.png")
    button("世界模型").click()
    panel = page.locator(".vehicle-model")
    expect(panel).to_contain_text("JEPA · 256 维")
    expect(panel).to_contain_text("1600 / 200 / 200")
    expect(panel).to_contain_text("0.059 辆")
    button("比较三种节拍").click()
    result=page.get_by_label("整车节拍对照")
    expect(result).to_contain_text("JEPA 调度",timeout=30000)
    expect(result).to_contain_text("复演")
    shot("vehicle-jepa.png")
    if model_shot:
        page.screenshot(path=str(model_shot))
    button("AI 规划").click()
    button("采用额定节拍").click()
    expect(page.get_by_role("switch",name="自动调度")).not_to_be_checked()
    button("比较三种节拍").click()
    button("启用滚动调度").click()
    expect(page.get_by_role("switch",name="自动调度")).to_be_checked()
    button("训练曲线").click()
    expect(page.get_by_label("交付误差、待料误差、在制误差 曲线")).to_be_visible()
    button("时间轴").click()
    button("仿真工作台").click()
    page.get_by_label("时间倍率").select_option("64")
    button("运行仿真").click()
    button("追加工单").wait_for(timeout=180000)
    expect(page.locator(".dispatch-strip")).to_contain_text("24 / 24")
    expect(page.locator(".live-windows span")).to_have_text(["0.0"] * 4)
    expect(strip).to_contain_text("预计在制 0.0 辆")
    page.get_by_label("时间倍率").select_option("1")
    page.locator(".project-button").click()
    button("变速器隔圈示例").click()
    guard=page.get_by_role("dialog",name="保存项目修改？")
    if guard.is_visible():
        button("放弃这次修改").click()
    expect(page.locator(".project-button")).to_contain_text("汽车变速器")
    expect(page.locator(".terminal-head > code")).to_have_text("00:00:00")


def spacer_workflow(page, out, checks):
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    order = page.get_by_role("dialog", name="生产工单")
    circulation = page.get_by_role("dialog", name="生产闭环")
    drawing = page.get_by_role("dialog", name="隔圈图纸与测厚")
    clock = page.locator(".terminal-head > code")
    expect(page.locator(".project-button")).to_contain_text("汽车变速器")
    strip = page.get_by_role("region", name="隔圈分规格预测")
    expect(strip).to_contain_text("3.50 mm")
    expect(strip).to_contain_text("3.70 mm")
    page.locator(".side .forecast-metrics summary").click()
    expect(page.get_by_label("未来48秒入口平均排队")).to_contain_text("A 线")
    expect(page.get_by_role("rowheader", name="GS-370 件")).to_be_visible()
    page.locator(".side .forecast-metrics summary").click()
    strip.get_by_role("button").click()
    drawing.get_by_role("button", name="GS-370 · 3.700 mm").click()
    expect(drawing.get_by_role("img")).to_have_attribute("aria-label", re.compile(r"3\.700"))
    button("关闭对话框").click()

    button("单步运行").click()
    expect(order.get_by_label("隔圈图号")).to_have_value("GS-350")
    button("添加 3.70 mm 急单").click()
    rush = order.get_by_role("group").nth(1)
    expect(rush.get_by_label("隔圈图号")).to_have_value("GS-370")
    expect(rush.get_by_label("目标数量（件）")).to_have_value("8")
    expect(rush.get_by_label("优先级（0–10）")).to_have_value("9")
    rush.get_by_label("前置工单").select_option("WO-20")
    button("取消").click()
    checks.append("two drawing specifications, rush order draft and conditional release")

    page.get_by_role("button", name="查看工单与闭环").click()
    circulation.get_by_role("button", name="对照", exact=True).click()
    button("运行 20＋8 件示例").click()
    table = circulation.get_by_role("table", name="隔圈插单排程对照")
    row = table.get_by_role("row", name=re.compile("急单交付"))
    expect(row).to_contain_text("1405 / 0 s", timeout=30000)
    expect(row).to_contain_text("1890 / 429 s")
    page.screenshot(path=str(out / "spacer-rush.png"))
    button("关闭对话框").click()
    expect(clock).to_have_text("00:00:00")
    checks.append("offline JEPA rush trial replays both schedules without advancing the workspace")

    button("单步运行").click()
    button("下达并单步").click()
    expect(clock).to_have_text("00:00:01")
    button("单步运行").evaluate("el => { for (let i=0; i<179; i++) el.click(); }")
    expect(clock).to_have_text("00:03:00", timeout=90000)
    strip.get_by_role("button").click()
    records = drawing.get_by_role("table", name="隔圈测厚记录")
    records.locator("tbody button").first.click()
    expect(drawing.locator(".spacer-reading")).to_contain_text("WO-20")
    expect(drawing.locator(".spacer-reading")).to_contain_text("mm")
    page.screenshot(path=str(out / "spacer-drawing.png"))
    button("关闭对话框").click()
    page.get_by_role("button", name="聚焦移载台 TR-01").click()
    page.screenshot(path=str(out / "spacer-live.png"))
    checks.append("part number, work order, dimensioned technical drawing and inspection history at 180 seconds")

    page.get_by_role("button", name="查看工单与闭环").click()
    circulation.get_by_role("button", name="对照", exact=True).click()
    button("比较当前工单插单").click()
    expect(table).to_contain_text("急单交付", timeout=30000)
    button("采用B 线先换型").click()
    button("生产工单").click()
    groups = order.get_by_role("group")
    expect(groups).to_have_count(2)
    expect(groups.first.get_by_label("隔圈图号")).to_be_disabled()
    expect(groups.nth(1).get_by_label("隔圈图号")).to_have_value("GS-370")
    expect(groups.nth(1).get_by_label("TR-01 分拣去向")).to_have_value("B-IN")
    button("取消").click()
    expect(clock).to_have_text("00:03:00")
    checks.append("applying a live plan updates the real order and keeps its issued drawing locked")
    page.locator(".project-button").click()
    button("通用双线加工示例").click()
    button("放弃这次修改").click()
    expect(clock).to_have_text("00:00:00")
    expect(page.locator(".project-button")).to_contain_text("精密加工示范线")


def smoke():
    # Exercise the same graphics path as the packaged app. CI can select a software WebGL backend.
    angle = os.environ.get("AIFACTORY_TEST_ANGLE")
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
    out = ROOT / "docs/verification" / ("v" + json.loads((ROOT / "package.json").read_text())["version"])
    out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="msedge",
            headless=True,
            args=[
                f"--explicitly-allowed-ports={http.server_port}",
                "--ignore-gpu-blocklist",
                "--enable-unsafe-swiftshader",
                *([f"--use-angle={angle}"] if angle else []),
            ],
        )
        page = browser.new_page(
            viewport={"width": 1440, "height": 900},
            device_scale_factor=1,
            accept_downloads=True,
        )
        if angle == "swiftshader":
            # Software rasterization can delay DOM delivery while a complete scene is being drawn.
            page.set_default_timeout(90000)
            expect.set_options(timeout=30000)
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
        page.get_by_text("00:00:00", exact=True).first.wait_for(timeout=30000)
        page.wait_for_function(
            "document.querySelector('.render-surface canvas')?.width > 500"
        )
        page.wait_for_timeout(1100)
        page.screenshot(path=str(out / "workspace.png"))
        checks.append("initial live scene")
        vehicle_workflow(page, out)
        checks.extend(["vehicle assembly template, 14 ordered stations and eight independent sequenced supplies",
                       "actual body with eight serialized kits at wheel installation and matching camera target",
                       "vehicle JEPA predicts and compares three schedules from a live production snapshot"])
        spacer_workflow(page, out, checks)
        table = page.get_by_label("全部生产预测")
        assert not table.is_visible()
        viewport_height = page.locator(".viewport").bounding_box()["height"]
        page.locator(".side .forecast-metrics summary").click()
        assert page.locator(".viewport").bounding_box()["height"] == viewport_height
        assert table.is_visible() and table.locator("tbody tr:has(td)").count() == 25
        assert table.locator("tbody tr:has(td)").first.locator("td").count() == 4
        assert table.get_by_text("剩余电量", exact=False).count() == 1
        page.locator(".forecast-metrics summary").click()
        live = page.get_by_role("region", name="世界模型实时预测")
        assert live.locator(".live-total strong").inner_text().strip() != "— 件"
        live.get_by_text("当前快照 · 00:00:00").wait_for()
        assert live.locator(".live-windows span").count() == 4
        switch = page.get_by_role("switch", name="自动调度")
        style = live.evaluate("""el => {
            const read = (node, property) => getComputedStyle(node)[property];
            const swatch = document.createElement('span');
            el.appendChild(swatch);
            const token = name => { swatch.style.color = 'var(' + name + ')'; return read(swatch, 'color'); };
            const amber = token('--amber'), panel = token('--panel'), bg = token('--bg');
            swatch.remove();
            const strip = el.parentElement.querySelector('.dispatch-strip');
            return [read(el, 'backgroundColor') === panel, read(el, 'backgroundImage') === 'none',
                read(el.querySelector('.live-total strong'), 'color') === amber,
                read(strip, 'backgroundColor') === bg, read(strip.querySelector('input'), 'accentColor') === amber,
                read(el.parentElement.querySelector('.forecast-metrics'), 'backgroundColor') === panel];
        }""")
        assert all(style), style
        checks.append('forecast, dispatch and detail panels use the workstation surfaces and amber accent')
        splitter = page.locator('.vsplit').last
        def resize_panel(dx):
            box = splitter.bounding_box()
            x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x + dx, y)
            page.mouse.up()

        normal_width = live.bounding_box()['width']
        resize_panel(normal_width - 170)
        assert abs(live.bounding_box()['width'] - 170) < 1
        title = live.locator('.live-model-title').bounding_box()
        total = live.locator('.live-total').bounding_box()
        assert title['y'] + title['height'] <= total['y']
        assert live.evaluate('el => el.scrollWidth <= el.clientWidth')
        resize_panel(170 - normal_width)
        assert abs(live.bounding_box()['width'] - normal_width) < 1
        checks.append('forecast label and reading fit the narrowest sidebar')
        assert switch.is_checked()
        switch.click()
        expect(switch).not_to_be_checked()
        switch.click()
        expect(switch).to_be_checked()
        page.get_by_role("button", name="查看工单与闭环").click()
        dialog = page.get_by_role("dialog", name="生产闭环")
        dialog.get_by_role("button", name="回路", exact=True).click()
        dialog.get_by_text("返修 · CNC-02", exact=True).wait_for()
        dialog.get_by_role("button", name="对照", exact=True).click()
        dialog.get_by_role("button", name="运行20件验收").click()
        results = dialog.get_by_role("table", name="调度对照结果")
        results.wait_for(timeout=45000)
        assert results.get_by_text("21 / 20 / 1", exact=True).count() == 3
        assert results.get_by_text("0 / 6", exact=True).count() == 3
        assert results.get_by_role("columnheader", name="逐台调速").is_visible()
        assert results.get_by_text("辊道积压时间", exact=True).is_visible()
        page.screenshot(path=str(out / "dispatch-comparison.png"))
        dialog.get_by_role("button", name="对照 JEPA 与固定节拍").click()
        trial = dialog.get_by_role("table", name="移载结构与调速对照")
        trial.get_by_role("rowheader", name="双线 · JEPA").wait_for(timeout=90000)
        assert trial.get_by_role("rowheader").count() == 4
        expect(trial.get_by_role("row", name="双线 · 固定节拍", exact=False)).to_contain_text("10 / 10")
        expect(trial.get_by_role("row", name="双线 · JEPA", exact=False)).to_contain_text("10 / 10")
        page.screenshot(path=str(out / "sorting-comparison.png"))
        checks.append("same-order trial compares both dedicated lines and the powered transfer cells")
        dialog.get_by_role("button", name="关闭对话框").click()
        checks.append("automatic dispatch switch, physical routes, same-snapshot 20-good acceptance")
        assert not page.locator(".webgl-error").count()
        page.get_by_role("button", name="单步运行", exact=True).click()
        routing = page.get_by_role("combobox", name="TR-01 分拣去向")
        expect(routing).to_have_value("")
        routing.select_option("A-IN")
        routing.select_option("")
        page.get_by_role("button", name="下达并单步", exact=True).click()
        page.get_by_text("00:00:01", exact=True).first.wait_for()
        checks.append("single step")
        live.get_by_text("当前快照 · 00:00:01").wait_for()
        # Step through the real controller to a window with different drives on the two conveyors.
        page.get_by_role("button", name="单步运行", exact=True).evaluate(
            "button => { for (let i = 0; i < 72; i++) button.click(); }"
        )
        expect(page.locator(".terminal-head > code")).to_have_text("00:01:13", timeout=90000 if angle == "swiftshader" else 30000)
        page.get_by_role("button", name="聚焦移载台 TR-01").click()
        page.locator(".sort-lanes summary").click()
        lane_table = page.get_by_role("table", name="分拣支线实况")
        expect(lane_table.get_by_role("row", name="B-IN", exact=False)).to_contain_text("1 件")
        for station in ["TR-01", "A-IN", "B-IN"]:
            expect(page.locator(".tracks").get_by_text(station, exact=True)).to_be_visible()
        page.locator(".sort-lanes summary").click()
        checks.append("work-order routing selector, shared cell camera and completed per-lane counts")
        page.get_by_role("button", name="查看设备调速").click()
        rates = dialog.get_by_role("table", name="逐台设备调速")
        expect(rates.get_by_role("rowheader", name="TR-01")).to_be_visible()
        expect(rates.get_by_role("rowheader", name="CV-01")).to_be_visible()
        expect(rates.get_by_role("rowheader", name="CV-02")).to_be_visible()
        expect(rates.get_by_role("rowheader", name="IN-01")).to_be_visible()
        expect(rates.get_by_role("row", name="IN-01 新料放行", exact=False)).to_contain_text("暂缓新料")
        expect(rates.get_by_role("row", name="CV-01 辊道速度", exact=False)).to_contain_text("65%")
        expect(rates.get_by_role("row", name="CV-02 辊道速度", exact=False)).to_contain_text("125%")
        expect(rates.get_by_role("row", name="CNC-01 加工进给", exact=False)).to_contain_text("125%")
        expect(rates.get_by_role("row", name="CNC-03 加工进给", exact=False)).to_contain_text("125%")
        page.screenshot(path=str(out / "station-rates.png"))
        dialog.get_by_role("button", name="关闭对话框").click()
        page.get_by_role("button", name="单步运行", exact=True).evaluate(
            "button => { for (let i = 0; i < 47; i++) button.click(); }"
        )
        expect(page.locator(".terminal-head > code")).to_have_text("00:02:00", timeout=90000)
        page.locator(".sort-lanes summary").click()
        for station, count in [("A-IN", 3), ("B-IN", 2)]:
            row = lane_table.get_by_role("row", name=station, exact=False)
            expect(row).to_contain_text(f"{count} 件")
            expect(row).to_contain_text("加工 #")
        page.screenshot(path=str(out / "transfer-cell.png"))
        page.locator(".sort-lanes summary").click()
        switch.click()
        page.get_by_role("button", name="查看工单与闭环").click()
        dialog.get_by_role("button", name="设备调速", exact=True).click()
        expect(dialog.get_by_text("手动控制", exact=False)).to_be_visible()
        assert rates.get_by_text("100%", exact=True).count() == 0
        dialog.get_by_role("button", name="关闭对话框").click()
        switch.click()
        checks.append("per-device speed commands, accumulation counters and manual takeover")
        page.get_by_role("button", name="运行仿真", exact=True).click()
        live.get_by_text("实时推演", exact=False).wait_for()
        page.wait_for_function(
            "!document.querySelector('.live-model-title small').textContent.includes('00:02:00')"
        )
        top = live.bounding_box()
        details = page.locator('.side .forecast-metrics').bounding_box()
        page.screenshot(path=str(out / 'forecast-panel.png'), clip={
            'x': top['x'], 'y': top['y'], 'width': top['width'],
            'height': details['y'] + details['height'] - top['y'],
        })
        page.get_by_role("button", name="暂停仿真", exact=True).click()
        checks.append("automatic forecasts update on the main workspace while simulation runs")
        page.get_by_role("button", name="注入故障", exact=True).click()
        page.get_by_role("button", name="立即维修", exact=True).click()
        checks.append("fault and repair")
        cycle = page.get_by_role("spinbutton", name="工作周期", exact=True)
        original_cycle = cycle.input_value()
        assert original_cycle != "17"
        cycle.fill("17")
        cycle.press("Enter")
        expect(cycle).to_have_value("17")
        page.get_by_role("button", name="撤销 Ctrl+Z", exact=True).click()
        expect(cycle).to_have_value(original_cycle)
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
        assert frame["semantic_schema"] == "factory-transfer-v2"
        assert frame["classes"][-1] == "workpiece" and "transfer" in frame["classes"] and "robot" not in frame["classes"]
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
        button("下达并开工").click()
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
            "four-horizon forecast table with 21 indicators and absent-equipment handling"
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
            "document.querySelector('.project-button')?.textContent.includes('双段移载装配线')"
        )
        page.wait_for_function("() => {const d = JSON.parse(localStorage.getItem('factory-studio-recovery-v1')); return d && !d.dirty && d.p.name.includes('双段移载装配线')}")
        button("运行未来推演").click()
        page.get_by_text("候选策略", exact=True).wait_for()
        checks.append(
            "published transfer-table assembly project opens and forecasts through the editor"
        )
        page.locator(".project-button").click()
        with page.expect_file_chooser() as picker:
            button("打开项目文件").click()
        picker.value.set_files(str(ROOT / "examples/closed-loop.aifactory"))
        page.get_by_role("button", name="查看工单与闭环").click()
        dialog.get_by_role("button", name="回路", exact=True).click()
        dialog.get_by_role("button", name="编辑", exact=True).first.click()
        number = dialog.get_by_role("spinbutton", name="供给站托盘数")
        number.fill("4")
        number.press("Enter")
        dialog.get_by_role("button", name="应用回路").click()
        dialog.get_by_role("button", name="工单", exact=True).click()
        dialog.get_by_text("IN-01 可用托盘 4 / 4",exact=False).wait_for()
        checks.append("authored pallet circuit restarts with the saved stock count")
        dialog.get_by_role("button", name="关闭对话框").click()
        page.get_by_role("button", name="时间轴", exact=True).click()
        order_workflow(page, out, settlement_timeout=300000 if angle == "swiftshader" else 65000)
        checks.extend(["first-run confirmation and cancellation", "live edits, rush order and in-flight minimum",
                       "paused edits, undo, redo and revision-aware replay", "settlement, additional batch and reset"])
        checks.append('all four live shipment forecasts reach zero at settlement')
        button('仿真工作台').click()
        replay_controls(page)
        checks.append('replayed dispatch mode survives saving and historical fault injection forks the timeline')
        recover_unsaved_project(page)
        checks.append('opening a project replaces its recovery record; recovery can cancel or save pending edits')
        page.locator(".project-button").click()
        button("双来料分拣示例").click()
        discard = button("放弃这次修改")
        if discard.is_visible():
            discard.click()
        expect(page.get_by_role("heading", level=1)).to_have_text("双来料移载示范线")
        button("单步运行").click()
        destinations = page.get_by_role("combobox", name="TR-01 分拣去向")
        expect(destinations).to_have_count(2)
        expect(destinations.nth(0)).to_have_value("LANE-01")
        expect(destinations.nth(1)).to_have_value("LANE-02")
        button("下达并单步").click()
        expect(page.locator(".terminal-head > code")).to_have_text("00:00:01")
        button("单步运行").evaluate("button => { for (let i = 0; i < 94; i++) button.click(); }")
        expect(page.locator(".terminal-head > code")).to_have_text("00:01:35", timeout=90000)
        page.locator(".sort-lanes summary").click()
        for lane in ["LANE-01", "LANE-02"]:
            expect(page.get_by_role("row", name=lane, exact=False)).to_contain_text(re.compile(r"[1-9]\d* 件"))
        page.locator(".toast").wait_for(state="hidden")
        page.screenshot(path=str(out / "cross-line-sorting.png"))
        checks.append("two independent infeed and inspection lines open with distinct work-order destinations")
        browser.close()
    http.shutdown()
    (out / "ui-tests.json").write_text(
        json.dumps({"checks": checks, "page_errors": errors, "angle": angle or "system-default"}, indent=2), encoding="utf8"
    )
    assert not errors, errors
    print(checks)


if __name__ == "__main__":
    smoke()
