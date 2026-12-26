<script setup lang="ts">
/** One course as a line of a list: its planet, title and subject. */
import { computed } from 'vue'
import { courseSubject } from '../domain/course-subject'
import { mobileT } from '../platform/experience'
import StarRow from './StarRow.vue'

const props = defineProps<{ item: { contentCode: string; contentType: string; title: string }; note?: string; disabled?: boolean }>()
defineEmits<{ open: [code: string] }>()
const subject = computed(() => courseSubject(props.item))
</script>

<template>
  <StarRow :name="subject" :title="item.title" :note="note || mobileT(`subjects.${subject}`)" :disabled="disabled" :data-content-code="item.contentCode" @open="$emit('open', item.contentCode)" />
</template>
