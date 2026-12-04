import { useMemo, useRef } from 'react';

interface JsonCodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  wrap: boolean;
  rows?: number;
  fillHeight?: boolean;
}

interface Token {
  kind: 'comment' | 'key' | 'string' | 'number' | 'boolean' | 'plain';
  text: string;
}

function tokenizeJsonWithComments(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  const push = (kind: Token['kind'], text: string) => {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) {
      last.text += text;
    } else {
      tokens.push({ kind, text });
    }
  };

  while (i < input.length) {
    const ch = input[i]!;
    const next = input[i + 1];

    // Single-line // or # comment
    if ((ch === '/' && next === '/') || ch === '#') {
      const start = i;
      while (i < input.length && input[i] !== '\n') i += 1;
      push('comment', input.slice(start, i));
      continue;
    }

    // Multi-line /* ... */ comment
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i = Math.min(input.length, i + 2);
      push('comment', input.slice(start, i));
      continue;
    }

    // String literal (check if followed by ':' -> key)
    if (ch === '"') {
      const start = i;
      i += 1;
      let escaped = false;
      while (i < input.length) {
        const c = input[i]!;
        i += 1;
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') break;
      }
      let j = i;
      while (j < input.length && (input[j] === ' ' || input[j] === '\t')) j += 1;
      push(input[j] === ':' ? 'key' : 'string', input.slice(start, i));
      continue;
    }

    // Numbers
    if (/[0-9-]/.test(ch)) {
      const m = input.slice(i).match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (m) {
        push('number', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Booleans & null
    const kwMatch = input.slice(i).match(/^(?:true|false|null)\b/);
    if (kwMatch) {
      push('boolean', kwMatch[0]);
      i += kwMatch[0].length;
      continue;
    }

    push('plain', ch);
    i += 1;
  }

  return tokens;
}

const TOKEN_CLASSES: Record<Token['kind'], string> = {
  comment: 'text-emerald-600/75 dark:text-emerald-400/65 italic',
  key: 'text-indigo-700 dark:text-indigo-300',
  string: 'text-emerald-700 dark:text-emerald-400',
  number: 'text-amber-600 dark:text-amber-400',
  boolean: 'text-purple-600 dark:text-purple-400',
  plain: 'text-slate-800 dark:text-zinc-200',
};

export function JsonCodeEditor({ value, onChange, wrap, rows = 10, fillHeight = false }: JsonCodeEditorProps) {
  const preRef = useRef<HTMLPreElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  const tokens = useMemo(() => tokenizeJsonWithComments(value), [value]);

  const handleScroll = () => {
    if (preRef.current && taRef.current) {
      preRef.current.scrollTop = taRef.current.scrollTop;
      preRef.current.scrollLeft = taRef.current.scrollLeft;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = value.indexOf('\n', end);
      const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
      const block = value.slice(lineStart, lineEnd);
      const lines = block.split('\n');
      const allCommented = lines.every((l) => l.trim() === '' || l.trimStart().startsWith('//'));
      const nextLines = lines.map((l) => {
        if (l.trim() === '') return l;
        if (allCommented) return l.replace(/^(\s*)\/\/\s?/, '$1');
        return l.replace(/^(\s*)/, '$1// ');
      });
      const updated = value.slice(0, lineStart) + nextLines.join('\n') + value.slice(lineEnd);
      onChange(updated);
    }
  };

  const wrapCls = wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto';

  return (
    <div className={fillHeight ? 'flex flex-col flex-1 min-h-0 gap-1' : 'space-y-1'}>
      <div
        className={`relative rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus-within:ring-1 focus-within:ring-indigo-500 overflow-hidden ${
          fillHeight ? 'flex-1 min-h-0' : ''
        }`}
      >
        <pre
          ref={preRef}
          aria-hidden="true"
          className={`pointer-events-none m-0 p-3 text-xs font-mono leading-5 overflow-hidden ${
            fillHeight ? 'h-full' : ''
          } ${wrapCls}`}
          style={fillHeight ? undefined : { minHeight: `${rows * 1.25 + 1.5}rem`, maxHeight: '24rem' }}
        >
          {tokens.map((t, idx) => (
            <span key={idx} className={TOKEN_CLASSES[t.kind]}>
              {t.text}
            </span>
          ))}
          {value.endsWith('\n') ? '\n ' : ' '}
        </pre>
        <textarea
          ref={taRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          rows={rows}
          spellCheck={false}
          wrap={wrap ? 'soft' : 'off'}
          placeholder={'{\n  "key": "value"\n  // "disabled_key": "commented out"\n}'}
          className={`absolute inset-0 w-full h-full resize-none p-3 text-xs font-mono leading-5 bg-transparent text-transparent caret-slate-900 dark:caret-zinc-100 placeholder:text-slate-400 focus:outline-none ${wrapCls}`}
        />
      </div>
      <div className="text-[10px] text-slate-400 dark:text-zinc-500 flex items-center justify-between px-0.5">
        <span>Supports <code>//</code>, <code>/* ... */</code>, and <code>#</code> comments (stripped automatically on Send)</span>
        <span className="hidden sm:inline font-mono">Ctrl+/ to toggle comment</span>
      </div>
    </div>
  );
}
