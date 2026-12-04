import { useCallback, useEffect, useState } from 'react';

export interface ReleaseNoteEntry {
  version: string;
  buildId: string;
  releasedAt: string;
  whatsNew?: string[];
  changes?: string[];
  bugFixes?: string[];
}

export interface VersionManifest extends ReleaseNoteEntry {
  history?: ReleaseNoteEntry[];
}

const SEEN_BUILD_KEY = 'api-space-seen-build';
const CHECK_INTERVAL_MS = 3 * 60 * 1000;

export function useVersionCheck() {
  const [manifest, setManifest] = useState<VersionManifest | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);

  const checkNow = useCallback(async () => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as VersionManifest;
      if (!data?.buildId) return;
      setManifest(data);

      if (data.buildId !== __APP_BUILD_ID__ && __APP_BUILD_ID__ !== 'dev') {
        setUpdateAvailable(true);
      } else {
        const seen = localStorage.getItem(SEEN_BUILD_KEY);
        if (seen !== __APP_BUILD_ID__ && __APP_BUILD_ID__ !== 'dev') {
          setWhatsNewOpen(true);
        }
      }
    } catch {
      // Ignore network/offline version check errors
    }
  }, []);

  useEffect(() => {
    checkNow();
    const timer = window.setInterval(checkNow, CHECK_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkNow]);

  const dismissWhatsNew = useCallback(() => {
    try {
      localStorage.setItem(SEEN_BUILD_KEY, __APP_BUILD_ID__);
    } catch {
      // ignore storage errors
    }
    setWhatsNewOpen(false);
  }, []);

  const reloadApp = useCallback(async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore cache errors
    }
    window.location.reload();
  }, []);

  return {
    currentVersion: __APP_VERSION__,
    currentBuildId: __APP_BUILD_ID__,
    manifest,
    updateAvailable,
    whatsNewOpen,
    openWhatsNew: () => setWhatsNewOpen(true),
    dismissWhatsNew,
    reloadApp,
  };
}
