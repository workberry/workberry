import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

/** A dialog over the page. Escape and the backdrop close it unless `busy`. */
export function Modal({ title, description, busy = false, onClose, children, wide = false }: { title: string; description?: ReactNode; busy?: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);

  // Escape belongs to the topmost layer, so it must not reach the page behind.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (!busy) onClose();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [busy, onClose]);

  // Keyboard focus moves in when the dialog opens and returns to where it was.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    return () => before?.focus?.();
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:pt-[8vh]" onClick={() => !busy && onClose()} role="presentation">
      <div ref={box} tabIndex={-1} className={`card w-full p-5 outline-none ${wide ? 'max-w-2xl' : 'max-w-lg'}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {description && <div className="mt-0.5 text-sm text-slate-500">{description}</div>}
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-ghost btn-sm" title="Close (Esc)" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
