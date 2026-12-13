<script setup lang="ts">
withDefaults(defineProps<{ variant?: "header" | "footer" }>(), {
  variant: "header",
});
const { t } = useSiteText();
</script>

<template>
  <NuxtLink
    to="/"
    class="v1-brand"
    :class="`v1-brand--${variant}`"
    :aria-label="t('official.ce2143a3f5')"
  >
    <span class="v1-brand__mark" aria-hidden="true">
      <img src="/r5/logo.png" alt="" width="46" height="46" />
    </span>
    <span class="v1-brand__wordmark">
      <strong>{{ t("official.v1.common.brand") }}</strong>
      <span lang="en">{{ t("official.v1.common.brandEnglish") }}</span>
    </span>
  </NuxtLink>
</template>
