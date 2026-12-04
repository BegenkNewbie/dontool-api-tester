export type AppFontId =
  | 'modern-dev'
  | 'geometric-soft'
  | 'editorial-crisp'
  | 'compact-tech'
  | 'system-native';

export interface AppFontDefinition {
  id: AppFontId;
  name: string;
  description: string;
  sans: string;
  mono: string;
}

export const APP_FONTS: AppFontDefinition[] = [
  {
    id: 'modern-dev',
    name: 'Modern Dev',
    description: 'Inter + JetBrains Mono',
    sans: '"Inter", system-ui, -apple-system, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  },
  {
    id: 'geometric-soft',
    name: 'Geometric Soft',
    description: 'Plus Jakarta Sans + Fira Code',
    sans: '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif',
    mono: '"Fira Code", ui-monospace, SFMono-Regular, monospace',
  },
  {
    id: 'editorial-crisp',
    name: 'Editorial Crisp',
    description: 'DM Sans + IBM Plex Mono',
    sans: '"DM Sans", system-ui, -apple-system, sans-serif',
    mono: '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace',
  },
  {
    id: 'compact-tech',
    name: 'Compact Technical',
    description: 'IBM Plex Sans + Source Code Pro',
    sans: '"IBM Plex Sans", system-ui, -apple-system, sans-serif',
    mono: '"Source Code Pro", ui-monospace, SFMono-Regular, monospace',
  },
  {
    id: 'system-native',
    name: 'System Native',
    description: 'OS Default UI & Monospace',
    sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
];

export function getFontDefinition(id: string): AppFontDefinition {
  return APP_FONTS.find((f) => f.id === id) ?? APP_FONTS[0]!;
}

export function applyAppFont(id: AppFontId): void {
  const def = getFontDefinition(id);
  const root = document.documentElement;
  root.style.setProperty('--as-font-sans', def.sans);
  root.style.setProperty('--as-font-mono', def.mono);
}
