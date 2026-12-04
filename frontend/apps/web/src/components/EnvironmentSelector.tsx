import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, SlidersHorizontal } from 'lucide-react';
import type { Environment } from '@api-space/shared';

interface EnvironmentSelectorProps {
  environments: Environment[];
  activeEnvironmentId: string | null;
  onSelect: (envId: string | null) => void;
  onManage?: () => void;
}

export function EnvironmentSelector({
  environments,
  activeEnvironmentId,
  onSelect,
  onManage,
}: EnvironmentSelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeEnv = environments.find((e) => e.id === activeEnvironmentId) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...environments]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .filter((e) => !q || e.name.toLowerCase().includes(q));
  }, [environments, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setQuery('');
        }}
        aria-label="Active environment"
        aria-expanded={open}
        style={{
          backgroundColor: 'var(--as-header-chip-bg)',
          borderColor: 'var(--as-header-chip-border)',
          color: 'var(--as-header-text)',
        }}
        className="flex items-center justify-between gap-1.5 sm:gap-2 max-w-[96px] sm:max-w-48 px-2 sm:px-2.5 py-1.5 text-xs rounded-md border hover:opacity-85 transition-opacity"
      >
        <span className="truncate">{activeEnv ? activeEnv.name : 'No Environment'}</span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
      </button>

      {open && (
        <div
          className="absolute right-0 mt-1.5 z-50 w-64 rounded-lg border shadow-xl overflow-hidden bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-900 dark:text-zinc-100"
        >
          <div className="p-2 border-b border-slate-200 dark:border-zinc-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search environment..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto p-1 text-xs">
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                setOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left ${
                activeEnvironmentId === null
                  ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 font-medium'
                  : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
              }`}
            >
              <span>No Environment</span>
              {activeEnvironmentId === null && <Check className="w-3.5 h-3.5 shrink-0" />}
            </button>

            {filtered.length === 0 ? (
              <div className="px-2.5 py-3 text-center text-slate-500 dark:text-zinc-400">
                No environments found.
              </div>
            ) : (
              filtered.map((env) => {
                const isActive = env.id === activeEnvironmentId;
                return (
                  <button
                    key={env.id}
                    type="button"
                    onClick={() => {
                      onSelect(env.id);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left ${
                      isActive
                        ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 font-medium'
                        : 'text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className="truncate">{env.name}</span>
                    {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>

          {onManage && (
            <div className="p-1.5 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onManage();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                Manage Environments
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
