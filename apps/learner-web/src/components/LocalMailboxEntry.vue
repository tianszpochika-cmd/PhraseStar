<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import { RouterLink } from 'vue-router'
defineProps<{ requested:boolean, returnLabel:string }>()
const LocalMailbox=import.meta.env.DEV && import.meta.env.VITE_LOCAL_MAILBOX==='1'
  && typeof window!=='undefined' && window.location.hostname==='127.0.0.1'
  ? defineAsyncComponent(()=>import('./LocalMailbox.vue')) : null
</script>

<template>
  <template v-if="LocalMailbox && requested">
    <LocalMailbox />
    <RouterLink class="button button--secondary" to="/settings/privacy">{{ returnLabel }}</RouterLink>
  </template>
  <slot v-else />
</template>
