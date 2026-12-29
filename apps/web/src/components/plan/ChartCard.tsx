import clsx from 'clsx';
import { ChartColumn, Table2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

export interface ChartTable {
  head: string[];
  rows: Array<Array<string | number>>;
}

/** A chart with a title that says what it shows, its legend, and the same numbers as a table. */
export function ChartCard({
  title,
  subtitle,
  legend,
  action,
  table,
  empty,
  className,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  legend?: ReactNode;
  action?: ReactNode;
  table?: ChartTable;
  /** Shown instead of the chart when there is nothing to draw. */
  empty?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={clsx('card flex min-w-0 flex-col p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {action}
          {table && !empty && (
            <button type="button" className="btn btn-ghost btn-sm px-1.5 text-slate-500" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} title={asTable ? 'Show the chart' : 'Show the numbers as a table'}>
              {asTable ? <ChartColumn className="h-4 w-4" /> : <Table2 className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>
      {legend && !empty && !asTable && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">{legend}</div>}
      <div className="mt-3 min-h-0 flex-1">
        {empty ? (
          <div className="flex h-full min-h-32 items-center justify-center rounded-lg bg-slate-50 px-6 py-8 text-center text-sm text-slate-500">{empty}</div>
        ) : asTable && table ? (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  {table.head.map((h, i) => (
                    <th key={h} className={clsx('py-1.5 pr-3 font-medium', i ? 'text-right' : 'text-left')}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, r) => (
                  <tr key={r} className="border-b border-slate-100 last:border-0">
                    {row.map((cell, i) => (
                      <td key={i} className={clsx('py-1.5 pr-3', i ? 'text-right tabular-nums' : 'text-left text-slate-800')}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

export function LegendBox({ color, label, faded = false }: { color: string; label: string; faded?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color, opacity: faded ? 0.4 : 1 }} />
      {label}
    </span>
  );
}

export function LegendLine({ color, label, dashed = false }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="4" aria-hidden>
        <line x1="0" x2="16" y1="2" y2="2" stroke={color} strokeWidth="2" strokeDasharray={dashed ? '4 3' : undefined} />
      </svg>
      {label}
    </span>
  );
}
