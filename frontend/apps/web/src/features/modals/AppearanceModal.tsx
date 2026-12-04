import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Moon, Sun, X } from 'lucide-react';
import { APP_FONTS, type AppFontId } from '../../lib/fonts.js';
import { APP_THEMES, isSystemOsDark, type AppThemeId } from '../../lib/themes.js';
import {
  useWorkspaceStore,
  type LayoutOrientation,
  type SidebarPosition,
  type UiDensity,
} from '../../stores/useWorkspaceStore.js';

interface AppearanceModalProps {
  open: boolean;
  onClose: () => void;
}

export function AppearanceModal({ open, onClose }: AppearanceModalProps) {
  if (!open) return null;
  return <AppearanceDrawerContent onClose={onClose} />;
}

function AppearanceDrawerContent({ onClose }: { onClose: () => void }) {
  const {
    theme,
    font,
    layoutOrientation,
    sidebarPosition,
    uiDensity,
    previewAppearancePreferences,
    saveAppearancePreferences,
  } = useWorkspaceStore();

  const initialSavedRef = useRef({
    theme,
    font,
    layoutOrientation,
    sidebarPosition,
    uiDensity,
  });

  const [tab, setTab] = useState<'style' | 'layout'>('style');
  const [draftTheme, setDraftTheme] = useState<AppThemeId>(theme);
  const [draftFont, setDraftFont] = useState<AppFontId>(font);
  const [draftOrientation, setDraftOrientation] = useState<LayoutOrientation>(layoutOrientation);
  const [draftSidebarPos, setDraftSidebarPos] = useState<SidebarPosition>(sidebarPosition);
  const [draftDensity, setDraftDensity] = useState<UiDensity>(uiDensity);
  const [systemIsDark, setSystemIsDark] = useState<boolean>(() => isSystemOsDark());

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemIsDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const handleCancel = useCallback(() => {
    previewAppearancePreferences(initialSavedRef.current);
    onClose();
  }, [previewAppearancePreferences, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleCancel]);

  const applyLiveDraft = (patch: {
    theme?: AppThemeId;
    font?: AppFontId;
    layoutOrientation?: LayoutOrientation;
    sidebarPosition?: SidebarPosition;
    uiDensity?: UiDensity;
  }) => {
    const next = {
      theme: patch.theme ?? draftTheme,
      font: patch.font ?? draftFont,
      layoutOrientation: patch.layoutOrientation ?? draftOrientation,
      sidebarPosition: patch.sidebarPosition ?? draftSidebarPos,
      uiDensity: patch.uiDensity ?? draftDensity,
    };
    if (patch.theme !== undefined) setDraftTheme(patch.theme);
    if (patch.font !== undefined) setDraftFont(patch.font);
    if (patch.layoutOrientation !== undefined) setDraftOrientation(patch.layoutOrientation);
    if (patch.sidebarPosition !== undefined) setDraftSidebarPos(patch.sidebarPosition);
    if (patch.uiDensity !== undefined) setDraftDensity(patch.uiDensity);
    previewAppearancePreferences(next);
  };

  const saved = initialSavedRef.current;
  const isDirty =
    draftTheme !== saved.theme ||
    draftFont !== saved.font ||
    draftOrientation !== saved.layoutOrientation ||
    draftSidebarPos !== saved.sidebarPosition ||
    draftDensity !== saved.uiDensity;

  const handleSave = () => {
    saveAppearancePreferences({
      theme: draftTheme,
      font: draftFont,
      layoutOrientation: draftOrientation,
      sidebarPosition: draftSidebarPos,
      uiDensity: draftDensity,
    });
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 pointer-events-none"
      role="dialog"
      aria-modal="false"
      aria-label="Appearance & Layout"
    >
      <div
        className={`pointer-events-auto fixed top-14 bottom-8 ${
          draftSidebarPos === 'right' ? 'left-3' : 'right-3'
        } w-[480px] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-2xl flex flex-col overflow-hidden as-modal-panel`}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-zinc-800 shrink-0">
          <div>
            <h2 className="text-xs font-semibold text-slate-900 dark:text-zinc-100">
              Appearance &amp; Layout
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Live preview active · Save to persist.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Option A: 2 Compact Tabs */}
        <div className="flex border-b border-slate-200 dark:border-zinc-800 px-4 text-xs font-medium shrink-0">
          {(
            [
              ['style', 'Theme & Font'],
              ['layout', 'Layout'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-2 border-b-2 transition-colors ${
                tab === id
                  ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'style' ? (
            <>
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Color Theme
                  </h3>
                  {draftTheme !== 'system' && (
                    <button
                      type="button"
                      onClick={() => applyLiveDraft({ theme: 'system' })}
                      className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Reset to System
                    </button>
                  )}
                </div>

                {/* System (Follow Device) Full-Width Card */}
                <button
                  type="button"
                  onClick={() => applyLiveDraft({ theme: 'system' })}
                  className={`w-full flex items-center justify-between gap-3 p-2.5 mb-2 rounded-xl border text-left transition-all duration-150 ${
                    draftTheme === 'system'
                      ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30'
                      : 'border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {/* Split Light / Dark Preview */}
                    <div className="w-11 h-8 rounded-md border border-slate-200 dark:border-zinc-700 overflow-hidden shrink-0 flex">
                      <div className="w-1/2 h-full flex flex-col bg-white">
                        <div className="h-2 w-full bg-slate-100 border-b border-slate-200" />
                        <div className="flex-1 relative bg-white">
                          <span className="absolute bottom-1 right-1 w-2 h-1 rounded-xs bg-blue-600" />
                        </div>
                      </div>
                      <div className="w-1/2 h-full flex flex-col bg-[#101012]">
                        <div className="h-2 w-full bg-[#09090B] border-b border-zinc-800" />
                        <div className="flex-1 relative bg-[#101012]">
                          <span className="absolute bottom-1 right-1 w-2 h-1 rounded-xs bg-blue-500" />
                        </div>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900 dark:text-zinc-100">
                          System (Follow Device)
                        </span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200/80 dark:border-zinc-700">
                          {systemIsDark ? (
                            <>
                              <Moon className="w-2.5 h-2.5" />
                              Detected: Dark
                            </>
                          ) : (
                            <>
                              <Sun className="w-2.5 h-2.5" />
                              Detected: Light
                            </>
                          )}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                        Syncs automatically with your OS light or dark mode.
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {draftTheme === 'system' ? (
                      <span className="w-4 h-4 rounded-full bg-indigo-600 text-white inline-flex items-center justify-center">
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    ) : (
                      <span className="w-4 h-4 rounded-full border border-slate-300 dark:border-zinc-600 inline-block" />
                    )}
                  </div>
                </button>

                {/* 2-Column Theme Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {APP_THEMES.map((t) => {
                    const active = draftTheme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => applyLiveDraft({ theme: t.id })}
                        className={`flex items-start justify-between gap-2 p-2.5 rounded-xl border text-left transition-all duration-150 ${
                          active
                            ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30'
                            : 'border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className="w-10 h-8 rounded-md border overflow-hidden shrink-0 flex flex-col mt-0.5"
                            style={{ borderColor: t.vars['--as-border'] }}
                          >
                            <div className="h-2 w-full" style={{ backgroundColor: t.vars['--as-header-bg'] }} />
                            <div className="flex-1 flex">
                              <div className="w-3 h-full" style={{ backgroundColor: t.vars['--as-sidebar-bg'] }} />
                              <div className="flex-1 h-full relative" style={{ backgroundColor: t.vars['--as-canvas-bg'] }}>
                                <span
                                  className="absolute bottom-1 right-1 w-2 h-1 rounded-xs"
                                  style={{ backgroundColor: t.vars['--as-accent'] }}
                                />
                              </div>
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-900 dark:text-zinc-100 leading-snug truncate">
                              {t.name.replace(/ \(Simple (Light|Dark)\)/, '')}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-zinc-400 leading-relaxed line-clamp-2 mt-0.5">
                              {t.description}
                            </div>
                          </div>
                        </div>
                        {active && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-zinc-200 mb-1.5">
                  Typography (UI &amp; Code)
                </h3>
                <div className="space-y-1.5">
                  {APP_FONTS.map((f) => {
                    const active = draftFont === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => applyLiveDraft({ font: f.id })}
                        className={`w-full flex items-center justify-between gap-2.5 p-2 rounded-lg border text-left transition-colors ${
                          active
                            ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30'
                            : 'border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate"
                              style={{ fontFamily: f.sans }}
                            >
                              {f.name}
                            </span>
                            <span
                              className="text-[10px] text-slate-500 dark:text-zinc-400 shrink-0"
                              style={{ fontFamily: f.mono }}
                            >
                              GET /v1/users
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                            {f.description}
                          </div>
                        </div>
                        {active && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-zinc-200 mb-1.5">
                  Editor &amp; Response Split
                </h3>
                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  {(
                    [
                      ['side-by-side', 'Side', 'Left / Right'],
                      ['stacked', 'Stacked', 'Top / Bottom'],
                      ['tabbed', 'Single', 'Tabbed'],
                    ] as Array<[LayoutOrientation, string, string]>
                  ).map(([id, label, sub]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => applyLiveDraft({ layoutOrientation: id })}
                      className={`p-2 rounded-lg border text-left transition-colors ${
                        draftOrientation === id
                          ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
                          : 'border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800/50'
                      }`}
                    >
                      <div className="font-semibold">{label}</div>
                      <div className="text-[10px] opacity-75">{sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-zinc-200 mb-1.5">
                    Sidebar
                  </h3>
                  <div className="grid grid-cols-2 gap-1 text-xs">
                    {(['left', 'right'] as SidebarPosition[]).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => applyLiveDraft({ sidebarPosition: pos })}
                        className={`py-1.5 px-2 rounded-md border font-medium capitalize transition-colors ${
                          draftSidebarPos === pos
                            ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
                            : 'border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-zinc-200 mb-1.5">
                    Density
                  </h3>
                  <div className="grid grid-cols-2 gap-1 text-xs">
                    {(['compact', 'comfortable'] as UiDensity[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => applyLiveDraft({ uiDensity: d })}
                        className={`py-1.5 px-1.5 rounded-md border text-[11px] font-medium capitalize transition-colors ${
                          draftDensity === d
                            ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
                            : 'border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-zinc-800 flex items-center justify-end gap-2 bg-slate-50/60 dark:bg-zinc-950/60 shrink-0">
          <button
            type="button"
            onClick={handleCancel}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!isDirty}
            onClick={handleSave}
            className="px-4 py-1.5 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40 transition-colors"
          >
            Save Preferences
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
