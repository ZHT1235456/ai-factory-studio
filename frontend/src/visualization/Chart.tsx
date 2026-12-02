import { useEffect, useRef } from 'react';
import { init, use } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);
export function Chart({
  lines,
  x,
  labels,
}: {
  lines: number[][];
  x: (string | number)[];
  labels: string[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const chart = init(ref.current, undefined, { renderer: 'canvas' });
    const colors = ['#e8a254', '#58abae', '#99a6c5'];
    chart.setOption({
      animation: false,
      color: colors,
      grid: { left: 40, right: 12, top: 10, bottom: 22 },
      textStyle: { fontSize: 10 },
      tooltip: { trigger: 'axis', confine: true },
      xAxis: {
        type: 'category',
        data: x,
        axisLabel: { color: '#83949f', fontSize: 9 },
        axisLine: { lineStyle: { color: '#3a4952' } },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { color: '#83949f', fontSize: 9 },
        splitLine: { lineStyle: { color: '#34414a', type: 'dashed' } },
      },
      series: lines.map((data, i) => ({
        name: labels[i],
        type: 'line',
        data,
        showSymbol: false,
        lineStyle: { width: 1.8 },
      })),
    });
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [lines, x, labels]);
  return <div ref={ref} className="chart" aria-label={labels.join('、') + ' 曲线'} />;
}
