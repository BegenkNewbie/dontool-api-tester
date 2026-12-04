import { useState } from 'react';
import { Check, Terminal } from 'lucide-react';
import { Modal } from '../../components/Modal.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

interface AgentModalProps {
  open: boolean;
  onClose: () => void;
}

export function AgentModal({ open, onClose }: AgentModalProps) {
  const { agentPort, agentToken, setAgentConnection, showToast } = useWorkspaceStore();
  const [port, setPort] = useState(String(agentPort));
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const numPort = Number(port);
    if (!Number.isInteger(numPort) || numPort < 1024 || numPort > 65535) {
      setError('Enter a valid port (1024–65535).');
      return;
    }
    if (!code.trim()) {
      setError('Enter the pairing code shown in your Local Agent terminal.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`http://127.0.0.1:${numPort}/v1/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = (await res.json()) as { token?: string; message?: string };
      if (!res.ok || !data.token) {
        setError(data.message || `Pairing failed (HTTP ${res.status}).`);
        return;
      }
      setAgentConnection(numPort, data.token);
      setCode('');
      showToast('success', 'Local Agent paired and activated');
      onClose();
    } catch {
      setError(`Cannot reach Local Agent at http://127.0.0.1:${numPort}. Start it with: pnpm dev:agent`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Local Agent (Localhost & VPN)"
      subtitle="Bypass browser CORS safely for localhost Go/Node APIs and internal VPN endpoints."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4 text-xs">
        <div className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-zinc-200">
            <Terminal className="w-3.5 h-3.5" />
            1. Start Local Agent in terminal
          </div>
          <code className="block px-2.5 py-1.5 rounded bg-slate-900 text-emerald-400 font-mono text-[11px]">
            cd projects/api-space; pnpm dev:agent
          </code>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400">
            Copy the one-time Pairing Code printed in the terminal.
          </p>
        </div>

        {agentToken ? (
          <div className="flex items-center justify-between p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-medium">
              <Check className="w-4 h-4" />
              Paired on 127.0.0.1:{agentPort}
            </div>
            <button
              type="button"
              onClick={() => setAgentConnection(agentPort, null)}
              className="px-2.5 py-1 rounded border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
            >
              Disconnect
            </button>
          </div>
        ) : (
          <form onSubmit={handlePair} className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                  Port
                </label>
                <input
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                  One-Time Pairing Code
                </label>
                <input
                  autoFocus
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="e.g. A1B2-C3D4"
                  className="w-full px-2.5 py-1.5 font-mono uppercase rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
              >
                {busy ? 'Pairing...' : 'Pair & Enable Local Agent'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
