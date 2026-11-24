import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { compact, shortDay } from '../format';
import type { Row } from '../api';

export interface Series { key: string; label: string; color: string; format?: (v: number | null) => string }

function ChartTooltip({ active, payload, label, series, labelFormat }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tooltip">
      <div className="tooltip-title">{labelFormat ? labelFormat(label) : label}</div>
      {series.map((s: Series) => {
        const p = payload.find((x: any) => x.dataKey === s.key);
        return (
          <div className="tooltip-row" key={s.key}>
            <span><span className="swatch" style={{ background: s.color }} /> {s.label}</span>
            <b>{(s.format ?? compact)(p?.value ?? null)}</b>
          </div>
        );
      })}
    </div>
  );
}

export function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return <div className="legend">{series.map((s) => <span key={s.key}><span className="swatch" style={{ background: s.color }} />{s.label}</span>)}</div>;
}

const axis = { stroke: 'var(--text-muted)', fontSize: 12, tickLine: false, axisLine: false } as const;

/** Lines over days. One y-axis; series share a unit. */
export function TrendChart({ data, series, height = 260, yFormat = compact }: { data: Row[]; series: Series[]; height?: number; yFormat?: (v: number) => string }) {
  return (
    <div>
      <Legend series={series} />
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="day" tickFormatter={shortDay} {...axis} minTickGap={24} />
          <YAxis tickFormatter={(v) => yFormat(v)} {...axis} width={48} />
          <Tooltip content={<ChartTooltip series={series} labelFormat={shortDay} />} cursor={{ stroke: 'var(--text-muted)', strokeWidth: 1 }} />
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false}
              activeDot={{ r: 4, stroke: 'var(--surface-1)', strokeWidth: 2 }} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Stacked horizontal bars (parts of a whole per category); category names sit on the y-axis so long labels never collide. */
export function StackedBars({ data, xKey, series, xFormat }: { data: Row[]; xKey: string; series: Series[]; xFormat?: (v: string) => string }) {
  const height = 40 + data.length * 34;
  return (
    <div>
      <Legend series={series} />
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, bottom: 0, left: 0 }} barCategoryGap="22%">
          <CartesianGrid stroke="var(--grid)" horizontal={false} />
          <XAxis type="number" tickFormatter={(v) => compact(v)} {...axis} />
          <YAxis type="category" dataKey={xKey} tickFormatter={xFormat} {...axis} width={150} />
          <Tooltip content={<ChartTooltip series={series} labelFormat={xFormat} />} cursor={{ fill: 'var(--surface-2)' }} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} stroke="var(--surface-1)" strokeWidth={2}
              radius={i === series.length - 1 ? [0, 4, 4, 0] : [0, 0, 0, 0]} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
