import { useMemo, useState } from 'react'
import {
  dayLabel,
  dayMuscles,
  getWeeklyPlan,
  todayIndex,
  trainingDayCount,
  WEEKDAYS,
  WEEKDAYS_LONG,
} from '../program/plan'
import {
  doneDaysThisWeek,
  overview,
  relativeDay,
  staleWorkout,
  weekStatuses,
  weekStreak,
} from '../program/analytics'
import { isUntouchedLeftover } from '../program/session'
import { useStore } from '../store/useStore'
import { FinishSheet } from '../overlays/workout/Sheets'
import { performBackup, daysSince } from '../ui/backup'
import { Coach, muscleColor } from '../ui/components'
import { Check, Download, Flame, Play } from '../ui/icons'

export function Today() {
  const sessions = useStore((s) => s.sessions)
  const settings = useStore((s) => s.settings)
  const activeSession = useStore((s) => s.activeSession)
  const openOverlay = useStore((s) => s.openOverlay)
  const resumeSession = useStore((s) => s.resumeSession)
  const startDay = useStore((s) => s.startDay)
  const finishSession = useStore((s) => s.finishSession)
  const getBackup = useStore((s) => s.getBackup)
  const recordBackup = useStore((s) => s.recordBackup)

  const plan = useMemo(() => getWeeklyPlan(settings.weeklyPlan), [settings.weeklyPlan])
  // The untouched rest of a split workout waits on the side: its first part is
  // saved, so it doesn't hold up the week.
  const leftover = isUntouchedLeftover(activeSession) ? activeSession : null
  const current = leftover ? null : activeSession
  const [finishing, setFinishing] = useState(false)
  const statuses = useMemo(
    () => weekStatuses(plan, sessions, current),
    [plan, sessions, current],
  )
  const stats = useMemo(() => overview(sessions), [sessions])
  const streak = useMemo(() => weekStreak(plan, sessions), [plan, sessions])
  const target = trainingDayCount(plan)
  const doneThisWeek = doneDaysThisWeek(sessions)
  const today = todayIndex()

  // The next planned day to train: today if it's still to-do, else the first
  // to-do day scanning forward. Null when the week is finished (or all rest).
  const upNext = useMemo(() => {
    if (current) return null
    for (let i = 0; i < 7; i++) {
      const d = (today + i) % 7
      if (statuses[d].status === 'todo') return d
    }
    return null
  }, [statuses, today, current])

  // Every other training day, one tap away — the week doesn't have to run in
  // order; train whichever workout fits the day.
  const otherDays = current
    ? []
    : statuses.filter((d) => d.status !== 'rest' && d.weekday !== upNext)

  const sinceBackup = daysSince(settings.lastBackupAt)
  const backupOverdue = sessions.length > 0 && (sinceBackup == null || sinceBackup >= 7)
  const backupNow = async () => {
    const res = await performBackup(getBackup())
    if (res !== 'cancelled') recordBackup()
  }

  const greeting = (() => {
    const h = new Date().getHours()
    if (h < 12) return 'Good morning'
    if (h < 18) return 'Good afternoon'
    return 'Good evening'
  })()

  const activeLeft = activeSession
    ? activeSession.exercises.filter((e) => !e.sets.some((s) => s.done)).length
    : 0
  // A workout still open that looks over — every set ticked, or nothing
  // logged for a good while: say so, with Finish one tap away.
  const stale = useMemo(() => staleWorkout(activeSession), [activeSession])
  const activeLabel =
    activeSession && activeSession.weekday != null
      ? dayLabel(plan[activeSession.weekday])
      : 'Workout'
  const leftoverLabel = leftover ? `${activeLabel} · Part ${leftover.part}` : ''

  return (
    <div className="screen fade-in">
      <div className="topbar">
        <div>
          <h1>{greeting}</h1>
          <div className="sub">
            {stats.lastSessionAt
              ? `Last session ${relativeDay(stats.lastSessionAt)}`
              : 'Ready when you are'}
          </div>
        </div>
      </div>

      {target > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="row between" style={{ marginBottom: 10 }}>
            <span className="row" style={{ gap: 7 }}>
              <Flame
                size={18}
                style={{ color: streak > 0 ? 'var(--accent-ink)' : 'var(--faint)' }}
              />
              <span style={{ fontWeight: 800 }}>
                {streak > 0
                  ? `${streak}-week streak`
                  : 'Finish the week to start a streak'}
              </span>
            </span>
            <span className="small muted" style={{ fontWeight: 700 }}>
              {doneThisWeek}/{target} this week
            </span>
          </div>
          <div className="week-seg">
            {Array.from({ length: target }, (_, i) => (
              <span key={i} className={i < doneThisWeek ? 'on' : ''} />
            ))}
          </div>
        </div>
      )}

      {activeSession && stale ? (
        <div className="card" style={{ marginBottom: 0 }}>
          <div style={{ fontWeight: 800 }}>{activeLabel} is still open</div>
          <div className="small muted" style={{ margin: '2px 0 12px' }}>
            {stale.allDone ? 'Every set is done' : `${stale.setsDone} sets logged`}
            {stale.lastSetAt ? ` · last set ${relativeDay(stale.lastSetAt)}` : ''}. Finish it to
            save it{stale.lastSetAt ? ' on the day you trained' : ''}.
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn btn-success grow"
              onClick={() => (stale.allDone ? finishSession() : setFinishing(true))}
            >
              <Check size={18} /> Finish workout
            </button>
            <button className="btn" onClick={resumeSession}>
              Resume
            </button>
          </div>
        </div>
      ) : current ? (
        <button className="btn btn-primary btn-lg btn-block" onClick={resumeSession}>
          <Play size={20} />
          Resume · {activeLabel} · {activeLeft} left
        </button>
      ) : upNext != null ? (
        <button
          className="btn btn-primary btn-lg btn-block"
          onClick={() => startDay(upNext)}
        >
          <Play size={20} />
          Start {upNext === today ? 'today' : WEEKDAYS_LONG[upNext]} ·{' '}
          {dayLabel(plan[upNext])}
        </button>
      ) : target > 0 ? (
        <Coach tone="up">
          Week complete — all {target} days done. Rest and grow; the streak is
          yours. 💪
        </Coach>
      ) : null}

      {leftover && (
        <>
          <button className="btn btn-block" style={{ marginTop: 10 }} onClick={resumeSession}>
            <Play size={18} />
            Resume {leftoverLabel} · {activeLeft} left
          </button>
          <div className="tiny faint" style={{ margin: '6px 2px 0', textAlign: 'center' }}>
            Starting another workout drops it. What you did is saved.
          </div>
        </>
      )}

      {otherDays.length > 0 && (
        <>
          <div className="tiny faint" style={{ margin: '14px 2px 8px', fontWeight: 700 }}>
            {upNext != null ? 'Or start a different workout' : 'Extra session'}
          </div>
          <div className="pill-wrap">
            {otherDays.map((d) => (
              <button
                key={d.weekday}
                className={'ex-pill' + (d.status === 'done' ? ' done' : '')}
                onClick={() => startDay(d.weekday)}
              >
                {d.status === 'done' && <Check size={13} />}
                <span className="nm">
                  {WEEKDAYS[d.weekday]} · {dayLabel(plan[d.weekday])}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {backupOverdue && (
        <div className="coach coach-stall" style={{ marginTop: 12 }}>
          <span className="ico">
            <Download size={17} />
          </span>
          <span className="grow">
            Back up your training —{' '}
            {sinceBackup == null ? 'you haven’t yet' : `last backup ${sinceBackup} days ago`}.
          </span>
          <button
            className="btn btn-sm"
            style={{ flexShrink: 0, alignSelf: 'center' }}
            onClick={backupNow}
          >
            Back up
          </button>
        </div>
      )}

      <div className="eyebrow">Your week</div>
      <div className="card" style={{ padding: '4px 16px' }}>
        {statuses.map((d) => {
          const isToday = d.weekday === today
          const day = plan[d.weekday]
          return (
            <button
              key={d.weekday}
              className="list-row"
              style={{ width: '100%', background: 'none', border: 0, color: 'inherit', textAlign: 'left' }}
              onClick={() => openOverlay({ name: 'day', weekday: d.weekday })}
            >
              <div style={{ width: 44, flexShrink: 0 }}>
                <div
                  style={{
                    fontWeight: 800,
                    fontSize: 13,
                    color: isToday ? 'var(--accent-ink)' : 'var(--text)',
                  }}
                >
                  {WEEKDAYS[d.weekday]}
                </div>
                {isToday && (
                  <div className="tiny" style={{ color: 'var(--accent-ink)', fontWeight: 700 }}>
                    today
                  </div>
                )}
              </div>

              <div className="grow">
                {d.status === 'rest' ? (
                  <span className="muted small">Rest day</span>
                ) : (
                  <>
                    <div style={{ fontWeight: 600 }}>{dayLabel(day)}</div>
                    <div className="row" style={{ gap: 4, marginTop: 4 }}>
                      {dayMuscles(day, settings.program).map((m) => (
                        <span
                          key={m}
                          className="dot"
                          title={m}
                          style={{ background: muscleColor(m) }}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>

              {d.status === 'done' && (
                <span className="chip" style={{ color: 'var(--success)' }}>
                  <Check size={13} /> Done
                </span>
              )}
              {d.status === 'inprogress' && (
                <span className="chip" style={{ color: 'var(--accent-ink)', fontWeight: 700 }}>
                  In progress
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div className="tiny faint" style={{ textAlign: 'center', marginTop: 14 }}>
        Tap a day to train it or edit its exercises.
      </div>

      {finishing && <FinishSheet onClose={() => setFinishing(false)} />}
    </div>
  )
}
