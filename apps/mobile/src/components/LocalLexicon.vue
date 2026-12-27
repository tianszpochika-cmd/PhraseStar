<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { bindDictionary, dictionary, levels, type Transport } from '../../../../packages/domain/src/local-lexicon'
import { bindLocalVoice, newDrill } from '../../../../packages/domain/src/local-practice/pronunciation'
import { lexiconAudio, type Playback } from '../../../../packages/domain/src/local-practice/lexicon-audio'
import { lexiconCopy } from '@englishflow/i18n/local-lexicon'
import { mobileApiClient } from '../api/client'
import { b10UiLocale as locale } from '../platform/b10-foundation'
const send:Transport=(path,cmd)=>mobileApiClient.request(path,cmd?{method:cmd.method,data:cmd.payload,header:{'Idempotency-Key':cmd.key}}:{})

const props=defineProps<{owner:string;initial:boolean}>()
const t=computed(()=>lexiconCopy(locale.value))
const visible=ref(props.initial)
const state=reactive(dictionary())
const current=computed(()=>state.current)
let mounted=true
const owner=props.owner
const active=()=>mounted && owner===props.owner
const model=bindDictionary(state,send,active)
const voice=reactive(newDrill())
const audio=bindLocalVoice(voice,value=>active()&&visible.value&&current.value?.word===value)
const synthetic=import.meta.env.DEV && import.meta.env.VITE_LOCAL_SKILL_AUDIO==='1'
const playing=reactive<Playback>({status:'idle'})
const localSound=lexiconAudio(playing,path=>send(path),()=>active()&&visible.value?current.value:undefined)
const audible=computed(()=>playing.status==='speaking'||playing.status==='loading')
const groups=['forms','derivations','synonyms','confusables'] as const
function load(mode:'notebook'|'search'='search'){
  if(state.busy||state.errorSaving)return
  audio.stop();localSound.stop()
  visible.value=true
  void model.page(0,mode)
}
function back(){ audio.stop(); localSound.stop(); model.close() }
function hide(){ back(); visible.value=false }
onMounted(()=>{if(visible.value)load()})
onBeforeUnmount(()=>{mounted=false;audio.stop();localSound.stop();model.dispose()})
</script>

<template>
  <view class="dictionary" data-lexicon>
    <button v-if="!visible" data-lex-show @click="load()">{{ t.title }}</button>
    <view v-else class="lex-box" :aria-busy="state.busy">
      <view class="lex-row">
        <text class="lex-title">{{ t.title }}</text>
        <text class="lex-note">{{ t.scope }}</text>
        <button :disabled="state.busy || state.errorSaving" class="lex-close" @click="hide">{{ t.collapse }}</button>
      </view>
      <view v-if="state.failure" role="alert" class="lex-row" data-lex-error>
        <text>{{ t[state.failure] }}</text>
        <button :disabled="state.busy" data-lex-retry @click="model.retry">{{ t.retry }}</button>
      </view>
      <text v-if="state.busy" role="status">{{ t.loading }}</text>
      <view v-if="current" class="lex-detail" data-lex-card>
        <view class="lex-row">
          <button data-lex-back :disabled="state.busy || state.errorSaving" @click="back">{{ t.return }}</button>
          <text>{{ current.level }} · {{ current.partOfSpeech }}</text>
        </view>
        <text class="lex-head" lang="en">{{ current.word }}</text>
        <view class="lex-row">
          <button v-if="synthetic" data-lex-voice @click="audible ? localSound.stop() : localSound.play()">{{ audible ? t.stop : t.synthetic }}</button>
          <button v-else data-lex-voice @click="audio.speak(current.word)">{{ t.pronounce }}</button>
          <text v-if="playing.status!=='idle'" role="status" :data-lex-audio="playing.status">{{ t[playing.status] }}</text>
          <text v-if="voice.voice!=='silent'" data-lex-audio role="status">
            {{ voice.voice==='voiceUnavailable' ? t.missing : voice.voice==='speaking' ? t.speaking : t.spoken }}
          </text>
        </view>
        <template v-if="!state.revealed">
          <text>{{ t.recall }}</text>
          <button class="lex-accent" data-lex-reveal @click="state.revealed=true">{{ t.show }}</button>
        </template>
        <template v-else>
          <text data-lex-meaning>{{ current.meaningCn }}</text>
          <text v-if="current.definitionEn" lang="en">{{ current.definitionEn }}</text>
          <view class="lex-row">
            <text v-if="state.status==='MASTERED'">{{ t.mastered }}</text>
            <button v-else data-lex-save :disabled="state.busy || !!state.failure" :class="{'lex-accent': !state.saved}"
              @click="model.save">{{ state.saved ? t.remove : t.add }}</button>
            <text v-if="state.saved && state.status==='NEW_WORD'" role="status" data-lex-saved>{{ t.saved }}</text>
          </view>
          <view v-for="item in current.examples" :key="item.en" class="lex-example" data-lex-example>
            <text lang="en">{{ item.en }}</text>
            <text class="lex-note">{{ item.cn }}</text>
          </view>
          <view v-if="current.collocations.length" class="lex-group">
            <text class="lex-label">{{ t.pair }}</text>
            <text v-for="pair in current.collocations" :key="pair.text">{{ pair.text }} · {{ pair.meaningCn }}</text>
          </view>
          <template v-for="key in groups" :key="key">
            <view v-if="current[key].length" class="lex-group">
              <text class="lex-label">{{ t[key] }}</text><text>{{ current[key].join(' · ') }}</text>
            </view>
          </template>
        </template>
      </view>
      <template v-else>
        <view class="lex-row">
          <button data-lex-search-mode :disabled="state.busy" :aria-pressed="state.mode==='search'" @click="load()">{{ t.search }}</button>
          <button data-lex-notebook :disabled="state.busy" :aria-pressed="state.mode==='notebook'" @click="load('notebook')">{{ t.notebook }}</button>
        </view>
        <template v-if="state.mode==='search'">
          <view class="lex-row">
            <input data-lex-query v-model="state.search" maxlength="128" :aria-label="t.hint" :placeholder="t.hint" @confirm="load()" />
            <button data-lex-go class="lex-accent" :disabled="state.busy" @click="load()">{{ t.search }}</button>
          </view>
          <view class="lex-row">
            <button v-for="band in ['',...levels]" :key="band" :disabled="state.busy" :aria-pressed="state.level===band"
              @click="state.level=band; load()">{{ band || t.all }}</button>
          </view>
          <text v-if="!state.busy&&!state.failure" class="lex-note" data-lex-count>{{ state.total }} {{ t.count }}</text>
        </template>
        <text v-if="!state.busy && !state.failure && !state.items.length" role="status" data-lex-empty>
          {{ state.mode==='search'?t.empty:t.blank }}
        </text>
        <view class="lex-list">
          <button v-for="item in state.items" :key="item.vocabularyId" :disabled="state.busy"
            class="lex-word" :data-lex-word="item.word" @click="model.open(item)">
            <text lang="en">{{ item.word }}</text><text class="lex-note">{{ item.level }}</text>
          </button>
        </view>
        <view v-if="state.page||state.more" class="lex-row">
          <button v-if="state.page" data-lex-prev :disabled="state.busy" @click="model.page(state.page-1)">{{ t.prev }}</button>
          <text>{{ state.page+1 }}</text>
          <button v-if="state.more" data-lex-next :disabled="state.busy" @click="model.page(state.page+1)">{{ t.next }}</button>
        </view>
      </template>
    </view>
  </view>
</template>

<style scoped>
.dictionary { --line:var(--v2-line);--surface:var(--v2-card);--brand:var(--v2-brand);--ink:var(--v2-ink);color:var(--ink);min-width:0;overflow-wrap:anywhere;line-height:1.6; }
.lex-box,.lex-detail,.lex-example,.lex-group { display:grid;grid-template-columns:minmax(0,1fr);gap:var(--v2-space-3,1em); }
.lex-box { padding:var(--v2-space-4,1em);border:1px solid var(--line);border-radius:var(--v2-radius-lg);background:var(--surface); }
.lex-row,.lex-word { display:flex;align-items:center;flex-wrap:wrap;gap:var(--v2-space-2,.6em); }
.dictionary button,.dictionary input { margin:0;min-width:0;max-width:100%;box-sizing:border-box;min-height:2.75rem;padding:var(--v2-space-2,.6em) var(--v2-space-3,1em);font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:var(--v2-radius-md);line-height:1.4;white-space:normal; }
.dictionary input { flex:1 1 11rem; }
.dictionary button { cursor:pointer; }
.dictionary button::after { border:none; }
.dictionary button[disabled] { cursor:wait;opacity:.65; }
.dictionary button[aria-pressed="true"],.dictionary button.lex-accent { color:var(--brand);font-weight:700;border-color:currentColor; }
.dictionary button[aria-pressed="true"] { text-decoration:underline;text-underline-offset:.25em; }
.dictionary button.lex-close { margin-inline-start:auto; }
.lex-list { display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:var(--v2-space-2,.6em); }
.lex-word { justify-content:space-between;text-align:left; }
.lex-title,.lex-label,.lex-head { margin:0;font-weight:700; }
.lex-title { font-size:var(--v2-text-lg,1.15em); }
.lex-head { font-size:var(--v2-text-2xl,1.75em); }
.lex-note { color:var(--v2-mut);font-size:var(--v2-text-sm); }
.lex-example,.lex-group { gap:var(--v2-space-1,.25em);padding-inline-start:var(--v2-space-3,1em);border-inline-start:2px solid var(--line); }
.lex-detail p { margin:0; }
</style>
