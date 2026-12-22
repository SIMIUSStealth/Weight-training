import { useState } from 'react'
import { getExercise, type ExerciseDef } from '../program/exercises'
import {
  localDateKey,
  moveSessionToDay,
  sessionDurationMin,
} from '../program/history'
import { formatLoad, formatLoadShort } from '../program/ladder'
import { sessionTitle } from '../program/plan'
import { MAX_SETS, isLoaded } from '../program/progression'
import { loadChanges, reviseSession, tidySession } from '../program/revise'
import { formatDay, formatSeconds } from '../program/analytics'
import { sessionVolumeKg, setKg } from '../program/sets'
import { trainedAt } from '../program/weeks'
import { useStore } from '../store/useStore'
import { Modal, Overlay, Stepper, WeightPad, muscleColor } from '../ui/components'
import { effortLabel, formatDecimal, formatTotal } from '../ui/format'
import { ArrowUp, ChevronLeft, Pencil, Plus, Trash, Trophy, X } from '../ui/icons'
import type { ExerciseLog, SessionLog, SetLog } from '../storage/types'

/** A set as a chip: "8", "8/side", "45s" — with its load when it had its own. */
function setLabel(def: ExerciseDef, log: ExerciseLog, s: SetLog): string {
  const value =
    def.kind === 'time' ? formatSeconds(s.seconds ?? 0) : `${s.reps ?? 0}${def.perArm ? '/side' : ''}`
  return s.weightKg != null && isLoaded(def)
    ? `${value} × ${formatLoad(def.equipment, setKg(log, s))}`
    : value
}

/** Saved from the bottom of a long edit, the note at the top still has to be seen. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center' })

export function SessionDetail({ sessionId }: { sessionId: string }) {
  const sessions = useStore((s) => s.sessions)
  const progress = useStore((s) => s.progress)
  const settings = useStore((s) => s.settings)
  const session = sessions.find((x) => x.id === sessionId)
  const deleteSession = useStore((s) => s.deleteSession)
  const updateSession = useStore((s) => s.updateSession)
  const closeOverlay = useStore((s) => s.closeOverlay)
  const [confirm, setConfirm] = useState(false)
  // The copy being edited (null = just viewing).
  const [draft, setDraft] = useState<SessionLog | null>(null)
  // The loads the last edit moved, in words.
  const [moved, setMoved] = useState('')
  // The date field while it's being typed in: it passes through other real days
  // on the way, so it only moves the draft once left (or saved).
  const [typedDay, setTypedDay] = useState<string | null>(null)
  // Which load the keypad is typing: an exercise's, or one of its sets'.
  const [pad, setPad] = useState<{ ex: number; set: number | null } | null>(null)

  if (!session) {
    return (
      <Overlay label="Session" onBack={closeOverlay}>
        <div className="overlay-body">
          <button className="btn" onClick={closeOverlay}>
            Back
          </button>
        </div>
      </Overlay>
    )
  }

  const edited = draft && typedDay ? moveSessionToDay(draft, typedDay) : draft
  const shown = edited ?? session
  const when = trainedAt(shown)
  const setsDone = shown.exercises.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0)
  const duration = sessionDurationMin(shown)
  const volume = sessionVolumeKg(shown)

  // ---- editing helpers: every change builds a new draft ----
  const patchExercise = (ex: number, fn: (log: ExerciseLog) => ExerciseLog) =>
    setDraft((d) => d && { ...d, exercises: d.exercises.map((e, i) => (i === ex ? fn(e) : e)) })
  const patchSet = (ex: number, set: number, patch: Partial<SetLog>) =>
    patchExercise(ex, (log) => ({
      ...log,
      sets: log.sets.map((s, j) => (j === set ? { ...s, ...patch } : s)),
    }))
  const addSet = (ex: number) =>
    patchExercise(ex, (log) => {
      const last = log.sets[log.sets.length - 1]
      // A copy of the last set — the likeliest thing a forgotten set was.
      const copy: SetLog = last ? { ...last, done: true } : { reps: 0, done: true }
      delete copy.rir
      delete copy.at
      return { ...log, sets: [...log.sets, copy] }
    })
  const removeSet = (ex: number, set: number) =>
    patchExercise(ex, (log) => ({ ...log, sets: log.sets.filter((_, j) => j !== set) }))

  /** What saving this edit (null = deleting the session) does to the loads. */
  const movesWith = (edited: SessionLog | null) => {
    const { rows } = reviseSession(
      session.id,
      edited && tidySession(edited),
      sessions,
      progress,
      settings,
    )
    return loadChanges(rows, progress, !!edited)
  }

  const startEdit = () => {
    setMoved('')
    setTypedDay(null)
    // Only the logged sets are worth editing; unticked leftovers are dropped.
    setDraft({
      ...session,
      exercises: session.exercises
        .map((e) => ({ ...e, sets: e.sets.filter((s) => s.done) }))
        .filter((e) => e.sets.length > 0),
    })
  }
  const save = () => {
    if (!edited) return
    setDraft(null)
    // Every set removed: that's deleting the session — ask, as for a delete.
    if (edited.exercises.some((e) => e.sets.length > 0)) {
      setMoved(movesWith(edited))
      updateSession(edited)
    } else setConfirm(true)
  }

  const performed = shown.exercises.filter((e) => e.sets.some((s) => s.done))
  const padLog = pad && draft ? draft.exercises[pad.ex] : null

  return (
    <Overlay
      label={sessionTitle(session)}
      onBack={draft ? undefined : closeOverlay} // an open edit is only left by Cancel or Save
    >
      <div className="overlay-head tall-taps">
        <div className="row" style={{ gap: 10 }}>
          {draft ? (
            <button className="btn btn-sm" onClick={() => setDraft(null)}>
              Cancel
            </button>
          ) : (
            <button className="icon-btn" onClick={closeOverlay} aria-label="back">
              <ChevronLeft size={20} />
            </button>
          )}
          <div className="grow">
            <div style={{ fontWeight: 800, fontSize: 16 }}>
              {draft ? 'Edit session' : sessionTitle(session)}
            </div>
            <div className="tiny muted">
              {formatDay(when, { weekday: 'long', day: 'numeric', month: 'long' })}
            </div>
          </div>
          {draft ? (
            <button className="btn btn-primary btn-sm" onClick={save}>
              Save
            </button>
          ) : (
            <>
              <button className="icon-btn" onClick={startEdit} aria-label="edit session">
                <Pencil size={18} />
              </button>
              <button
                className="icon-btn"
                style={{ color: 'var(--danger)' }}
                onClick={() => setConfirm(true)}
                aria-label="delete session"
              >
                <Trash size={18} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="overlay-body tall-taps">
        {draft ? (
          <div className="card">
            <div className="field">
              <label htmlFor="session-day">Day</label>
              <input
                id="session-day"
                className="input"
                type="date"
                value={typedDay ?? localDateKey(when)}
                max={localDateKey(new Date())}
                onChange={(e) => setTypedDay(e.target.value)}
                onBlur={() => {
                  setDraft(edited)
                  setTypedDay(null)
                }}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="session-note">Session note</label>
              <input
                id="session-note"
                className="input"
                type="text"
                maxLength={300}
                value={draft.notes ?? ''}
                placeholder="How it went"
                onChange={(e) => setDraft((d) => d && { ...d, notes: e.target.value })}
              />
            </div>
          </div>
        ) : (
          <>
            {moved && (
              <div
                ref={intoView}
                className="coach coach-info"
                role="status"
                style={{ marginBottom: 12 }}
              >
                {moved}
              </div>
            )}
            <div className="recap" style={{ margin: '0 0 14px', paddingTop: 0, borderTop: 0 }}>
              <div>
                <div className="num">{duration != null ? duration : '—'}</div>
                <div className="label">min</div>
              </div>
              <div>
                <div className="num">{performed.length}</div>
                <div className="label">exercises</div>
              </div>
              <div>
                <div className="num">{setsDone}</div>
                <div className="label">sets</div>
              </div>
              <div>
                <div className="num">{volume > 0 ? formatTotal(volume) : '—'}</div>
                <div className="label">kg moved</div>
              </div>
            </div>
            {session.notes && (
              <div className="coach" style={{ marginBottom: 12 }}>
                <span style={{ fontStyle: 'italic' }}>{session.notes}</span>
              </div>
            )}
            {session.bodyweightKg != null && (
              <div className="coach coach-info" style={{ marginBottom: 12 }}>
                Bodyweight that day: {formatDecimal(session.bodyweightKg)} kg
              </div>
            )}
          </>
        )}

        {shown.exercises.map((e, ex) => {
          const def = getExercise(e.exerciseId)
          const loaded = isLoaded(def)
          const record = (session.prs ?? []).some((p) => p.exerciseId === e.exerciseId)
          if (!draft && !e.sets.some((s) => s.done)) return null
          return (
            <div className="card" key={e.exerciseId}>
              <div className="row between">
                <div className="row" style={{ gap: 9 }}>
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      background: muscleColor(def.muscle),
                      flexShrink: 0,
                    }}
                  />
                  <span className="card-title">{def.name}</span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  {!draft && record && (
                    <span className="chip" style={{ color: 'var(--accent-ink)' }}>
                      <Trophy size={13} /> record
                    </span>
                  )}
                  {!draft && e.leveledUp && (
                    <span className="chip" style={{ color: 'var(--success)' }}>
                      <ArrowUp size={13} /> up
                    </span>
                  )}
                  {loaded &&
                    (draft ? (
                      <button
                        className="btn btn-sm"
                        aria-label={`${def.name} load`}
                        onClick={() => setPad({ ex, set: null })}
                      >
                        {formatLoad(def.equipment, e.weightKg)}
                      </button>
                    ) : (
                      <span style={{ fontWeight: 800, whiteSpace: 'nowrap' }}>
                        {formatLoad(def.equipment, e.weightKg)}
                      </span>
                    ))}
                </div>
              </div>

              {draft ? (
                <>
                  {e.sets.map((s, j) => (
                    <div className="set-row" key={j} style={{ gap: 8 }}>
                      <div className="set-no">{j + 1}</div>
                      {loaded && (
                        <button
                          className={'set-kg' + (s.weightKg != null ? ' own' : '')}
                          aria-label={`set ${j + 1} load`}
                          onClick={() => setPad({ ex, set: j })}
                        >
                          {formatLoadShort(def.equipment, setKg(e, s))}
                        </button>
                      )}
                      <div className="grow row" style={{ justifyContent: 'center' }}>
                        {def.kind === 'time' ? (
                          <Stepper
                            compact
                            value={s.seconds ?? 0}
                            min={0}
                            max={900}
                            step={5}
                            unit="s"
                            label={`${def.name}, set ${j + 1} seconds`}
                            onChange={(v) => patchSet(ex, j, { seconds: v })}
                          />
                        ) : (
                          <Stepper
                            compact
                            value={s.reps ?? 0}
                            min={0}
                            max={60}
                            label={`${def.name}, set ${j + 1} reps`}
                            onChange={(v) => patchSet(ex, j, { reps: v })}
                          />
                        )}
                      </div>
                      <button
                        className="icon-btn"
                        style={{ color: 'var(--danger)' }}
                        aria-label={`remove set ${j + 1}`}
                        onClick={() => removeSet(ex, j)}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                  <div className="row" style={{ gap: 8, marginTop: 8 }}>
                    <button
                      className="btn btn-sm btn-ghost"
                      disabled={e.sets.length >= MAX_SETS}
                      onClick={() => addSet(ex)}
                    >
                      <Plus size={16} /> Set
                    </button>
                    <input
                      className="input note-input grow"
                      type="text"
                      maxLength={200}
                      value={e.note ?? ''}
                      placeholder="Note"
                      aria-label={`${def.name} note`}
                      onChange={(ev) => patchExercise(ex, (log) => ({ ...log, note: ev.target.value }))}
                    />
                  </div>
                  {e.sets.length === 0 && (
                    <div className="tiny muted" style={{ marginTop: 8 }}>
                      No sets left — this exercise is removed when you save.
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
                    {e.sets
                      .filter((s) => s.done)
                      .map((s, i) => (
                        <span key={i} className="chip set-chip">
                          <b>{setLabel(def, e, s)}</b>
                          {effortLabel(s.rir)}
                        </span>
                      ))}
                  </div>
                  {e.note && (
                    <div className="tiny muted" style={{ marginTop: 8, fontStyle: 'italic' }}>
                      {e.note}
                    </div>
                  )}
                </>
              )}
            </div>
          )
        })}

        {draft && (
          <div className="tiny muted" style={{ textAlign: 'center', marginTop: 6 }}>
            Saving re-checks your personal records.{' '}
            {movesWith(draft) || 'Current loads stay as they are.'}
          </div>
        )}
      </div>

      {pad && padLog && (
        <WeightPad
          equipment={getExercise(padLog.exerciseId).equipment}
          weightKg={pad.set == null ? padLog.weightKg : setKg(padLog, padLog.sets[pad.set])}
          title={pad.set == null ? 'Load for every set' : `Set ${pad.set + 1} load`}
          hint={pad.set == null ? 'sets with their own load keep it' : 'this set only'}
          onClose={() => setPad(null)}
          onSet={(kg) => {
            if (pad.set == null) patchExercise(pad.ex, (log) => ({ ...log, weightKg: kg }))
            else patchSet(pad.ex, pad.set, { weightKg: kg })
            setPad(null)
          }}
        />
      )}

      {confirm && (
        <Modal title="Delete this session?" onClose={() => setConfirm(false)}>
          <p className="small muted" style={{ marginTop: 0 }}>
            This removes the session from your history.{' '}
            {movesWith(null) || 'It won’t change your current weights.'}
          </p>
          <button
            className="btn btn-danger btn-block"
            onClick={() => deleteSession(session.id)}
          >
            Delete session
          </button>
        </Modal>
      )}
    </Overlay>
  )
}
