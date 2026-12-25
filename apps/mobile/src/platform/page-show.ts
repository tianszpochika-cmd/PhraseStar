import { getCurrentInstance, onActivated, onDeactivated, type ComponentInternalInstance } from 'vue'
import { onHide, onPullDownRefresh, onShow } from '@dcloudio/uni-app'

/**
 * Page show and hide for components. On H5 uni only tells the page itself, so a component there would never hear that
 * its page came back. The page is kept alive, and Vue does tell every component inside it.
 */
export function onPageShow(run: () => void): void {
  // #ifdef H5
  onActivated(run)
  // #endif
  // #ifndef H5
  onShow(run)
  // #endif
}

export function onPageHide(run: () => void): void {
  // #ifdef H5
  onDeactivated(run)
  // #endif
  // #ifndef H5
  onHide(run)
  // #endif
}

/** For a component that lives as long as its page. On H5 the hook is put on the page that holds the component. */
export function onPagePull(run: () => unknown): void {
  // #ifdef H5
  let page = getCurrentInstance() as (ComponentInternalInstance & { $pageInstance?: unknown }) | null
  while (page?.parent && page.$pageInstance !== page) page = page.parent
  onPullDownRefresh(run, page)
  // #endif
  // #ifndef H5
  onPullDownRefresh(run)
  // #endif
}
