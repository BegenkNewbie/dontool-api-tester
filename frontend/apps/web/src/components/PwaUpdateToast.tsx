import { RefreshCw, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';

export function PwaUpdateToast() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[60] flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-zinc-900 shadow-xl text-xs text-slate-800 dark:text-zinc-100"
    >
      <div className="space-y-0.5">
        <div className="font-semibold">Update tersedia</div>
        <div className="text-[11px] text-slate-500 dark:text-zinc-400">
          Versi baru Dontool - API siap digunakan.
        </div>
      </div>
      <button
        type="button"
        onClick={() => void updateServiceWorker(true)}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shrink-0"
      >
        <RefreshCw className="w-3 h-3" />
        Reload
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label="Dismiss update notification"
        className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
