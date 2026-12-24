/** A vocabulary card can play only when the server returned a real audio address. */
export function vocabPlayable(audioUrl: string | null | undefined): boolean {
  return typeof audioUrl === 'string' && audioUrl.trim().length > 0
}
