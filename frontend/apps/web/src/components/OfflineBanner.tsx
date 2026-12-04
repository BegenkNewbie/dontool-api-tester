import { useEffect, useRef, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useAuthStore } from '../stores/useAuthStore.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

export function OfflineBanner() {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const wasOfflineRef = useRef(false);

  useEffect(() => {
    const handleOffline = () => {
      wasOfflineRef.current = true;
      setIsOnline(false);
    };

    const handleOnline = () => {
      setIsOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        const { session, bootstrapRemote } = useAuthStore.getState();
        if (session) {
          void bootstrapRemote();
        }
        useWorkspaceStore.getState().showToast('info', 'Back online — connection restored.');
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="shrink-0 px-3 py-1.5 bg-amber-500/15 border-b border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline mode — working from local storage. Cloud sync resumes automatically when online.</span>
    </div>
  );
}
