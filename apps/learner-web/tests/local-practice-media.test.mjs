import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const base = new URL('../../../packages/domain/src/local-practice/', import.meta.url)
const lines = JSON.parse(readFileSync(new URL('lines.json', base), 'utf8'))
const js = ts.transpileModule(readFileSync(new URL('media.ts', base), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function fixture() {
  const urls = new Set(), players = [], recorders = [], frames = []
  const track = { stopped: false, stop() { this.stopped = true } }
  const stream = { getTracks: () => [track] }
  const devices = { getUserMedia: async () => stream }
  class Recorder {
    constructor(input) { recorders.push(this); this.stream = input }
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob(['test']) })
        this.onstop()
      })
    }
  }
  class Player {
    constructor(url) {
      this.src = url; this.currentTime = 0; this.duration = 4; this.preservesPitch = false
      players.push(this)
    }
    pause() { this.paused = true }
    async play() { this.paused = false }
    removeAttribute() {}
  }
  let picker
  const dom = { createElement() { picker = { click() {} }; return picker } }
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', 'navigator', 'MediaRecorder', 'Audio', 'URL',
    'window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame', js)(
    mod, mod.exports, name => { assert.equal(name, './lines.json'); return { default: lines } },
    { mediaDevices: devices }, Recorder, Player,
    { createObjectURL: obj => { urls.add(obj); return obj }, revokeObjectURL: obj => urls.delete(obj) },
    { setTimeout: () => 1 }, dom, fn => frames.push(fn), () => {},
  )
  const state = mod.exports.mediaState()
  const media = mod.exports.createMedia(state)
  async function upload(data) {
    media.selectPack()
    picker.files = [{ size: data.length, text: async () => data }]
    await picker.onchange()
  }
  return { state, media, track, stream, devices, urls, players, recorders, frames, upload }
}

test('L17 rejects broken packs, preserves pitch, loops on track time and releases local media', async () => {
  const { state, media, players, frames, urls, upload } = fixture()
  await upload('{}')
  assert.equal(state.status, 'invalidAudio')
  assert.equal(urls.size, 0)
  const wav = Buffer.from('RIFF0000WAVE' + '0'.repeat(50)).toString('base64')
  await upload(JSON.stringify({ version: 'local-listening-v1', lines, tracks: lines.map(() => wav) }))
  const player = players[0]
  player.onloadedmetadata()
  assert.equal(state.ready, true)
  media.setRate(2)
  assert.equal(player.playbackRate, 2)
  assert.equal(player.preservesPitch, true)
  media.setRate(5)
  assert.equal(player.playbackRate, 2)
  await media.play()
  player.currentTime = 1; frames.shift()(); media.mark('a')
  player.currentTime = 2; frames.shift()(); media.mark('b')
  state.loop = true
  player.currentTime = 2.1; frames.shift()()
  assert.equal(player.currentTime, 1)
  media.choose(2)
  assert.equal(urls.size, 1)
  media.dispose()
  assert.equal(urls.size, 0)
})

test('L18 denied capture and an interrupted permission request leave no microphone active', async () => {
  const { state, media, devices, track, stream, recorders } = fixture()
  devices.getUserMedia = async () => { throw new DOMException('not allowed', 'NotAllowedError') }
  await media.record(false)
  assert.equal(state.status, 'micDenied')
  let resolve
  devices.getUserMedia = () => new Promise(done => { resolve = done })
  const pending = media.record(false)
  media.suspend()
  resolve(stream)
  await pending
  assert.equal(track.stopped, true)
  assert.equal(state.status, 'interrupted')
  assert.equal(recorders.length, 0)
})

test('L18 deleting a recording invalidates late data and releases playback on exit', async () => {
  const { state, media, track, urls } = fixture()
  await media.record(false)
  assert.equal(state.recording, true)
  media.stop()
  media.erase()
  await Promise.resolve()
  assert.equal(track.stopped, true)
  assert.equal(urls.size, 0)
  assert.equal(state.recorded, false)
  await media.record(false)
  media.stop()
  await Promise.resolve()
  assert.equal(urls.size, 1)
  await media.replay()
  assert.equal(state.replaying, true)
  media.dispose()
  assert.equal(urls.size, 0)
  assert.equal(state.recorded, false)
})
