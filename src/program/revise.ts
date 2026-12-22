// Deleting or editing a finished session, and what that does to the loads —
// pure functions.
//
// A finish leaves two marks: every exercise log keeps the progress row it
// started from (ExerciseLog.before), and the row it leaves names the session
// (ExerciseProgress.setBy). A load set by hand drops that name and a later
// finish puts its own there, so a session can only take back a load it still
// decides. Sessions saved before the marks existed have none: nothing moves.

import { effectiveDef, getExercise } from './exercises'
import { formatLoad, incrementsFor, type StepSettings } from './ladder'
import { applyProgression, type ProgressionResult } from './progression'
import { normalizeLoads } from './sets'
import { formatSeconds } from './analytics'
import type { ExerciseLog, ExerciseProgress, SessionLog } from '../storage/types'

/** Judge one log of a session from the row it starts at, and mark both. */
export function judgeLog(
  log: ExerciseLog,
  before: ExerciseProgress,
  sessionId: string,
  settings: StepSettings,
): { log: ExerciseLog; row: ExerciseProgress; res: ProgressionResult } {
  const { leveledUp: _up, newWeightKg: _kg, newSeconds: _s, ...rest } = log
  // Judged by the scheme of the slot it ran in (Session A's 3 × 8, …).
  const def = effectiveDef(getExercise(log.exerciseId), log.slot)
  const res = applyProgression(def, before, rest, incrementsFor(def, settings))
  const stamps = res.leveledUp
    ? { leveledUp: true, newWeightKg: res.newWeightKg, newSeconds: res.newSeconds }
    : {}
  return {
    log: { ...rest, ...stamps, before },
    row: { ...res.progress, setBy: sessionId },
    res,
  }
}

/** An edited session as it is saved: emptied exercises dropped, loads and notes tidied. */
export function tidySession(session: SessionLog): SessionLog {
  return {
    ...session,
    exercises: session.exercises
      .filter((e) => e.sets.some((s) => s.done))
      .map((e) => {
        const { note, ...rest } = normalizeLoads(e)
        return note?.trim() ? { ...rest, note: note.trim() } : rest
      }),
    notes: session.notes?.trim() || undefined,
  }
}

const sameLoad = (a: ExerciseProgress, b: ExerciseProgress) =>
  Math.abs(a.currentWeightKg - b.currentWeightKg) < 1e-9 && a.targetSeconds === b.targetSeconds

const higher = (a: ExerciseProgress, b: ExerciseProgress) =>
  a.currentWeightKg > b.currentWeightKg + 1e-9 || (a.targetSeconds ?? 0) > (b.targetSeconds ?? 0)

const patchLogs = (s: SessionLog, fn: (e: ExerciseLog) => ExerciseLog): SessionLog => ({
  ...s,
  exercises: s.exercises.map(fn),
})

export interface Revision {
  /** The whole log after the change; sessions it doesn't touch are the same objects. */
  sessions: SessionLog[]
  /** The progress rows to replace. */
  rows: ExerciseProgress[]
}

/**
 * Delete (`edited` = null) or replace a finished session. Where it was the last
 * word on a lift, the lift is judged again from where that session started: a
 * level-up it no longer earns is taken back, one it now earns is given. Where
 * it was only finished last, and a later-dated session of the lift exists, that
 * one decides: the lift goes back to how it left it.
 */
export function reviseSession(
  id: string,
  edited: SessionLog | null,
  sessions: SessionLog[],
  progress: Record<string, ExerciseProgress>,
  settings: StepSettings,
): Revision {
  const old = sessions.find((s) => s.id === id)
  if (!old) return { sessions, rows: [] }
  let next = edited
    ? sessions.map((s) => (s === old ? edited : s))
    : sessions.filter((s) => s !== old)
  const rows: ExerciseProgress[] = []

  for (const exerciseId of new Set(old.exercises.map((e) => e.exerciseId))) {
    const start = old.exercises.find((e) => e.exerciseId === exerciseId)!.before
    if (!start) continue
    const judge = (session: SessionLog | null) => {
      let row = start
      const logs = (session?.exercises ?? [])
        .filter((e) => e.exerciseId === exerciseId)
        .map((e) => {
          const judged = judgeLog(e, row, id, settings)
          row = judged.row
          return judged.log
        })
      return { logs, row }
    }
    const was = judge(old)
    const now = judge(edited)
    const cur = progress[exerciseId]
    const at = (edited ?? old).completedAt ?? ''
    const later = next.some(
      (s) =>
        s.id !== id &&
        (s.completedAt ?? '') > at &&
        s.exercises.some((e) => e.exerciseId === exerciseId && e.sets.some((x) => x.done)),
    )
    // Dated back by mistake it was overruled; with the date put right it isn't.
    // The name on the row rules out a load set by hand since.
    const regained =
      !!edited &&
      edited.completedAt !== old.completedAt &&
      !later &&
      !!start.setBy &&
      cur?.setBy === start.setBy &&
      sameLoad(cur, start)
    const last = cur?.setBy === id || regained
    const overruled = last && later
    // An edit that doesn't change the verdict (a note, a rep more) moves nothing.
    if (
      !overruled &&
      !regained &&
      sameLoad(was.row, now.row) &&
      was.logs.length === now.logs.length &&
      was.logs.every((l, i) => l.leveledUp === now.logs[i].leveledUp)
    ) {
      continue
    }

    if (last) {
      rows.push(overruled ? start : now.row)
    } else {
      // Something newer decides the load. A session that started from this
      // one's row now starts from the corrected one, so deleting it too brings
      // back what this one earned as it now stands.
      const follows = (e: ExerciseLog) => e.exerciseId === exerciseId && e.before?.setBy === id
      const heir = next.find((s) => s.id !== id && s.exercises.some(follows))
      if (!heir) continue
      next = next.map((s) =>
        s === heir ? patchLogs(s, (e) => (follows(e) ? { ...e, before: now.row } : e)) : s,
      )
    }
    next = next.map((s) =>
      s.id === id
        ? patchLogs(s, (e) => (e.exerciseId === exerciseId ? now.logs.shift()! : e))
        : s,
    )
  }
  return { sessions: next, rows }
}

/**
 * The loads that move, in words: "Lat Pulldown goes back to 45 kg." Empty when
 * none does. Only an edit can earn a load, so only an edit says "up".
 */
export function loadChanges(
  rows: ExerciseProgress[],
  progress: Record<string, ExerciseProgress>,
  editing: boolean,
): string {
  return rows
    .filter((row) => !sameLoad(row, progress[row.exerciseId]))
    .map((row) => {
      const def = getExercise(row.exerciseId)
      const cur = progress[row.exerciseId]
      const load =
        row.targetSeconds !== cur.targetSeconds
          ? formatSeconds(row.targetSeconds ?? def.startSeconds ?? 0)
          : formatLoad(def.equipment, row.currentWeightKg).replace('Bodyweight', 'bodyweight')
      return `${def.name} goes ${editing && higher(row, cur) ? 'up' : 'back'} to ${load}.`
    })
    .join(' ')
}
