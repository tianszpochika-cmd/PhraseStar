/** uni-app puts aria-label on a wrapper in H5. Label the actual editable control as well. */
export function labelField(field: unknown, label: string): void {
  // #ifdef H5
  if (!field || typeof field !== 'object' || typeof Element === 'undefined') return
  const host = '$el' in field ? field.$el : field
  if (!(host instanceof Element)) return
  const input = host.matches('input,textarea') ? host : host.querySelector('input,textarea')
  if (input?.getAttribute('aria-label') !== label) input?.setAttribute('aria-label', label)
  // #endif
}
