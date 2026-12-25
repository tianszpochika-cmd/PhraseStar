<script lang="ts">
import { computed, defineComponent, ref } from 'vue'
import { onPageHide, onPageShow } from '../platform/page-show'
import AppIcon from './AppIcon.vue'
import { mobileT } from '../platform/experience'
import { enterTab, MOBILE_TABS } from '../platform/tabs'
import { getUniRuntime, openUniPage } from '../platform/uni-runtime'

/** The App needs a moment to draw the next page, and the old content leaves in that time. A browser would switch at once. */
function openAfterLeave(open: () => void): void {
  // #ifdef APP-PLUS
  open()
  // #endif
  // #ifndef APP-PLUS
  setTimeout(open, 140)
  // #endif
}

/**
 * The bottom bar, drawn on the page so that it can be glass: content shows through it, the drop slides from the last
 * tab to this one, a finger can drag the drop, and the bar gets out of the way while the page scrolls down.
 * Plain `setup()` because the view-layer script below calls `go` by name.
 */
export default defineComponent({
  components: { AppIcon },
  props: { active: { type: Number, required: true }, hidden: Boolean },
  setup(props) {
    const from = ref(props.active)
    const turn = ref(0)
    /** The tab that was tapped. The drop goes there at once, before the page behind it is ready. */
    const next = ref(-1)
    const at = computed(() => next.value < 0 ? props.active : next.value)
    /** Left through the bar. The content stays out of sight until it comes back in from a side. */
    const away = ref(false)
    let leaving = false
    onPageShow(() => { leaving = false; away.value = false; next.value = -1; from.value = enterTab(props.active); turn.value += 1 })
    onPageHide(() => { away.value = leaving; leaving = false; next.value = -1 })
    function go(index: number): void {
      if (index !== props.active) {
        from.value = props.active
        next.value = index
        leaving = true
        openAfterLeave(() => { void openUniPage(MOBILE_TABS[index].path) })
        setTimeout(() => { next.value = -1; leaving = false }, 900)
        return
      }
      const runtime = getUniRuntime() as unknown as { pageScrollTo?: (options: { scrollTop: number; duration: number; fail: () => void }) => void }
      runtime.pageScrollTo?.({ scrollTop: 0, duration: 260, fail() { /* The page has already left. */ } })
    }
    const labels = computed(() => MOBILE_TABS.map((tab) => mobileT(`pages.${tab.page}.short`)))
    return { from, at, turn, away, go, labels, tabs: MOBILE_TABS }
  },
})
</script>

<script module="bar" lang="renderjs">
/** The old content leaves the moment a tab is tapped, toward the side it is on. This must not wait for the service layer, which is busy opening the page. */
function leave(bar, to) {
  const root = document.documentElement
  const step = to - Number(bar.getAttribute('data-active'))
  if (!step || root.classList.contains('tab-leave')) return
  root.style.setProperty('--tab-way', step > 0 ? '1' : '-1')
  root.classList.remove('tab-enter')
  root.classList.add('tab-leave')
  setTimeout(() => root.classList.remove('tab-leave'), 900)
}

export default {
  data() { return { x: 0, moved: false, box: null, at: -1 } },
  mounted() {
    let last = 0
    this.onScroll = () => {
      const y = Math.max(0, window.scrollY)
      const end = document.documentElement.scrollHeight - window.innerHeight
      if (Math.abs(y - last) < 10 && y > 20) return
      document.documentElement.classList.toggle('tabs-small', y > last && y > 60 && y < end - 8)
      last = y
    }
    window.addEventListener('scroll', this.onScroll, { passive: true })
    this.onTap = (event) => {
      const item = event.target.closest && event.target.closest('.glass-tabs__item')
      if (item) leave(item.parentElement, Array.from(item.parentElement.querySelectorAll('.glass-tabs__item')).indexOf(item))
    }
    document.addEventListener('click', this.onTap, true)
  },
  beforeDestroy() { window.removeEventListener('scroll', this.onScroll); document.removeEventListener('click', this.onTap, true); document.documentElement.classList.remove('tabs-small') },
  beforeUnmount() { window.removeEventListener('scroll', this.onScroll); document.removeEventListener('click', this.onTap, true); document.documentElement.classList.remove('tabs-small') },
  methods: {
    /** The new content comes in from the side its tab is on. */
    shown(turn, before, owner, bar) {
      const root = document.documentElement
      root.classList.remove('tabs-small', 'tab-enter', 'tab-leave')
      const style = getComputedStyle((bar && bar.$el) || bar || root)
      const step = Number(style.getPropertyValue('--to')) - Number(style.getPropertyValue('--from'))
      if (!step) return
      root.style.setProperty('--tab-way', step > 0 ? '1' : '-1')
      // An App page is drawn below the old one first (platform/app-page-theme.ts), so it waits in its starting place.
      root.style.setProperty('--tab-wait', window.plus ? '.03s' : '0s')
      void root.offsetWidth
      root.classList.add('tab-enter')
      setTimeout(() => root.classList.remove('tab-enter'), 520)
    },
    start(event) {
      this.x = event.touches[0].clientX
      this.moved = false
      this.box = document.querySelector('.glass-tabs').getBoundingClientRect()
    },
    move(event) {
      const x = event.touches[0].clientX
      if (!this.moved && Math.abs(x - this.x) < 8) return
      if (event.cancelable) event.preventDefault()
      const bar = document.querySelector('.glass-tabs')
      const cell = (this.box.width - 10) / 4
      const place = Math.max(0, Math.min(3, (x - this.box.left - 5) / cell - .5))
      this.moved = true
      this.at = Math.round(place)
      bar.classList.add('is-held')
      bar.style.setProperty('--at', place)
    },
    end(event, owner) {
      if (!this.moved) return
      const bar = document.querySelector('.glass-tabs')
      bar.classList.remove('is-held')
      bar.style.removeProperty('--at')
      this.moved = false
      leave(bar, this.at)
      owner.callMethod('go', this.at)
    },
  },
}
</script>

<template>
  <view v-if="!hidden" class="glass-tabs-space" aria-hidden="true"></view>
  <view
    v-if="!hidden" class="glass-tabs" :class="turn % 2 ? 'is-odd' : 'is-even'" :style="{ '--from': from, '--to': at }" role="tablist" :data-away="away || undefined"
    :data-active="active" :turn="turn" :change:turn="bar.shown" @touchstart="bar.start" @touchmove="bar.move" @touchend="bar.end" @touchcancel="bar.end"
  >
    <view class="glass-tabs__drop" aria-hidden="true"></view>
    <button
      v-for="(tab, index) in tabs" :key="tab.page" type="button" tabindex="0" role="tab" class="glass-tabs__item" :class="{ on: index === at }"
      :aria-selected="index === active" :aria-label="labels[index]" :data-tab="tab.page" @click="go(index)"
    >
      <AppIcon :name="tab.icon" :size="26" />
      <text class="glass-tabs__label">{{ labels[index] }}</text>
    </button>
  </view>
</template>

<style scoped>
.glass-tabs-space { height: 78px; }
.glass-tabs {
  --at: var(--to);
  position: fixed; z-index: 880; right: 0; bottom: max(calc(var(--ios-bottom, env(safe-area-inset-bottom, 0px)) * .62), 10px); left: 0; display: flex; box-sizing: border-box; width: calc(100% - 36px); max-width: 420px; height: 62px;
  margin: 0 auto; padding: 5px; border-radius: 34px; background: var(--ios-liquid); box-shadow: var(--ios-float); -webkit-backdrop-filter: var(--ios-material); backdrop-filter: var(--ios-material);
  transition: height .38s cubic-bezier(.3, 1.25, .5, 1), width .38s cubic-bezier(.3, 1.25, .5, 1); touch-action: none; user-select: none; -webkit-user-select: none;
}
.glass-tabs__drop {
  position: absolute; top: 5px; bottom: 5px; left: 5px; width: calc((100% - 10px) / 4); border-radius: 30px; background: var(--ios-drop);
  transform: translateX(calc(var(--at) * 100%));
}
.is-odd > .glass-tabs__drop { animation: tab-drop-a .52s cubic-bezier(.3, 1.2, .4, 1) both; }
.is-even > .glass-tabs__drop { animation: tab-drop-b .52s cubic-bezier(.3, 1.2, .4, 1) both; }
@keyframes tab-drop-a { from { transform: translateX(calc(var(--from) * 100%)); } 40% { transform: translateX(calc((var(--from) + (var(--to) - var(--from)) * .62) * 100%)) scale(1.28, .86); } to { transform: translateX(calc(var(--to) * 100%)); } }
@keyframes tab-drop-b { from { transform: translateX(calc(var(--from) * 100%)); } 40% { transform: translateX(calc((var(--from) + (var(--to) - var(--from)) * .62) * 100%)) scale(1.28, .86); } to { transform: translateX(calc(var(--to) * 100%)); } }
.is-held > .glass-tabs__drop { animation: none; transform: translateX(calc(var(--at) * 100%)) scale(1.12, 1.1); }
:root .glass-tabs .glass-tabs__item.glass-tabs__item {
  position: relative; z-index: 2; display: flex; flex: 1 1 0; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-width: 0; min-height: 0; margin: 0; padding: 0; border: 0; border-radius: 30px;
  background: transparent; color: var(--yx-text-secondary); font-size: 10.5px; line-height: 13px; font-weight: 600; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none;
}
.glass-tabs__item::after { border: 0; }
:root .glass-tabs .glass-tabs__item.on { color: var(--ios-accent); }
.glass-tabs__label { overflow: hidden; max-width: 100%; max-height: 14px; text-overflow: ellipsis; white-space: nowrap; transition: max-height .3s, opacity .2s; }
.on > :deep(.app-icon) { animation: tab-pop .5s cubic-bezier(.3, 1.6, .5, 1) both; }
@keyframes tab-pop { from { transform: scale(.72) translateY(3px); } }
:global(.tabs-small .glass-tabs) { width: 236px !important; height: 50px !important; }
:global(.tabs-small .glass-tabs .glass-tabs__label) { max-height: 0; opacity: 0; }
:global(:root[data-theme="high-contrast"] .glass-tabs) { border: 2px solid var(--yx-border); }
:global(:root[data-theme="high-contrast"] .glass-tabs .on) { outline: 2px solid var(--yx-brand); outline-offset: -3px; text-decoration: underline; }
:global([data-motion="off"] .glass-tabs), :global([data-motion="off"] .glass-tabs *), :global([data-motion="reduced"] .glass-tabs *) { animation: none !important; transition: none !important; }
@media (prefers-reduced-motion: reduce) { .glass-tabs, .glass-tabs * { animation: none !important; transition: none !important; } }
@media (prefers-reduced-transparency: reduce) { .glass-tabs { background: var(--ios-bg); -webkit-backdrop-filter: none; backdrop-filter: none; } }
</style>
