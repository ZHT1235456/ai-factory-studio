# AI Factory Studio

AI Factory Studio 是面向 Windows x64 的工业仿真桌面软件。打开 [AI-Factory-Studio.exe](https://github.com/ZHT1235456/ai-factory-studio/releases/latest/download/AI-Factory-Studio.exe) 即可进入精密加工示范线。该文件内置 23 类程序化设备、物料流仿真核心、Rapier WASM 以及普通产线与闭环产线的两套 JEPA 权重。离线编辑、项目读写、仿真和模型推演使用本机资源。Windows 需要支持 WebGL 2 的图形环境及系统 WebView2 运行时。[Microsoft WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)

[阅读中文开发日志（PDF）](docs/development-log.pdf) · [LaTeX 源文件](docs/development-log.tex)

![双线示范工作台与侧栏中的实时预测](docs/verification/v0.9.0/workspace.png)

## 运行闭环示范线

打开软件时，示范线在第 0 秒等候开工。点「开工填单」，输入工单号、目标数量、优先级、可投料时间及交期，再点「下达并开工」。默认目标是 20 件合格品，共用 6 只编号托盘。报废后由上料站补投，待修件随回送车返回 CNC-02 精加工，再经过原质检站。

### 一台机械臂分拣到两条支线

在工单的「RB-01 分拣去向」选择自动分配，或指定 A 线 CNC-02、B 线 CNC-03。两个精加工工位分别有停靠座、翻面座和夹具。RB-01 每次取一件，在一侧机床运行时服务另一侧。共用来料台和质检出口。点击右侧「RB-01」聚焦整个单元，展开「分拣去向」可查看工位状态和成功放入的件数。

自动分拣先处理最早备妥的来料，选择有接收空间的工位，优先考虑通往出口的可运行支线、剩余工作量和已分入件数。工单指定支线时，来料会等待该工位。改单从下一次预约生效。取件途中遇到工位停机，空爪沿原路退出。已夹持的工件保留在预约的交接位置或机械臂上。返修仍走质检回路。

![共享机械臂与两个独立加工工位](docs/verification/v0.9.0/shared-sorter.png)

点右侧工单进度，在「对照」中选「比较单线与双线分拣」，可用同一批 20 件工单比较三种走法。两个工位的基准周期均为 72 秒，三组都启用逐台调速，关闭随机故障，全检合格。下表是五个随机种子的平均仿真秒数。等臂时间从来料备妥计到机械臂接单，同时加工时间按两个工位同时处于加工周期计量。[逐次结果](docs/verification/v0.9.0/sorting-trials.json) · [复现脚本](scripts/evaluate-sorting.ts)

| 工单去向 | A / B 分入件数 | 第 20 件交付 | 累计等臂 | 两线同时加工 |
| --- | ---: | ---: | ---: | ---: |
| 只走 A 线 | 20 / 0 | 2952.0 | 1649.2 | 0 |
| 只走 B 线 | 0 / 20 | 2869.2 | 1674.2 | 0 |
| 双线自动 | 10 / 10 | 1547.0 | 307.8 | 215.0 |

点左上角项目名，选择「双来料分拣示例」。两条独立供料带从不同方向到达同一机械臂，WO-A 和 WO-B 分别去各自的质检线及出口。自建产线时，在机器人属性勾选「按工单分拣」，连接来料工位和各接收工位，工单窗口随连接生成去向选项。[双来料项目](examples/cross-line-sorting.aifactory) · [现场截图](docs/verification/v0.9.0/cross-line-sorting.png) · [双面加工分拣项目](examples/dual-line-sorting.aifactory)

IN-01 的备料带上预先放有环形毛坯。夹爪从两侧夹住第一件并提起，横移叉同时从侧仓底部取出一只托盘。托盘在主辊道上停稳后，夹爪把毛坯放入定位槽，松爪退回，动力辊将整盘送往 CV-01。备料带前进一个工位，立式料仓随即放下一件，补到带尾。回程空盘沿主辊道进入装料位，由同一副横移叉收回盘仓。[观看投料和空盘回仓](docs/verification/v0.6.4/source-feed.mp4)

CV-01 与 CNC-01 共用交接位置。前一件尚在入口时，辊道将下一件停在上游，托盘外缘之间留出 120 mm。前件移开后，队列顺次前进。弯道和斜面同样按工件或托盘的实际外径计算间距。[观看机床入口积放对照](docs/verification/v0.6.5/conveyor-clearance.mp4)

CNC-01 锪平环件正面的孔口座面。RB-01 将整盘放在所选支线的停靠座，从托盘上夹起环件，送入翻面座。两侧夹头夹稳后，机械臂松爪退开，翻面座绕水平轴转过 180°。机械臂重新夹住环件，将背面朝上的工件装入机床。夹具合拢、工作台退入机内、防护门关闭后，倒角刀切削背面孔口。加工完毕，机械臂把成品放回原托盘，送到 CV-02。返修件保留背面朝上的姿态，可直接重新装夹。

![同一环件从原盘取出、翻至侧立、背面朝上装夹，最后回到原盘](docs/verification/v0.8.0/ring-turnover.jpg)

两台加工中心都采用对开防护门。工作台退入机内后，左右门扇沿上导轨合拢，主轴开始进给。退刀后门扇收入两侧机罩，工作台再移到机外。[查看同一视角的开合过程](docs/verification/v0.6.1/cnc-guard.mp4)

AGV-01 在质检站接件后，保持车头朝向，横移 3.85 米与立库的辊道对接。底盘采用四只麦克纳姆轮。直行时四轮同向转动，横移时两组对角轮反向转动，停稳后车载辊道送出托盘。[观看载货横移和空车返回](docs/verification/v0.6.3/mecanum-drive.mp4)

点右侧「RB-01」可同时看见来料台、翻面座和机床夹具。单步运行可以看清夹头何时接住环件、夹爪何时松开。自建产线可在机床属性中选「背面内孔倒角 · 翻面座」，在「工艺流」连接来料台 → 机器人、机器人 ↔ 机床、机器人 → 出料台。选「外置单工装」可使用整盘装夹。[观看工件 #1 的连续加工录像](docs/verification/v0.8.0/ring-turnover.mp4)

运行中点工具栏「工单」可以增减数量、调整交期或插入急单。工单窗口实时显示已交付、在制和待投料件数。比如已交付 3 件、在制 2 件，此时目标最低可调为 5 件。供给站从下次投料起执行新计划，同一优先级内先投交期早的工单。底部时间轴可以回看改单前后的排程。收工后点「追加工单」可继续生产。

回放时，工单和自动调度开关一起回到所选时刻。可以直接保存当时的设置，也可以在该时刻注入故障或调整控制，再沿新的生产过程继续。修改项目名或设备外观会保留已有回放。复制一组设备时，如果选中了回路上的所有工位，托盘与返修路线会一并复制。

![在线追加高优先级工单](docs/verification/v0.5.0/order-live.png)

点右侧「工单」可查逐单投料、交付、报废和在制数。在「回路」页可按工位顺序编辑托盘和返修路线，项目菜单另有一条使用回程输送带的示例。

打开右侧「自动调度」，点「设备调速」可查看每台设备的指令倍率、运行状态和各段辊道累计积压秒数。进料缓冲位有待加工件时，IN-01 可以暂缓放行新毛坯，回程空盘仍能入仓。同一时刻，CV-01 可以减速，CV-02 可以加速，把已加工件送往质检。加工进给受机床行程约束，机械臂按关节限速完成已预约的交接。

每 12 个仿真秒，调度器用 JEPA 比较未来 48 秒的投料、主轴和物流设置。对选中的整线设置，它根据实际连接和出口占用生成逐台倍率，在同一快照上复演前 24 秒，再由 JEPA 预测后 24 秒。评分同时计算出库、加工进度、积压和耗电，首个 12 秒执行完后重新决策。侧栏预测按已下达的设备倍率修正首窗，后续窗口沿用整线设置。

![同一控制窗的进料放行、两段辊道和加工设备指令](docs/verification/v0.8.0/station-rates.png)

「工单 → 对照」可从当前快照比较固定节拍、整线调度和逐台调速。「运行 20 件验收」会安排一次返修、一次报废，并在第 110–155 秒停掉 CNC-02。下表是单线双面加工示例的调速对照。它使用 5 个随机种子，原料基础周期均为 7 秒，关闭随机故障，全检合格。表内为仿真秒均值，积压按同一辊道至少两个载荷同时停留一秒计数。[逐次测试数据](docs/verification/v0.8.0/station-dispatch.json) · [复现实验脚本](scripts/evaluate-station-dispatch.ts)

| 工况 | CV-01 积压，整线 → 逐台 | 第 20 件交付，整线 → 逐台 |
| --- | ---: | ---: |
| 正常生产 | 1293.2 → 821.8 | 1558.8 → 1490.6 |
| CNC-02 中途停机 45 秒 | 1329.2 → 871.6 | 1595.6 → 1539.0 |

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

0.3.3 将世界模型摘要放在设备属性侧栏顶部。点击「生产预测明细」在侧栏展开四个时间段、22 项指标的表格，再点一次即可收起。展开明细时仍可观察中央产线。

0.3.2 默认展开「生产预测明细」，显示未来 12、24、36、48 秒的模型输出。出库、耗电和剔除按各 12 秒窗口计算，其余动态指标取对应时刻。工位占用包含排队和正在处理的工件。排队时长为队中工件累计等待时长除以全线在制件数。利用率从仿真起点累计，搬运车位置和电量对应首台 AGV。工艺周期与机床数量为固定参数。点击标题可收起明细。[逐项验证误差](docs/verification/forecast-fields.json)

0.3.1 在主工作台的三维视口上方持续显示世界模型预测。大数字为当前控制参数下未来 48 秒的预计出库量，旁边四段分别显示每 12 秒的预计件数。运行时自动刷新，暂停时保留当前时刻的预测。「比较策略」可进入详细推演。

点工具栏「新手向导 → 开始搭线练习」。跟随视口卡片放置供给站、传送带和成品出口，依次连接。练习特意把出口留在带尾前方 0.70 m，运行后第一件会停在带尾。按「对齐出口入口」并重新运行，看到第一件成品出库后即可保存。可随时退出向导，重新进入时会先处理当前项目的未保存修改。

![新手搭线向导](docs/verification/guide.png)

默认示范线依次经过原料站、进料带、正面加工中心、翻面座、背面倒角中心、出料带、视觉质检、AGV、立库交接通道和成品出口。六轴机械臂在来料台、停靠座、翻面座和机床夹具之间换抓同一环件。AGV 从两端对接滚筒台、运送、卸载、空车返回。

在自建项目中，点击底部「物理检查」查看发生问题的设备和原因。可自由修改不合适的布局再修正。固定设备直接交接需要出入口朝向一致、水平间距不超过 8 cm、台面高差不超过 2.5 cm。远距离搬运应布置输送段、机械臂或有对接位的车辆。位置、尺寸、路径和连接修改后从零时刻重新验证，旧项目按原有坐标载入。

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
| [系统架构](docs/architecture/设计与边界.md) | 运动学、生产与物理边界、项目持久化和推演 |
| [技术调研](docs/research/技术调研.md) | 八个上游项目的源码、许可证与论文 |
| [视觉参考与迭代](docs/references/视觉迭代.md) | ImageGen 结构参考、渲染核对及修改 |
| [构建记录](docs/verification/build.json) | 版本、平台、文件字节数及 SHA-256 |
| [Windows 验收](docs/verification/native-tests.json) | 空目录、原生全屏、离线运行、恢复与服务器连接 |
| [第三方许可](docs/licenses/third-party.txt) | 随版本提供的依赖声明及许可文本 |

厂房尺寸、状态机和功耗曲线以虚拟示范线为依据。机械干涉使用包围体，产量、能耗和预测误差应按仿真实验结果解释。外部产线标定、设备控制器接线和真实生产安全验证超出本次软件的实测范围。
