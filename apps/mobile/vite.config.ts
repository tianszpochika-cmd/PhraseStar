import path from 'node:path'
import { createRequire } from 'node:module'
import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

const require = createRequire(import.meta.url)
const vueRouterPublicEntry = require.resolve('vue-router/dist/vue-router.mjs')

const vueRouterPublicEntryPlugin = {
  name: 'englishflow-vue-router-public-entry',
  enforce: 'pre' as const,
  resolveId(id: string) {
    return id === 'vue-router' ? vueRouterPublicEntry : undefined
  },
}

const appBuild = process.env.UNI_PLATFORM === 'app' || process.env.UNI_PLATFORM === 'app-plus'
const appEntry = path.resolve(__dirname, 'src/main.ts')

/** Listed after uni() so this import lands ahead of the page imports uni adds to main.ts. */
const appRuntimePlugin = {
  name: 'englishflow-app-runtime',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!appBuild || path.resolve(id.split('?')[0]!) !== appEntry) return undefined
    return { code: `import './platform/app-runtime';${code}`, map: { mappings: '' as const } }
  },
}

export default defineConfig({
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.runtime/**'] } },
  optimizeDeps: {
    // This workspace client changes alongside the app. A cached dependency
    // bundle can outlive a service restart and omit newly added exports.
    exclude: ['@englishflow/api-client', '@englishflow/design-tokens/mobile', '@englishflow/i18n/mobile-experience',
      '@englishflow/i18n/local-practice', '@englishflow/i18n/local-game', '@englishflow/i18n/local-ticket',
      '@englishflow/i18n/local-reading', '@englishflow/i18n/local-lexicon',
      '@englishflow/i18n/local-grammar',
      '@englishflow/i18n/local-commerce', '@englishflow/i18n/local-archive', '@englishflow/i18n/local-outline'],
  },
  resolve: {
    alias: {
      // uni-app preserves workspace junctions. Vite treats a URL under
      // node_modules as immutable even after the real client has changed.
      // Resolve the workspace source itself so H5 observes auth updates.
      '@englishflow/api-client': path.resolve(__dirname, '../../packages/api-client/src/index.ts'),
      // Resolve Pinia at its real package location so its transitive imports work
      // with uni-app's preserved symlinks on Windows/pnpm.
      pinia: require.resolve('pinia/dist/pinia.mjs'),
      // DCloud's current compiler references an internal Vue symbol that is
      // not part of the public Vue 3.5 runtime export surface. H5/App builds
      // use this narrow adapter; application code continues importing Vue normally.
      vue: path.resolve(__dirname, 'src/compat/vue.ts'),
      ...(appBuild ? { 'vue-demi': path.resolve(__dirname, 'src/compat/vue-demi.ts') } : {}),
    },
  },
  plugins: [vueRouterPublicEntryPlugin, uni(), appRuntimePlugin],
})
