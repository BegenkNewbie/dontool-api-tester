const SERVER_HOST_KEY = 'api-space-desktop-server-host';
const RECENT_HOSTS_KEY = 'api-space-desktop-recent-hosts';
const INSECURE_TLS_KEY = 'api-space-desktop-insecure-tls';
const MAX_RECENT_HOSTS = 5;

export function isDesktopBuild(): boolean {
  return (import.meta.env.VITE_APP_MODE as string | undefined) === 'desktop';
}

export function hasWailsRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { go?: { main?: { App?: Record<string, unknown> } } };
  return Boolean(w.go?.main?.App);
}

export function isDesktopRuntime(): boolean {
  return isDesktopBuild() || hasWailsRuntime();
}

export function normalizeServerHost(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Server host URL is required.');
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const withScheme = hasScheme ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Invalid server URL. Example: https://api.example.com or http://192.168.1.10:8080');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// server URLs are supported.');
  }
  const basePath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${basePath}`;
}

export function getServerHost(): string | null {
  try {
    const val = localStorage.getItem(SERVER_HOST_KEY)?.trim();
    return val || null;
  } catch {
    return null;
  }
}

export function setServerHost(host: string | null): void {
  try {
    if (!host) {
      localStorage.removeItem(SERVER_HOST_KEY);
      return;
    }
    const normalized = normalizeServerHost(host);
    localStorage.setItem(SERVER_HOST_KEY, normalized);
    const recent = getRecentServerHosts().filter((h) => h !== normalized);
    recent.unshift(normalized);
    localStorage.setItem(RECENT_HOSTS_KEY, JSON.stringify(recent.slice(0, MAX_RECENT_HOSTS)));
  } catch {
    // ignore storage errors
  }
}

export function getRecentServerHosts(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_HOSTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

export function removeRecentServerHost(host: string): string[] {
  const next = getRecentServerHosts().filter((h) => h !== host);
  try {
    localStorage.setItem(RECENT_HOSTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function getAllowInsecureTls(): boolean {
  try {
    return localStorage.getItem(INSECURE_TLS_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAllowInsecureTls(allow: boolean): void {
  try {
    localStorage.setItem(INSECURE_TLS_KEY, allow ? 'true' : 'false');
  } catch {
    // ignore
  }
}
