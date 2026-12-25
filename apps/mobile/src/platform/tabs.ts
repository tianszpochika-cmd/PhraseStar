/** The five tabs, in the order of `tabBar.list` in pages.json. The bar itself is components/GlassTabBar.vue. */
export const MOBILE_TABS = [
  { page: 'home', path: '/pages/home/home', icon: 'tabHome' },
  { page: 'b2-practice', path: '/pages/b2-practice/b2-practice', icon: 'tabPractice' },
  { page: 'growth', path: '/pages/growth/growth', icon: 'tabGrowth' },
  { page: 'learn', path: '/pages/learn/learn', icon: 'tabLearn' },
  { page: 'profile', path: '/pages/profile/profile', icon: 'tabMe' },
] as const

let last = 0
/** Each App page is its own web view. Knowing the tab that was open lets the next bar move its drop from there. */
export function enterTab(index: number): number {
  const from = last
  last = index
  return from
}
