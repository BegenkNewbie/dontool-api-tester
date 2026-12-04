export type AppThemeId =
  | 'system'
  | 'arctic-mist'
  | 'midnight-ocean'
  | 'warm-terracotta'
  | 'emerald-carbon'
  | 'sage-botanical'
  | 'rosewood-dusk';

export interface AppThemeDefinition {
  id: AppThemeId;
  name: string;
  description: string;
  isDark: boolean;
  vars: {
    '--as-header-bg': string;
    '--as-header-border': string;
    '--as-header-text': string;
    '--as-header-muted': string;
    '--as-header-chip-bg': string;
    '--as-header-chip-border': string;
    '--as-sidebar-bg': string;
    '--as-canvas-bg': string;
    '--as-surface-bg': string;
    '--as-border': string;
    '--as-accent': string;
    '--as-accent-hover': string;
  };
}

const SYSTEM_LIGHT_THEME: AppThemeDefinition = {
  id: 'system',
  name: 'System Light',
  description: 'Neutral bright workspace for OS light mode',
  isDark: false,
  vars: {
    '--as-header-bg': '#F8FAFC',
    '--as-header-border': '#E2E8F0',
    '--as-header-text': '#0F172A',
    '--as-header-muted': '#64748B',
    '--as-header-chip-bg': '#FFFFFF',
    '--as-header-chip-border': '#CBD5E1',
    '--as-sidebar-bg': '#F1F5F9',
    '--as-canvas-bg': '#FFFFFF',
    '--as-surface-bg': '#F8FAFC',
    '--as-border': '#E2E8F0',
    '--as-accent': '#2563EB',
    '--as-accent-hover': '#1D4ED8',
  },
};

const SYSTEM_DARK_THEME: AppThemeDefinition = {
  id: 'system',
  name: 'System Dark',
  description: 'Neutral carbon dark surfaces for OS dark mode',
  isDark: true,
  vars: {
    '--as-header-bg': '#09090B',
    '--as-header-border': '#27272A',
    '--as-header-text': '#F4F4F5',
    '--as-header-muted': '#A1A1AA',
    '--as-header-chip-bg': 'rgba(255,255,255,0.08)',
    '--as-header-chip-border': 'rgba(255,255,255,0.14)',
    '--as-sidebar-bg': '#141416',
    '--as-canvas-bg': '#101012',
    '--as-surface-bg': '#18181B',
    '--as-border': '#27272A',
    '--as-accent': '#3B82F6',
    '--as-accent-hover': '#2563EB',
  },
};

// 6 curated themes arranged in 3 Light (left) / 3 Dark (right) pairs
export const APP_THEMES: AppThemeDefinition[] = [
  {
    id: 'arctic-mist',
    name: 'Arctic Mist',
    description: 'Cool ice-blue workspace with crisp Sky Blue accent',
    isDark: false,
    vars: {
      '--as-header-bg': '#E0F2FE',
      '--as-header-border': '#BAE6FD',
      '--as-header-text': '#0C4A6E',
      '--as-header-muted': '#0369A1',
      '--as-header-chip-bg': '#FFFFFF',
      '--as-header-chip-border': '#BAE6FD',
      '--as-sidebar-bg': '#F0F9FF',
      '--as-canvas-bg': '#FAFDFF',
      '--as-surface-bg': '#F1F7FB',
      '--as-border': '#D5E6F2',
      '--as-accent': '#0284C7',
      '--as-accent-hover': '#0369A1',
    },
  },
  {
    id: 'midnight-ocean',
    name: 'Midnight Ocean',
    description: 'Deep navy dark canvas with Electric Indigo accent',
    isDark: true,
    vars: {
      '--as-header-bg': '#090E1A',
      '--as-header-border': '#1E293B',
      '--as-header-text': '#F8FAFC',
      '--as-header-muted': '#94A3B8',
      '--as-header-chip-bg': 'rgba(255,255,255,0.08)',
      '--as-header-chip-border': 'rgba(255,255,255,0.15)',
      '--as-sidebar-bg': '#0F172A',
      '--as-canvas-bg': '#0B1120',
      '--as-surface-bg': '#131C31',
      '--as-border': '#1E293B',
      '--as-accent': '#6366F1',
      '--as-accent-hover': '#4F46E5',
    },
  },
  {
    id: 'warm-terracotta',
    name: 'Warm Sand & Terracotta',
    description: 'Soft cream paper canvas with warm espresso & terracotta accent',
    isDark: false,
    vars: {
      '--as-header-bg': '#3B2B23',
      '--as-header-border': '#523D32',
      '--as-header-text': '#FAF6F0',
      '--as-header-muted': '#D6C7B8',
      '--as-header-chip-bg': 'rgba(255,255,255,0.1)',
      '--as-header-chip-border': 'rgba(255,255,255,0.18)',
      '--as-sidebar-bg': '#F4EFE6',
      '--as-canvas-bg': '#FAF7F2',
      '--as-surface-bg': '#F1EAE0',
      '--as-border': '#E5DDD0',
      '--as-accent': '#C25E3A',
      '--as-accent-hover': '#A64B2A',
    },
  },
  {
    id: 'emerald-carbon',
    name: 'Emerald Carbon',
    description: 'Calm charcoal dark surfaces with Emerald Mint accent',
    isDark: true,
    vars: {
      '--as-header-bg': '#0C1110',
      '--as-header-border': '#1F2B28',
      '--as-header-text': '#ECFDF5',
      '--as-header-muted': '#86A89D',
      '--as-header-chip-bg': 'rgba(255,255,255,0.08)',
      '--as-header-chip-border': 'rgba(255,255,255,0.15)',
      '--as-sidebar-bg': '#111816',
      '--as-canvas-bg': '#0D1311',
      '--as-surface-bg': '#151E1B',
      '--as-border': '#22312D',
      '--as-accent': '#10B981',
      '--as-accent-hover': '#059669',
    },
  },
  {
    id: 'sage-botanical',
    name: 'Sage Frost & Deep Pine',
    description: 'Calm misty sage workspace with deep botanical pine header',
    isDark: false,
    vars: {
      '--as-header-bg': '#1C332D',
      '--as-header-border': '#2B4A42',
      '--as-header-text': '#F2F7F5',
      '--as-header-muted': '#A3C4BA',
      '--as-header-chip-bg': 'rgba(255,255,255,0.1)',
      '--as-header-chip-border': 'rgba(255,255,255,0.18)',
      '--as-sidebar-bg': '#EBF2EF',
      '--as-canvas-bg': '#F7FAF8',
      '--as-surface-bg': '#EEF5F2',
      '--as-border': '#D5E3DD',
      '--as-accent': '#2A7B67',
      '--as-accent-hover': '#1F6151',
    },
  },
  {
    id: 'rosewood-dusk',
    name: 'Rosewood Dusk',
    description: 'Soft muted plum dark mode with gentle dusty-rose accent',
    isDark: true,
    vars: {
      '--as-header-bg': '#1B1422',
      '--as-header-border': '#32263F',
      '--as-header-text': '#F6F0FA',
      '--as-header-muted': '#B5A3C4',
      '--as-header-chip-bg': 'rgba(255,255,255,0.08)',
      '--as-header-chip-border': 'rgba(255,255,255,0.15)',
      '--as-sidebar-bg': '#201829',
      '--as-canvas-bg': '#16111D',
      '--as-surface-bg': '#1B1422',
      '--as-border': '#32263F',
      '--as-accent': '#D16D8A',
      '--as-accent-hover': '#BC5775',
    },
  },
];

export function isSystemOsDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

export function normalizeAppThemeId(id: string | null | undefined): AppThemeId {
  if (!id || id === 'system') return 'system';
  return APP_THEMES.some((t) => t.id === id) ? (id as AppThemeId) : 'system';
}

export function getThemeDefinition(id: string): AppThemeDefinition {
  const normalized = normalizeAppThemeId(id);
  if (normalized === 'system') {
    return isSystemOsDark() ? SYSTEM_DARK_THEME : SYSTEM_LIGHT_THEME;
  }
  return APP_THEMES.find((t) => t.id === normalized) ?? SYSTEM_LIGHT_THEME;
}

export function applyAppTheme(id: AppThemeId): void {
  const def = getThemeDefinition(id);
  const root = document.documentElement;
  root.classList.toggle('dark', def.isDark);
  root.style.colorScheme = def.isDark ? 'dark' : 'light';
  for (const [key, val] of Object.entries(def.vars)) {
    root.style.setProperty(key, val);
  }
}
