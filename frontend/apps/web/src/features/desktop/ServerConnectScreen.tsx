import { useState } from 'react';
import { ArrowRight, Globe, Server, Trash2 } from 'lucide-react';
import { ApiSpaceLogo } from '../../components/ApiSpaceLogo.js';
import { InlineSpinner } from '../../components/LoadingIndicators.js';
import { desktopHealthCheck } from '../../lib/desktopBridge.js';
import {
  getRecentServerHosts,
  normalizeServerHost,
  removeRecentServerHost,
  setServerHost,
} from '../../lib/runtimeConfig.js';

interface ServerConnectScreenProps {
  initialHost?: string | null;
  onConnected: (host: string) => void;
}

export function ServerConnectScreen({ initialHost, onConnected }: ServerConnectScreenProps) {
  const [hostInput, setHostInput] = useState(initialHost || '');
  const [recentHosts, setRecentHosts] = useState<string[]>(() => getRecentServerHosts());
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connectToHost = async (rawHost: string) => {
    setError(null);
    let normalized: string;
    try {
      normalized = normalizeServerHost(rawHost);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid server URL.');
      return;
    }

    setConnecting(true);
    try {
      const health = await desktopHealthCheck(normalized);
      if (!health.ok) {
        setError(health.message || `Server at ${normalized} did not pass health check (HTTP ${health.status}).`);
        return;
      }
      setServerHost(normalized);
      setRecentHosts(getRecentServerHosts());
      onConnected(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to server.');
    } finally {
      setConnecting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!connecting) {
      void connectToHost(hostInput);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex items-center gap-2.5">
            <ApiSpaceLogo className="w-8 h-8" />
            <span className="text-lg font-bold tracking-tight">Dontool - API Desktop</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Connect to your self-hosted Dontool - API server to sign in and sync workspaces.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
              Server Host URL
            </label>
            <div className="relative">
              <Server className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={hostInput}
                onChange={(e) => setHostInput(e.target.value)}
                placeholder="https://api.example.com or http://192.168.1.10:8080"
                disabled={connecting}
                className="w-full pl-9 pr-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Supports HTTP IP or HTTPS domain. API requests execute locally from your machine.
            </p>
          </div>

          {error && (
            <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={connecting || !hostInput.trim()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 transition-colors"
          >
            {connecting ? (
              <>
                <InlineSpinner />
                Testing connection...
              </>
            ) : (
              <>
                Connect to Server
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {recentHosts.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Recent Servers
            </div>
            <div className="space-y-1.5">
              {recentHosts.map((h) => (
                <div
                  key={h}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/70 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors"
                >
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => {
                      setHostInput(h);
                      void connectToHost(h);
                    }}
                    className="flex items-center gap-2 text-xs font-mono text-left truncate flex-1 text-slate-700 dark:text-zinc-200"
                  >
                    <Globe className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span className="truncate">{h}</span>
                  </button>
                  <button
                    type="button"
                    title="Remove from recent"
                    disabled={connecting}
                    onClick={() => setRecentHosts(removeRecentServerHost(h))}
                    className="p-1 text-slate-400 hover:text-rose-500 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
