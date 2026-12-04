import { Plus, Trash2 } from 'lucide-react';
import type { KeyValueRow } from '@api-space/shared';
import { VariableInput } from './VariableInput.js';

interface KeyValueGridProps {
  rows: KeyValueRow[];
  onChange: (next: KeyValueRow[]) => void;
  variables?: Record<string, string>;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  addLabel?: string;
}

export function KeyValueGrid({
  rows,
  onChange,
  variables,
  keyPlaceholder = 'Key',
  valuePlaceholder = 'Value',
  addLabel = 'Add row',
}: KeyValueGridProps) {
  const updateRow = (id: string, patch: Partial<KeyValueRow>) => {
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    onChange(rows.filter((r) => r.id !== id));
  };

  const addRow = () => {
    onChange([
      ...rows,
      { id: `kv-${crypto.randomUUID().slice(0, 8)}`, key: '', value: '', enabled: true },
    ]);
  };

  return (
    <div className="space-y-2">
      {rows.length > 0 && (
        <div className="border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden divide-y divide-slate-200 dark:divide-zinc-800">
          {rows.map((row) => (
            <div key={row.id} className="flex items-center gap-2 px-2.5 py-1.5 bg-white dark:bg-zinc-900">
              <input
                type="checkbox"
                checked={row.enabled}
                onChange={(e) => updateRow(row.id, { enabled: e.target.checked })}
                aria-label="Enable row"
                className="h-3.5 w-3.5 rounded border-slate-300 dark:border-zinc-700 accent-indigo-600 cursor-pointer"
              />
              <input
                type="text"
                value={row.key}
                onChange={(e) => updateRow(row.id, { key: e.target.value })}
                placeholder={keyPlaceholder}
                className="w-2/5 min-w-0 bg-transparent text-xs font-mono text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 rounded px-1.5 py-1"
              />
              <div className="w-px h-4 bg-slate-200 dark:bg-zinc-800 shrink-0" />
              <VariableInput
                value={row.value}
                onChange={(val) => updateRow(row.id, { value: val })}
                variables={variables}
                placeholder={valuePlaceholder}
                wrapperClassName="flex-1"
                className="bg-transparent text-xs font-mono text-slate-700 dark:text-zinc-300 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 rounded px-1.5 py-1"
              />
              <button
                type="button"
                onClick={() => removeRow(row.id)}
                aria-label="Delete row"
                className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={addRow}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400 px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800/70 transition-colors"
      >
        <Plus className="w-3.5 h-3.5" />
        {addLabel}
      </button>
    </div>
  );
}
