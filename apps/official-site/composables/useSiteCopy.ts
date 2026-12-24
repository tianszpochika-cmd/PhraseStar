import { officialSiteCopy } from "@englishflow/i18n/official-site";

/** Interface copy for the current UI locale. Learning content keeps its own language. */
export function useSiteCopy() {
  const locale = useSiteLocale();
  return computed(() => officialSiteCopy(locale.value));
}

export function useSiteLocale() {
  const { officialI18nAdapter } = useNuxtApp().$foundation;
  return useState("official:locale", () => officialI18nAdapter.state.locale);
}
