import { Loader2 } from 'lucide-react';

export function InlineSpinner({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return <Loader2 className={`${className} animate-spin shrink-0`} aria-hidden="true" />;
}

export function TopProgressBar({ active, label }: { active: boolean; label?: string }) {
  if (!active) return null;
  return (
    <div className="relative h-0.5 w-full bg-indigo-500/15 overflow-hidden shrink-0" role="progressbar" aria-label={label || 'Loading'}>
      <div
        className="h-full w-1/3 rounded-full"
        style={{
          background: 'linear-gradient(90deg, transparent, #4F46E5, #34D399, transparent)',
          animation: 'as-indeterminate 1.2s ease-in-out infinite',
        }}
      />
    </div>
  );
}

export function SkeletonRow({ lines = 1 }: { lines?: number }) {
  return (
    <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-zinc-800/70 space-y-2 animate-pulse">
      <div className="h-3 w-2/5 rounded bg-slate-200 dark:bg-zinc-800" />
      {lines > 1 && <div className="h-2.5 w-3/5 rounded bg-slate-100 dark:bg-zinc-800/70" />}
    </div>
  );
}
