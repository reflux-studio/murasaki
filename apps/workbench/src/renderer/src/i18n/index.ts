import { useCallback } from "react";
import { useWorkbenchStore } from "@/store/workbench-store";
import type { LocalePreference } from "../../../shared/ipc-types.js";
import { type TranslationKey, type TranslationParams, translate } from "./core.js";

export * from "./core.js";
export { en } from "./en.js";
export { zhCN } from "./zh-CN.js";

export function useI18n() {
  const locale = useWorkbenchStore((s) => s.settings.locale);

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams): string => translate(locale, key, params),
    [locale],
  );

  const setLocale = useCallback((nextLocale: LocalePreference) => {
    void useWorkbenchStore.getState().updateSettings({ locale: nextLocale });
  }, []);

  return { locale, t, setLocale };
}
