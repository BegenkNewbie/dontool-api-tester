interface SplashScreenProps {
  message?: string;
}

export function SplashScreen({
  message = 'Preparing your collaborative API workspace...',
}: SplashScreenProps) {
  return (
    <div
      className="h-screen flex flex-col items-center justify-center gap-5 px-6 select-none bg-[#0b1120] text-white"
      role="status"
      aria-live="polite"
    >
      <div className="as-brand-float">
        <svg
          className="w-[72px] h-[72px] drop-shadow-[0_12px_30px_rgba(79,70,229,0.28)]"
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <rect width="64" height="64" rx="14" fill="#4F46E5" />
          <path
            d="M22 18L13 32L22 46"
            stroke="#FFFFFF"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M42 18L51 32L42 46"
            stroke="#FFFFFF"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="32" cy="32" r="4.5" fill="#34D399" />
        </svg>
      </div>

      <div className="flex flex-col items-center gap-2 text-center">
        <div className="flex items-center gap-2">
          <span className="text-[17px] font-bold tracking-tight text-white">
            Dontool - API
          </span>
          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono border border-slate-700 text-slate-300">
            REST Client
          </span>
        </div>

        <div className="w-40 h-1 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full w-1/3 rounded-full"
            style={{
              background: 'linear-gradient(90deg, transparent, #4F46E5, #34D399, transparent)',
              animation: 'as-indeterminate 1.2s ease-in-out infinite',
            }}
          />
        </div>

        <span className="font-mono text-[11.5px] text-slate-400">
          {message}
        </span>
      </div>
    </div>
  );
}

interface AppShellSkeletonProps {
  message?: string;
}

export function AppShellSkeleton({
  message = 'Loading workspace...',
}: AppShellSkeletonProps) {
  return (
    <div
      className="h-screen flex flex-col overflow-hidden relative"
      style={{ backgroundColor: 'var(--as-canvas-bg)' }}
      role="status"
      aria-live="polite"
    >
      {/* Top 2px indeterminate progress bar */}
      <div className="absolute top-0 left-0 right-0 h-0.5 overflow-hidden z-20 bg-indigo-500/15">
        <div
          className="h-full w-1/3 rounded-full"
          style={{
            background: 'linear-gradient(90deg, transparent, #4F46E5, #34D399, transparent)',
            animation: 'as-indeterminate 1.2s ease-in-out infinite',
          }}
        />
      </div>

      {/* Skeleton Header */}
      <header
        className="h-12 shrink-0 flex items-center justify-between px-3 border-b"
        style={{
          backgroundColor: 'var(--as-header-bg)',
          borderColor: 'var(--as-header-border)',
        }}
      >
        <div className="flex items-center gap-2.5">
          <svg width="24" height="24" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <rect width="64" height="64" rx="14" fill="#4F46E5" />
            <path d="M22 18L13 32L22 46" stroke="#FFFFFF" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M42 18L51 32L42 46" stroke="#FFFFFF" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="32" cy="32" r="4.5" fill="#34D399" />
          </svg>
          <div className="as-skel h-3.5 w-24 bg-slate-200 dark:bg-zinc-800" />
          <div className="as-skel h-6 w-28 bg-slate-200 dark:bg-zinc-800 hidden sm:block" />
        </div>
        <div className="flex items-center gap-2">
          <div className="as-skel h-7 w-16 bg-slate-200 dark:bg-zinc-800" />
          <div className="as-skel h-7 w-20 bg-slate-200 dark:bg-zinc-800 hidden sm:block" />
          <div className="as-skel h-7 w-7 rounded-full bg-slate-200 dark:bg-zinc-800" />
        </div>
      </header>

      {/* Skeleton Body: Sidebar + Main */}
      <div className="flex-1 flex min-h-0">
        <aside
          className="hidden md:flex w-72 shrink-0 flex-col gap-3 p-3.5 border-r"
          style={{
            backgroundColor: 'var(--as-sidebar-bg)',
            borderColor: 'var(--as-border)',
          }}
        >
          <div className="as-skel h-8 w-full bg-slate-200/80 dark:bg-zinc-800/80" />
          <div className="flex gap-2">
            <div className="as-skel h-7 flex-1 bg-slate-200/70 dark:bg-zinc-800/70" />
            <div className="as-skel h-7 w-14 bg-slate-200/70 dark:bg-zinc-800/70" />
          </div>
          <div className="space-y-2.5 pt-2">
            <div className="as-skel h-3.5 w-3/4 bg-slate-200/80 dark:bg-zinc-800/80" />
            <div className="as-skel h-3.5 w-11/12 bg-slate-200/60 dark:bg-zinc-800/60" />
            <div className="as-skel h-3.5 w-2/3 bg-slate-200/70 dark:bg-zinc-800/70" />
            <div className="as-skel h-3.5 w-4/5 bg-slate-200/60 dark:bg-zinc-800/60" />
            <div className="as-skel h-3.5 w-3/5 bg-slate-200/70 dark:bg-zinc-800/70" />
          </div>
        </aside>

        <main className="flex-1 p-4 flex flex-col gap-3.5 min-w-0">
          <div className="flex gap-2">
            <div className="as-skel h-8 w-36 bg-slate-200/80 dark:bg-zinc-800/80" />
            <div className="as-skel h-8 w-28 bg-slate-200/50 dark:bg-zinc-800/50" />
          </div>
          <div className="as-skel h-10 w-full bg-slate-200/80 dark:bg-zinc-800/80" />
          <div className="as-skel h-4 w-56 bg-slate-200/60 dark:bg-zinc-800/60" />
          <div className="as-skel h-36 w-full bg-slate-200/70 dark:bg-zinc-800/70" />
          <div className="as-skel flex-1 w-full bg-slate-200/50 dark:bg-zinc-800/50" />
        </main>
      </div>

      {/* Centered Floating Status Pill */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none px-4">
        <div
          className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl border shadow-xl backdrop-blur-sm"
          style={{
            backgroundColor: 'var(--as-surface-bg)',
            borderColor: 'var(--as-border)',
          }}
        >
          <svg width="24" height="24" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <rect width="64" height="64" rx="14" fill="var(--as-accent, #4F46E5)" />
            <path
              className="as-bracket-left"
              d="M22 18L13 32L22 46"
              stroke="#FFFFFF"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              className="as-bracket-right"
              d="M42 18L51 32L42 46"
              stroke="#FFFFFF"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle className="as-dot-heartbeat" cx="32" cy="32" r="4.5" fill="#34D399" />
          </svg>
          <span className="font-mono text-xs text-slate-600 dark:text-slate-300">{message}</span>
        </div>
      </div>
    </div>
  );
}
