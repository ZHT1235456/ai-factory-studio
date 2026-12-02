import { useEffect, useRef, useState } from 'react';
import { BrainCircuit, GitBranch, Server, Cpu, Check, ArrowUpRight } from 'lucide-react';
import { useStudio, get, set, send, notify, worker, type Branch } from '../editor/store';
import { useLab, request } from './client';
import { remoteForecast } from './remoteForecast';
import { Button } from '../editor/widgets';
import { Chart } from '../visualization/Chart';
import type { Action } from '../../../simulation-core/engine';
let nextRemoteRequest = 0;
export function ModelPanel() {
  const mode = useStudio((s) => s.mode),
    branches = useStudio((s) => s.branches),
    layout = useStudio((s) => s.layout),
    sim = useStudio((s) => s.sim),
    t = useStudio((s) => s.forecastTime),
    latency = useStudio((s) => s.latency),
    uncertainty = useStudio((s) => s.uncertainty),
    lab = useLab();
  const compatibleRemote = lab.status?.runs.includes(lab.model) ?? false;
  const [a, A] = useState<Action>([0.7, 0.75, 0.65]),
    [h, H] = useState(4),
    [remote, where] = useState(false),
    [remoteResult, R] = useState<{ good: number; ms: number; name: string; branches: Branch[] } | null>(null);
  const pending = useRef(0);
  const inflight = useRef<AbortController | null>(null);
  const recommendation = branches.find((b) => b.name === 'CEM 推荐');
  useEffect(() => {
    const onFuture = async (event: MessageEvent) => {
      const result = event.data,
        input = result.remote;
      if (result.type !== 'future' || !input || input.request !== pending.current) return;
      const current = () =>
        get().branches === result.branches &&
        pending.current === input.request &&
        useLab.getState().connected &&
        useLab.getState().model === input.run;
      if (!current()) return;
      const controller = new AbortController();
      inflight.current = controller;
      const cancelObsolete = () => {
        if (!current()) controller.abort();
      };
      const offStudio = useStudio.subscribe(cancelObsolete),
        offLab = useLab.subscribe(cancelObsolete);
      try {
        const { request: _request, ...body } = input;
        const r = await remoteForecast(
          body,
          (v) => request('/v1/predict', v, controller.signal),
          controller.signal,
        );
        if (!current()) return;
        R({
          good: r.pred.reduce((v: number, o: number[]) => v + o[8], 0),
          ms: r.latency_ms,
          name: r.model,
          branches: result.branches,
        });
      } catch (e) {
        if (current() && !controller.signal.aborted) notify(String(e));
      } finally {
        offStudio();
        offLab();
        if (inflight.current === controller) inflight.current = null;
      }
    };
    worker.addEventListener('message', onFuture);
    return () => {
      pending.current = 0;
      inflight.current?.abort();
      worker.removeEventListener('message', onFuture);
    };
  }, []);
  const calc = () => {
    inflight.current?.abort();
    pending.current = remote && lab.connected && compatibleRemote ? ++nextRemoteRequest : 0;
    R(null);
    send('future', { action: a, horizon: h, plan: mode === 'AI 规划', remoteRequest: pending.current });
  };
  return (
    <>
      <div className="panel-title">
        <span>
          <BrainCircuit size={15} />
          {mode === 'AI 规划' ? 'AI 策略规划' : '世界模型'}
        </span>
        <Button icon={Server} label="实验室连接" onClick={() => set({ dialog: 'lab' })} />
      </div>
      <div className="panel-scroll model-panel">
        <div className="model-card">
          <Cpu size={24} />
          <div>
            <strong>Factory JEPA</strong>
            <code>
              {lab.model} · {lab.report.hardware}
            </code>
          </div>
        </div>
        <div className="data-row">
          <span>
            {lab.report.split_protocol === 'held-out-family'
              ? '未见布局 · 单步 RMSE'
              : '留出轨迹 · 单步 RMSE'}
          </span>
          <b>{lab.report.metrics.jepa.rmse.toFixed(3)}</b>
        </div>
        <div className="data-row">
          <span>四步预测误差</span>
          <b>{lab.report.metrics.jepa.rollout_rmse[3]?.toFixed(3) ?? '—'}</b>
        </div>
        {lab.report.split_protocol === 'held-out-family' && (
          <div className="data-row">
            <span>布局类别（训练 / 验证 / 测试）</span>
            <code>
              {lab.report.split_families.train.length} / {lab.report.split_families.validation.length} /{' '}
              {lab.report.split_families.test.length}
            </code>
          </div>
        )}
        {!!layout?.issues.length && (
          <p className="note">
            当前布局有 {layout.issues.length} 项物理检查提示。可在下方对照模型预测与同一快照的仿真结果。
          </p>
        )}
        <h4>候选控制动作</h4>
        {['投料强度', '主轴速度', '运输速度'].map((name, i) => (
          <label key={name} className="slider">
            <span>
              {name}
              <code>{a[i].toFixed(2)}</code>
            </span>
            <input
              aria-label={name}
              type="range"
              min="0"
              max="1"
              step=".01"
              value={a[i]}
              onChange={(e) => A(a.map((x, j) => (i === j ? Number(e.target.value) : x)) as Action)}
            />
          </label>
        ))}
        <label className="stack-label">
          推演时域
          <select value={h} onChange={(e) => H(+e.target.value)}>
            {[2, 4, 6, 8].map((n) => (
              <option value={n} key={n}>
                {n * 12} s · {n} 步
              </option>
            ))}
          </select>
        </label>
        {lab.connected && compatibleRemote && (
          <label className="check">
            <input type="checkbox" checked={remote} onChange={(e) => where(e.target.checked)} />
            同时运行服务器检查点
          </label>
        )}
        <Button
          icon={GitBranch}
          disabled={!layout || !sim}
          className="primary wide"
          label="运行未来推演"
          onClick={calc}
        >
          {mode === 'AI 规划' ? '搜索并验证策略' : '比较未来分支'}
        </Button>
        {branches.length > 0 && (
          <>
            <h4>
              分支对照 <small>{t} s 起</small>
            </h4>
            <table>
              <thead>
                <tr>
                  <th>策略</th>
                  <th>预测产量</th>
                  <th>仿真产量</th>
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => (
                  <tr key={b.name}>
                    <td>{b.name}</td>
                    <td>{b.good.toFixed(1)}</td>
                    <td>{b.verified}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Chart
              x={branches[0].pred.map((_, i) => (i + 1) * 12 + ' s')}
              lines={[branches.at(-1)!.pred.map((o) => o[0]), branches.at(-1)!.truth.map((o) => o[0])]}
              labels={['预测在制品', '仿真在制品']}
            />
            <div className="legend">
              <i />
              预测 WIP <i />
              规则验证
            </div>
            <div className="data-row">
              <span>单步产量 P90 绝对残差</span>
              <code>{uncertainty.toFixed(2)} 件</code>
            </div>
            <div className="data-row">
              <span>推理 / 全部验证</span>
              <code>
                {branches.at(-1)!.inference.toFixed(2)} / {latency.toFixed(1)} ms
              </code>
            </div>
            {mode === 'AI 规划' && recommendation && (
              <Button
                icon={Check}
                label="应用首步推荐动作"
                disabled={sim?.t !== t}
                onClick={() => {
                  send('action', { action: recommendation.actions[0] });
                  notify('已更新仿真控制动作');
                }}
              >
                应用首步推荐动作
              </Button>
            )}
          </>
        )}
        {remote &&
          compatibleRemote &&
          remoteResult?.branches === branches &&
          remoteResult.name === lab.model && (
            <div className="note">
              远端 {remoteResult.name} · 预测 {remoteResult.good.toFixed(1)} 件 · {remoteResult.ms.toFixed(2)}{' '}
              ms
            </div>
          )}
        <Button icon={ArrowUpRight} label="训练与检查点" onClick={() => set({ dialog: 'lab' })}>
          训练与检查点
        </Button>
      </div>
    </>
  );
}
