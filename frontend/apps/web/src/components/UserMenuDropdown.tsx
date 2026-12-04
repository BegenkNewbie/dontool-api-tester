import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Info,
  KeyRound,
  LogOut,
  Pencil,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { InlineSpinner } from './LoadingIndicators.js';

interface UserMenuDropdownProps {
  displayName: string;
  email: string;
  isOrgWorkspace: boolean;
  activeThemeName: string;
  appVersion: string;
  canInstallPwa?: boolean;
  onInstallPwa?: () => void;
  desktopServerHost?: string | null;
  onRequestChangeServer?: () => void;
  allowInsecureTls?: boolean;
  onToggleInsecureTls?: (next: boolean) => void;
  onOpenMembers: () => void;
  onOpenAppearance: () => void;
  onOpenWhatsNew: () => void;
  onUpdateDisplayName: (nextName: string) => Promise<void>;
  onOpenChangePassword: () => void;
  onRequestSignOut: () => void;
}

function getInitials(displayName: string, email: string): string {
  const source = (displayName || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]!.charAt(0)}${parts[1]!.charAt(0)}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function UserMenuDropdown({
  displayName,
  email,
  isOrgWorkspace,
  activeThemeName,
  appVersion,
  canInstallPwa,
  onInstallPwa,
  desktopServerHost,
  onRequestChangeServer,
  allowInsecureTls,
  onToggleInsecureTls,
  onOpenMembers,
  onOpenAppearance,
  onOpenWhatsNew,
  onUpdateDisplayName,
  onOpenChangePassword,
  onRequestSignOut,
}: UserMenuDropdownProps) {
  const [open, setOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(displayName);
  const [savingName, setSavingName] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setNameDraft(displayName);
  }, [displayName]);

  useEffect(() => {
    if (!open) {
      setEditingName(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingName) setOpen(false);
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
  }, [open, editingName]);

  const initials = getInitials(displayName, email);

  const handleSaveName = async () => {
    const trimmed = nameDraft.trim().slice(0, 80);
    if (!trimmed || trimmed === displayName) {
      setEditingName(false);
      setNameDraft(displayName);
      return;
    }
    setSavingName(true);
    try {
      await onUpdateDisplayName(trimmed);
      setEditingName(false);
    } finally {
      setSavingName(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Account and workspace settings"
        aria-expanded={open}
        title={`${displayName} (${email})`}
        className="w-8 h-8 rounded-full text-[11px] font-bold flex items-center justify-center text-white shrink-0 ring-1 ring-white/20 hover:ring-2 hover:ring-white/50 active:scale-95 transition-all"
        style={{ backgroundColor: 'var(--as-accent)' }}
      >
        {initials}
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 z-50 w-64 rounded-lg border shadow-xl overflow-hidden bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-900 dark:text-zinc-100">
          <div className="px-3 py-2.5 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60">
            {editingName ? (
              <div className="flex items-center gap-1 mb-0.5">
                <input
                  autoFocus
                  type="text"
                  maxLength={80}
                  value={nameDraft}
                  disabled={savingName}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveName();
                    if (e.key === 'Escape') {
                      setEditingName(false);
                      setNameDraft(displayName);
                    }
                  }}
                  className="flex-1 min-w-0 px-2 py-0.5 text-xs rounded border border-indigo-500 bg-white dark:bg-zinc-900 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingName}
                  onClick={() => void handleSaveName()}
                  title="Save name"
                  className="p-1 rounded bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {savingName ? <InlineSpinner className="w-3 h-3" /> : <Check className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  disabled={savingName}
                  onClick={() => {
                    setEditingName(false);
                    setNameDraft(displayName);
                  }}
                  title="Cancel"
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-1.5">
                <div className="text-xs font-semibold truncate">{displayName}</div>
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(displayName);
                    setEditingName(true);
                  }}
                  title="Edit name"
                  aria-label="Edit display name"
                  className="p-1 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-200/60 dark:hover:bg-zinc-800 shrink-0"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              </div>
            )}
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">{email}</div>
          </div>

          <div className="p-1 text-xs space-y-0.5">
            {isOrgWorkspace && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenMembers();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                <Users className="w-3.5 h-3.5 text-slate-400" />
                <span>Organization Members</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenAppearance();
              }}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                <span>Appearance &amp; Font</span>
              </span>
              <span className="text-[10px] text-slate-400 truncate max-w-20">{activeThemeName.split(' ')[0]}</span>
            </button>

            {canInstallPwa && onInstallPwa && !desktopServerHost && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onInstallPwa();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-left text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install App</span>
              </button>
            )}

            {desktopServerHost && onToggleInsecureTls && (
              <label className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer">
                <span className="inline-flex items-center gap-2">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                  <span>Allow Insecure TLS</span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(allowInsecureTls)}
                  onChange={(e) => onToggleInsecureTls(e.target.checked)}
                  className="accent-indigo-600 h-3.5 w-3.5"
                />
              </label>
            )}

            {desktopServerHost && onRequestChangeServer && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onRequestChangeServer();
                }}
                title={desktopServerHost}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Server className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span className="truncate">Change Server</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400 truncate max-w-24">
                  {desktopServerHost.replace(/^https?:\/\//, '')}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenWhatsNew();
              }}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <span className="inline-flex items-center gap-2">
                <Info className="w-3.5 h-3.5 text-slate-400" />
                <span>What&apos;s New</span>
              </span>
              <span className="text-[10px] font-mono text-slate-400">v{appVersion}</span>
            </button>

            <div className="my-1 border-t border-slate-200 dark:border-zinc-800" />

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenChangePassword();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-left text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <KeyRound className="w-3.5 h-3.5 text-slate-400" />
              <span>Change Password</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onRequestSignOut();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
