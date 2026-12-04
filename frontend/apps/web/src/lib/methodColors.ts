import type { HttpMethod } from '@api-space/shared';

export const METHOD_BADGE_CLASSES: Record<HttpMethod, string> = {
  GET: 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-950/50 dark:border-emerald-800/60',
  POST: 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-950/50 dark:border-amber-800/60',
  PUT: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-950/50 dark:border-blue-800/60',
  PATCH: 'text-violet-700 bg-violet-50 border-violet-200 dark:text-violet-400 dark:bg-violet-950/50 dark:border-violet-800/60',
  DELETE: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-rose-400 dark:bg-rose-950/50 dark:border-rose-800/60',
  HEAD: 'text-slate-700 bg-slate-100 border-slate-200 dark:text-zinc-300 dark:bg-zinc-800 dark:border-zinc-700',
  OPTIONS: 'text-slate-700 bg-slate-100 border-slate-200 dark:text-zinc-300 dark:bg-zinc-800 dark:border-zinc-700',
};

export const METHOD_TEXT_CLASSES: Record<HttpMethod, string> = {
  GET: 'text-emerald-600 dark:text-emerald-400',
  POST: 'text-amber-600 dark:text-amber-400',
  PUT: 'text-blue-600 dark:text-blue-400',
  PATCH: 'text-violet-600 dark:text-violet-400',
  DELETE: 'text-rose-600 dark:text-rose-400',
  HEAD: 'text-slate-500 dark:text-zinc-400',
  OPTIONS: 'text-slate-500 dark:text-zinc-400',
};
