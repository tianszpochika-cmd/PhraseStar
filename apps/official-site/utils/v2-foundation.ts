import { createI18n } from "@englishflow/i18n";
import { createNuxtI18nAdapter } from "@englishflow/i18n/adapters";
import {
  createThemeController,
  type ThemeMode,
} from "@englishflow/design-tokens";
import { createNuxtThemeAdapter } from "@englishflow/design-tokens/adapters";

/** A fresh instance per Nuxt request; never share visitors' preferences in SSR. */
export function createOfficialFoundation(
  locale = "zh-CN",
  theme: ThemeMode = "system",
) {
  const browserStorage = import.meta.client
    ? {
        getItem(key: string) {
          try {
            return localStorage.getItem(key);
          } catch {
            return null;
          }
        },
        setItem(key: string, value: string) {
          try {
            localStorage.setItem(key, value);
          } catch {}
        },
      }
    : undefined;
  // Locale state and persistence only. Copy comes from useSiteCopy().
  const officialI18n = createI18n({
    locale,
    contentLocale: "en-US",
  });
  const officialI18nAdapter = createNuxtI18nAdapter(officialI18n, {
    localeStorage: browserStorage,
  });
  const officialThemeController = createThemeController({
    initialTheme: theme,
    storage: browserStorage,
  });
  const officialThemeAdapter = createNuxtThemeAdapter(
    officialThemeController,
    import.meta.client ? document.documentElement : undefined,
  );
  return {
    officialI18n,
    officialI18nAdapter,
    officialThemeController,
    officialThemeAdapter,
  };
}
