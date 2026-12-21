import { useEffect, useRef } from 'react'
import { padKeyFor, type PadKey } from '../program/keypad'
import type { Equipment } from '../program/ladder'

/** A hardware keyboard on the weight keypad: digits, comma, Backspace, Enter. */
export function usePadKeys(equipment: Equipment, press: (key: PadKey) => void, enter: () => void) {
  const latest = useRef({ press, enter })
  latest.current = { press, enter }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Enter') {
        // On any button but the digits, Enter presses that button.
        const on = e.target instanceof Element ? e.target.closest('button') : null
        if (on && !on.classList.contains('pad-key')) return
        e.preventDefault()
        if (!e.repeat) latest.current.enter()
        return
      }
      const key = padKeyFor(e.key, equipment)
      if (!key) return
      e.preventDefault()
      latest.current.press(key)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [equipment])
}
