import type { AiSettings } from './types';

const KEY = 'bluetidy.settings';

export interface AppSettings {
  targetRoot: string;
  ai: AiSettings | null;
  reminderHours: number;
  locale: 'zh-CN' | 'en-US';
}

const DEFAULT_SETTINGS: AppSettings = {
  targetRoot: '',
  ai: null,
  reminderHours: 72,
  locale: 'zh-CN',
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return normalizeSettings(parsed);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings) {
  localStorage.setItem(KEY, JSON.stringify(normalizeSettings(settings)));
}

export function normalizeSettings(settings: Partial<AppSettings>): AppSettings {
  const reminderHours = Number(settings.reminderHours);
  return {
    targetRoot: settings.targetRoot ?? '',
    ai: settings.ai ?? null,
    reminderHours: Number.isFinite(reminderHours) && reminderHours > 0 ? reminderHours : DEFAULT_SETTINGS.reminderHours,
    locale: settings.locale === 'en-US' ? 'en-US' : 'zh-CN',
  };
}
