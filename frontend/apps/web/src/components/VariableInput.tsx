import { useMemo, useRef, type InputHTMLAttributes } from 'react';

const VAR_TOKEN_REGEX = /(\{\{\s*[A-Za-z_][A-Za-z0-9_.-]*\s*\}\})/g;

interface VariableInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: string;
  onChange: (nextValue: string) => void;
  variables?: Record<string, string>;
  wrapperClassName?: string;
}

export function VariableInput({
  value,
  onChange,
  variables = {},
  className = '',
  wrapperClassName = '',
  placeholder,
  title,
  onScroll,
  ...rest
}: VariableInputProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const hasVariables = value.includes('{{');

  const { segments, computedTitle } = useMemo(() => {
    if (!hasVariables) {
      return { segments: null, computedTitle: title };
    }

    const parts = value.split(VAR_TOKEN_REGEX);
    const tooltips: string[] = [];

    const segs = parts.map((part, idx) => {
      if (part.startsWith('{{') && part.endsWith('}}')) {
        const key = part.slice(2, -2).trim();
        const exists = Object.prototype.hasOwnProperty.call(variables, key);
        if (exists) {
          tooltips.push(`{{${key}}} = ${variables[key]}`);
        } else {
          tooltips.push(`{{${key}}} (unresolved variable)`);
        }
        return { key: `${idx}-${part}`, text: part, isVar: true, exists };
      }
      return { key: `${idx}`, text: part, isVar: false, exists: false };
    });

    return {
      segments: segs,
      computedTitle: title ?? (tooltips.length > 0 ? tooltips.join('\n') : undefined),
    };
  }, [value, hasVariables, variables, title]);

  const syncScroll = () => {
    if (backdropRef.current && inputRef.current) {
      backdropRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };

  return (
    <div className={`relative min-w-0 ${wrapperClassName}`}>
      {hasVariables && segments && (
        <div
          ref={backdropRef}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 overflow-hidden whitespace-pre flex items-center border border-transparent select-none ${className}`}
          style={{ background: 'transparent' }}
        >
          <span className="inline-block leading-normal">
            {segments.map((seg) =>
              seg.isVar ? (
                <span
                  key={seg.key}
                  className={
                    seg.exists
                      ? 'bg-emerald-600 text-white rounded-[3px] shadow-[0_0_0_1.5px_#059669]'
                      : 'bg-red-500 text-white rounded-[3px] shadow-[0_0_0_1.5px_#ef4444]'
                  }
                >
                  {seg.text}
                </span>
              ) : (
                <span key={seg.key}>{seg.text}</span>
              ),
            )}
          </span>
        </div>
      )}

      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          requestAnimationFrame(syncScroll);
        }}
        onScroll={(e) => {
          syncScroll();
          onScroll?.(e);
        }}
        onKeyUp={syncScroll}
        onClick={syncScroll}
        placeholder={placeholder}
        title={computedTitle}
        className={`w-full relative ${
          hasVariables
            ? '!bg-transparent !text-transparent caret-slate-900 dark:caret-zinc-100 selection:bg-indigo-500/30'
            : ''
        } ${className}`}
        {...rest}
      />
    </div>
  );
}
