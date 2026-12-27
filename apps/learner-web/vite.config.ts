import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { localAiDeny, localAiProxy } from '../../scripts/dev/local-ai-proxy.mjs'

export default defineConfig(({ command, mode }) => ({
  plugins: [vue(), command === 'serve' && loadEnv(mode, '.', 'VITE_LOCAL_AI').VITE_LOCAL_AI === '1' && localAiProxy('learner')],
  server: {
    fs: { deny: localAiDeny },
    host: '127.0.0.1',
    port: 18180,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 18190,
    strictPort: true,
  },
}))
