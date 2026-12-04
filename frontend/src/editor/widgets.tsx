import React from 'react';
import {
  Box,
  Boxes,
  GitBranch,
  ScanLine,
  Truck,
  Warehouse,
  Grip,
  PanelTop,
  Frame,
  CircuitBoard,
  Focus,
  Lightbulb,
  Fan,
  Layers,
  PackageOpen,
  ArrowDownToLine,
  ArrowUpFromLine,
  MoveHorizontal,
  Camera,
  Combine,
  Anvil,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { Kind } from '../../../simulation-core/project';
const icons: Record<Kind, LucideIcon> = {
  source: ArrowDownToLine,
  cnc: PanelTop,
  transfer: GitBranch,
  conveyor: MoveHorizontal,
  agv: Truck,
  inspection: ScanLine,
  warehouse: Warehouse,
  sink: ArrowUpFromLine,
  rack: Boxes,
  stacker: Layers,
  pallet: Grip,
  tote: PackageOpen,
  injection: Anvil,
  assembly: Combine,
  camera: Camera,
  sensor: Focus,
  plc: CircuitBoard,
  fence: Frame,
  pipe: Workflow,
  frame: Frame,
  light: Lightbulb,
  vent: Fan,
  marking: MoveHorizontal,
};
export function DeviceIcon({ kind, size = 16 }: { kind: Kind; size?: number }) {
  const I = icons[kind] ?? Box;
  return <I size={size} strokeWidth={1.6} />;
}
export function Button({
  label,
  icon: I,
  onClick,
  active = false,
  disabled = false,
  children,
  className = '',
}: {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      className={['btn', active ? 'active' : '', className].join(' ')}
      onClick={onClick}
    >
      {I && <I size={15} strokeWidth={1.7} />} {children}
    </button>
  );
}
export function Num({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.1,
  unit,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}) {
  return (
    <label className="num">
      <span>{label}</span>
      <div>
        <input
          key={value}
          aria-label={label}
          type="number"
          defaultValue={+value.toFixed(3)}
          min={min}
          max={max}
          step={step}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const x = e.currentTarget.valueAsNumber;
            if (Number.isFinite(x) && x >= min && x <= max) onChange(step === 1 ? Math.round(x) : x);
            else e.currentTarget.value = String(value);
          }}
        />
        {unit && <small>{unit}</small>}
      </div>
    </label>
  );
}
export function Mark() {
  return (
    <svg width="29" height="31" viewBox="0 0 28 30" aria-hidden="true">
      <path fill="#ffbf70" d="M2 8 14 1l12 7-12 7z" />
      <path fill="#d7863e" d="m2 10 5 3v8l-5-3z" />
      <path fill="#eea051" d="m9 14 5 3v12l-5-3z" />
      <path fill="#ffb35e" d="m16 17 10-6v6l-5 3v5l-5 3z" />
    </svg>
  );
}
export const clock = (t: number) =>
  [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
