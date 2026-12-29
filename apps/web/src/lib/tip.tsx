/** One tooltip for every chart mark, shown on hover and on keyboard focus. */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

const TipContext = createContext<((tip: TipState | null) => void) | null>(null);

export function TipProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<TipState | null>(null);
  return (
    <TipContext.Provider value={setTip}>
      {children}
      {tip && createPortal(<TipBox tip={tip} />, document.body)}
    </TipContext.Provider>
  );
}

function TipBox({ tip }: { tip: TipState }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: -9999, top: 0 });
  // Beside the pointer, but always inside the window.
  useLayoutEffect(() => {
    const box = ref.current!.getBoundingClientRect();
    const left = tip.x + 14 + box.width > window.innerWidth - 8 ? tip.x - box.width - 14 : tip.x + 14;
    const top = tip.y + 14 + box.height > window.innerHeight - 8 ? tip.y - box.height - 14 : tip.y + 14;
    setAt({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [tip]);
  return (
    <div ref={ref} role="tooltip" style={at} className="pointer-events-none fixed z-50 max-w-72 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-xl">
      {tip.content}
    </div>
  );
}

/** Props for a mark that explains itself. Give it a role or label too: a tooltip is never the only source. */
export function useTip() {
  const setTip = useContext(TipContext);
  if (!setTip) throw new Error('useTip must be used inside TipProvider');
  const hide = useCallback(() => setTip(null), [setTip]);
  return useMemo(
    () => ({
      show: (x: number, y: number, content: ReactNode) => setTip({ x, y, content }),
      hide,
      bind: (content: ReactNode) => ({
        onPointerMove: (e: PointerEvent) => setTip({ x: e.clientX, y: e.clientY, content }),
        onPointerLeave: hide,
        onFocus: (e: FocusEvent<Element>) => {
          // A click focuses too, and the pointer already shows the tip then.
          if (!e.currentTarget.matches(':focus-visible')) return;
          const box = e.currentTarget.getBoundingClientRect();
          setTip({ x: box.left + box.width / 2, y: box.bottom, content });
        },
        onBlur: hide,
      }),
    }),
    [setTip, hide],
  );
}

/** The usual tooltip body: a title, then value-first rows. */
export function TipBody({ title, rows, note }: { title: ReactNode; rows?: Array<{ color?: string; value: ReactNode; label: ReactNode }>; note?: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="font-medium text-slate-900">{title}</div>
      {rows?.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          {row.color && <span className="h-0.5 w-3 shrink-0 rounded" style={{ background: row.color }} />}
          <span className="font-semibold text-slate-900 tabular-nums">{row.value}</span>
          <span>{row.label}</span>
        </div>
      ))}
      {note && <div className="text-slate-500">{note}</div>}
    </div>
  );
}
