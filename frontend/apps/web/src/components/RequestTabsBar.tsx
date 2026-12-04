import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import type { RequestTab } from '../stores/useWorkspaceStore.js';
import { METHOD_TEXT_CLASSES } from '../lib/methodColors.js';
import { ConfirmDialog } from './ConfirmDialog.js';

interface RequestTabsBarProps {
  tabs: RequestTab[];
  activeTabId: string | null;
  onSelectTab: (tabId: string) => void;
  onCreateTab: () => void;
  onCloseTabs: (tabIds: string[]) => void;
}

interface TabMenuState {
  tabId: string;
  index: number;
  x: number;
  y: number;
}

export function RequestTabsBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCreateTab,
  onCloseTabs,
}: RequestTabsBarProps) {
  const [menu, setMenu] = useState<TabMenuState | null>(null);
  const [pendingCloseIds, setPendingCloseIds] = useState<string[] | null>(null);
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!activeTabId) return;
    const el = tabRefs.current[activeTabId];
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [activeTabId]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    const onClick = () => setMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [menu]);

  const requestClose = (ids: string[]) => {
    if (ids.length === 0) return;
    const dirtyTabs = tabs.filter((t) => ids.includes(t.tabId) && (t.dirty || t.isDraft));
    if (dirtyTabs.length > 0) {
      setPendingCloseIds(ids);
    } else {
      onCloseTabs(ids);
    }
  };

  const dirtyNames = pendingCloseIds
    ? tabs
        .filter((t) => pendingCloseIds.includes(t.tabId) && (t.dirty || t.isDraft))
        .map((t) => t.name)
    : [];

  return (
    <>
      <div
        className="flex items-center border-b overflow-x-auto"
        style={{
          backgroundColor: 'var(--as-surface-bg)',
          borderColor: 'var(--as-border)',
        }}
      >
        {tabs.map((t, index) => {
          const isActive = t.tabId === activeTabId;
          return (
            <div
              key={t.tabId}
              ref={(el) => {
                tabRefs.current[t.tabId] = el;
              }}
              onClick={() => onSelectTab(t.tabId)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ tabId: t.tabId, index, x: e.clientX, y: e.clientY });
              }}
              className={`group flex items-center gap-2 px-3 py-2 text-xs border-r cursor-pointer shrink-0 max-w-52 ${
                isActive
                  ? 'font-medium text-slate-900 dark:text-zinc-100'
                  : 'text-slate-500 dark:text-zinc-400 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
              style={{
                backgroundColor: isActive ? 'var(--as-canvas-bg)' : undefined,
                borderColor: 'var(--as-border)',
              }}
            >
              <span className={`font-mono text-[10px] font-semibold ${METHOD_TEXT_CLASSES[t.method]}`}>
                {t.method}
              </span>
              <span className={`truncate ${t.isDraft ? 'italic' : ''}`}>{t.name}</span>
              {t.isDraft ? (
                <span
                  className="shrink-0 px-1 py-0.2 rounded text-[9px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  title="Draft — not saved yet"
                >
                  Draft
                </span>
              ) : (
                t.dirty && (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: 'var(--as-accent)' }}
                    title="Unsaved changes"
                  />
                )
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  requestClose([t.tabId]);
                }}
                aria-label={`Close ${t.name}`}
                className="opacity-60 group-hover:opacity-100 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onCreateTab}
          aria-label="New request tab"
          className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-zinc-100 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {menu &&
        createPortal(
          <div
            style={{
              left: Math.min(menu.x, window.innerWidth - 190),
              top: Math.min(menu.y, window.innerHeight - 180),
            }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-44 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-xl py-1 text-xs"
          >
            <button
              type="button"
              onClick={() => {
                const id = menu.tabId;
                setMenu(null);
                requestClose([id]);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Close Tab
            </button>
            <button
              type="button"
              disabled={tabs.length <= 1}
              onClick={() => {
                const id = menu.tabId;
                setMenu(null);
                requestClose(tabs.filter((t) => t.tabId !== id).map((t) => t.tabId));
              }}
              className="w-full px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none"
            >
              Close Other Tabs
            </button>
            <button
              type="button"
              disabled={menu.index === 0}
              onClick={() => {
                const idx = menu.index;
                setMenu(null);
                requestClose(tabs.slice(0, idx).map((t) => t.tabId));
              }}
              className="w-full px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none"
            >
              Close Tabs to Left
            </button>
            <button
              type="button"
              disabled={menu.index >= tabs.length - 1}
              onClick={() => {
                const idx = menu.index;
                setMenu(null);
                requestClose(tabs.slice(idx + 1).map((t) => t.tabId));
              }}
              className="w-full px-3 py-1.5 text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none"
            >
              Close Tabs to Right
            </button>
            <div className="my-1 border-t border-slate-200 dark:border-zinc-800" />
            <button
              type="button"
              onClick={() => {
                setMenu(null);
                requestClose(tabs.map((t) => t.tabId));
              }}
              className="w-full px-3 py-1.5 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              Close All Tabs
            </button>
          </div>,
          document.body,
        )}

      <ConfirmDialog
        open={Boolean(pendingCloseIds)}
        title="Unsaved Changes"
        message={
          dirtyNames.length === 1
            ? `"${dirtyNames[0]}" has unsaved changes. Discard changes and close?`
            : `${dirtyNames.length} tab(s) have unsaved changes (${dirtyNames.slice(0, 3).join(', ')}${
                dirtyNames.length > 3 ? ', ...' : ''
              }). Discard changes and close?`
        }
        confirmLabel="Discard & Close"
        onCancel={() => setPendingCloseIds(null)}
        onConfirm={() => {
          if (pendingCloseIds) onCloseTabs(pendingCloseIds);
          setPendingCloseIds(null);
        }}
      />
    </>
  );
}
