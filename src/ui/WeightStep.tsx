// A machine or cable exercise's own weight step: the row that shows it, and the
// sheet that changes it.

import { useId, useState } from 'react'
import type { ExerciseDef } from '../program/exercises'
import {
  LOAD_STEP_OPTIONS,
  canOwnStep,
  formatKg,
  incrementsFor,
  isLoadFrom,
  ladderFor,
  ownStep,
  resolveIncrements,
  withLoadStep,
  type LoadStep,
} from '../program/ladder'
import { useStore } from '../store/useStore'
import { Modal } from './components'
import { ChevronRight } from './icons'

const bare = (kg: number) => formatKg(kg).replace(' kg', '')

/** "Weight step · 7 kg" — nothing for equipment without a step of its own. */
export function WeightStepButton({ def, onClick }: { def: ExerciseDef; onClick: () => void }) {
  const settings = useStore((s) => s.settings)
  if (!canOwnStep(def.equipment)) return null
  const own = ownStep(def, settings)
  return (
    <button
      className="btn btn-sm btn-block"
      aria-haspopup="dialog"
      onClick={onClick}
      style={{ justifyContent: 'space-between', marginTop: 14 }}
    >
      <span>Weight step</span>
      <span className="row muted" style={{ gap: 4 }}>
        {own
          ? `${formatKg(own.kg)}${own.from ? `, from ${formatKg(own.from)}` : ''}`
          : `Gym default (${formatKg(resolveIncrements(settings.increments).machine)})`}
        <ChevronRight size={16} />
      </span>
    </button>
  )
}

export function WeightStepSheet({ def, onClose }: { def: ExerciseDef; onClose: () => void }) {
  const settings = useStore((s) => s.settings)
  const updateSettings = useStore((s) => s.updateSettings)
  const id = useId()
  const own = ownStep(def, settings)
  const [kg, setKg] = useState(own?.kg) // undefined = the gym default
  const [from, setFrom] = useState(own?.from ? bare(own.from) : '')

  // Left blank, the stack starts at one step.
  const typed = from.trim() ? Math.round(Number(from.replace(',', '.')) * 100) / 100 : undefined
  const valid = kg == null || typed == null || isLoadFrom(typed)
  const step: LoadStep | undefined =
    kg == null ? undefined : typed == null || typed === kg ? { kg } : { kg, from: typed }
  const loadSteps = withLoadStep(settings, def.id, step)
  const ladder = ladderFor(def.equipment, incrementsFor(def, { ...settings, loadSteps }))

  const options = [undefined, ...LOAD_STEP_OPTIONS]
  return (
    <Modal title="Weight step" onClose={onClose}>
      <p className="small muted" style={{ margin: '0 0 14px' }}>
        The gap between two weights on the stack for {def.name}. Your current load stays until you
        next change it or level up.
      </p>
      <div className="pill-wrap" role="group" aria-label="Weight step">
        {options.map((o) => (
          <button
            key={o ?? 'gym'}
            className={'ex-pill' + (o === kg ? ' on' : '')}
            aria-pressed={o === kg}
            onClick={() => setKg(o)}
          >
            {o == null
              ? `Gym default (${formatKg(resolveIncrements(settings.increments).machine)})`
              : formatKg(o)}
          </button>
        ))}
      </div>
      {kg != null && (
        <div className="field" style={{ margin: '18px 0 0' }}>
          <label htmlFor={`${id}from`}>Lightest weight, if it isn&rsquo;t {formatKg(kg)}</label>
          <input
            id={`${id}from`}
            className="input"
            type="text"
            inputMode="decimal"
            maxLength={6}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder={bare(kg)}
          />
        </div>
      )}
      <div className="small muted" style={{ margin: '14px 0' }} aria-live="polite">
        {valid
          ? `Weights: ${ladder.slice(0, 4).map(bare).join(' · ')} … kg`
          : 'The lightest weight must be above 0 and at most 100 kg.'}
      </div>
      <button
        className="btn btn-primary btn-block"
        disabled={!valid}
        onClick={() => {
          updateSettings({ loadSteps })
          onClose()
        }}
      >
        Save
      </button>
    </Modal>
  )
}
