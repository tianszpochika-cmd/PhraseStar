interface ImportMetaEnv {
  readonly DEV: boolean
  readonly VITE_LOCAL_PRACTICE?: string
  readonly VITE_LOCAL_OUTLINE?: string
  readonly VITE_LOCAL_MAILBOX?: string
  readonly VITE_LOCAL_STUDY_TIME?: string
  readonly VITE_LOCAL_GAMES?: string
  readonly VITE_LOCAL_COMMERCE?: string
  readonly VITE_LOCAL_ROOM?: string
  readonly VITE_API_BASE_URL?: string
  readonly VITE_GATEWAY_BASE_URL?: string
  readonly VITE_RUNTIME_MODE?: string
  readonly VITE_PUBLIC_SITE_ORIGIN?: string
  readonly VITE_SHARE_PAGE_ORIGIN?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent
  export default component
}
