import { useMemo, useState, type ReactNode } from 'react'
import { GYM_EXERCISES, getExercise } from '../program/exercises'
import { exerciseUsage, popularity, relativeDay, weeklyVolume } from '../program/analytics'
import {
  fallingLifts,
  lifetimeStats,
  untrainedMuscles,
  urgencies,
  weeklyVolumeSeries,
  type Urgency,
} from '../program/insights'
import {
  consistency,
  muscleWork,
  strengthTrend,
  type MuscleGroup,
  type MuscleWork,
  type MuscleWorkReport,
  type StrengthTrend,
  type VolumeLevel,
} from '../program/metrics'
import { planExercises } from '../program/plan'
import { firstWeek } from '../program/weeks'
import { useStore } from '../store/useStore'
import { BarChart, Sparkline, WeekBars } from '../ui/charts'
import { Coach, Segmented, muscleColor } from '../ui/components'
import { Disclosure } from '../ui/Disclosure'
import {
  formatCount,
  formatDecimal,
  formatEstimate,
  formatLoadChange,
  formatTotal,
  shortDate,
  trendOnly,
} from '../ui/format'
import { ArrowUp, ChevronRight, Trophy } from '../ui/icons'
import type { DayPlan, SessionLog } from '../storage/types'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A section named by the question it answers. */
function Question({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="question">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  )
}

export function Insights({ plan }: { plan: DayPlan[] }) {
  const sessions = useStore((s) => s.sessions)
  const settings = useStore((s) => s.settings)
  const progress = useStore((s) => s.progress)
  const done = useMemo(() => sessions.filter((s) => s.completedAt), [sessions])

  const planIds = useMemo(
    () => planExercises(plan, settings.program).map((d) => d.id),
    [plan, settings.program],
  )
  const alerts = useMemo(
    () =>
      urgencies(
        plan,
        sessions,
        progress,
        planIds,
        new Date(),
        settings.program,
        settings.weeklyGoals,
        settings,
      ),
    [plan, sessions, progress, planIds, settings],
  )
  const trends = useMemo(() => recentTrends(done), [done])
  const falling = useMemo(() => fallingLifts(done), [done])
  const work = useMemo(
    () => muscleWork(sessions, plan, settings.program),
    [sessions, plan, settings.program],
  )

  if (done.length === 0) {
    return (
      <div className="card">
        <div className="card-title">Your answers start with your first workout</div>
        <ul className="promise">
          <li>
            <b>Am I showing up?</b> From workout one.
          </li>
          <li>
            <b>Is each muscle getting enough?</b> After two full weeks.
          </li>
          <li>
            <b>Am I getting stronger?</b> After about six sessions of a lift.
          </li>
        </ul>
      </div>
    )
  }

  return (
    <>
      <NeedsAttention
        alerts={alerts}
        judging={trends.some((t) => t.points.length >= 5)}
        falling={falling}
      />
      <Stronger trends={trends} />
      <EnoughWork report={work} />
      <ShowingUp done={done} />
      <Extras done={done} />
    </>
  )
}

/** Trends of the loaded lifts still being trained (a dropped one needs nothing). */
function recentTrends(done: SessionLog[]): StrengthTrend[] {
  return [...exerciseUsage(done).keys()]
    .map((id) => strengthTrend(id, done))
    .filter((t) => t.verdict !== 'early' || t.needed > 0)
}

// ---------- needs attention ----------

function NeedsAttention({
  alerts,
  judging,
  falling,
}: {
  alerts: Urgency[]
  judging: boolean
  /** Lifts going down: not stuck, but no reason to carry on as before. */
  falling: string[]
}) {
  const openOverlay = useStore((s) => s.openOverlay)
  const alsoDown = falling.filter((id) => !alerts.some((a) => a.exerciseId === id))
  return (
    <>
      <Question title="Needs attention" />
      {alerts.length === 0 && falling.length > 0 ? (
        <Coach>
          No lift is stuck, but {falling.length === 1 ? 'one is' : `${falling.length} are`} down:{' '}
          {falling.map((id) => getExercise(id).name).join(', ')}.
        </Coach>
      ) : alerts.length === 0 ? (
        <Coach tone={judging ? 'up' : 'plain'}>
          {judging
            ? 'No lift is stuck. Keep going as you are.'
            : 'Nothing yet. A lift is checked once you have done it 5 times at one weight.'}
        </Coach>
      ) : (
        <div className="card rows">
          {alerts.map((a) => {
            if (!a.exerciseId) {
              return (
                <div key={a.message} className="link-row">
                  <span className="s strong">{a.message}</span>
                </div>
              )
            }
            const { exerciseId } = a
            const { name } = getExercise(exerciseId)
            return (
              <button
                key={exerciseId}
                className="link-row"
                onClick={() => openOverlay({ name: 'exercise', exerciseId })}
              >
                <span className="grow">
                  <span className="t">{name}</span>
                  <span className="s">{a.message.replace(`${name}: `, '')}</span>
                </span>
                <ChevronRight size={18} />
              </button>
            )
          })}
          {alsoDown.length > 0 && (
            <div className="link-row">
              <span className="s strong">
                Down: {alsoDown.map((id) => getExercise(id).name).join(', ')}.
              </span>
            </div>
          )}
        </div>
      )}
    </>
  )
}

// ---------- am I getting stronger? ----------

const VERDICT_ORDER = { up: 0, steady: 1, down: 2, early: 3 }

/** "+14%", "−2,5 kg" — the change a verdict rests on. */
function changeLabel(t: StrengthTrend): string {
  const signed = (n: number, unit: string) =>
    `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatDecimal(Math.abs(n))}${unit}`
  if (t.basis === 'e1rm') return signed(Math.round(t.pct ?? 0), '%')
  return signed((t.to ?? 0) - (t.from ?? 0), ' kg')
}

/** What it went from and to: "22 → 36 kg est. max", "14 → 4 kg assist". */
function fromTo(t: StrengthTrend): string {
  const def = getExercise(t.exerciseId)
  if (t.from == null || t.to == null) return ''
  if (t.basis === 'load') return formatLoadChange(def, t.from, t.to)
  return trendOnly(def) ? 'Est. max, change only' : `${Math.round(t.from)} → ${formatEstimate(t.to)} est. max`
}

function Stronger({ trends }: { trends: StrengthTrend[] }) {
  const openOverlay = useStore((s) => s.openOverlay)
  const judged = trends
    .filter((t) => t.verdict !== 'early')
    .sort(
      (a, b) =>
        VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || (b.pct ?? 0) - (a.pct ?? 0),
    )
  const early = trends.filter((t) => t.verdict === 'early').sort((a, b) => a.needed - b.needed)
  const count = (v: StrengthTrend['verdict']) => judged.filter((t) => t.verdict === v).length
  const tally = [
    count('up') && `${count('up')} up`,
    count('steady') && `${count('steady')} steady`,
    count('down') && `${count('down')} down`,
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <>
      <Question title="Am I getting stronger?">
        {judged.length
          ? `${tally}. Your last three sessions of each lift against three earlier ones. Each row says how far apart they are.`
          : trends.length
            ? 'Too early to say. A lift needs six sessions before a change means anything.'
            : 'No lift with a weight has been trained in the last 8 weeks.'}
      </Question>
      {trends.length > 0 && (
        <div className="card rows">
          {judged.map((t) => {
            const def = getExercise(t.exerciseId)
            const word = t.verdict === 'up' ? 'Up' : t.verdict === 'down' ? 'Down' : 'Steady'
            return (
              <button
                key={t.exerciseId}
                className="link-row"
                aria-label={`${def.name}: ${word}, ${changeLabel(t)} in ${plural(t.weeks ?? 0, 'week')}. ${fromTo(t)}`}
                onClick={() => openOverlay({ name: 'exercise', exerciseId: t.exerciseId })}
              >
                <span className="grow">
                  <span className="t">{def.name}</span>
                  <span className="s">{fromTo(t)}</span>
                </span>
                <span className="spark">
                  <Sparkline points={t.points} width={56} height={30} />
                </span>
                <span className={`verdict ${t.verdict}`}>
                  <b>
                    {t.verdict !== 'steady' && <ArrowUp size={14} />}
                    {t.verdict === 'steady' ? word : changeLabel(t)}
                  </b>
                  <span>{plural(t.weeks ?? 0, 'week')}</span>
                </span>
              </button>
            )
          })}
          {early.length > 0 && (
            <Disclosure
              title={`${plural(early.length, 'lift')} still early`}
              sub={
                judged.length
                  ? 'Not enough sessions for a verdict yet'
                  : `First verdict in ${plural(early[0].needed, 'more session')}`
              }
            >
              <div className="plain-rows">
                {early.map((t) => (
                  <div key={t.exerciseId}>
                    <span>{getExercise(t.exerciseId).name}</span>
                    <span>
                      needs {plural(t.needed, 'more session')}
                      {t.skipped > 0 && ` with a set of ${t.maxReps} reps or fewer`}
                    </span>
                  </div>
                ))}
              </div>
            </Disclosure>
          )}
        </div>
      )}
      {judged.length > 0 && (
        <p className="fine">
          Up or down means more than normal day-to-day variation. Est. max is an estimated one-rep
          max: a training guide, not a tested number.
        </p>
      )}
    </>
  )
}

// ---------- is each muscle getting enough? ----------

const GROUP_COLOR: Record<MuscleGroup, string> = {
  Chest: muscleColor('Chest'),
  Back: muscleColor('Back'),
  Shoulders: muscleColor('Shoulders'),
  Biceps: muscleColor('Arms'),
  Triceps: muscleColor('Arms'),
  Quads: muscleColor('Legs'),
  Hamstrings: muscleColor('Legs'),
  Glutes: muscleColor('Legs'),
  Calves: muscleColor('Legs'),
  Core: muscleColor('Core'),
  Forearms: muscleColor('Forearms'),
}

const LEVEL_TEXT: Record<VolumeLevel, string> = {
  low: 'Low: likely below what builds muscle.',
  effective: 'Effective: solid results for the time.',
  'high-return': 'In the range that usually grows the most.',
  'very-high': 'Very high: extra sets add little here.',
}

const MARKS = [4, 10, 20]

function EnoughWork({ report }: { report: MuscleWorkReport }) {
  const sessions = useStore((s) => s.sessions)
  const [open, setOpen] = useState<MuscleGroup | null>(null)
  const thisWeek = useMemo(
    () => weeklyVolume(sessions).reduce((n, v) => n + v.sets, 0),
    [sessions],
  )
  // Two full weeks make an average; until then, show what there is, unjudged.
  const early = report.weeks < 2
  const running = report.weeks === 0
  const rows = report.muscles.filter((m) => m.avgSets > 0 || m.planned > 0 || m.thisWeek > 0)
  const value = (m: MuscleWork) => (running ? m.thisWeek : m.avgSets)
  const top = Math.max(24, ...rows.map(value))
  const low = rows.filter((m) => m.level === 'low').map((m) => m.muscle)
  const at = (sets: number) => `${Math.min(100, (sets / top) * 100)}%`

  const none = untrainedMuscles(report)
  const untrained = none.length ? ` No sets for ${none.join(', ')}.` : ''
  const answer = early
    ? `Too early to say: it takes two full weeks. Here is your ${running ? 'week so far' : 'first week'} against the plan.`
    : low.length === 0
      ? `Yes: every muscle ${none.length ? 'you train ' : ''}gets at least about 4 sets a week.${untrained}`
      : `${rows.length - low.length} of ${rows.length} do. Below about 4 sets a week: ${low.join(', ')}.${untrained}`

  if (!rows.length) return null
  return (
    <>
      <Question title="Is each muscle getting enough?">{answer}</Question>
      <div className="card">
        <div className="row between small muted" style={{ marginBottom: 12 }}>
          <span>
            {running
              ? 'Sets this week'
              : early
                ? 'Sets in your first week'
                : `Sets a week, last ${report.weeks} full weeks`}
          </span>
        </div>
        <div className="vol-scale" aria-hidden="true">
          {MARKS.map((m) => (
            <span key={m} style={{ left: at(m) }}>
              {m}
            </span>
          ))}
        </div>
        {rows.map((m) => {
          const isOpen = open === m.muscle
          return (
            <div key={m.muscle} className="vol">
              <button
                aria-expanded={isOpen}
                aria-label={`${m.muscle}: ${formatDecimal(value(m))} sets ${
                  running ? 'so far this week' : 'a week'
                }, ${formatDecimal(m.planned)} planned. ${early ? '' : LEVEL_TEXT[m.level]}`}
                onClick={() => setOpen(isOpen ? null : m.muscle)}
              >
                <span className="row between">
                  <span className="row" style={{ gap: 8 }}>
                    <span className="dot" style={{ background: GROUP_COLOR[m.muscle] }} />
                    <b>{m.muscle}</b>
                  </span>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="nums">
                      <b>{formatDecimal(value(m))}</b> of {formatDecimal(m.planned)} planned
                    </span>
                    <ChevronRight size={16} className={'turn' + (isOpen ? ' open' : '')} />
                  </span>
                </span>
                <span className="track">
                  <span className="fill" style={{ width: at(value(m)) }} />
                  {MARKS.map((k) => (
                    <i key={k} style={{ left: at(k) }} />
                  ))}
                </span>
              </button>
              {isOpen && (
                <div className="vol-more">
                  {!early && <div>{LEVEL_TEXT[m.level]}</div>}
                  <div>This week so far: {formatDecimal(m.thisWeek)}</div>
                  {m.from.length > 0 && (
                    <div className="plain-rows">
                      {m.from.map((f) => (
                        <div key={f.exerciseId}>
                          <span>{getExercise(f.exerciseId).name}</span>
                          <span>{formatDecimal(f.sets)} a week</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
        <p className="fine" style={{ margin: '14px 0 0' }}>
          Helper muscles count half. About 4 a week is enough to grow; 10–20 usually grows more.
          {!running && ` This week so far: ${plural(thisWeek, 'set')} in all.`}
        </p>
      </div>
    </>
  )
}

// ---------- am I showing up? ----------

function ShowingUp({ done }: { done: SessionLog[] }) {
  const settings = useStore((s) => s.settings)
  const c = useMemo(() => consistency(settings, done), [settings, done])
  const first = firstWeek(done)
  const weeks = c.weeks.map((w) => ({
    ...w,
    // The whole week lies before the first workout there ever was.
    before: !!first && Date.parse(w.weekStart) < first.getTime(),
  }))
  const full = weeks.filter((w) => !w.before && !w.current).length
  return (
    <>
      <Question title="Am I showing up?">
        {full > 0
          ? `${formatDecimal(c.average)} ${c.average === 1 ? 'workout' : 'workouts'} a week on average. ${c.thisWeek} of ${c.goal} done this week.`
          : `${c.thisWeek} of ${c.goal} done this week. Your average starts after the first full week.`}
      </Question>
      <div className="card">
        <WeekBars weeks={weeks} />
        <div className="facts">
          <div>
            <b>{plural(c.streak, 'week')}</b>
            <span>at goal in a row</span>
          </div>
          <div>
            <b>{plural(Math.max(c.best, c.streak), 'week')}</b>
            <span>best run</span>
          </div>
        </div>
      </div>
      <p className="fine">The goal is yours to set, in Settings.</p>
    </>
  )
}

// ---------- the extras: totals, kg moved, popularity ----------

function Extras({ done }: { done: SessionLog[] }) {
  const life = useMemo(() => lifetimeStats(done), [done])
  const volume = useMemo(() => weeklyVolumeSeries(done, 10), [done])
  const four = volume.slice(-5, -1).reduce((n, w) => n + w.volumeKg, 0)
  return (
    <>
      <div className="eyebrow" style={{ marginTop: 36 }}>
        All time
      </div>
      <div className="tile-grid quiet">
        <div className="tile">
          <div className="num">{formatCount(life.workouts)}</div>
          <div className="label">workouts</div>
        </div>
        <div className="tile">
          <div className="num">{formatCount(life.sets)}</div>
          <div className="label">sets</div>
        </div>
        <div className="tile">
          <div className="num row" style={{ gap: 6 }}>
            <Trophy size={17} style={{ color: 'var(--accent-ink)' }} /> {formatCount(life.prs)}
          </div>
          <div className="label">records</div>
        </div>
        <div className="tile">
          <div className="num">{formatTotal(life.volumeKg)} kg</div>
          <div className="label">moved, for fun</div>
        </div>
      </div>

      {volume.some((w) => w.volumeKg > 0) && (
        <>
          <div className="eyebrow">Weight moved · for fun</div>
          <div className="card">
            <BarChart
              label="Weight moved per week"
              columns={volume.map((w, i) => ({
                label: i === volume.length - 1 ? 'this week' : shortDate(w.weekStart),
                value: w.volumeKg,
                // The current week once it has something in it, else the last full one.
                highlight: i === volume.length - (volume[volume.length - 1].volumeKg > 0 ? 1 : 2),
              }))}
              formatValue={(v) => `${formatTotal(v)} kg`}
            />
            <p className="fine" style={{ margin: '10px 0 0' }}>
              {four > 0 && `${formatTotal(four)} kg over the last 4 full weeks. `}
              A fun total, not a measure of progress: heavy leg days swamp everything else.
            </p>
          </div>
        </>
      )}

      <PopularityCard />
    </>
  )
}

const POPULAR_PREVIEW = 8

/**
 * Every exercise ranked by how many workouts it's been done in — the
 * favourites on one end, the neglected (and never-tried) on the other.
 */
function PopularityCard() {
  const sessions = useStore((s) => s.sessions)
  const openOverlay = useStore((s) => s.openOverlay)
  const [order, setOrder] = useState<'most' | 'least'>('most')
  const [showAll, setShowAll] = useState(false)

  const usage = useMemo(() => exerciseUsage(sessions), [sessions])
  const rows = useMemo(() => {
    // The current gym catalog, plus anything retired that has history.
    const ids = [
      ...GYM_EXERCISES.filter((d) => !d.retired).map((d) => d.id),
      ...usage.keys(),
    ]
    return popularity(ids, usage, order)
  }, [usage, order])

  const max = Math.max(1, ...rows.map((r) => r.count))
  const never = rows.filter((r) => r.count === 0).length
  const shown = showAll ? rows : rows.slice(0, POPULAR_PREVIEW)

  return (
    <>
      <div className="eyebrow">Exercise popularity · all time</div>
      <div className="card tall-taps">
        <div style={{ marginBottom: 8 }}>
          <Segmented
            label="Exercise popularity"
            value={order}
            onChange={setOrder}
            options={[
              { value: 'most', label: 'Most done' },
              { value: 'least', label: 'Least done' },
            ]}
          />
        </div>
        {shown.map((r) => {
          const def = getExercise(r.exerciseId)
          const col = muscleColor(def.muscle)
          return (
            <button
              key={r.exerciseId}
              className="pop-row"
              onClick={() => openOverlay({ name: 'exercise', exerciseId: r.exerciseId })}
            >
              <span className="row between" style={{ gap: 8 }}>
                <span className="row" style={{ gap: 8, minWidth: 0 }}>
                  <span className="dot" style={{ background: col }} />
                  <span className="clip-line" style={{ fontWeight: 600, fontSize: 14 }}>
                    {def.name}
                  </span>
                </span>
                <span
                  className="tiny muted"
                  style={{ flexShrink: 0, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                >
                  {r.count ? `${r.count}× · ${relativeDay(r.lastAt!)}` : 'never'}
                </span>
              </span>
              <span className="bar" style={{ display: 'block' }}>
                <span style={{ width: `${(r.count / max) * 100}%`, background: col }} />
              </span>
            </button>
          )
        })}
        {rows.length > POPULAR_PREVIEW && (
          <button
            className="btn btn-ghost btn-block"
            style={{ marginTop: 10 }}
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        )}
        <p className="fine" style={{ margin: '10px 0 0' }}>
          Workouts each exercise was done in
          {never > 0 ? ` · ${never} never tried yet` : ''}. Tap one for its history.
        </p>
      </div>
    </>
  )
}
