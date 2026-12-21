import { getExercise } from '../program/exercises'
import { liftStatus } from '../program/metrics'
import { formatKg, formatLoad, ladderFor, prevRung, resolveIncrements } from '../program/ladder'
import { formatSeconds } from '../program/analytics'
import { useMemo, useState } from 'react'
import { useStore, type SessionSummary } from '../store/useStore'
import { BodyModal, todayKey } from '../ui/BodyModal'
import { daysSince, performBackup } from '../ui/backup'
import { Coach } from '../ui/components'
import { formatDecimal, formatEstimate, topRecords, trendOnly } from '../ui/format'
import { ArrowUp, Body, Check, Download, Info, Trophy } from '../ui/icons'
import type { PRRecord, SessionLog } from '../storage/types'

function prLabel(pr: PRRecord): string {
  if (pr.kind === 'hold') return `${formatSeconds(pr.value)} — longest set yet`
  const def = getExercise(pr.exerciseId)
  if (pr.kind === 'reps') {
    return `${pr.value} reps at ${formatLoad(def.equipment, pr.weightKg ?? 0)} — most ever at this load`
  }
  const set = `${pr.reps ?? ''} × ${formatKg(pr.weightKg ?? 0)}`
  return trendOnly(def)
    ? `${set} — your best set yet`
    : `${set} — best estimated max yet (${formatEstimate(pr.value)})`
}

/** The lift from this workout that's fewest reps short of its next step. */
function closestLift(session: SessionLog | undefined, sessions: SessionLog[]) {
  let best: { exerciseId: string; left: number; last: number; goal: number; kg: number } | null =
    null
  for (const log of session?.exercises ?? []) {
    if (log.leveledUp || !log.sets.some((s) => s.done)) continue
    const st = liftStatus(log.exerciseId, sessions, log.slot)
    if (!st || st.goalTotal <= 0) continue
    const left = st.goalTotal - st.lastTotal
    if (left <= 0 || (best && left >= best.left)) continue
    best = {
      exerciseId: log.exerciseId,
      left,
      last: st.lastTotal,
      goal: st.goalTotal,
      kg: log.weightKg,
    }
  }
  return best
}

export function Summary({ summary }: { summary: SessionSummary }) {
  const progress = useStore((s) => s.progress)
  // Select the raw setting — a selector returning a fresh object each call
  // would re-render forever.
  const storedIncrements = useStore((s) => s.settings.increments)
  const increments = resolveIncrements(storedIncrements)
  const setExerciseWeight = useStore((s) => s.setExerciseWeight)
  const setTab = useStore((s) => s.setTab)
  const closeOverlay = useStore((s) => s.closeOverlay)
  const resumeSession = useStore((s) => s.resumeSession)
  const sessions = useStore((s) => s.sessions)
  const session = sessions.find((x) => x.id === summary.sessionId)
  const closest = useMemo(() => closestLift(session, sessions), [session, sessions])
  const records = topRecords(summary.prs)
  const updateSession = useStore((s) => s.updateSession)
  const bodyToday = useStore((s) => s.bodyStats.find((b) => b.date === todayKey()))
  const upsertBodyStat = useStore((s) => s.upsertBodyStat)
  const lastBackupAt = useStore((s) => s.settings.lastBackupAt)
  const getBackup = useStore((s) => s.getBackup)
  const recordBackup = useStore((s) => s.recordBackup)
  const [note, setNote] = useState(session?.notes ?? '')
  const [editBody, setEditBody] = useState(false)

  const sinceBackup = daysSince(lastBackupAt)
  const backupDue = sinceBackup == null || sinceBackup >= 7
  const backupNow = async () => {
    const res = await performBackup(getBackup())
    if (res !== 'cancelled') recordBackup()
  }
  const saveNote = () => {
    if (session && note.trim() !== (session.notes ?? '')) updateSession({ ...session, notes: note })
  }

  const done = () => {
    saveNote()
    closeOverlay()
    setTab('today')
  }

  return (
    <div className="overlay">
      <div className="overlay-body" style={{ paddingTop: 'calc(var(--safe-top) + 28px)' }}>
        <div style={{ textAlign: 'center', marginBottom: 18 }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              background: 'var(--success-dim)',
              color: 'var(--success)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Check size={34} />
          </div>
          <h1 style={{ margin: '14px 0 2px' }}>
            {summary.split ? `Part ${summary.split.part - 1} logged` : 'Session logged'}
          </h1>
          <div className="muted small">
            {summary.setsLogged} sets
            {summary.durationMin > 0 ? ` · ${summary.durationMin} min` : ''}
          </div>
        </div>

        {summary.split && (
          <div className="coach coach-info" style={{ marginBottom: 4 }}>
            <span className="ico">
              <Info size={17} />
            </span>
            <span>
              {summary.split.remaining} exercise
              {summary.split.remaining === 1 ? '' : 's'} saved as{' '}
              <strong>Part {summary.split.part}</strong> — finish them whenever. It
              still counts as one workout this week.
            </span>
          </div>
        )}

        {records.length > 0 && (
          <>
            <div className="eyebrow">
              <span className="row" style={{ gap: 6 }}>
                <Trophy size={14} /> {records.length === 1 ? 'Record' : `Records (${records.length})`}
              </span>
            </div>
            <div className="card">
              {records.map((pr) => (
                <div className="set-row" key={pr.exerciseId} style={{ alignItems: 'flex-start' }}>
                  <span style={{ color: 'var(--accent-ink)', marginTop: 2 }}>
                    <Trophy size={20} />
                  </span>
                  <div className="grow">
                    <div style={{ fontWeight: 700 }}>{getExercise(pr.exerciseId).name}</div>
                    <div className="small muted" style={{ marginTop: 2 }}>
                      {prLabel(pr)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {summary.levelUps.length > 0 ? (
          <>
            <div className="eyebrow">
              <span className="row" style={{ gap: 6 }}>
                <ArrowUp size={14} /> Leveled up ({summary.levelUps.length})
              </span>
            </div>
            <div className="card">
              {summary.levelUps.map((lu) => (
                <div className="set-row" key={lu.exerciseId}>
                  <span style={{ color: 'var(--success)' }}>
                    <ArrowUp size={20} />
                  </span>
                  <div className="grow">
                    <div style={{ fontWeight: 700 }}>{getExercise(lu.exerciseId).name}</div>
                    <div className="tiny muted">
                      {getExercise(lu.exerciseId).equipment === 'none'
                        ? 'hold target raised'
                        : 'load raised'}
                    </div>
                  </div>
                  <div style={{ fontWeight: 800 }}>
                    <span className="muted" style={{ fontWeight: 600 }}>
                      {lu.from}
                    </span>{' '}
                    → {lu.to}
                  </div>
                </div>
              ))}
            </div>
            <Coach tone="up">
              After a jump your reps will drop — that&rsquo;s expected. Work them back
              to the top of the range, then climb again.
            </Coach>
          </>
        ) : records.length > 0 || closest ? null : (
          <Coach tone="info">
            No level-ups this time — that&rsquo;s normal. Beat at least one set next
            session and you&rsquo;re trending the right way.
          </Coach>
        )}

        {closest && (
          <>
            <div className="eyebrow">Closest to the next step</div>
            <div className="card">
              <div className="row between" style={{ alignItems: 'baseline' }}>
                <span style={{ fontWeight: 700 }}>{getExercise(closest.exerciseId).name}</span>
                <span className="small muted" style={{ flexShrink: 0 }}>
                  {formatLoad(getExercise(closest.exerciseId).equipment, closest.kg)}
                </span>
              </div>
              <div className="small muted" style={{ margin: '2px 0 10px' }}>
                {closest.last} of {closest.goal} reps. {closest.left} more and it moves up.
              </div>
              <div className="bar">
                <span style={{ width: `${(closest.last / closest.goal) * 100}%` }} />
              </div>
            </div>
          </>
        )}

        {summary.failureSets >= 6 && (
          <Coach tone="stall">
            You took {summary.failureSets} sets to failure. Strong — but leaving
            1–2 reps in reserve on most sets keeps fatigue down, so you can train
            each muscle more often.
          </Coach>
        )}

        {summary.startNudges.length > 0 && (
          <>
            <div className="eyebrow">Starting weight check</div>
            {summary.startNudges.map((n) => {
              const def = getExercise(n.exerciseId)
              const cur = progress[n.exerciseId]?.currentWeightKg ?? def.startWeightKg
              if (n.kind === 'too_heavy') {
                const drop = prevRung(cur, ladderFor(def.equipment, increments))
                return (
                  <div className="card" key={n.exerciseId}>
                    <div style={{ fontWeight: 700, marginBottom: 4 }}>{def.name}</div>
                    <div className="small muted" style={{ marginBottom: 10 }}>
                      You couldn&rsquo;t hold the bottom of the range — the start weight
                      looks a touch heavy.
                    </div>
                    {drop !== cur ? (
                      <button
                        className="btn btn-sm btn-block"
                        onClick={() => setExerciseWeight(n.exerciseId, drop)}
                      >
                        Drop to {formatLoad(def.equipment, drop)}
                      </button>
                    ) : (
                      <div className="tiny muted">Already at the lightest setting.</div>
                    )}
                  </div>
                )
              }
              return (
                <div className="card" key={n.exerciseId}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>{def.name}</div>
                  <div className="small muted">
                    That looked easy — the start weight is light. You&rsquo;ll keep
                    leveling up over the next session or two until it bites.
                  </div>
                </div>
              )
            })}
          </>
        )}

        {/* while it's fresh: a note, today's body stats, a backup */}
        <div className="eyebrow">Wrap up</div>
        <input
          className="input"
          type="text"
          maxLength={300}
          value={note}
          placeholder="Session note — how did it go?"
          aria-label="session note"
          onChange={(e) => setNote(e.target.value)}
          onBlur={saveNote}
        />
        <div className="card" style={{ marginTop: 10, padding: '12px 16px' }}>
          <div className="row between">
            <span className="row" style={{ gap: 8 }}>
              <Body size={18} className="muted" />
              <span className="small" style={{ fontWeight: 700 }}>
                {bodyToday?.bodyweightKg != null
                  ? `Bodyweight ${formatDecimal(bodyToday.bodyweightKg)} kg`
                  : 'Bodyweight, protein, sleep'}
              </span>
            </span>
            <button className="btn btn-sm" onClick={() => setEditBody(true)}>
              {bodyToday ? 'Edit' : 'Log today'}
            </button>
          </div>
          {backupDue && (
            <>
              <div className="divider" style={{ margin: '12px 0' }} />
              <div className="row between">
                <span className="row" style={{ gap: 8 }}>
                  <Download size={18} className="muted" />
                  <span className="small" style={{ fontWeight: 700 }}>
                    {sinceBackup == null ? 'Never backed up' : `Last backup ${sinceBackup} days ago`}
                  </span>
                </span>
                <button className="btn btn-sm" onClick={backupNow}>
                  Back up
                </button>
              </div>
            </>
          )}
        </div>

        {summary.split ? (
          <div style={{ marginTop: 24 }}>
            <button
              className="btn btn-primary btn-block btn-lg"
              onClick={() => {
                saveNote()
                closeOverlay()
                resumeSession()
              }}
            >
              Continue Part {summary.split.part} now
            </button>
            <button className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={done}>
              Later
            </button>
          </div>
        ) : (
          <button className="btn btn-primary btn-block btn-lg" style={{ marginTop: 24 }} onClick={done}>
            Done
          </button>
        )}
      </div>

      {editBody && (
        <BodyModal
          initial={bodyToday}
          onClose={() => setEditBody(false)}
          onSave={(stat) => {
            upsertBodyStat(stat)
            setEditBody(false)
          }}
        />
      )}
    </div>
  )
}
