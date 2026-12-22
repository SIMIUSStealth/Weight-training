// The words of the exercise page's status card: where a lift stands. Stuck and
// just-moved-up come from the recommendation, so this page and the workout's
// coach always agree. Pure, so it can be tested.

import type { ExerciseDef } from '../program/exercises'
import { formatLoad } from '../program/ladder'
import { towardStep, type LiftStatus, type StrengthTrend } from '../program/metrics'
import { isLoaded, type Recommendation } from '../program/progression'
import { formatSeconds } from '../program/analytics'

const STATE_TITLE: Record<Exclude<LiftStatus['state'], 'moving'>, string> = {
  new: 'Getting started',
  stuck: 'Stuck',
  rebuilding: 'Rebuilding after a break',
}

export interface StatusText {
  title: string
  sub?: string
  /** What to do about it. */
  advice?: string
  /** How far to the next step, 0–1 — only where there is one, at this load. */
  progress?: number
}

/** 'Moving' is for real progress; a falling lift is told so. */
function direction(progressed: boolean, trend: string | undefined): string {
  if (trend === 'down') return 'Down from before'
  return progressed ? 'Moving' : 'No new best lately'
}

export function statusText(
  def: ExerciseDef,
  rec: Recommendation,
  status: LiftStatus | null,
  /** Which way it's going: strengthTrend's verdict, or timedTrend. */
  trend?: StrengthTrend['verdict'] | 'flat',
  /** Longest set last time, seconds (timed work). */
  lastBest = 0,
): StatusText {
  if (!rec.hasHistory) {
    return { title: 'Not started yet', sub: 'Your first session sets the baseline.' }
  }
  const load = isLoaded(def) ? formatLoad(def.equipment, rec.weightKg) : ''

  if (def.kind === 'time') {
    const work = `${load ? '' : 'Hold '}${formatSeconds(rec.targetSeconds ?? 0)} on all ${def.sets} sets`
    const goal = rec.atTopRung
      ? `${load} is the heaviest bell. Keep to ${work}.`
      : `${work} for the next step.`
    return {
      title: rec.justLeveledUp ? 'Just moved up' : direction(trend === 'up', trend),
      sub: `${goal} Best last time: ${formatSeconds(lastBest)}.`,
    }
  }
  if (rec.justLeveledUp) {
    const next = rec.atTopRung
      ? ' This is the heaviest step.'
      : status
        ? ` ${status.goalTotal} in total is the next step.`
        : ''
    return { title: `Just moved up to ${load}`, sub: `Expect fewer reps at first.${next}` }
  }
  if (!status) return { title: 'In progress' }

  const reps = `${status.lastTotal} of ${status.goalTotal} reps`
  const advice = rec.stalled || status.state === 'rebuilding' ? status.message : undefined
  // Set to another load since: what's known is about the one trained last.
  if (Math.abs(status.weightKg - rec.weightKg) > 1e-9) {
    return {
      title: status.state === 'rebuilding' ? STATE_TITLE.rebuilding : `Changed to ${load}`,
      sub: `Last time: ${reps} at ${formatLoad(def.equipment, status.weightKg)}.`,
      advice,
    }
  }
  return {
    title: rec.stalled
      ? `Stuck${load ? ` at ${load}` : ''}`
      : status.state === 'moving'
        ? direction(status.progressed, trend)
        : STATE_TITLE[status.state],
    sub:
      status.canClimb && !(status.state === 'rebuilding' && status.lastTotal >= status.goalTotal)
        ? towardStep(status, def)
        : `${reps} last time`,
    advice,
    progress:
      status.canClimb && status.goalTotal > 0
        ? Math.min(1, status.lastTotal / status.goalTotal)
        : undefined,
  }
}
