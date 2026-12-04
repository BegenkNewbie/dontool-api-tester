import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from 'lucide-react';

interface ResponseTableViewProps {
  data: unknown;
  searchQuery: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function extractTabularRows(data: unknown): { rows: Record<string, unknown>[]; sourcePath: string } | null {
  if (Array.isArray(data) && data.length > 0 && data.every(isPlainObject)) {
    return { rows: data, sourcePath: 'root' };
  }
  if (isPlainObject(data)) {
    for (const [k, val] of Object.entries(data)) {
      if (Array.isArray(val) && val.length > 0 && val.every(isPlainObject)) {
        return { rows: val, sourcePath: k };
      }
    }
    return { rows: [data], sourcePath: 'object' };
  }
  return null;
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function ResponseTableView({ data, searchQuery }: ResponseTableViewProps) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    setSortKey(null);
    setSortDir('asc');
  }, [data]);

  const extracted = useMemo(() => extractTabularRows(data), [data]);

  const columns = useMemo(() => {
    if (!extracted) return [];
    const colSet = new Set<string>();
    for (const row of extracted.rows.slice(0, 100)) {
      Object.keys(row).forEach((k) => colSet.add(k));
    }
    return Array.from(colSet);
  }, [extracted]);

  const filteredRows = useMemo(() => {
    if (!extracted) return [];
    const q = searchQuery.trim().toLowerCase();
    let list = extracted.rows;
    if (q) {
      list = list.filter((row) =>
        columns.some((col) => formatCell(row[col]).toLowerCase().includes(q)),
      );
    }
    if (sortKey) {
      list = [...list].sort((a, b) => {
        const av = a[sortKey];
        const bv = b[sortKey];
        if (typeof av === 'number' && typeof bv === 'number') {
          return sortDir === 'asc' ? av - bv : bv - av;
        }
        const cmp = formatCell(av).localeCompare(formatCell(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return list;
  }, [extracted, columns, searchQuery, sortKey, sortDir]);

  if (!extracted || columns.length === 0) {
    return (
      <div className="p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
        Table view is available for JSON objects or arrays of objects.
      </div>
    );
  }

  const handleSort = (col: string) => {
    if (sortKey === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(col);
      setSortDir('asc');
    }
  };

  const handleExportCsv = () => {
    const escapeCsv = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const header = columns.map(escapeCsv).join(',');
    const body = filteredRows
      .map((row) => columns.map((c) => escapeCsv(formatCell(row[c]))).join(','))
      .join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `response-${extracted.sourcePath}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-200 dark:border-zinc-800 text-[11px] text-slate-500 dark:text-zinc-400">
        <span>
          Showing {filteredRows.length} row(s) · {columns.length} column(s)
          {extracted.sourcePath !== 'root' ? ` · Source: ${extracted.sourcePath}` : ''}
        </span>
        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300"
        >
          <Download className="w-3 h-3" />
          CSV
        </button>
      </div>
      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse text-xs font-mono">
          <thead className="sticky top-0 bg-slate-100 dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800 z-10">
            <tr>
              <th className="px-2.5 py-1.5 text-[10px] text-slate-400 w-10 border-r border-slate-200 dark:border-zinc-800">#</th>
              {columns.map((col) => (
                <th
                  key={col}
                  onClick={() => handleSort(col)}
                  className="px-2.5 py-1.5 font-semibold text-slate-700 dark:text-zinc-200 border-r border-slate-200 dark:border-zinc-800 whitespace-nowrap cursor-pointer hover:bg-slate-200/60 dark:hover:bg-zinc-800/70 select-none"
                >
                  <span className="inline-flex items-center gap-1">
                    {col}
                    {sortKey === col ? (
                      sortDir === 'asc' ? <ArrowUp className="w-3 h-3 text-indigo-500" /> : <ArrowDown className="w-3 h-3 text-indigo-500" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 opacity-30" />
                    )}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-zinc-800/80">
            {filteredRows.map((row, idx) => (
              <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-zinc-900/50">
                <td className="px-2.5 py-1.5 text-[10px] text-slate-400 border-r border-slate-200 dark:border-zinc-800">
                  {idx + 1}
                </td>
                {columns.map((col) => {
                  const val = row[col];
                  const isObj = typeof val === 'object' && val !== null;
                  const str = formatCell(val);
                  return (
                    <td
                      key={col}
                      title={str}
                      className={`px-2.5 py-1.5 border-r border-slate-200 dark:border-zinc-800 max-w-xs truncate ${typeof val === 'number'
                          ? 'text-amber-600 dark:text-amber-400'
                          : typeof val === 'boolean'
                            ? 'text-purple-600 dark:text-purple-400'
                            : isObj
                              ? 'text-slate-500 dark:text-zinc-400'
                              : 'text-slate-800 dark:text-zinc-200'
                        }`}
                    >
                      {val === null || val === undefined ? (
                        <span className="text-slate-400 italic">null</span>
                      ) : (
                        str
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
