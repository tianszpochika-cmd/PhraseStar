<script lang="ts">
import { defineComponent } from 'vue'

/**
 * Lets the content of its parent follow a horizontal swipe, and brings new content in from the side it belongs to.
 * It only draws. `createSwipe` in platform/touch.ts decides what a swipe does, with the same distances.
 * `turn` is `<depth>|<key>`: a larger or equal depth comes from the right, a smaller one from the left.
 * `can` lists the swipes that do something now: left, right, edge.
 */
export default defineComponent({ props: { turn: { type: String, required: true }, can: { type: String, default: '' } } })
</script>

<script module="slide" lang="renderjs">
const DISTANCE = 56
const EDGE = 28
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!document.querySelector('[data-motion="off"], [data-motion="reduced"]')
export default {
  data() { return { root: null, allowedSwipes: '', from: null, dx: 0, live: false, side: 0, timer: 0 } },
  mounted() { this.bind() },
  beforeDestroy() { this.free() },
  beforeUnmount() { this.free() },
  methods: {
    bind() {
      const own = (this.$ownerInstance && this.$ownerInstance.$el) || this.$el
      const root = own && own.parentElement
      if (this.root || !root) return
      this.root = root
      this.on = { touchstart: (e) => this.start(e), touchmove: (e) => this.move(e), touchend: () => this.end(), touchcancel: () => this.back() }
      for (const name in this.on) root.addEventListener(name, this.on[name], { passive: name !== 'touchmove' })
    },
    free() {
      clearTimeout(this.timer)
      if (this.root) for (const name in this.on) this.root.removeEventListener(name, this.on[name])
      this.root = null
    },
    parts() { return this.root ? Array.from(this.root.children).filter((el) => !el.matches('.slide-fx, .toolbar, .mobile-page-header, [data-slide-still]')) : [] },
    /** A transform would tie a fixed bar inside the card to the card, so those cards move by `left`. */
    put(x, time, curve) {
      for (const el of this.parts()) {
        const left = !!el.querySelector('.word-actions')
        el.style.transition = time ? `${left ? 'left' : 'transform'} ${time}ms ${curve}` : 'none'
        if (left) { el.style.position = 'relative'; el.style.left = x ? `${x}px` : '0px' } else el.style.transform = x ? `translate3d(${x}px,0,0)` : 'translate3d(0,0,0)'
      }
      clearTimeout(this.timer)
    },
    rest(after) {
      this.timer = setTimeout(() => { for (const el of this.parts()) for (const key of ['transition', 'transform', 'left', 'position']) el.style[key] = '' }, after)
    },
    start(event) {
      this.bind()
      const touch = event.touches.length === 1 ? event.touches[0] : null
      this.from = touch && !calm() && !touch.target.closest('input, textarea, .swipe-row') ? { x: touch.clientX, y: touch.clientY } : null
      this.live = false
      this.dx = 0
    },
    move(event) {
      if (!this.from || !this.allowedSwipes) return
      const touch = event.touches[0]
      const dx = touch.clientX - this.from.x
      const dy = touch.clientY - this.from.y
      if (!this.live) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return
        const way = dx < 0 ? 'left' : this.from.x <= EDGE ? 'edge' : 'right'
        if (Math.abs(dx) < Math.abs(dy) * 1.8 || !this.allowedSwipes.split(' ').includes(way)) { this.from = null; return }
        this.live = true
      }
      if (event.cancelable) event.preventDefault()
      this.dx = Math.sign(dx) === Math.sign(this.dx || dx) ? dx : 0
      this.put(this.dx, 0)
    },
    end() {
      if (!this.live) return
      this.live = false
      this.from = null
      if (Math.abs(this.dx) < DISTANCE) { this.back(); return }
      this.side = Math.sign(this.dx)
      this.put(this.side * window.innerWidth, 170, 'cubic-bezier(.4,0,.9,.6)')
      // Nothing changed after all: bring the same content back.
      this.timer = setTimeout(() => { this.side = 0; this.back() }, 800)
    },
    back() {
      this.live = false
      this.from = null
      this.put(0, 320, 'cubic-bezier(.2,1.1,.4,1)')
      this.rest(340)
    },
    allow(can) { this.allowedSwipes = can || '' },
    show(turn, before) {
      if (before === undefined || before === null || before === '' || turn === before) return
      this.bind()
      const side = this.side || (parseFloat(turn) < parseFloat(before) ? 1 : -1)
      const far = this.side ? .7 : .3
      this.side = 0
      this.live = false
      clearTimeout(this.timer)
      if (calm()) { this.rest(0); return }
      this.put(-side * window.innerWidth * far, 0)
      void (this.root && this.root.offsetWidth)
      requestAnimationFrame(() => { this.put(0, 380, 'cubic-bezier(.2,.9,.3,1)'); this.rest(400) })
    },
  },
}
</script>

<template>
  <view class="slide-fx" aria-hidden="true" :turn="turn" :change:turn="slide.show" :can="can" :change:can="slide.allow"></view>
</template>

<style scoped>.slide-fx { position: absolute; width: 0; height: 0; pointer-events: none; }</style>
