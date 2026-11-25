import type { LocalePreference } from "../../../shared/ipc-types.js";
import { en, type TranslationKey } from "./en.js";
import { zhCN } from "./zh-CN.js";

export type { TranslationKey };
export type TranslationParams = Record<string, string | number>;

export const LOCALE_STORAGE_KEY = "palladio.locale";

const DICTIONARIES: Record<LocalePreference, Record<TranslationKey, string>> = {
  "zh-CN": zhCN,
  en,
};

export function getInitialLocale(): LocalePreference {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (saved === "zh-CN" || saved === "en") {
        return saved;
      }
    }
  } catch {
    // ignore storage access issues
  }
  return "zh-CN";
}

let activeLocale: LocalePreference = getInitialLocale();

export function getActiveLocale(): LocalePreference {
  return activeLocale;
}

export function applyLocalePreference(locale: LocalePreference): void {
  activeLocale = locale;
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // ignore storage access issues
  }
}

export function translate(
  locale: LocalePreference,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const dict = DICTIONARIES[locale] ?? zhCN;
  let template: string = dict[key] ?? en[key] ?? key;
  if (!params) return template;
  for (const [paramKey, paramValue] of Object.entries(params)) {
    template = template.replaceAll(`{{${paramKey}}}`, String(paramValue));
  }
  return template;
}

export function tCurrent(key: TranslationKey, params?: TranslationParams): string {
  return translate(activeLocale, key, params);
}
