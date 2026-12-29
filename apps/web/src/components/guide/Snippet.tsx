import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';

/** Text to paste somewhere else: into a terminal, or into a file. */
export function Snippet({ where, text }: { where: string; text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <figure className="overflow-hidden rounded-md border border-slate-200 bg-slate-50">
      <figcaption className="flex items-center justify-between gap-2 border-b border-slate-200 py-1 pr-1 pl-3 text-xs text-slate-600">
        {where}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => undefined)}>
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </figcaption>
      <pre className="overflow-x-auto px-3 py-2 font-mono text-[13px] leading-6 text-slate-800">{text}</pre>
    </figure>
  );
}

/** The name of a file or a setting inside a sentence. */
export function Code({ children }: { children: string }) {
  return <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em] text-slate-800">{children}</code>;
}
