import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  fullscreen?: boolean;
  preventClose?: boolean;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-xl',
  fullscreen = false,
  preventClose = false,
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open || preventClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, preventClose, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 as-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={preventClose ? undefined : onClose}
    >
      <div
        className={`w-full ${
          fullscreen ? 'max-w-[96vw] h-[92vh] flex flex-col' : maxWidthClass
        } rounded-2xl border border-slate-200/80 dark:border-zinc-800/90 bg-white dark:bg-zinc-900 shadow-2xl overflow-hidden as-modal-panel`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-3.5 border-b border-slate-200/80 dark:border-zinc-800/90 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">{subtitle}</p>}
          </div>
          {!preventClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 active:scale-95 transition-all duration-150"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div
          className={
            fullscreen
              ? 'p-4 flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'p-5 max-h-[78vh] overflow-y-auto'
          }
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
