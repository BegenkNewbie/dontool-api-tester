import { useEffect, useState } from 'react';
import { CloudUpload, GitCompare, HardDrive, KeyRound, Laptop, Server } from 'lucide-react';
import { ApiSpaceLogo } from '../../components/ApiSpaceLogo.js';
import { AuthForm } from './AuthForm.js';

type ShowcaseTab = 'runner' | 'sync' | 'conflict';

const SHOWCASE_ORDER: ShowcaseTab[] = ['runner', 'sync', 'conflict'];

interface LoginScreenProps {
  serverHost?: string | null;
  onChangeServer?: () => void;
}

export function LoginScreen({ serverHost, onChangeServer }: LoginScreenProps = {}) {
  const [activeSlide, setActiveSlide] = useState<ShowcaseTab>('runner');

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveSlide((prev) => {
        const idx = SHOWCASE_ORDER.indexOf(prev);
        return SHOWCASE_ORDER[(idx + 1) % SHOWCASE_ORDER.length]!;
      });
    }, 4500);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-950 text-slate-100">
      {/* Left Showcase: Branding + Animated Feature Tour */}
      <div className="flex-1 flex flex-col justify-between p-6 sm:p-10 lg:p-14 border-b lg:border-b-0 lg:border-r border-slate-800/80 bg-[#0b1120]">
        <div className="space-y-8 max-w-2xl">
          {/* Brand Header */}
          <div className="flex items-center gap-3 as-fade-up">
            <ApiSpaceLogo className="w-9 h-9 shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-white">Dontool - API</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono border border-slate-700 text-slate-300">
                  v1.0
                </span>
              </div>
              <p className="text-xs text-slate-400">Collaborative Internal REST API Client</p>
            </div>
          </div>

          {/* Headline */}
          <div className="space-y-2.5 as-fade-up as-delay-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Local-first speed. Team-ready sync.
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed max-w-xl">
              Test REST endpoints at zero latency in your browser or localhost agent, stage changes locally, and sync only what your organization needs.
            </p>
          </div>

          {/* Interactive Animated Feature Preview */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden shadow-2xl as-fade-up as-delay-2">
            <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900 text-[11px]">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'runner', label: 'REST & Local Agent' },
                    { id: 'sync', label: 'Selective Sync' },
                    { id: 'conflict', label: '409 Conflict Diff' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSlide(item.id)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      activeSlide === item.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <span className="hidden sm:inline font-mono text-[10px] text-emerald-400">
                ● Live Preview
              </span>
            </div>

            <div key={activeSlide} className="p-4 text-xs as-slide-swap min-h-44 flex flex-col justify-between gap-3">
              {activeSlide === 'runner' && (
                <>
                  <div className="flex items-center gap-2 font-mono text-[11px] p-2 rounded-lg bg-slate-950 border border-slate-800">
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 font-semibold">
                      POST
                    </span>
                    <span className="text-slate-200 truncate">
                      {'{{base_url}}'}/v1/employee/employee-course/list
                    </span>
                    <span className="ml-auto px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 shrink-0">
                      200 OK · 18ms
                    </span>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-300 overflow-hidden">
{`{
  "status": "success",
  "transport": "local-agent (127.0.0.1:47831)",
  "variables": "personal > shared overrides"
}`}
                  </pre>
                </>
              )}

              {activeSlide === 'sync' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Organization: HRM-GO · Ready to Sync (2)</span>
                    <span className="text-indigo-400 font-medium">1 Ignored (Local-Only)</span>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950 divide-y divide-slate-800/80">
                    <div className="flex items-center justify-between px-3 py-2">
                      <span className="text-slate-200">
                        <span className="font-mono text-[10px] text-slate-400 mr-2">Request</span>
                        List Employee Course
                      </span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                        UPDATE
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-3 py-2">
                      <span className="text-slate-200">
                        <span className="font-mono text-[10px] text-slate-400 mr-2">Sub-collection</span>
                        Payroll V2
                      </span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                        CREATE
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {activeSlide === 'conflict' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-amber-400 font-medium">
                      409 Conflict · Local v2 vs Server v3 (synced by Rina)
                    </span>
                    <span className="text-slate-400">Field-by-Field Diff</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="p-2.5 rounded-lg bg-indigo-950/40 border border-indigo-900/60">
                      <div className="text-[10px] text-indigo-400 mb-1">YOUR LOCAL DRAFT</div>
                      <div className="text-slate-200 truncate">POST /v1/payroll/run</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-900/60">
                      <div className="text-[10px] text-amber-400 mb-1">SERVER (RINA)</div>
                      <div className="text-slate-200 truncate">POST /v2/payroll/run</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 4 Clean Monochrome Feature Highlights */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 as-fade-up as-delay-3">
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800/80 bg-slate-900/40">
              <HardDrive className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-white">Local-First IndexedDB</div>
                <p className="text-[11px] text-slate-400">Instant tab switching &amp; offline resilience.</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800/80 bg-slate-900/40">
              <CloudUpload className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-white">Bandwidth-Safe Sync</div>
                <p className="text-[11px] text-slate-400">Batch push, delta pull &amp; Ignore local items.</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800/80 bg-slate-900/40">
              <KeyRound className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-white">Personal Secret Overrides</div>
                <p className="text-[11px] text-slate-400">Tokens stay local &amp; never leak to shared DB.</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800/80 bg-slate-900/40">
              <Laptop className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-white">Localhost Agent &amp; Diff</div>
                <p className="text-[11px] text-slate-400">Test localhost APIs &amp; resolve 409 conflicts.</p>
              </div>
            </div>
          </div>
        </div>

        <div className="pt-8 text-[11px] text-slate-500 flex items-center justify-between gap-2">
          <span>© 2026 Dontool - API · Collaborative REST API Client. All rights reserved.</span>
        </div>
      </div>

      {/* Right Panel: Sign In / Register Card */}
      <div className="w-full lg:w-[460px] shrink-0 flex items-center justify-center p-6 sm:p-10 bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100">
        <div className="w-full max-w-sm space-y-6 as-fade-up">
          <div className="space-y-1">
            <h2 className="text-lg font-bold tracking-tight">Welcome to Dontool - API</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Sign in with your verified Dontool - API account or register to access your Personal &amp; Organization workspaces.
            </p>
          </div>

          {serverHost && onChangeServer && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Server className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span className="font-mono text-[11px] truncate text-slate-700 dark:text-zinc-200" title={serverHost}>
                  {serverHost}
                </span>
              </div>
              <button
                type="button"
                onClick={onChangeServer}
                className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
              >
                Change Server
              </button>
            </div>
          )}

          <div className="p-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm">
            <AuthForm />
          </div>
        </div>
      </div>
    </div>
  );
}
