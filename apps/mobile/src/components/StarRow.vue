<script setup lang="ts">
/** One thing to open: its planet, its name and one line about it. Every entry of the App is drawn by this row, in a `.star-list`. */
import { SPOTS, type SpotName } from '../theme/spots'
import AppIcon from './AppIcon.vue'
import StarArt from './StarArt.vue'

/** `done` is the word for a finished item. It is read out for the check mark. */
withDefaults(defineProps<{ name: SpotName; title: string; note?: string; done?: string; disabled?: boolean }>(), { note: '', done: '', disabled: false })
defineEmits<{ open: [] }>()
</script>

<template>
  <button tabindex="0" role="button" type="button" class="star-row" :class="`star-tone--${SPOTS[name].tone}`" :disabled="disabled" @click="$emit('open')">
    <StarArt :name="name" :size="52" />
    <view class="star-row__copy"><text class="star-row__title">{{ title }}</text><text v-if="note" class="star-row__note">{{ note }}</text></view>
    <view v-if="done" class="star-row__done"><AppIcon name="check" :size="14" :label="done" /></view>
    <AppIcon name="chev" :size="18" />
  </button>
</template>
