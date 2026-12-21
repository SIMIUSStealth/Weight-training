// A lift's last few sessions, opened from its name mid-workout.

import { useMemo } from 'react'
import { formatSeconds } from '../../program/analytics'
import type { ExerciseDef } from '../../program/exercises'
import { formatLoad, formatLoadShort } from '../../program/ladder'
import { recentSessions } from '../../program/prefill'
import { useStore } from '../../store/useStore'
import { Modal } from '../../ui/components'

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/** Reps in reserve as the chips say it. */
const effort = (rir: number | undefined) =>
  rir == null ? '–' : rir === 0 ? 'Fail' : rir >= 4 ? '4+' : String(rir)

export function HistorySheet({ def, onClose }: { def: ExerciseDef; onClose: () => void }) {
  const sessions = useStore((s) => s.sessions)
  const past = useMemo(() => recentSessions(def.id, def.kind, sessions), [def, sessions])
  return (
    <Modal title={def.name} onClose={onClose}>
      {past.length === 0 ? (
        <p className="small muted" style={{ marginTop: 0 }}>
          No finished sessions of this one yet.
        </p>
      ) : (
        <div className="past-list">
          {past.map((p) => (
            <div key={p.sessionId} className="past-row">
              <div className="row between">
                <strong>{day(p.date)}</strong>
                <strong>{formatLoad(def.equipment, p.weightKg)}</strong>
              </div>
              <div className="past-sets">
                {p.sets
                  .map((s) => {
                    const done = def.kind === 'time' ? formatSeconds(s.value) : String(s.value)
                    return Math.abs(s.kg - p.weightKg) > 1e-9
                      ? `${done} at ${formatLoadShort(def.equipment, s.kg)}`
                      : done
                  })
                  .join(' · ')}
                {def.kind === 'reps' && <span className="tiny muted"> reps</span>}
              </div>
              {p.sets.some((s) => s.rir != null) && (
                <div className="tiny muted">
                  Reps left: {p.sets.map((s) => effort(s.rir)).join(' · ')}
                </div>
              )}
              {p.note && (
                <div className="tiny muted">
                  Note: <em>{p.note}</em>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
