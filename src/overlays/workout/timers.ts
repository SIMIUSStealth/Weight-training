// The workout's clocks — rest countdown, timed-set countdown, elapsed time and
// the screen wake lock. All are driven by wall-clock deadlines (refs), not
// tick counting: chained per-second timeouts drift and get throttled on iOS,
// which would stretch rests and mis-measure logged holds. State holds only the
// displayed seconds; the intervals bail out of re-renders between changes.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { beep, primeAudio, vibrate } from './audio'

/** Seconds of rest left at `now`; zero and below = over, counting up. */
export function restLeft(endsAt: number, now = Date.now()): number {
  const left = (endsAt - now) / 1000
  return left > 0 ? Math.ceil(left) : -Math.floor(-left)
}

/** Later than this after the end, the alert is stale news (the app was away). */
const ALERT_LATE_MS = 5000

/** Whether the end of a rest is still worth a sound. */
export function alertInTime(endsAt: number, now = Date.now()): boolean {
  return now - endsAt <= ALERT_LATE_MS
}

let armed: { endsAt: number; timer: ReturnType<typeof setTimeout> | null } | null = null

/**
 * Sound the alert when a rest ends — once per rest, and also while the
 * workout is minimised, so it lives outside the component. `wanted` is asked
 * at that moment: the rest may have been skipped, or alerts switched off.
 */
export function armRestAlert(endsAt: number, wanted: () => boolean): void {
  if (armed?.endsAt === endsAt) return
  if (armed?.timer) clearTimeout(armed.timer)
  const rest: typeof armed = { endsAt, timer: null }
  armed = rest
  if (!alertInTime(endsAt)) return
  rest.timer = setTimeout(
    () => {
      rest.timer = null
      if (!alertInTime(endsAt) || !wanted()) return
      vibrate(220)
      beep()
    },
    Math.max(0, endsAt - Date.now()),
  )
}

/**
 * When a rest ends, held to its planned length: a clock set back would add the
 * hours it lost.
 */
export function cappedRestEnd(endsAt: number, plannedSeconds: number, now = Date.now()): number {
  return Math.min(endsAt, now + plannedSeconds * 1000)
}

let plan: { endsAt: number; seconds: number } | null = null

/** Remember how long the rest that ends at `endsAt` was set to. */
export function planRest(endsAt: number, seconds: number): void {
  plan = { endsAt, seconds }
}

/** How long that rest was set to, or `fallback` (after a reload). */
export function plannedRest(endsAt: number, fallback: number): number {
  return plan?.endsAt === endsAt ? plan.seconds : fallback
}

/**
 * Seconds of rest left (negative = over by), re-rendering once a second.
 * `onClockBack` gets the new end when the clock was set back.
 */
export function useRestLeft(
  endsAt: number,
  planned: number,
  onClockBack: (endsAt: number) => void,
): number {
  const [left, setLeft] = useState(() => restLeft(cappedRestEnd(endsAt, planned)))
  const clockBack = useRef(onClockBack)
  clockBack.current = onClockBack
  useEffect(() => {
    const update = () => {
      const end = cappedRestEnd(endsAt, planned)
      setLeft(restLeft(end))
      if (end < endsAt) clockBack.current(end)
    }
    update()
    const iv = setInterval(update, 250)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(iv)
      document.removeEventListener('visibilitychange', update)
    }
  }, [endsAt, planned])
  return left
}

const REPEAT_TAP_MS = 400

/**
 * Guard against a double tap: true when the same control was tapped again
 * within 400 ms, and the tap should be ignored.
 */
export function useRepeatTap(): (key: string) => boolean {
  const last = useRef({ key: '', at: -Infinity })
  return useCallback((key: string) => {
    const at = performance.now()
    const repeat = last.current.key === key && at - last.current.at < REPEAT_TAP_MS
    last.current = { key, at }
    return repeat
  }, [])
}

const STRAY_TAP_MS = 350

/** When the last tap anywhere was made, by the event's own clock. */
let lastTapAt = -Infinity
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => (lastTapAt = e.timeStamp), true)
}

/** Whether a tap follows the one that changed the screen too soon to be meant for it. */
export function isStrayTap(changedBy: number, at: number): boolean {
  return at - changedBy < STRAY_TAP_MS
}

/**
 * For onClickCapture: swallows the second tap of a double tap when the first
 * one changed what is on screen (Start, Next), so it doesn't hit whatever
 * landed under the finger. Timed from tap to tap, not from when the screen was
 * drawn, or a slow phone would lose taps that were meant. A click without a
 * pointer (a key) has no detail.
 */
export function useStrayTaps(screen: string | undefined): (e: MouseEvent) => void {
  const changedBy = useRef(-Infinity)
  useLayoutEffect(() => {
    changedBy.current = lastTapAt
  }, [screen])
  return useCallback((e: MouseEvent) => {
    if (e.detail === 0 || !isStrayTap(changedBy.current, e.timeStamp)) return
    e.preventDefault()
    e.stopPropagation()
  }, [])
}

const READY_SECONDS = 3

export interface Hold {
  setIndex: number
  phase: 'ready' | 'hold'
  display: number
}

export interface HoldTimer {
  hold: Hold | null
  start: (setIndex: number) => void
  /** Stop early: cancels the get-ready, or logs what was held so far. */
  stop: () => void
}

/**
 * A timed set: 3-2-1 get-ready, then count DOWN from the target. Both phases
 * are measured from the wall clock so the logged seconds are real seconds.
 * `onLogged` gets the set and the seconds held. The set belongs to the exercise
 * on screen: leave it, swap it or remove it, and the set is dropped unlogged.
 */
export function useHoldTimer(
  exerciseId: string | undefined,
  target: number,
  alert: boolean,
  onLogged: (setIndex: number, seconds: number) => void,
): HoldTimer {
  const [hold, setHold] = useState<Hold | null>(null)
  const phaseStartRef = useRef(0)
  const onLoggedRef = useRef(onLogged)
  onLoggedRef.current = onLogged

  // Before the screen paints, so no tick can land on the next exercise.
  useLayoutEffect(() => () => setHold(null), [exerciseId])

  const phase = hold?.phase
  const setIndex = hold?.setIndex
  useEffect(() => {
    if (phase == null || setIndex == null) return
    const iv = setInterval(() => {
      const elapsed = (Date.now() - phaseStartRef.current) / 1000
      if (phase === 'ready') {
        const left = READY_SECONDS - Math.floor(elapsed)
        if (left <= 0) {
          phaseStartRef.current = Date.now()
          if (alert) {
            vibrate(90)
            beep(660, 0.18)
          }
          setHold({ setIndex, phase: 'hold', display: target })
        } else {
          setHold((h) => (h && h.display !== left ? { ...h, display: left } : h))
        }
      } else {
        const remaining = target - Math.floor(elapsed)
        if (remaining <= 0) {
          setHold(null)
          if (alert) {
            vibrate(220)
            beep()
          }
          onLoggedRef.current(setIndex, target)
        } else {
          setHold((h) => (h && h.display !== remaining ? { ...h, display: remaining } : h))
        }
      }
    }, 200)
    return () => clearInterval(iv)
  }, [phase, setIndex, target, alert])

  const start = useCallback((i: number) => {
    if (alert) primeAudio()
    phaseStartRef.current = Date.now()
    setHold({ setIndex: i, phase: 'ready', display: READY_SECONDS })
  }, [alert])

  const stop = () => {
    if (!hold) return
    setHold(null)
    if (hold.phase === 'ready') return
    const elapsed = Math.round((Date.now() - phaseStartRef.current) / 1000)
    onLoggedRef.current(hold.setIndex, Math.max(1, Math.min(target, elapsed)))
  }

  return { hold, start, stop }
}

/** "42:07", or "1:02:07" past the hour. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}

/** Seconds since an ISO time, ticking once a second (null = no clock). */
export function useElapsed(since: string | null): number | null {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!since) return
    const iv = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(iv)
  }, [since])
  return since ? Math.max(0, (Date.now() - Date.parse(since)) / 1000) : null
}

type WakeLockSentinelLike = { release: () => Promise<void> }

/**
 * Keep the screen on while `enabled` — a phone that locks between sets hides
 * the rest timer and takes a Face ID to get back to. The lock is dropped by
 * the browser whenever the page is hidden, so it is re-taken on return.
 * Best-effort: unsupported browsers (and Low Power Mode) just do nothing.
 */
export function useWakeLock(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    const wl = (navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> }
    }).wakeLock
    if (!wl) return
    let sentinel: WakeLockSentinelLike | null = null
    let cancelled = false
    const take = () => {
      if (document.visibilityState !== 'visible') return
      wl.request('screen').then(
        (s) => {
          if (cancelled) void s.release().catch(() => {})
          else sentinel = s
        },
        () => {
          /* denied (low power, not allowed) — carry on without it */
        },
      )
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', take)
      void sentinel?.release().catch(() => {})
    }
  }, [enabled])
}
