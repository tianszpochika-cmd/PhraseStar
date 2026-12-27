import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { localAiDeny, localAiProxy } from '../../scripts/dev/local-ai-proxy.mjs'
import { localItemWorkbook } from '../../scripts/dev/local-item-workbook.mjs'

export default defineConfig(({ command, mode }) => ({
  plugins: [vue(),
    command === 'serve' && loadEnv(mode, '.', 'VITE_LOCAL_OUTLINE').VITE_LOCAL_OUTLINE === '1' && localItemWorkbook(),
    command === 'serve' && loadEnv(mode, '.', 'VITE_LOCAL_AI').VITE_LOCAL_AI === '1' && localAiProxy('admin')],
  server: { host: '127.0.0.1', port: 18181, strictPort: true, fs: { deny: localAiDeny } },
  preview: { host: '127.0.0.1', port: 18191, strictPort: true },
}))
