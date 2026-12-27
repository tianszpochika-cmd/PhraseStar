<script setup lang="ts">
import {defineAsyncComponent} from 'vue'
defineProps<{ requested:boolean, returnLabel:string }>()
defineEmits<{ close:[] }>()
const LocalMailbox=import.meta.env.DEV && import.meta.env.VITE_LOCAL_MAILBOX==='1'
  && typeof window!=='undefined' && window.location.hostname==='127.0.0.1'
  ? defineAsyncComponent(()=>import('./LocalMailbox.vue')) : null
</script>

<template>
  <template v-if="LocalMailbox && requested">
    <LocalMailbox />
    <button type="button" class="ios-control" @click="$emit('close')">{{ returnLabel }}</button>
  </template>
  <slot v-else />
</template>
