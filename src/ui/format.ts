// How the analytics screens write numbers, so a total, a load and an estimate
// each read the same way everywhere: decimals with a comma (as on the plates),
// thousands with a space — never a comma that means both.

import { formatSeconds } from '../program/analytics'
import { getExercise, type ExerciseDef } from '../program/exercises'
import { formatKg, formatLoad, isRelativeLoad } from '../program/ladder'
import { isHighRep } from '../program/metrics'
import { collectBests } from '../program/records'
import type { PRRecord, SessionLog } from '../storage/types'

const GAP = '\u00a0' // a space that never breaks the number over two lines

/** "1 284" — a plain count or total, whole numbers. */
export function formatCount(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, GAP)
}

/** One decimal at most, comma: "7,5", "12". */
export function formatDecimal(n: number): string {
  return String(Math.round(n * 10) / 10).replace('.', ',')
}

/** A big weight total: "9 223", "67,2k", "1,2M" (add the unit yourself). */
export function formatTotal(kg: number): string {
  if (kg >= 999_950) return `${formatDecimal(kg / 1_000_000)}M`
  if (kg >= 10_000) return `${formatDecimal(kg / 1000)}k`
  return formatCount(kg)
}

/** An estimate, in whole kg — more digits would claim a precision it lacks. */
export function formatEstimate(kg: number): string {
  return `${Math.round(kg)} kg`
}

/**
 * Lifts whose estimate says how much they moved, but not a 1RM in kg: leg
 * presses (it runs about 15 % high and the sled is unknown) and lifts done for
 * more reps than an estimate holds for.
 */
export function trendOnly(def: ExerciseDef): boolean {
  return def.id.includes('leg-press') || isHighRep(def)
}

/** "14 → 4 kg assist", "4 kg assist → +5 kg", "52 → 59 kg". */
export function formatLoadChange(def: ExerciseDef, from: number, to: number): string {
  const short = (kg: number) => formatKg(Math.abs(kg)).replace(' kg', '')
  if (isRelativeLoad(def.equipment)) {
    if (from < 0 && to < 0) return `${short(from)} → ${short(to)} kg assist`
    if (from > 0 && to > 0) return `+${short(from)} → +${short(to)} kg`
    return `${formatLoad(def.equipment, from)} → ${formatLoad(def.equipment, to)}`
  }
  return `${short(from)} → ${formatKg(to)}`
}

/** Effort in words, from the reps left in the tank: "to failure", "2 left". */
export function effortLabel(rir: number | undefined): string | null {
  if (rir == null) return null
  if (rir <= 0) return 'to failure'
  return rir >= 4 ? '4+ left' : `${rir} left`
}

/** A short date: "16 Dec", with the year once it isn't this one. */
export function shortDate(t: number | string): string {
  const d = new Date(t)
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  })
}

const KIND_ORDER: PRRecord['kind'][] = ['onerm', 'hold', 'reps']

/** The one record worth telling per lift: strength first, else the most reps. */
export function topRecords(prs: PRRecord[]): PRRecord[] {
  const best = new Map<string, PRRecord>()
  for (const pr of prs) {
    const cur = best.get(pr.exerciseId)
    const better =
      !cur ||
      KIND_ORDER.indexOf(pr.kind) < KIND_ORDER.indexOf(cur.kind) ||
      (pr.kind === cur.kind && (pr.weightKg ?? 0) > (cur.weightKg ?? 0))
    if (better) best.set(pr.exerciseId, pr)
  }
  return [...best.values()]
}

/** A record in words. `prior` is the log before the session that set it. */
export function recordLabel(pr: PRRecord, prior: SessionLog[]): string {
  if (pr.kind === 'hold') return `${formatSeconds(pr.value)} — longest set yet`
  const def = getExercise(pr.exerciseId)
  const kg = pr.weightKg ?? 0
  if (pr.kind === 'reps') {
    const set = `${pr.value} reps at ${formatLoad(def.equipment, kg)}`
    // Less help, or more on the belt, than ever is stored as reps at that load:
    // the load is the news, not the reps.
    const before = collectBests(def.id, prior).topSet
    if (isRelativeLoad(def.equipment) && before && kg > before.weightKg + 1e-9) {
      if (kg < 0) return `${set} — your least assistance yet`
      return kg > 0 ? `${set} — the most weight you have added` : `${set} — your first without assistance`
    }
    return `${set} — most ever at this load`
  }
  const set = `${pr.reps ?? ''} × ${formatKg(kg)}`
  return trendOnly(def)
    ? `${set} — your best set yet`
    : `${set} — best estimated max yet (${formatEstimate(pr.value)})`
}
