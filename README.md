# AI Factory Studio

AI Factory Studio 是一款 Windows x64 工厂仿真软件。默认工程是一座纯电乘用车总装厂。用户可以下达生产工单，沿滑橇跟踪一辆车的装配，也可以停掉一条供料线，观察缺件如何影响交付。工作台用 JEPA 预测未来 48 秒的生产状态，并能从当前现场比较不同的节拍设置。桌面版内置 23 类设备、Rapier 物理引擎和四套 JEPA 权重，支持离线运行。运行环境需要 WebGL 2 和系统 WebView2。[下载 Windows 桌面版](https://github.com/ZHT1235456/ai-factory-studio/releases/latest/download/AI-Factory-Studio.exe) · [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)

[阅读中文开发日志（PDF）](docs/development-log.pdf) · [LaTeX 源文件](docs/development-log.tex)

![纯电乘用车总装工厂。两排主线通过右侧回转滑橇连接，八条配套线从两侧送料](docs/verification/v0.12.0/vehicle-line.png)

## 运行整车总装工厂

点「开工填单 → 下达并开工」。首单为 24 辆纯电乘用车。涂装车身上线后，依次铺设线束、安装仪表台和风挡，再与电驱底盘及动力电池包合装。装好座椅的车身随滑橇回转，在第二排工位合装车门、紧固四轮，经过电气、定位与制动、淋雨密封和整车终检后交付。现场有 14 道主线工序、8 组备料与顺序供料设备、一段回转输送和一个离线返修位，共 32 台生产设备。[整车工程文件](examples/ev-final-assembly.aifactory)

在右侧点「总装工位与随车记录 → 推进到首辆装上车轮」，仿真会在首车完成四轮紧固时暂停。点「查看线上首车 → 定位这辆车」可近看车身、车门和车轮。「随车记录」保留八套模块的序列号，同一辆车返修、复检后仍能查到原装模块。

<details>
<summary>查看四轮紧固后的完整工作台</summary>

![EV-00001 完成四轮紧固，下一辆车在相邻工位等候，车轮由侧向工装送入](docs/verification/v0.12.0/vehicle-built.png)

</details>

### 跟随首车 EV-00001 看总装

这组截图记录了 v0.12.0 中工单 EV-24 的第一辆车。工单目标为 24 辆，交期为 2400 个仿真秒，全程开启自动调度。图中的时间从开工算起，以分、秒表示。点击图片可看原图。

**车身上线与风挡粘接。** 00:14，涂装车身坐在滑橇上，门洞和轮拱都是空的。01:49，线束和仪表台已经装好，后风挡正对准车身开口。

<p>
  <a href="docs/verification/v0.12.0/assembly/body-in.jpg"><img src="docs/verification/v0.12.0/assembly/body-in.jpg" width="400" alt="00:14，滑橇从上线门架送出蓝色涂装车身，门洞和轮拱均敞开"></a>
  <a href="docs/verification/v0.12.0/assembly/windscreens.jpg"><img src="docs/verification/v0.12.0/assembly/windscreens.jpg" width="400" alt="01:49，后风挡在粘接工位上方对准窗框，门洞内可见仪表台和线束"></a>
</p>

**底盘与动力电池。** 02:12，侧向托架把电驱与前后桥总成送到 GA-050，与车身合装。02:53，车身来到相邻的 GA-060，画面左侧的银色扁平件就是待举升的动力电池包。

<p>
  <a href="docs/verification/v0.12.0/assembly/drive-marriage.jpg"><img src="docs/verification/v0.12.0/assembly/drive-marriage.jpg" width="400" alt="02:12，车身停在底盘合装位，侧线上的前后桥、电驱和四个轮毂与车身并排"></a>
  <a href="docs/verification/v0.12.0/assembly/battery-lift.jpg"><img src="docs/verification/v0.12.0/assembly/battery-lift.jpg" width="400" alt="02:53，动力电池包从车身左侧的供料托架移向车底"></a>
</p>

**滑橇回转与车门合装。** 03:56，装好座椅的车身随滑橇沿半圆轨道转入第二排主线。04:24，四扇车门成套送到 GA-080，透过门洞还能看到已经装好的座椅。

<p>
  <a href="docs/verification/v0.12.0/assembly/skid-turn.jpg"><img src="docs/verification/v0.12.0/assembly/skid-turn.jpg" width="400" alt="03:56，尚未装门和车轮的首车沿半圆滑橇轨道回转"></a>
  <a href="docs/verification/v0.12.0/assembly/door-fit.jpg"><img src="docs/verification/v0.12.0/assembly/door-fit.jpg" width="400" alt="04:24，蓝色车门送到 GA-080 侧面，车身内可以看到座椅"></a>
</p>

**四轮紧固与定位。** 04:56，举升台托起滑橇，车轮由侧线送入。05:56，首车已装齐四轮并完成电气检测，正在滚筒位进行四轮定位与制动检测。

<p>
  <a href="docs/verification/v0.12.0/assembly/wheel-fit.jpg"><img src="docs/verification/v0.12.0/assembly/wheel-fit.jpg" width="400" alt="04:56，首车已装好车门，举升台抬起车身，轮组由前方托架送入"></a>
  <a href="docs/verification/v0.12.0/assembly/alignment.jpg"><img src="docs/verification/v0.12.0/assembly/alignment.jpg" width="400" alt="05:56，装好四轮的首车驶上定位与制动检测台，车轮对准滚筒"></a>
</p>

**淋雨密封与终检。** 06:40，车身位于淋雨密封检测间内。07:00，首车停在 GA-130 接受终检，八套模块都已装车，此时工单交付数仍为零。

<p>
  <a href="docs/verification/v0.12.0/assembly/water-test.jpg"><img src="docs/verification/v0.12.0/assembly/water-test.jpg" width="400" alt="06:40，从检测间开口可以看到首车车尾，两侧挡板包围车身"></a>
  <a href="docs/verification/v0.12.0/assembly/final-inspection.jpg"><img src="docs/verification/v0.12.0/assembly/final-inspection.jpg" width="400" alt="07:00，首车已离开淋雨检测间，停在 GA-130 终检灯架下"></a>
</p>

**从工单到交付记录。** 开工时，EV-24 有 24 辆待投料。07:25，EV-00001 放行，工单首次记为已交付 1 辆。打开这辆车的随车记录，可以逐项核对从低压线束 M-00001 到车轮 M-00008 的八个序列号。

<p>
  <a href="docs/verification/v0.12.0/assembly/work-order.png"><img src="docs/verification/v0.12.0/assembly/work-order.png" width="400" alt="开工前的 EV-24 工单，目标 24 辆、在制 0 辆、待投料 24 辆"></a>
  <a href="docs/verification/v0.12.0/assembly/delivery-record.png"><img src="docs/verification/v0.12.0/assembly/delivery-record.png" width="400" alt="EV-00001 在第 445 秒放行，随车记录列出八套模块的实际序列号"></a>
</p>

### 电池断供与首车返修

要观察缺料，从空厂开工前在「配套供料」暂停动力电池包备料。下表用同一张 24 辆工单、种子 609 和固定节拍逐秒运行。每次交付时，八类模块各耗用一套，其中一套车轮为四只。

| 运行条件 | 首辆交付 | 24 辆全部交付 |
| --- | ---: | ---: |
| 正常供料 | 450 s | 1520 s |
| 开工时停电池备料，第 360 秒恢复 | 700 s | 1767 s |
| 首车终检转离线返修，返回原工位复检 | 533 s | 1545 s |

断供试验中，第一辆车在第 163 秒进入电池工位并开始等料。到第 360 秒，现场发出电池包 0 套，交车 0 辆。恢复后，原车继续装配，整单共使用 192 套有独立序号的模块。[逐次运行记录](docs/verification/v0.12.0/vehicle-trials.json) · [随车记录截图](docs/verification/v0.12.0/vehicle-traveler.png)

### 整车 JEPA 的预测和调速

v0.12.1 的整车总装线内置 256 维 JEPA，实时预测、节拍对照和自动调度共用一套权重。打开「世界模型 → 比较三种节拍」，可以从同一张现场快照比较各方案未来 48 秒的交付辆数、平均待料车辆数和平均在制车辆数。开启自动调度后，系统每 12 个仿真秒重新选择控制指令。

默认 EV-24 工单运行到第 420 秒时，保持当时选定的指令，模型预计未来 48 秒交付 1.02 辆。逐秒复演交付了 1 辆。整单自动运行时，首车在第 450 秒放行，24 辆在第 1,460 秒全部交付。[逐次控制与交付记录](docs/verification/v0.12.1/vehicle-automatic.json)

<a href="docs/verification/v0.12.1/vehicle-jepa.png"><img src="docs/verification/v0.12.1/vehicle-jepa.png" width="720" alt="Windows 桌面版中的 256 维整车 JEPA，右侧列出三种节拍的预测与复演结果"></a>

2,000 张仿真工单按整张划分，1,600 张用于训练，200 张用于验证，200 张用于测试。下表为全部 19,885 个测试窗口的平均绝对误差，单位为辆。[训练记录](experiments/vehicle-scale-2k-4090/wide256/metrics.json) · [与 64 维模型的同工单对照](experiments/vehicle-scale-2k-4090/README.md)

| 方法 | 48 秒交付总数 | 平均待料数 | 平均在制数 |
| --- | ---: | ---: | ---: |
| 整车 JEPA（256 维） | 0.059 | 0.092 | 0.109 |
| 沿用最近交付量和当前在制、待料数 | 0.459 | 0.278 | 0.372 |

```powershell
node --import tsx scripts/generate-vehicles.ts .cache/vehicle-train-2k.jsonl 2000 12000
python world_model/train_vehicles.py .cache/vehicle-train-2k.jsonl experiments/repeat-vehicle --device cuda --latent 256 --batch 1024 --epochs 65
node --import tsx scripts/evaluate-vehicles.ts
```

## 变速器隔圈示例

点左上角项目名，打开「变速器隔圈示例」。点「开工填单」，确认首单的 20 件 GS-350 和交期，选「下达并开工」。6 只托盘循环使用。供给站把环形毛坯放到托盘上，基准面预磨后，顶升移载台将其分送到 A、B 两条端面精磨线。换图号时，磨床占用 36 个仿真秒调整规格。两线汇流后，工件依次清洗、吹干、接触测厚。测得过厚的件经返磨回路复检，过薄或用尽返磨次数的件移入隔离区。只有验收合格才计入工单交付。[示例工程](examples/gearbox-spacers.aifactory)

GS-350 和 GS-370 的名义厚度分别为 3.50 和 3.70 mm。Eaton 维修手册列出了按厚度选配输入轴隔圈的方法和规格。示范工厂自行设定外径 96 mm、内径 62 mm、厚度公差 ±0.012 mm 和量具误差范围 ±0.002 mm。点右侧「零件图与测厚记录」可切换图纸，点任一读数能查到同一工件的编号、工单和复检记录。[Eaton FSO-6109A 维修手册，输入轴装配规格表](https://www.eprogear.com/wp-content/uploads/54_eaton-FSO-6109A-transmission-service-manual.pdf#page=127)

![GS-350 试制图与同一批次的逐件测厚记录](docs/verification/v0.11.0/spacer-drawing.png)

### 一张 8 件急单如何影响两条线

点右侧工单进度，进入「对照 → 运行 20＋8 件示例」。原单已交 10 件时，追加 8 件 GS-370，距急单交期还有 900 个仿真秒。两次复演共用这个时刻的全部状态、随机数和速度设定。下表为默认种子 609 的结果，交付时刻从开工算起。

| 排程 | 原单交完 | 急单交完 | 急单逾期 |
| --- | ---: | ---: | ---: |
| B 线先换型，A 线继续原单 | 1623 s | 1405 s | 0 s |
| 原单交完再换型 | 1106 s | 1890 s | 429 s |

急单先做可提前 485 秒交付，原单则推迟 517 秒。五个种子中，B 线先换型使急单提前 367 至 587 秒，三次赶在交期前。要用自己的进度试算，在一张 GS-350 工单生产期间选「比较当前工单插单」，再点「采用」将对应的投料条件和分线写回工单。也可以在「生产工单」手动添加急单或指定前置工单。[五组逐次结果](docs/verification/v0.11.0/spacer-rush.json)

![从同一快照比较两种排程，包含分图号出库、排队与两张工单的交期](docs/verification/v0.11.0/spacer-rush.png)

### 分规格预测的实测误差

右侧 JEPA 按图号预测未来 48 秒合格出库件数。展开「生产预测明细」可查看每 12 秒的分图号预测，以及 A、B 线入口在未来 48 秒内的平均等待件数。隔圈模型用 240 条混产仿真轨迹在 CPU 上训练和评估，按整条轨迹划分为 192 条训练、24 条验证、24 条测试。下表为留出的 2,570 个窗口的平均绝对误差，单位为件。比如 GS-350 的 0.14 表示每次预测 48 秒总出库量，预测与实际之差的绝对值平均为 0.14 件。全线自动调速继续使用闭环 JEPA 选择投料、加工与物流速度。[训练与测试记录](experiments/spacer-jepa-cpu/metrics.json)

| 方法 | GS-350 出库 | GS-370 出库 | A 线入口等待 | B 线入口等待 |
| --- | ---: | ---: | ---: | ---: |
| 隔圈 JEPA | 0.140 | 0.108 | 0.143 | 0.120 |
| 沿用上一窗口的出库量与当前排队数 | 0.335 | 0.267 | 0.254 | 0.202 |

安装项目依赖和 PyTorch 后，在项目根目录可重新生成样本、训练权重，也可单独复演随软件发布的模型。

```sh
node --import tsx scripts/generate-spacers.ts .cache/spacer-training.jsonl 240
python world_model/train_spacers.py .cache/spacer-training.jsonl experiments/repeat-spacers
node --import tsx scripts/evaluate-spacers.ts
```

## 通用双线加工示例

点左上角项目名，选「通用双线加工示例」，即可运行原有的 20 件环形零件工单。该示例使用 6 只周转托盘，右侧显示整线的出库预测和最近一个控制窗的预测与实绩。[工作台截图](docs/verification/v0.10.0/workspace.png)

毛坯在 IN-01 装入托盘，经 CV-01 进入 CNC-01 锪平端面。TR-01 的动力辊将托盘送到台面中央，两条链条顶起托盘，横移至 A 或 B 线入口，再落回辊面。两条线各有一台内孔精镗机，工件以同一面朝上、随原盘进出机床。TR-02 独立接走先完工的托盘，汇入质检线。合格件由 AGV 送往立库和出口，空盘回到 IN-01。需返修的工件按回路返回 A 线精镗，再次送检。

![分流台、两条精加工支线及实时进度](docs/verification/v0.10.0/transfer-cell.png)

工单中的「TR-01 分拣去向」可指定 A-IN 或 B-IN，也可让分流台结合接收空间、支线负荷和累计件数选择去向。托盘开始移载后锁定出口。后续改单对仍在等待分配的工件生效。点击右侧「TR-01」可聚焦设备，展开「分拣去向」可看见两条支线的接件数和加工状态。

### 结构和调度各节省多少时间

点右侧工单进度，打开「对照 → 对照 JEPA 与固定节拍」。对照使用相同的 20 件工单、6 只托盘、72 秒精加工周期，关闭随机故障并将质检合格率设为 100%。下表给出五个随机种子的平均值，计时从开工到第 20 件交付，耗电累计到空盘归位收工。

| 布局与调度 | A / B 分入件数 | 第 20 件交付（仿真秒） | 两台同时加工（秒） | 收工耗电（kWh） |
| --- | ---: | ---: | ---: | ---: |
| 顶升移载，仅 A 线，JEPA | 20 / 0 | 1776.2 | 0 | 8.595 |
| 顶升移载，仅 B 线，JEPA | 0 / 20 | 1776.2 | 0 | 8.585 |
| 顶升移载，双线固定节拍 | 10 / 10 | 1048.0 | 680.6 | 8.051 |
| 顶升移载，双线 JEPA 调速 | 10 / 10 | 992.0 | 777.8 | 7.343 |

上一版共享机械臂双线采用相同工单、种子和 JEPA 权重，平均交付用时 1547 秒。本版分流、汇流和回程布局调整后，整线交付时间缩短 35.9%。在新布局内单独比较调度，JEPA 比固定节拍平均早交付 56 秒，整单耗电减少 8.8%。将精加工周期改为 13 秒时，种子 609 下单线和双线 JEPA 都用 938 秒完成，增加并行工位的收益取决于瓶颈所在。[本版逐次结果](docs/verification/v0.10.0/transfer-trials.json) · [上一版基准](docs/verification/v0.9.0/sorting-trials.json) · [复现脚本](scripts/evaluate-sorting.ts)

点左上角项目名可打开「双来料分拣示例」。两条进料带共用一台移载台，WO-A、WO-B 各有指定的质检和出库线。在自建项目中，将「顶升移载台」放在两侧辊道之间，对齐辊面和端口。在属性中勾选「按工单分拣」，连接多个出口，工单编辑器会列出可选去向。[双来料示例](examples/cross-line-sorting.aifactory) · [运行画面](docs/verification/v0.10.0/cross-line-sorting.png) · [双线加工示例](examples/dual-line-sorting.aifactory)

运行中点工具栏「工单」可以增减数量、调整交期或插入急单。工单窗口实时显示已交付、在制和待投料件数。比如已交付 3 件、在制 2 件，此时目标最低可调为 5 件。供给站从下次投料起执行新计划，同一优先级内先投交期早的工单。底部时间轴可以回看改单前后的排程。收工后点「追加工单」可继续生产。

回放时，工单和自动调度开关一起回到所选时刻。可以直接保存当时的设置，也可以在该时刻注入故障或调整控制，再沿新的生产过程继续。修改项目名或设备外观会保留已有回放。复制一组设备时，如果选中了回路上的所有工位，托盘与返修路线会一并复制。

![在线追加高优先级工单](docs/verification/v0.10.0/order-live.png)

点右侧「工单」可查逐单投料、交付、报废和在制数。在「回路」页可按工位顺序编辑托盘和返修路线，项目菜单另有一条使用回程输送带的示例。

开启「自动调度」后，每 12 个仿真秒，调度器用 JEPA 比较未来 48 秒的投料、主轴和物流设置。它根据连接和下游占用提出逐台倍率，从同一快照复演前 24 秒，再预测后 24 秒。评分计入出库、加工进度、积压和耗电。现场只执行首个 12 秒，随后读取新状态重新决策。点「设备调速」可查看当窗的进料放行、辊道和机床指令。

![同一控制窗的投料、加工和物流指令](docs/verification/v0.10.0/station-rates.png)

「工单 → 对照」也可从当前快照比较固定节拍、整线调度和逐台调速。「运行 20 件验收」另外安排一次返修、一次报废，并在第 110–155 秒停掉 CNC-02。

[AGV 回送示例](examples/closed-loop.aifactory) · [回程带示例](examples/belt-return.aifactory) · [训练与留出测试](experiments/circulation-v4-cpu/metrics.json) · [逐工况调度对照](experiments/circulation-v4-cpu/closed-loop.json)

复现闭环模型可从仓库根目录运行以下命令，训练使用 CPU。

~~~powershell
npm.cmd ci
npm.cmd run headless
node dist-headless/factory.cjs generate-loops datasets/repeat-loop.jsonl 300 80 609
python world_model/train.py datasets/repeat-loop.jsonl experiments/repeat-loop --epochs 55 --batch 256 --seed 609 --device cpu
npx.cmd tsx scripts/evaluate.ts experiments/repeat-loop experiments/repeat-loop/closed-loop.json
~~~

## 第一次搭线

右侧的「生产预测明细」按未来 12、24、36、48 秒列出出库、耗电、在制、设备状态和周转盘等指标。出库、耗电和剔除按各 12 秒窗口累计，其余动态指标取窗口末的状态。闭环示例显示 25 项，普通产线显示 21 项。「比较策略」可以查看同一快照下其他速度设置的结果。

点工具栏「新手向导 → 开始搭线练习」。跟随视口卡片放置供给站、传送带和成品出口，依次连接。练习特意把出口留在带尾前方 0.70 m，运行后第一件会停在带尾。按「对齐出口入口」并重新运行，看到第一件成品出库后即可保存。可随时退出向导，重新进入时会先处理当前项目的未保存修改。

![新手搭线向导](docs/verification/v0.10.0/guide.png)

底部「物理检查」列出干涉或端口错位的设备。两个固定设备直连时，进出方向应一致，水平间距不超过 8 cm，台面高差不超过 2.5 cm。输送带上的相邻载荷留出 12 cm 的外缘间隙。较长距离可用辊道或带停靠点的 AGV。打开旧版示例时会自动迁移设备与工单去向。自行改造过的旧布局会保留原工位位置，可按检查结果调整新移载台与相邻辊道。

## 操作

1. 开工前，运行键和空格都会打开工单。确认后可用空格暂停与继续，单步推进 1 个仿真秒。「重置仿真」保留当前排程，从 0 秒重新等待下达。
2. 从左侧组件库拖设备到地面。点击对象或场景树后修改位置、朝向、尺寸、材料、节拍、缓冲容量和可靠性。Shift 或 Ctrl 多选。W / E / R 切换移动、旋转和缩放，F 聚焦。右上角可以切换投影，第一人称使用 WASD 移动。
3. 用「工艺流」编辑上下游。打开端口吸附后，可以将输送设备移到邻接端口。使用右侧「注入故障」「立即维修」「剖视」和「落体接触测试」观察不同工况。点工具栏「工单」调整排程，保存项目时会一并保存工单。
4. 从「世界模型」进入多分支预测，从「AI 规划」运行 CEM。模型分支显示预测值，同一初始快照上的规则复演显示实际值。可将推荐动作应用于当前时刻。底部标签切换事件、设备轨道、生产指标及训练曲线。
5. Ctrl+S 保存，Ctrl+Shift+S 另存，Ctrl+O 打开，Ctrl+N 新建，Ctrl+Z / Ctrl+Y 撤销重做，Delete 删除选中设备。Esc 退出原生全屏，窗口模式再次按 Esc 可确认退出。F11 在两种窗口状态间切换。关闭有修改的项目时可选择保存。
6. 两侧面板可以收起，拖动分隔线可调整大小。将面板顶部的拖动手柄移到另一侧可交换停靠位置。视口右上角可单独展开三维画面。
7. 从「数据采集」导出整条结构化轨迹或采集当前视口的 RGB、打包深度、语义图、实例图、相机参数及位姿。大批量同步渲染使用下方脚本。

0.3.0 在每次改动项目后重新提取设备连接、工位和搬运特征。打开「世界模型」，点「比较未来分支」，可对照本条线未来 12–96 秒的预测和同一快照的仿真结果。面板给出的测试误差来自整类留出的仿真布局。[查看实验结果](docs/research/实验结果.md)

## 实验室

需要远程训练时，可在实验室设置中配置自己的 SSH 转发和服务令牌。

服务页面显示实时显存、利用率、训练进度和检查点。训练使用新实验目录。选择 CUDA 时只分配没有计算进程且低利用率的卡。单卡训练已结束。四卡 DDP 的实际性能仍待空闲的四卡机时。

重新部署可以运行 `scripts/remote/deploy.ps1`。脚本校验远端身份，建立新目录，在项目专用环境中安装 API 依赖，并创建独立的 tmux 会话。用 -TrainPython 和 -GpuPython 指定已有 CPU/CUDA PyTorch 解释器，用 -ServicePort 指定空闲的远端回环端口。访问令牌、SSH 密钥、开发依赖和参考图均不属于便携 EXE。

## 复现结构化实验

以下命令在工程根目录执行。训练和评估脚本需要 Python、PyTorch 和 NumPy。HDF5 工具另需 h5py，图形生成需要 Pillow 和 Matplotlib。使用新的数据文件和实验目录以保留交付记录。

```powershell
npm.cmd ci
npm.cmd run headless
node dist-headless/factory.cjs generate datasets/repeat.jsonl 600 48 609
python world_model/train.py datasets/repeat.jsonl experiments/repeat --epochs 65 --batch 256 --seed 609 --device cpu --previous-weights experiments/physical-v2-cpu/weights.json
npx.cmd tsx scripts/evaluate.ts experiments/repeat experiments/repeat/closed-loop.json
python scripts/to_hdf5.py datasets/repeat.jsonl datasets/repeat.h5
node dist-headless/factory.cjs audit-layouts datasets/repeat-audit.jsonl 90 48 19000017
python scripts/audit_layouts.py datasets/repeat-audit.jsonl datasets/repeat.jsonl experiments/repeat experiments/physical-v2-cpu/weights.json experiments/repeat/external-audit.json
```

在服务器上使用单卡 CUDA 时，将设备选项改为 `--device cuda --amp`。多卡可以使用 `torchrun --standalone --nproc_per_node=4 world_model/train.py ... --device cuda --amp`。传入相同数据、种子与实验目录，并增加 `--resume`，即可恢复最新完整周期。独占卡调度工具 scripts/remote/wait_gpu.py 在连续两次空闲检查后启动训练，若发现其他用户开始使用该卡会退出本次占用并保留已完成的检查点。

## 复现视觉与分层实验

```powershell
python scripts/generate_visual.py datasets/repeat-vision.h5 --episodes 30 --steps 14
python world_model/vision.py prepare datasets/repeat-vision.h5 datasets/repeat-vision.npz
python world_model/vision.py train datasets/repeat-vision.npz experiments/repeat-vision --epochs 30
```

采集在本机无头 Edge 中运行 Three.js，依赖 Python Playwright、本机 Edge 和已安装的 npm 依赖。每个 HDF5 组是一条独立轨迹，包含 T+1 个观测帧和 T 个动作。视觉原型评估见实验报告。桌面实时推演采用结构化模型。

## 构建与验收

本次原生工具链为 Node 24、Rust MSVC x64、Visual Studio 2022 C++ Build Tools 和系统 WebView2。正常使用 EXE 只需要系统运行时。

```powershell
npm.cmd run release
python tests/ui_smoke.py
python tests/native_smoke.py release/AI-Factory-Studio.exe
python tests/data_integrity.py
```

构建脚本完成依赖安装、TypeScript 检查、仿真与模型测试、Rust 检查和 Tauri 2 Release 编译，最后生成单文件及 SHA-256 记录。原生验收会创建独立用户测试配置，并将 EXE 复制到新目录启动。添加 `--online` 可验证本机配置的实验室隧道。原生文件对话框往返另用 tests/native_dialogs.py 配合 Windows UI 驱动输入脚本输出的测试路径。

| 工程入口 | 内容 |
|---|---|
| [实验结果](docs/research/实验结果.md) | CPU / RTX 4090 实测、曲线、闭环对照和视觉融合结果 |
| [完整桌面权重](experiments/topology-v3-cpu/weights.json) | 布局与状态两条预测分支、归一化统计、混合参数和残差区间 |
| [额外未见布局复核](experiments/topology-v3-cpu/external-audit.json) | 3 类新产线的逐类误差、对照和权重摘要 |
| [完整训练记录](experiments/topology-v3-cpu/metrics.json) | 每轮训练与验证损失、逐时域误差、基线 |
| [系统架构](docs/architecture/设计与边界.md) | 转运、生产与物理约束、项目持久化和推演 |
| [技术调研](docs/research/技术调研.md) | 八个上游项目的源码、许可证与论文 |
| [视觉参考与迭代](docs/references/视觉迭代.md) | ImageGen 结构参考、渲染核对及修改 |
| [构建记录](docs/verification/build.json) | 版本、平台、文件字节数及 SHA-256 |
| [Windows 验收](docs/verification/v0.12.0/native-tests.json) | 整车装配、工单、离线推演、空目录启动、恢复与服务器连接 |
| [第三方许可](docs/licenses/third-party.txt) | 随版本提供的依赖声明及许可文本 |

厂房尺寸、状态机和功耗曲线以虚拟示范线为依据。机械干涉使用包围体，产量、能耗和预测误差应按仿真实验结果解释。外部产线标定、设备控制器接线和真实生产安全验证超出本次软件的实测范围。
