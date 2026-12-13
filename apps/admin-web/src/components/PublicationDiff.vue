<script setup lang="ts">
import {computed} from 'vue'
import {releaseText} from '@englishflow/i18n/r5'
import {adminI18n} from '../platform/v2-foundation'
import type {ReleaseRow} from '../domain/release-workspace'
const props=defineProps<{row:ReleaseRow}>()
const t=computed(()=>releaseText(adminI18n.locale))
const live=computed(()=>props.row.liveVersion)
</script>
<template>
  <section data-publication-diff>
    <div class="versions">
      <article v-if="live" data-live-version>
        <strong>{{ t.live }} · v{{ live.versionNumber }}</strong>
        <h3>{{ live.title }}</h3><p>{{ live.body }}</p>
      </article>
      <p v-else class="r5-notice" data-no-live>{{ row.previousPublication?t.offline:t.first }}</p>
      <article class="r5-notice" data-candidate-version>
        <strong>{{ live?.versionNumber===row.versionNumber?t.synced:t.proposed+' · v'+row.versionNumber }}</strong>
        <h3>{{ row.title }}</h3><p>{{ row.body }}</p>
      </article>
    </div>
    <p v-if="live && live.versionNumber!==row.versionNumber">
      {{ [live.title!==row.title?t.changeTitle:'', live.body!==row.body?t.changeBody:''].filter(Boolean).join(' · ') || t.same }}
    </p>
    <p><b>{{ t.location }}</b>　{{ t.path }} / {{ row.title }}</p>
    <p><b>{{ t.audience }}</b>　{{ t.access }}</p>
    <p>{{ t.effect }}</p>
  </section>
</template>
<style scoped>
.versions { display:grid; gap:12px; grid-template-columns:1fr 1fr; }
.versions article { border:1px solid var(--r5-line); padding:16px; border-radius:18px; white-space:pre-wrap; overflow-wrap:anywhere; }
section { line-height:1.65; }
@media(max-width:680px){.versions{grid-template-columns:1fr}}
</style>
