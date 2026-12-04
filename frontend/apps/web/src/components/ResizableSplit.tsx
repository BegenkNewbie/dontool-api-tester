import { useRef, useState, type ReactNode } from 'react';
import type { LayoutOrientation } from '../stores/useWorkspaceStore.js';

interface ResizableSplitProps {
  left: ReactNode;
  right: ReactNode;
  orientation: LayoutOrientation;
  mobilePane: 'request' | 'response';
  onMobilePaneChange: (pane: 'request' | 'response') => void;
}

export function ResizableSplit({
  left,
  right,
  orientation,
  mobilePane,
  onMobilePaneChange,
}: ResizableSplitProps) {
  const [splitPercent, setSplitPercent] = useState<number>(() => {
    const saved = Number(localStorage.getItem('api-space-split-percent'));
    return Number.isFinite(saved) && saved >= 25 && saved <= 75 ? saved : 50;
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const leftRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const isVertical = orientation === 'stacked';
  const isTabbed = orientation === 'tabbed';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isTabbed) return;
    const container = containerRef.current;
    const leftEl = leftRef.current;
    if (!container || !leftEl) return;

    e.preventDefault();
    setDragging(true);
    const rect = container.getBoundingClientRect();
    let latestPct = splitPercent;

    const onMove = (ev: PointerEvent) => {
      const size = isVertical ? rect.height : rect.width;
      if (size <= 0) return;
      const offset = isVertical ? ev.clientY - rect.top : ev.clientX - rect.left;
      const raw = (offset / size) * 100;
      latestPct = Math.min(75, Math.max(25, Math.round(raw * 10) / 10));
      leftEl.style.setProperty('--as-split-size', `${latestPct}%`);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragging(false);
      setSplitPercent(latestPct);
      localStorage.setItem('api-space-split-percent', String(latestPct));
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleDoubleClick = () => {
    setSplitPercent(50);
    localStorage.setItem('api-space-split-percent', '50');
    leftRef.current?.style.setProperty('--as-split-size', '50%');
  };

  if (isTabbed) {
    return (
      <div className="flex-1 flex flex-col min-h-0">
        <div
          className="hidden md:flex border-b text-xs font-medium px-3 gap-2"
          style={{ backgroundColor: 'var(--as-surface-bg)', borderColor: 'var(--as-border)' }}
        >
          <button
            type="button"
            onClick={() => onMobilePaneChange('request')}
            className={`px-3 py-1.5 border-b-2 ${
              mobilePane === 'request' ? 'text-slate-900 dark:text-white' : 'border-transparent text-slate-500'
            }`}
            style={mobilePane === 'request' ? { borderColor: 'var(--as-accent)' } : undefined}
          >
            Request
          </button>
          <button
            type="button"
            onClick={() => onMobilePaneChange('response')}
            className={`px-3 py-1.5 border-b-2 ${
              mobilePane === 'response' ? 'text-slate-900 dark:text-white' : 'border-transparent text-slate-500'
            }`}
            style={mobilePane === 'response' ? { borderColor: 'var(--as-accent)' } : undefined}
          >
            Response
          </button>
        </div>

        <div className={`${mobilePane === 'request' ? 'flex' : 'hidden'} flex-1 flex-col min-h-0`}>
          {left}
        </div>
        <div
          className={`${mobilePane === 'response' ? 'flex' : 'hidden'} flex-1 flex-col min-h-0`}
          style={{ backgroundColor: 'var(--as-surface-bg)' }}
        >
          {right}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`flex-1 flex flex-col ${isVertical ? '' : 'lg:flex-row'} min-h-0 ${
        dragging ? (isVertical ? 'select-none cursor-row-resize' : 'select-none cursor-col-resize') : ''
      }`}
    >
      <div
        ref={leftRef}
        style={
          {
            '--as-split-size': `${splitPercent}%`,
            borderColor: 'var(--as-border)',
          } as React.CSSProperties
        }
        className={`${
          mobilePane === 'request' ? 'flex' : 'hidden'
        } md:flex flex-col flex-1 ${
          isVertical
            ? 'md:flex-none md:h-[var(--as-split-size)] border-b'
            : 'lg:flex-none lg:w-[var(--as-split-size)] border-b lg:border-b-0 lg:border-r'
        } min-w-0 min-h-0`}
      >
        {left}
      </div>

      {/* Desktop Draggable Divider */}
      <div
        role="separator"
        aria-orientation={isVertical ? 'horizontal' : 'vertical'}
        aria-label="Resize request and response panels (double-click to reset 50:50)"
        title="Drag to resize · Double-click to reset 50:50"
        onPointerDown={handlePointerDown}
        onDoubleClick={handleDoubleClick}
        className={`${
          isVertical
            ? 'hidden md:flex items-center justify-center h-1.5 -my-0.5 cursor-row-resize'
            : 'hidden lg:flex items-center justify-center w-1.5 -mx-0.5 cursor-col-resize'
        } z-10 group shrink-0`}
      >
        <div
          className={`${
            isVertical ? 'h-0.5 w-8' : 'w-0.5 h-8'
          } rounded-full transition-colors ${
            dragging
              ? 'bg-indigo-500'
              : 'bg-slate-300 dark:bg-zinc-700 group-hover:bg-indigo-500'
          }`}
        />
      </div>

      <div
        className={`${
          mobilePane === 'response' ? 'flex' : 'hidden'
        } md:flex flex-col flex-1 min-w-0 min-h-0`}
        style={{ backgroundColor: 'var(--as-surface-bg)' }}
      >
        {right}
      </div>
    </div>
  );
}
