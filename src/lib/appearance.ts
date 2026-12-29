import type { TabKey } from '../types';

export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentPreset = 'pine' | 'cobalt' | 'graphite' | 'amber';
export type DensityMode = 'comfortable' | 'compact';

export interface AppearanceSettings {
  themeMode: ThemeMode;
  accent: AccentPreset;
  density: DensityMode;
  defaultTab: TabKey;
}

export const ACCENT_OPTIONS: Array<{
  key: AccentPreset;
  label: string;
  swatchLight: string;
  swatchDark: string;
  chartLight: string;
  chartDark: string;
}> = [
  {
    key: 'pine',
    label: 'Pine',
    swatchLight: '#18564B',
    swatchDark: '#3E9D8C',
    chartLight: '#18564B',
    chartDark: '#3E9D8C',
  },
  {
    key: 'cobalt',
    label: 'Cobalt',
    swatchLight: '#1E40AF',
    swatchDark: '#60A5FA',
    chartLight: '#1E40AF',
    chartDark: '#60A5FA',
  },
  {
    key: 'graphite',
    label: 'Graphite',
    swatchLight: '#1F2937',
    swatchDark: '#CBD5E1',
    chartLight: '#334155',
    chartDark: '#CBD5E1',
  },
  {
    key: 'amber',
    label: 'Ochre',
    swatchLight: '#9A3412',
    swatchDark: '#FB923C',
    chartLight: '#9A3412',
    chartDark: '#FB923C',
  },
];

const STORAGE_KEY = 'dhims_appearance_v1';

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  themeMode: 'light',
  accent: 'pine',
  density: 'comfortable',
  defaultTab: 'summary',
};

export function loadAppearance(): AppearanceSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // Migrate legacy theme key if present
      const legacyTheme = localStorage.getItem('dhims_theme');
      if (legacyTheme === 'dark' || legacyTheme === 'light') {
        return { ...DEFAULT_APPEARANCE, themeMode: legacyTheme };
      }
      return DEFAULT_APPEARANCE;
    }
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    const themeMode: ThemeMode =
      parsed.themeMode === 'dark' || parsed.themeMode === 'system' || parsed.themeMode === 'light'
        ? parsed.themeMode
        : DEFAULT_APPEARANCE.themeMode;
    const accent: AccentPreset =
      parsed.accent === 'cobalt' ||
      parsed.accent === 'graphite' ||
      parsed.accent === 'amber' ||
      parsed.accent === 'pine'
        ? parsed.accent
        : DEFAULT_APPEARANCE.accent;
    const density: DensityMode =
      parsed.density === 'compact' || parsed.density === 'comfortable'
        ? parsed.density
        : DEFAULT_APPEARANCE.density;
    const defaultTab: TabKey =
      parsed.defaultTab === 'tasks' ||
      parsed.defaultTab === 'files' ||
      parsed.defaultTab === 'summary' ||
      parsed.defaultTab === 'shares' ||
      parsed.defaultTab === 'account'
        ? parsed.defaultTab
        : DEFAULT_APPEARANCE.defaultTab;
    return { themeMode, accent, density, defaultTab };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearance(settings: AppearanceSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function resolveDarkMode(themeMode: ThemeMode): boolean {
  if (themeMode === 'dark') return true;
  if (themeMode === 'light') return false;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

export function getAccentChartColor(accent: AccentPreset, isDark: boolean): string {
  const found = ACCENT_OPTIONS.find((a) => a.key === accent) || ACCENT_OPTIONS[0];
  return isDark ? found.chartDark : found.chartLight;
}
