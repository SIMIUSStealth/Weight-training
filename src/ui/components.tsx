import { useEffect, useId, useRef, useState, type MouseEventHandler, type ReactNode } from 'react'
import type { Muscle } from '../program/exercises'
import { getGuide } from '../program/guides'
import { padEntry, padPress, padValue, type PadKey } from '../program/keypad'
import { formatLoad, type Equipment } from '../program/ladder'
import { usePadKeys } from './usePadKeys'
import { Alert, ArrowUp, ExternalLink, Info, Minus, Plus, X } from './icons'

const MUSCLE_COLOR: Record<Muscle, string> = {
  Chest: 'var(--chest)',
  Back: 'var(--back)',
  Shoulders: 'var(--shoulders)',
  Arms: 'var(--arms)',
  Legs: 'var(--legs)',
  Core: 'var(--core)',
  Forearms: 'var(--forearms)',
  Other: 'var(--faint)',
}

export function MuscleChip({ muscle }: { muscle: Muscle }) {
  return (
    <span className="chip">
      <span className="dot" style={{ background: MUSCLE_COLOR[muscle] }} />
      {muscle}
    </span>
  )
}

export function muscleColor(muscle: Muscle): string {
  return MUSCLE_COLOR[muscle]
}

export type CoachTone = 'up' | 'stall' | 'info' | 'plain'

export function Coach({ tone = 'plain', children }: { tone?: CoachTone; children: ReactNode }) {
  const cls =
    tone === 'up'
      ? 'coach coach-up'
      : tone === 'stall'
        ? 'coach coach-stall'
        : tone === 'info'
          ? 'coach coach-info'
          : 'coach'
  const Icon = tone === 'up' ? ArrowUp : tone === 'stall' ? Alert : Info
  return (
    <div className={cls}>
      <span className="ico">
        <Icon size={17} />
      </span>
      <span>{children}</span>
    </div>
  )
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 999,
  step = 1,
  unit,
  compact,
  label,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  /** Narrower, for a row that also holds other controls. */
  compact?: boolean
  /** What it sets, for a screen reader: "rest between sets". */
  label?: string
}) {
  const of = label ? ` ${label}` : ''
  const clamp = (v: number) => Math.min(max, Math.max(min, v))
  const round = (v: number) => Math.round(v * 100) / 100
  return (
    <div className={'stepper' + (compact ? ' compact' : '')}>
      <button type="button" aria-label={`decrease${of}`} onClick={() => onChange(round(clamp(value - step)))}>
        <Minus size={20} />
      </button>
      <div className="val" aria-live={label ? 'polite' : undefined}>
        {value}
        {unit ? <span className="unit">{unit}</span> : null}
      </div>
      <button type="button" aria-label={`increase${of}`} onClick={() => onChange(round(clamp(value + step)))}>
        <Plus size={20} />
      </button>
    </div>
  )
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  /** What is being chosen — read out with every option. */
  label: string
  /** `say` is the option in full where its label is short: "2,5 kg". */
  options: { value: T; label: string; say?: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={o.value === value ? 'on' : ''}
          aria-pressed={o.value === value}
          aria-label={`${label}, ${o.say ?? o.label}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  sub,
}: {
  icon?: ReactNode
  title: string
  sub?: string
}) {
  return (
    <div className="center-empty">
      {icon}
      <div className="big">{title}</div>
      {sub ? <div className="small muted">{sub}</div> : null}
    </div>
  )
}

/**
 * A full-screen page over the app. Focus moves into it and the page it covers
 * is inert until it closes; then focus goes back to what opened it. Escape does
 * what the back button does — leave `onBack` out where there is none, or where
 * leaving would lose an edit or put away a workout.
 */
export function Overlay({
  label,
  onBack,
  onClickCapture,
  children,
}: {
  label: string
  onBack?: () => void
  /** Sees every click on the page before its controls do. */
  onClickCapture?: MouseEventHandler
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const back = useRef(onBack)
  back.current = onBack

  useEffect(() => {
    const page = root.current!
    const before = document.activeElement
    // Not everything beside it: the failed-save notice stays in reach.
    const covered = page.parentElement!.querySelectorAll<HTMLElement>(
      ':scope > .screen, :scope > .bottom-nav',
    )
    covered.forEach((el) => (el.inert = true))
    page.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      // A sheet on top takes Escape for itself, whichever of the two hears it first.
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      if (page.querySelector('[role="dialog"]')) return
      back.current?.()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      covered.forEach((el) => (el.inert = false))
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])

  return (
    <div
      ref={root}
      className="overlay"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onClickCapture={onClickCapture}
    >
      {children}
    </div>
  )
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  // Focus moves into the dialog, stays in it, and goes back where it was.
  useEffect(() => {
    const before = document.activeElement
    panel.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault() // it closes this sheet, not the page under it
        close.current()
      }
      if (e.key !== 'Tab' || !panel.current) return
      const stops = [
        ...panel.current.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea'),
      ].filter((el) => !el.matches(':disabled') && el.offsetParent !== null)
      if (!stops.length) return e.preventDefault()
      const at = stops.indexOf(document.activeElement as HTMLElement)
      const leaving = at === -1 || at === (e.shiftKey ? 0 : stops.length - 1)
      if (!leaving) return
      e.preventDefault()
      stops[e.shiftKey ? stops.length - 1 : 0].focus()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'var(--scrim)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
      }}
      onClick={onClose}
    >
      <div
        ref={panel}
        className="fade-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          outline: 'none',
          width: '100%',
          maxWidth: 520,
          background: 'var(--surface)',
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          border: '1px solid var(--border)',
          padding: '16px 16px calc(env(safe-area-inset-bottom, 0px) + 18px)',
        }}
      >
        <div className="row between" style={{ marginBottom: 14 }}>
          <div className="card-title" id={titleId}>
            {title}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

/** "See the form" link to the exercise's guide on a reputable library. */
export function GuideLink({ exerciseId }: { exerciseId: string }) {
  const guide = getGuide(exerciseId)
  if (!guide?.url) return null
  return (
    <a
      className="btn btn-sm btn-block guide-link"
      href={guide.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span>
        See the form <span className="faint">· {guide.source}</span>
      </span>
      <ExternalLink size={16} />
    </a>
  )
}

const PAD_KEYS: PadKey[] = ['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', 'del']

/** Calculator-style keypad for typing an exact load (instead of ± a rung). */
export function WeightPad({
  equipment,
  weightKg,
  onSet,
  onClose,
  title = 'Type a weight',
  hint,
  children,
}: {
  equipment: Equipment
  weightKg: number
  onSet: (weightKg: number) => void
  onClose: () => void
  title?: string
  /** One line under the display on what the weight applies to. */
  hint?: string
  /** Shown under the button. */
  children?: ReactNode
}) {
  const [entry, setEntry] = useState(() => padEntry(weightKg))
  const [fresh, setFresh] = useState(true)
  const press = (key: PadKey) => {
    setEntry((e) => padPress(e, key, fresh))
    setFresh(false)
  }
  const value = padValue(entry, equipment)
  usePadKeys(equipment, press, () => value !== null && onSet(value))
  const assisted = equipment === 'assisted'
  return (
    <Modal title={title} onClose={onClose}>
      <div className={`pad-display${fresh ? ' fresh' : ''}`}>
        {entry || '0'}
        <span className="unit">kg</span>
      </div>
      <div className="tiny faint" style={{ textAlign: 'center', minHeight: 16, marginBottom: 10 }}>
        {[
          value !== null ? formatLoad(equipment, value) : '',
          assisted ? 'minus = assist, plus = added' : '',
          hint ?? '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
      <div className="pad-grid">
        {PAD_KEYS.map((k) => (
          <button
            key={k}
            className="pad-key"
            onClick={() => press(k)}
            aria-label={k === 'del' ? 'delete' : k === ',' ? 'decimal comma' : k}
          >
            {k === 'del' ? '⌫' : k}
          </button>
        ))}
      </div>
      <div className="row" style={{ gap: 10, marginTop: 12 }}>
        {assisted && (
          <button className="btn btn-lg" onClick={() => press('sign')} aria-label="plus or minus">
            ±
          </button>
        )}
        <button
          className="btn btn-primary btn-lg grow"
          disabled={value === null}
          onClick={() => value !== null && onSet(value)}
        >
          Set weight
        </button>
      </div>
      {children}
    </Modal>
  )
}
