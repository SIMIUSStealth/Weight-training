import { describe, expect, it } from 'vitest'
import css from '../index.css?raw'

/** A colour token from :root, as relative luminance (WCAG 2). */
function luminance(token: string): number {
  const hex = new RegExp(`--${token}: #([0-9a-f]{6});`).exec(css)![1]
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('text colours', () => {
  for (const ink of ['text', 'muted', 'faint', 'accent-ink', 'success', 'danger']) {
    it(`--${ink} reads on every surface it is used on (4.5:1)`, () => {
      for (const on of ['bg', 'surface', 'surface-2']) {
        expect(contrast(ink, on), `on --${on}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})
