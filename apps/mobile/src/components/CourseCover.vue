<script setup lang="ts">
/** One course as a cover: its planet, title and subject. */
import { computed } from 'vue'
import { courseSubject } from '../domain/course-subject'
import { mobileT } from '../platform/experience'
import { SPOTS } from '../theme/spots'
import StarArt from './StarArt.vue'

const props = defineProps<{ item: { contentCode: string; contentType: string; title: string }; note?: string; disabled?: boolean }>()
defineEmits<{ open: [code: string] }>()
const subject = computed(() => courseSubject(props.item))
</script>

<template>
  <button
    tabindex="0" role="button" type="button" class="star-card star-card--tile star-cover" :class="`star-tone--${SPOTS[subject].tone}`"
    :data-content-code="item.contentCode" :disabled="disabled" @click="$emit('open', item.contentCode)"
  >
    <StarArt :name="subject" :size="84" />
    <text class="star-card__title">{{ item.title }}</text>
    <text class="star-card__note">{{ note || mobileT(`subjects.${subject}`) }}</text>
  </button>
</template>
