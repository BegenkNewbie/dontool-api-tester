import { useState } from 'react';
import { ChevronDown, ChevronRight, Copy } from 'lucide-react';

interface JsonTreeViewProps {
  data: unknown;
  searchQuery: string;
  onCopyValue: (text: string) => void;
}

interface NodeProps {
  label?: string;
  value: unknown;
  depth: number;
  searchQuery: string;
  defaultOpenDepth: number;
  onCopyValue: (text: string) => void;
}

function highlightMatch(text: string, query: string) {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-amber-300/70 dark:bg-amber-500/40 text-inherit rounded px-0.5">
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </>
  );
}

function JsonNode({ label, value, depth, searchQuery, defaultOpenDepth, onCopyValue }: NodeProps) {
  const isArray = Array.isArray(value);
  const isObject = typeof value === 'object' && value !== null && !isArray;
  const isExpandable = isArray || isObject;
  const [open, setOpen] = useState(depth < defaultOpenDepth);

  if (!isExpandable) {
    let valEl: React.ReactNode;
    if (value === null) {
      valEl = <span className="text-slate-400 italic">null</span>;
    } else if (typeof value === 'boolean') {
      valEl = <span className="text-purple-600 dark:text-purple-400">{String(value)}</span>;
    } else if (typeof value === 'number') {
      valEl = <span className="text-amber-600 dark:text-amber-400">{String(value)}</span>;
    } else {
      valEl = (
        <span className="text-emerald-700 dark:text-emerald-400 break-all">
          "{highlightMatch(String(value), searchQuery)}"
        </span>
      );
    }

    return (
      <div className="group flex items-start gap-1 leading-5 hover:bg-slate-100/70 dark:hover:bg-zinc-800/40 rounded px-1">
        {label !== undefined && (
          <span className="text-indigo-700 dark:text-indigo-300 shrink-0">
            "{highlightMatch(label, searchQuery)}":
          </span>
        )}
        {valEl}
        <button
          type="button"
          onClick={() => onCopyValue(typeof value === 'string' ? value : JSON.stringify(value))}
          title="Copy value"
          className="opacity-0 group-hover:opacity-100 ml-1 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 transition-opacity"
        >
          <Copy className="w-2.5 h-2.5" />
        </button>
      </div>
    );
  }

  const entries = isArray
    ? (value as unknown[]).map((v, i) => [String(i), v] as const)
    : Object.entries(value as Record<string, unknown>);
  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  return (
    <div className="leading-5">
      <div className="group flex items-center gap-1 hover:bg-slate-100/70 dark:hover:bg-zinc-800/40 rounded px-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
        >
          {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        </button>
        {label !== undefined && (
          <span className="text-indigo-700 dark:text-indigo-300">
            "{highlightMatch(label, searchQuery)}":
          </span>
        )}
        <span className="text-slate-500 dark:text-zinc-400">
          {openBracket}
          {!open && (
            <span className="mx-1 text-[11px] text-slate-400 dark:text-zinc-500">
              {entries.length} {isArray ? 'items' : 'keys'}
            </span>
          )}
          {!open && closeBracket}
        </span>
        <button
          type="button"
          onClick={() => onCopyValue(JSON.stringify(value, null, 2))}
          title="Copy JSON"
          className="opacity-0 group-hover:opacity-100 ml-1 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 transition-opacity"
        >
          <Copy className="w-2.5 h-2.5" />
        </button>
      </div>

      {open && (
        <div className="pl-4 border-l border-slate-200 dark:border-zinc-800 ml-2">
          {entries.map(([k, v]) => (
            <JsonNode
              key={k}
              label={isArray ? undefined : k}
              value={v}
              depth={depth + 1}
              searchQuery={searchQuery}
              defaultOpenDepth={defaultOpenDepth}
              onCopyValue={onCopyValue}
            />
          ))}
          <div className="text-slate-500 dark:text-zinc-400 px-1">{closeBracket}</div>
        </div>
      )}
    </div>
  );
}

export function JsonTreeView({ data, searchQuery, onCopyValue }: JsonTreeViewProps) {
  const [expandSeed, setExpandSeed] = useState(0);
  const [defaultDepth, setDefaultDepth] = useState(2);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-end gap-2 px-3 py-1 border-b border-slate-200 dark:border-zinc-800 text-[11px]">
        <button
          type="button"
          onClick={() => {
            setDefaultDepth(10);
            setExpandSeed((s) => s + 1);
          }}
          className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
        >
          Expand All
        </button>
        <span className="text-slate-300 dark:text-zinc-700">|</span>
        <button
          type="button"
          onClick={() => {
            setDefaultDepth(1);
            setExpandSeed((s) => s + 1);
          }}
          className="text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
        >
          Collapse
        </button>
      </div>
      <div className="flex-1 overflow-auto p-3 text-xs font-mono">
        <JsonNode
          key={expandSeed}
          value={data}
          depth={0}
          searchQuery={searchQuery}
          defaultOpenDepth={defaultDepth}
          onCopyValue={onCopyValue}
        />
      </div>
    </div>
  );
}
