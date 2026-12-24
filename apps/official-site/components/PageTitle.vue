<script setup lang="ts">
defineProps<{ title: string; lead?: string }>();
</script>
<template>
  <div class="page-title"><h1>{{ title }}</h1><p v-if="lead">{{ lead }}</p></div>
</template>
