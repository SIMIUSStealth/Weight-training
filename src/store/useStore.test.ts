import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrateSettings, useStore } from './useStore'
import { overview, startOfWeek } from '../program/analytics'
import { consistency } from '../program/metrics'
import { ROUTINE, defaultWeeklyPlan } from '../program/plan'
import { commit, loadAll } from '../storage/db'
import type { BackupFile, DayPlan, ExerciseLog, Settings } from '../storage/types'

async function flush() {
  // let fire-and-forget IndexedDB writes settle
  await new Promise((r) => setTimeout(r, 60))
}

function logSet(exerciseId: string, i: number, value: number, time = false) {
  useStore
    .getState()
    .updateSet(exerciseId, i, time ? { seconds: value, done: true } : { reps: value, done: true })
}

function logAll(exerciseId: string, ...values: number[]) {
  values.forEach((v, i) => logSet(exerciseId, i, v))
}

/**
 * The pairs routine on Monday and Wednesday (the default before the A/B
 * program took those days) — what most of these tests train.
 */
function pairsWeek(): DayPlan[] {
  const plan = defaultWeeklyPlan()
  plan[0] = { blocks: [...ROUTINE] }
  plan[2] = { blocks: [...ROUTINE, 'leg-day'] }
  return plan
}

async function resetToPairsWeek() {
  await useStore.getState().resetEverything()
  useStore.getState().updateSettings({ weeklyPlan: pairsWeek() })
}

// Monday on the pairs week: the full routine (Pairs 1–3 + core triplet), 10 exercises.
const MONDAY = [
  'pull-up',
  'back-squat',
  'bench-press',
  'bench-dip',
  'deadlift',
  'cable-row',
  'machine-chest-press',
  'ab-wheel-rollout',
  'pallof-press',
  'back-extension',
]

describe('store: editing the weekly plan', () => {
  it('keeps the goal past weeks had, so the streak survives', async () => {
    await resetToPairsWeek()
    const st = useStore.getState
    const plan = pairsWeek().map((_, i): DayPlan => (i < 2 ? { blocks: ['pair-1'] } : { blocks: [] }))
    st().updateSettings({ weeklyPlan: plan }) // two days: goal 2
    const monday = startOfWeek(new Date())
    const sessions = Array.from({ length: 10 }, (_, w) =>
      [0, 2].map((d) => {
        const iso = new Date(
          monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (w + 1) + d, 18,
        ).toISOString()
        return { id: `${w}-${d}`, startedAt: iso, completedAt: iso, exercises: [] }
      }),
    ).flat()
    expect(consistency({ ...st().settings, weeklyGoals: undefined }, sessions).streak).toBe(10)
    st().updateSettings({ weeklyPlan: plan.map((d, i) => (i < 5 ? { blocks: ['pair-1'] } : d)) })
    expect(consistency(st().settings, sessions)).toMatchObject({ goal: 5, streak: 10 })
    await flush() // stored together with the plan
    expect((await loadAll()).settings).toMatchObject({
      weeklyPlan: st().settings.weeklyPlan,
      weeklyGoals: st().settings.weeklyGoals,
    })
    // Other settings leave the goals alone.
    const goals = st().settings.weeklyGoals
    st().updateSettings({ restSeconds: 60 })
    expect(st().settings.weeklyGoals).toBe(goals)
  })
})

describe('store: full workout → progression → persistence', () => {
  beforeEach(resetToPairsWeek)

  it('starts the routine in order', () => {
    useStore.getState().startDay(0)
    const ids = useStore.getState().activeSession!.exercises.map((e) => e.exerciseId)
    expect(ids).toEqual(MONDAY)
  })

  it('levels up the right exercises, records nudges, and persists state', async () => {
    useStore.getState().startDay(0)

    // Bench: 3×8 at the starting 30 kg → next plate, 32,5 kg.
    logAll('bench-press', 8, 8, 8)
    // Machine chest press: 3×11 at 30 kg → level up AND flagged "too light".
    logAll('machine-chest-press', 11, 11, 11)
    // Pull-up: 3×8 at 14 kg assist → 2 kg less help.
    logAll('pull-up', 8, 8, 8)
    // Ab wheel: 3×12 — unloaded, so nothing to climb.
    logAll('ab-wheel-rollout', 12, 12, 12)

    const summary = useStore.getState().finishSession()
    expect(summary).not.toBeNull()

    const prog = useStore.getState().progress
    expect(prog['bench-press'].currentWeightKg).toBe(32.5)
    expect(prog['machine-chest-press'].currentWeightKg).toBe(35)
    expect(prog['pull-up'].currentWeightKg).toBe(-12)
    expect(prog['ab-wheel-rollout'].currentWeightKg).toBe(0)

    const ids = summary!.levelUps.map((l) => l.exerciseId)
    expect(ids).toEqual(['pull-up', 'bench-press', 'machine-chest-press'])
    expect(summary!.levelUps[0]).toMatchObject({ from: '14 kg assist', to: '12 kg assist' })
    expect(summary!.startNudges).toContainEqual({
      exerciseId: 'machine-chest-press',
      kind: 'too_light',
    })
    expect(summary!.setsLogged).toBe(12)

    expect(useStore.getState().sessions).toHaveLength(1)
    expect(useStore.getState().activeSession).toBeNull()

    // persistence: re-hydrate from IndexedDB and confirm the climb stuck
    await flush()
    await useStore.getState().init()
    expect(useStore.getState().progress['bench-press'].currentWeightKg).toBe(32.5)
    expect(useStore.getState().sessions).toHaveLength(1)
  })

  it('does not level up when sets fall short of the top', () => {
    useStore.getState().startDay(0)
    logAll('back-squat', 8, 7, 6)
    useStore.getState().finishSession()
    expect(useStore.getState().progress['back-squat'].currentWeightKg).toBe(40) // unchanged
  })

  it('climbs by the gym’s configured step', () => {
    useStore.getState().updateSettings({ increments: { barbell: 5 } })
    useStore.getState().startDay(0)
    logAll('bench-press', 8, 8, 8)
    useStore.getState().finishSession()
    expect(useStore.getState().progress['bench-press'].currentWeightKg).toBe(35)
  })

  it('climbs a machine by its own step, and only that machine', () => {
    useStore.getState().updateSettings({
      increments: { machine: 2.5 },
      loadSteps: { 'cable-row': { kg: 5, from: 7 } }, // 7, 12 … 37
    })
    useStore.getState().startDay(0)
    // The 35 kg it was on isn't on that stack: trained as it is, then snapped.
    expect(
      useStore.getState().activeSession!.exercises.find((e) => e.exerciseId === 'cable-row')!.weightKg,
    ).toBe(35)
    logAll('cable-row', 8, 8, 8)
    logAll('machine-chest-press', 8, 8, 8)
    const summary = useStore.getState().finishSession()
    expect(useStore.getState().progress['cable-row'].currentWeightKg).toBe(37)
    expect(useStore.getState().progress['machine-chest-press'].currentWeightKg).toBe(32.5)
    expect(summary!.levelUps.find((l) => l.exerciseId === 'cable-row')).toMatchObject({
      from: '35 kg',
      to: '37 kg',
    })
  })

  it('climbs by a machine’s own step when the workout is split', () => {
    useStore.getState().updateSettings({ loadSteps: { 'cable-row': { kg: 7 } } })
    useStore.getState().startDay(0)
    logAll('cable-row', 8, 8, 8)
    useStore.getState().splitSession()
    expect(useStore.getState().progress['cable-row'].currentWeightKg).toBe(42)
  })

  it('runs the kettlebell circuit: next bell for full rounds, plank adds time', () => {
    const s = useStore.getState()
    s.toggleDayBlock(0, 'kb-core')
    s.startDay(0)
    logSet('kb-swing', 0, 30, true)
    logSet('kb-swing', 1, 30, true)
    logSet('kb-swing', 2, 30, true)
    logSet('plank', 0, 30, true)
    logSet('plank', 1, 32, true)
    logSet('plank', 2, 30, true)
    const summary = useStore.getState().finishSession()
    const prog = useStore.getState().progress
    expect(prog['kb-swing'].currentWeightKg).toBe(18)
    expect(prog['plank'].targetSeconds).toBe(40)
    expect(summary!.levelUps.find((l) => l.exerciseId === 'kb-swing')).toMatchObject({
      from: '16 kg',
      to: '18 kg',
    })
  })
})

describe('store: backup', () => {
  beforeEach(resetToPairsWeek)

  it('builds a backup from current state and stamps the time', () => {
    const s = useStore.getState()
    s.startDay(0)
    logSet('bench-press', 0, 6)
    s.finishSession()

    const backup = useStore.getState().getBackup()
    expect(backup.app).toBe('iron-ladder')
    expect(backup.sessions).toHaveLength(1)
    expect(backup.progress.length).toBeGreaterThan(0)
    expect(typeof backup.exportedAt).toBe('string')

    expect(useStore.getState().settings.lastBackupAt).toBeUndefined()
    useStore.getState().recordBackup()
    expect(useStore.getState().settings.lastBackupAt).toBeTruthy()
  })

  it('carries a machine’s own step through export and import', async () => {
    const loadSteps = { 'cable-row': { kg: 5, from: 7 }, 'leg-press': { kg: 10 } }
    useStore.getState().updateSettings({ loadSteps })
    const file = JSON.stringify(useStore.getState().getBackup())
    await useStore.getState().resetEverything()
    expect(useStore.getState().settings.loadSteps).toBeUndefined()

    await useStore.getState().importData(JSON.parse(file) as BackupFile)
    expect(useStore.getState().settings.loadSteps).toEqual(loadSteps)
    await flush()
    await useStore.getState().init() // and it is on the device, not just in memory
    expect(useStore.getState().settings.loadSteps).toEqual(loadSteps)
  })

  it('loads a backup from before own steps, and one with a broken step', async () => {
    const backup = useStore.getState().getBackup()
    expect(backup.settings).not.toHaveProperty('loadSteps')
    await useStore.getState().importData(backup)
    expect(useStore.getState().settings.loadSteps).toBeUndefined()

    const loadSteps = { 'cable-row': { kg: 'lots' } } as never
    await useStore
      .getState()
      .importData({ ...backup, settings: { ...backup.settings, loadSteps } })
    useStore.getState().startDay(0)
    logAll('cable-row', 8, 8, 8)
    useStore.getState().finishSession()
    expect(useStore.getState().progress['cable-row'].currentWeightKg).toBe(40) // the gym's 5 kg
  })

  it('rejects a malformed backup without destroying existing data', async () => {
    const s = useStore.getState()
    s.startDay(0)
    logSet('bench-press', 0, 6)
    s.finishSession()
    await flush()

    // app tag right, but sessions array missing → must throw BEFORE clearing
    const bad = { app: 'iron-ladder', version: 1 } as never
    await expect(useStore.getState().importData(bad)).rejects.toThrow()

    await useStore.getState().init()
    expect(useStore.getState().sessions).toHaveLength(1) // history intact
  })
})

describe('store: moving from the home program to the gym', () => {
  beforeEach(async () => {
    await useStore.getState().resetEverything()
  })

  it('migrates v1 settings: gym week replaces the muscle-group plan, the rest is kept', () => {
    const v1 = {
      restSeconds: 75,
      restAlert: false,
      version: 1,
      weeklyPlan: Array.from({ length: 7 }, () => ({ muscles: ['Chest'] })),
      program: { 'arm-biceps': 'hammer-curl', bench: 'db-bench-press' },
    } as unknown as Settings
    const next = migrateSettings(v1)
    expect(next.weeklyPlan).toEqual(defaultWeeklyPlan())
    expect(next.program).toEqual({ bench: 'db-bench-press' }) // home slots dropped
    expect(next.version).toBe(3)
    expect(next.restSeconds).toBe(75)
    expect(next.restAlert).toBe(false)
    // already current → untouched (same object, no needless write)
    expect(migrateSettings(next)).toBe(next)
  })

  it('fills in the rest time a backup came without', () => {
    expect(migrateSettings({} as Settings).restSeconds).toBe(90)
  })

  it('restores a home-era backup: history kept, gym week installed, training goes on', async () => {
    const homeSession = {
      id: 'home-1',
      startedAt: '2026-06-01T10:00:00Z',
      completedAt: '2026-06-01T10:40:00Z',
      exercises: [
        { exerciseId: 'floor-press', weightKg: 13.5, sets: [{ reps: 10, done: true }] },
        { exerciseId: 'biceps-curl', weightKg: 11.5, sets: [{ reps: 9, done: true }] },
      ],
    }
    const backup: BackupFile = {
      app: 'iron-ladder',
      version: 1,
      exportedAt: '2026-06-02T10:00:00Z',
      sessions: [homeSession],
      progress: [
        { exerciseId: 'floor-press', currentWeightKg: 13.5 },
        { exerciseId: 'biceps-curl', currentWeightKg: 11.5 },
      ],
      bodyStats: [],
      settings: {
        restSeconds: 75,
        restAlert: true,
        version: 1,
        weeklyPlan: Array.from({ length: 7 }, () => ({ muscles: ['Chest'] })),
      } as unknown as Settings,
    }
    await useStore.getState().importData(backup)

    const st = useStore.getState()
    expect(st.sessions).toHaveLength(1)
    expect(st.settings.weeklyPlan).toEqual(defaultWeeklyPlan())
    // Biceps curl carried over into the gym catalog with its weight.
    expect(st.progress['biceps-curl'].currentWeightKg).toBe(11.5)
    // The gym routine is seeded and trainable.
    expect(st.progress['bench-press'].currentWeightKg).toBe(30)
    st.startDay(0) // Session A
    logSet('db-bench-press', 0, 7)
    expect(useStore.getState().finishSession()).not.toBeNull()
    expect(useStore.getState().sessions).toHaveLength(2)
  })
})

describe('store: swapping exercises', () => {
  beforeEach(resetToPairsWeek)

  it('swaps a slot, seeds progress, and builds the next session with the new exercise', () => {
    useStore.getState().swapExercise('bench', 'db-bench-press')
    expect(useStore.getState().settings.program?.bench).toBe('db-bench-press')
    expect(useStore.getState().progress['db-bench-press']?.currentWeightKg).toBe(18)

    useStore.getState().startDay(0)
    const ids = useStore.getState().activeSession!.exercises.map((e) => e.exerciseId)
    expect(ids).toHaveLength(MONDAY.length) // structure preserved
    expect(ids).toContain('db-bench-press')
    expect(ids).not.toContain('bench-press')
    expect(ids[0]).toBe('pull-up') // other slots untouched
  })

  it('rejects a swap to another slot’s exercise or a retired one', () => {
    useStore.getState().swapExercise('bench', 'plank') // plank is the KB circuit's
    useStore.getState().swapExercise('biceps', 'hammer-curl') // home-program only
    expect(useStore.getState().settings.program?.bench).toBeUndefined()
    expect(useStore.getState().settings.program?.biceps).toBeUndefined()
  })

  it('keeps each variation’s own progress when swapping back and forth', () => {
    const s = useStore.getState()
    s.swapExercise('bench', 'db-bench-press')
    s.setExerciseWeight('db-bench-press', 16)
    s.swapExercise('bench', 'bench-press') // back to base
    expect(useStore.getState().settings.program?.bench).toBe('bench-press')
    expect(useStore.getState().progress['db-bench-press'].currentWeightKg).toBe(16)
    expect(useStore.getState().progress['bench-press'].currentWeightKg).toBe(30)
  })
})

describe('store: personal records', () => {
  beforeEach(resetToPairsWeek)

  it('first session sets the baseline; beating it earns a PR that is stamped and summarized', () => {
    const s = useStore.getState()
    s.startDay(0)
    logSet('bench-press', 0, 6)
    const first = useStore.getState().finishSession()
    expect(first!.prs).toEqual([]) // baseline, no trophies on day one

    useStore.getState().startDay(2)
    logSet('bench-press', 0, 7)
    const second = useStore.getState().finishSession()
    // One record for the one better set: the estimate, from its 7 reps.
    expect(second!.prs).toMatchObject([{ exerciseId: 'bench-press', kind: 'onerm', reps: 7 }])

    const stored = useStore.getState().sessions.find((x) => x.id === second!.sessionId)
    expect(stored?.prs?.length).toBe(second!.prs.length) // persisted on the session
  })
})

describe('store: weekly plan', () => {
  beforeEach(resetToPairsWeek)

  it('startDay builds a session for that day’s blocks and tags the weekday', () => {
    const s = useStore.getState()
    // Default Monday is the full routine — pare it to Pair 1.
    s.toggleDayBlock(0, 'pair-2')
    s.toggleDayBlock(0, 'pair-3')
    s.toggleDayBlock(0, 'core')
    useStore.getState().startDay(0)
    const active = useStore.getState().activeSession!
    expect(active.weekday).toBe(0)
    expect(active.exercises.map((e) => e.exerciseId)).toEqual([
      'pull-up',
      'back-squat',
      'bench-press',
    ])
  })

  it('does not start a different day while one is in progress', () => {
    const s = useStore.getState()
    s.startDay(0)
    const firstId = useStore.getState().activeSession!.id
    s.startDay(2) // Wednesday — ignored: one workout at a time
    expect(useStore.getState().activeSession!.id).toBe(firstId)
    expect(useStore.getState().activeSession!.weekday).toBe(0)
  })

  it('adds and removes exercises within a day', () => {
    const s = useStore.getState()
    s.addExerciseToDay(0, 'incline-db-press')
    expect(useStore.getState().settings.weeklyPlan![0].add).toContain('incline-db-press')

    // An extra from a block that's off doesn't switch the whole block on.
    s.addExerciseToDay(0, 'hamstring-curl')
    const mon = useStore.getState().settings.weeklyPlan![0]
    expect(mon.add).toContain('hamstring-curl')
    expect(mon.blocks).not.toContain('leg-day')

    s.removeExerciseFromDay(0, 'bench-dip')
    expect(useStore.getState().settings.weeklyPlan![0].omit).toContain('dip')

    // Emptying the optional pair switches it off and clears its omits.
    s.removeExerciseFromDay(0, 'deadlift')
    const after = useStore.getState().settings.weeklyPlan![0]
    expect(after.blocks).not.toContain('pair-2')
    expect(after.omit ?? []).not.toContain('dip')

    // Re-adding a removed default un-omits it rather than duplicating it.
    s.removeExerciseFromDay(0, 'cable-row')
    s.addExerciseToDay(0, 'cable-row')
    const again = useStore.getState().settings.weeklyPlan![0]
    expect(again.omit ?? []).not.toContain('row')
    expect(again.add ?? []).not.toContain('cable-row')
  })

  it('add-ons come and go cleanly: removing then re-adding a crunch brings it back', () => {
    const s = useStore.getState()
    s.addExerciseToDay(0, 'machine-ab-crunch')
    s.removeExerciseFromDay(0, 'machine-ab-crunch')
    let mon = useStore.getState().settings.weeklyPlan![0]
    expect(mon.add ?? []).not.toContain('machine-ab-crunch')
    expect(mon.omit ?? []).not.toContain('flexion')
    s.addExerciseToDay(0, 'machine-ab-crunch')
    s.startDay(0)
    const ids = useStore.getState().activeSession!.exercises.map((e) => e.exerciseId)
    expect(ids).toContain('machine-ab-crunch')
    expect(ids).not.toContain('machine-ab-crunch-feet-anchored')
  })

  it('turning a block off drops its omits and extras', () => {
    const s = useStore.getState()
    s.addExerciseToDay(0, 'goblet-squat')
    s.removeExerciseFromDay(0, 'pull-up')
    s.toggleDayBlock(0, 'pair-1')
    const mon = useStore.getState().settings.weeklyPlan![0]
    expect(mon.blocks).not.toContain('pair-1')
    expect(mon.add ?? []).not.toContain('goblet-squat')
    expect(mon.omit ?? []).not.toContain('pull')
  })
})

describe('store: splitting a workout into parts', () => {
  beforeEach(resetToPairsWeek)

  it('commits performed exercises and queues the rest as Part 2', () => {
    const s = useStore.getState()
    s.startDay(0)

    // Do only the first two exercises, then split.
    logAll('pull-up', 6, 6, 5)
    logAll('back-squat', 8, 8, 7)

    const summary = useStore.getState().splitSession()
    expect(summary?.split).toEqual({ remaining: MONDAY.length - 2, part: 2 })

    // Part A is recorded with only the two performed exercises.
    const sessions = useStore.getState().sessions
    expect(sessions).toHaveLength(1)
    expect(sessions[0].exercises.map((e) => e.exerciseId)).toEqual(['pull-up', 'back-squat'])

    // Part B is the active session: the remaining exercises, part 2, same group.
    const partB = useStore.getState().activeSession!
    expect(partB.part).toBe(2)
    expect(partB.exercises).toHaveLength(MONDAY.length - 2)
    expect(partB.groupId).toBe(sessions[0].groupId)
    expect(partB.exercises.every((e) => e.sets.every((x) => !x.done))).toBe(true)

    // Finish Part B → two sessions, but one logical workout for the week.
    logSet('bench-press', 0, 7)
    useStore.getState().finishSession()
    const all = useStore.getState().sessions
    expect(all).toHaveLength(2)
    expect(overview(all).thisWeek).toBe(1)
    expect(overview(all).totalWorkouts).toBe(1)
  })
})

describe('store: editing a workout in progress', () => {
  beforeEach(resetToPairsWeek)

  const ids = () => useStore.getState().activeSession!.exercises.map((e) => e.exerciseId)

  it('swaps an exercise for this workout only, at its own load', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.swapInSession('bench-press', 'incline-db-press')
    expect(ids()[2]).toBe('incline-db-press')
    const log = useStore.getState().activeSession!.exercises[2]
    expect(log.weightKg).toBe(10)
    expect(useStore.getState().settings.program?.bench).toBeUndefined() // plan untouched
  })

  it('swapping after a logged set keeps it and moves only the sets left', () => {
    const s = useStore.getState()
    s.startDay(0)
    logSet('bench-press', 0, 6)
    s.swapInSession('bench-press', 'db-bench-press')
    const [bench, db] = useStore.getState().activeSession!.exercises.slice(2)
    expect(bench).toMatchObject({ exerciseId: 'bench-press', sets: [{ reps: 6, done: true }] })
    expect(db.exerciseId).toBe('db-bench-press')
    expect(db.slot).toBe(bench.slot)
    expect(db.sets).toEqual([{ done: false }, { done: false }])
    expect(useStore.getState().place!.exerciseId).toBe('db-bench-press')
    // both are saved, and one set is no level-up
    logAll('db-bench-press', 8, 8)
    s.finishSession()
    expect(useStore.getState().sessions[0].exercises.map((e) => e.exerciseId)).toEqual([
      'bench-press',
      'db-bench-press',
    ])
    expect(useStore.getState().progress['bench-press'].currentWeightKg).toBe(30)
  })

  it('never swaps a finished exercise, or into a duplicate', () => {
    const s = useStore.getState()
    s.startDay(0)
    logAll('bench-press', 6, 6, 6)
    s.swapInSession('bench-press', 'db-bench-press')
    expect(ids()).not.toContain('db-bench-press')
    s.swapInSession('back-squat', 'bench-press') // already in the workout
    expect(ids()).toContain('back-squat')
  })

  it('adds an exercise in routine order and removes one', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.addToSession('lat-pulldown') // isolation → after Pair 3, before core
    const after = ids()
    expect(after.indexOf('lat-pulldown')).toBe(after.indexOf('machine-chest-press') + 1)
    expect(useStore.getState().progress['lat-pulldown'].currentWeightKg).toBe(40)
    s.addToSession('lat-pulldown') // no duplicates
    expect(ids().filter((id) => id === 'lat-pulldown')).toHaveLength(1)
    s.removeFromSession('deadlift')
    expect(ids()).not.toContain('deadlift')
    expect(useStore.getState().settings.weeklyPlan![0].omit ?? []).toEqual([]) // plan untouched
  })

  it('adds and removes sets without ever dropping a logged one', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.addSetToSession('bench-press')
    const sets = () => useStore.getState().activeSession!.exercises[2].sets
    expect(sets()).toHaveLength(4)
    logSet('bench-press', 0, 6)
    s.removeSetFromSession('bench-press')
    s.removeSetFromSession('bench-press')
    s.removeSetFromSession('bench-press')
    expect(sets()).toHaveLength(1)
    expect(sets()[0].done).toBe(true)
  })

  it('an extra, lighter set does not block a level-up', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.addSetToSession('bench-press')
    logAll('bench-press', 8, 8, 8, 5)
    useStore.getState().finishSession()
    expect(useStore.getState().progress['bench-press'].currentWeightKg).toBe(32.5)
  })
})

describe('store: the A/B program', () => {
  beforeEach(async () => {
    await useStore.getState().resetEverything()
  })

  const active = () => useStore.getState().activeSession!
  const log = (id: string) => active().exercises.find((e) => e.exerciseId === id)!

  it('Monday runs Session A as written, at the stated loads', () => {
    useStore.getState().startDay(0)
    expect(active().exercises.map((e) => `${e.exerciseId}@${e.slot} ${e.weightKg} ×${e.sets.length}`)).toEqual([
      'single-leg-leg-press@a-legs 50 ×3',
      'pull-up@a-pull -14 ×3',
      'db-bench-press@a-press 18 ×3',
      'db-rdl@a-hinge 16 ×3',
      'cable-row@a-row 35 ×3',
      'machine-ab-crunch@a-abs 50 ×3',
      'biceps-curl@a-biceps 8 ×2', // optional finisher, 2 sets
      'cable-pushdown@a-triceps 15 ×2',
    ])
  })

  it('levels up by the session’s scheme: top of the range on every set → next step', () => {
    useStore.getState().startDay(0)
    logAll('db-bench-press', 8, 8, 8) // 3 × 8 → +2 kg per dumbbell
    logAll('pull-up', 8, 8, 8) // 3 × 6–8 → 2 kg less assist
    logAll('cable-row', 10, 10, 9) // 3 × 10 not there yet
    logAll('biceps-curl', 12, 12) // the finisher's 2 sets at the top
    useStore.getState().finishSession()
    const prog = useStore.getState().progress
    expect(prog['db-bench-press'].currentWeightKg).toBe(20)
    expect(prog['pull-up'].currentWeightKg).toBe(-12)
    expect(prog['cable-row'].currentWeightKg).toBe(35)
    expect(prog['biceps-curl'].currentWeightKg).toBe(10)

    useStore.getState().startDay(2) // Session B
    logAll('lat-pulldown', 10, 10, 10) // 3 × 8–10 → next plate
    logAll('shoulder-press', 8, 8, 8) // 3 × 8
    useStore.getState().finishSession()
    expect(useStore.getState().progress['lat-pulldown'].currentWeightKg).toBe(45)
    expect(useStore.getState().progress['shoulder-press'].currentWeightKg).toBe(30)
  })

  it('a set added to the finisher is there again next time, with its number to beat', () => {
    useStore.getState().startDay(0)
    logAll('pull-up', 6, 6, 6)
    useStore.getState().addSetToSession('biceps-curl') // "I always do three"
    logAll('biceps-curl', 8, 6, 5)
    logAll('cable-pushdown', 10, 9) // the program's two
    useStore.getState().finishSession()
    const saved = useStore.getState().sessions[0]
    expect(saved.exercises.find((e) => e.exerciseId === 'biceps-curl')!.sets.map((x) => x.reps)).toEqual([8, 6, 5])

    useStore.getState().startDay(0)
    expect(log('biceps-curl').sets).toHaveLength(3)
    expect(log('cable-pushdown').sets).toHaveLength(2)
    expect(log('pull-up').sets).toHaveLength(3)
    // Session B's finisher is its own slot: still the program's two.
    useStore.getState().cancelSession()
    useStore.getState().startDay(2)
    expect(log('biceps-curl').sets).toHaveLength(2)
  })

  it('a load changed mid-workout is the load the next workout opens at', () => {
    useStore.getState().startDay(0)
    expect(log('cable-row').weightKg).toBe(35)
    useStore.getState().setWorkingWeight('cable-row', 45) // 35 was too light
    logAll('cable-row', 8, 7, 6)
    useStore.getState().setWorkingWeight('db-bench-press', 30) // changed, never trained
    useStore.getState().finishSession()
    expect(useStore.getState().progress['cable-row'].currentWeightKg).toBe(45)
    expect(useStore.getState().progress['db-bench-press'].currentWeightKg).toBe(18)
    useStore.getState().startDay(0)
    expect(log('cable-row').weightKg).toBe(45)
  })

  it('a swap keeps the session’s slot, scheme and straight sets', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.swapInSession('cable-row', 'machine-row') // the cable is taken
    expect(log('machine-row').slot).toBe('a-row')
    // Machine row is 3 × 5–8 elsewhere; here it's Session A's 3 × 10.
    logAll('machine-row', 8, 8, 8)
    useStore.getState().finishSession()
    expect(useStore.getState().progress['machine-row'].currentWeightKg).toBe(35) // no jump at 8
    expect(useStore.getState().settings.program?.['a-row']).toBeUndefined() // plan untouched
  })

  it('swapping in the plan changes one session, not the other', () => {
    const s = useStore.getState()
    s.swapExercise('a-pull', 'lat-pulldown')
    s.startDay(0)
    expect(active().exercises.map((e) => e.exerciseId)).toContain('lat-pulldown')
    s.cancelSession()
    s.startDay(2)
    expect(active().exercises[1]).toMatchObject({ exerciseId: 'lat-pulldown', slot: 'b-pull' })
    // Session B's dip slot can't take a pull.
    s.swapExercise('b-dip', 'pull-up')
    expect(useStore.getState().settings.program?.['b-dip']).toBeUndefined()
  })

  it('adds into a session’s slot and splits keep each slot', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.addToSession('zottman-curl', 'a-biceps')
    expect(log('zottman-curl')).toMatchObject({ slot: 'a-biceps' })
    expect(log('zottman-curl').sets).toHaveLength(2)
    logAll('single-leg-leg-press', 10, 10, 10)
    useStore.getState().splitSession()
    expect(active().exercises.find((e) => e.exerciseId === 'pull-up')?.slot).toBe('a-pull')
  })

  it('removing a session’s exercise from the day omits its slot; re-adding brings it back', () => {
    const s = useStore.getState()
    s.removeExerciseFromDay(0, 'cable-pushdown')
    expect(useStore.getState().settings.weeklyPlan![0].omit).toEqual(['a-triceps'])
    s.addExerciseToDay(0, 'cable-pushdown', 'a-triceps')
    expect(useStore.getState().settings.weeklyPlan![0]).toEqual({ blocks: ['session-a'], omit: [] })
  })

  it('moves a v2 install onto the program: Mon/Wed replaced, Fri kept, stated loads set once', async () => {
    const v2Plan = pairsWeek()
    v2Plan[4] = { blocks: ['pair-1', 'core'], add: ['face-pull'] } // a customised Friday
    const backup: BackupFile = {
      app: 'iron-ladder',
      version: 2,
      exportedAt: '2026-10-20T10:00:00Z',
      sessions: [],
      progress: [
        { exerciseId: 'pull-up', currentWeightKg: 0 },
        { exerciseId: 'lat-pulldown', currentWeightKg: 35, startConfirmed: true },
        { exerciseId: 'bench-press', currentWeightKg: 42.5 },
      ],
      bodyStats: [],
      settings: { restSeconds: 90, restAlert: true, version: 2, weeklyPlan: v2Plan, increments: { machine: 5 } },
    }
    await useStore.getState().importData(backup)
    const st = useStore.getState()
    expect(st.settings.version).toBe(3)
    expect(st.settings.weeklyPlan![0]).toEqual({ blocks: ['session-a'] })
    expect(st.settings.weeklyPlan![2]).toEqual({ blocks: ['session-b'] })
    expect(st.settings.weeklyPlan![4]).toEqual(v2Plan[4])
    expect(st.progress['pull-up'].currentWeightKg).toBe(-14)
    expect(st.progress['lat-pulldown']).toMatchObject({ currentWeightKg: 40, startConfirmed: true })
    expect(st.progress['db-bench-press'].currentWeightKg).toBe(18)
    expect(st.progress['bench-press'].currentWeightKg).toBe(42.5) // not part of the program

    // Once on v3, a later level-up is never reset.
    st.setExerciseWeight('lat-pulldown', 45)
    await flush()
    await useStore.getState().init()
    expect(useStore.getState().progress['lat-pulldown'].currentWeightKg).toBe(45)
  })
})

describe('store: per-set loads, notes and editing history', () => {
  beforeEach(async () => {
    await useStore.getState().resetEverything()
  })

  const active = () => useStore.getState().activeSession!
  const log = (id: string) => active().exercises.find((e) => e.exerciseId === id)!
  const saved = (i: number, id: string) =>
    useStore.getState().sessions[i].exercises.find((e) => e.exerciseId === id)!

  it('a load raised mid-exercise leaves the sets already logged where they were', () => {
    const s = useStore.getState()
    s.startDay(0)
    logSet('cable-row', 0, 10) // at 35
    s.setWorkingWeight('cable-row', 40) // too light — up for the rest
    logSet('cable-row', 1, 8)
    logSet('cable-row', 2, 7)
    expect(log('cable-row').sets.map((x) => x.weightKg)).toEqual([35, undefined, undefined])
    useStore.getState().finishSession()
    const row = saved(0, 'cable-row')
    expect(row.weightKg).toBe(40)
    expect(row.sets.map((x) => [x.reps, x.weightKg])).toEqual([[10, 35], [8, undefined], [7, undefined]])
    expect(useStore.getState().progress['cable-row'].currentWeightKg).toBe(40)
  })

  it('a set’s own load carries to the unlogged sets after it, and is tidied at finish', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.setSetWeight('db-bench-press', 0, 22) // heavier top set…
    logSet('db-bench-press', 0, 5)
    s.setSetWeight('db-bench-press', 1, 18) // …then back to 18 for the rest
    expect(log('db-bench-press').sets.map((x) => x.weightKg)).toEqual([22, 18, 18])
    logSet('db-bench-press', 1, 8)
    logSet('db-bench-press', 2, 8)
    s.setSetWeight('db-bench-press', 1, 19) // correcting a logged set touches only it
    expect(log('db-bench-press').sets.map((x) => x.weightKg)).toEqual([22, 19, 18])
    s.setSetWeight('db-bench-press', 1, 18)
    s.setExerciseNote('db-bench-press', '  bench 3, left shoulder fine ')
    useStore.getState().finishSession()
    const row = saved(0, 'db-bench-press')
    expect(row.weightKg).toBe(18)
    expect(row.sets.map((x) => x.weightKg)).toEqual([22, undefined, undefined])
    expect(row.note).toBe('bench 3, left shoulder fine')
    expect(saved(0, 'db-bench-press')).not.toHaveProperty('leveledUp') // 5 @ 22 isn't 3 × 8
  })

  it('editing a past session saves it, re-derives records and leaves current loads alone', () => {
    const s = useStore.getState()
    s.startDay(0)
    logAll('cable-row', 8, 8, 8)
    useStore.getState().finishSession()
    useStore.getState().startDay(0)
    logAll('cable-row', 10, 9, 8)
    useStore.getState().finishSession()
    const [first, second] = useStore.getState().sessions
    expect(second.prs?.map((p) => p.kind)).toEqual(['onerm'])
    const before = useStore.getState().progress['cable-row'].currentWeightKg

    // The first session was really 11 reps, on another day, with a note.
    useStore.getState().updateSession({
      ...first,
      completedAt: '2026-01-05T18:00:00.000Z',
      notes: ' slept badly ',
      exercises: first.exercises.map((e) => ({
        ...e,
        sets: e.sets.map((x, i) => (i === 0 ? { ...x, reps: 11 } : x)),
      })),
    })
    const after = useStore.getState().sessions
    expect(after[0].exercises[0].sets[0].reps).toBe(11)
    expect(after[0].completedAt).toBe('2026-01-05T18:00:00.000Z')
    expect(after[0].notes).toBe('slept badly')
    expect(after[1].prs).toBeUndefined() // 10 no longer beats 11
    expect(useStore.getState().progress['cable-row'].currentWeightKg).toBe(before)
  })

  it('deleting a session hands its records to the next one that earned them', () => {
    const s = useStore.getState()
    for (const repsDone of [8, 10, 10]) {
      s.startDay(0)
      logAll('cable-row', repsDone, 8, 8)
      useStore.getState().finishSession()
    }
    const [, second, third] = useStore.getState().sessions
    expect(second.prs).toBeDefined()
    expect(third.prs).toBeUndefined()
    useStore.getState().deleteSession(second.id)
    expect(useStore.getState().sessions[1].prs?.map((p) => p.kind)).toEqual(['onerm'])
  })
})

describe('store: taking a level-up back', () => {
  beforeEach(resetToPairsWeek)

  const st = () => useStore.getState()
  const kg = (id: string) => st().progress[id].currentWeightKg
  /** Train a Monday with these sets and finish it; returns its session. */
  const train = (lifts: Record<string, number[]>) => {
    st().startDay(0)
    for (const [id, values] of Object.entries(lifts)) logAll(id, ...values)
    st().finishSession()
    return st().sessions[st().sessions.length - 1]
  }
  /** Save the session with one lift's sets redone at these reps (or seconds). */
  const edit = (id: string, exerciseId: string, values: number[], patch: Partial<ExerciseLog> = {}) => {
    const session = st().sessions.find((x) => x.id === id)!
    st().updateSession({
      ...session,
      exercises: session.exercises.map((e) =>
        e.exerciseId === exerciseId
          ? {
              ...e,
              ...patch,
              sets: values.map((v) =>
                e.sets[0].seconds != null ? { seconds: v, done: true } : { reps: v, done: true },
              ),
            }
          : e,
      ),
    })
  }

  it('deleting the session puts every load it raised back, on the device too', async () => {
    const s1 = train({ 'pull-up': [8, 8, 8], 'bench-press': [8, 8, 8], 'back-squat': [8, 7, 6] })
    expect([kg('pull-up'), kg('bench-press'), kg('back-squat')]).toEqual([-12, 32.5, 40])
    st().deleteSession(s1.id)
    expect([kg('pull-up'), kg('bench-press'), kg('back-squat')]).toEqual([-14, 30, 40])
    await flush()
    await st().init()
    expect(st().sessions).toEqual([])
    expect(st().progress['bench-press']).toEqual({ exerciseId: 'bench-press', currentWeightKg: 30 })
    expect(kg('pull-up')).toBe(-14)
  })

  it('an assisted lift can go from bodyweight back to assistance', () => {
    st().setExerciseWeight('pull-up', -2)
    const s1 = train({ 'pull-up': [8, 8, 8] })
    expect(kg('pull-up')).toBe(0)
    st().deleteSession(s1.id)
    expect(kg('pull-up')).toBe(-2)
  })

  it('a load only changed mid-workout goes back too', () => {
    st().startDay(0)
    st().setWorkingWeight('bench-press', 40)
    logAll('bench-press', 6, 6, 5)
    st().finishSession()
    expect(kg('bench-press')).toBe(40)
    st().deleteSession(st().sessions[0].id)
    expect(kg('bench-press')).toBe(30)
  })

  it('editing the level-up away takes it back; editing it in again gives it', async () => {
    const s1 = train({ 'bench-press': [8, 8, 8] })
    edit(s1.id, 'bench-press', [8, 8, 7])
    expect(kg('bench-press')).toBe(30)
    expect(st().sessions[0].exercises[0]).not.toHaveProperty('leveledUp')
    edit(s1.id, 'bench-press', [8, 8, 8])
    expect(kg('bench-press')).toBe(32.5)
    expect(st().sessions[0].exercises[0]).toMatchObject({ leveledUp: true, newWeightKg: 32.5 })
    await flush()
    await st().init()
    expect(kg('bench-press')).toBe(32.5)
    // Still the session's to take back.
    st().deleteSession(s1.id)
    expect(kg('bench-press')).toBe(30)
  })

  it('editing every set of a lift away takes its level-up back', () => {
    const s1 = train({ 'bench-press': [8, 8, 8], 'back-squat': [8, 8, 8] })
    edit(s1.id, 'bench-press', [])
    expect([kg('bench-press'), kg('back-squat')]).toEqual([30, 42.5])
  })

  it('an edit that still earns it, or only adds a note, moves nothing', () => {
    const s1 = train({ 'bench-press': [8, 8, 8] })
    st().updateSettings({ increments: { barbell: 5 } }) // since then: the step isn't redone
    edit(s1.id, 'bench-press', [9, 8, 8])
    st().updateSession({ ...st().sessions[0], notes: 'good' })
    expect(kg('bench-press')).toBe(32.5)
    expect(st().sessions[0].exercises[0]).toMatchObject({ leveledUp: true, newWeightKg: 32.5 })
  })

  it('a later session of the lift decides: editing or deleting the earlier one leaves the load', () => {
    const s1 = train({ 'bench-press': [8, 8, 8], 'back-squat': [8, 8, 7] })
    train({ 'bench-press': [6, 6, 5], 'back-squat': [8, 7, 7] })
    edit(s1.id, 'bench-press', [8, 8, 7])
    edit(s1.id, 'back-squat', [8, 8, 8])
    expect([kg('bench-press'), kg('back-squat')]).toEqual([32.5, 40])
    st().deleteSession(s1.id)
    expect([kg('bench-press'), kg('back-squat')]).toEqual([32.5, 40])
  })

  it('a later session without the lift doesn’t decide it', () => {
    const s1 = train({ 'bench-press': [8, 8, 8] })
    train({ 'back-squat': [8, 8, 8] })
    st().deleteSession(s1.id)
    expect([kg('bench-press'), kg('back-squat')]).toEqual([30, 42.5])
  })

  it('deleting two level-ups ends at the start load, whichever goes first', () => {
    for (const order of [[0, 1], [1, 0]]) {
      const ids = [train({ 'bench-press': [8, 8, 8] }).id, train({ 'bench-press': [8, 8, 8] }).id]
      expect(kg('bench-press')).toBe(35)
      st().deleteSession(ids[order[0]])
      expect(kg('bench-press')).toBe(order[0] === 1 ? 32.5 : 35)
      st().deleteSession(ids[order[1]])
      expect(kg('bench-press')).toBe(30)
    }
  })

  it('a session re-dated to after it decides the load', () => {
    const s1 = train({ 'bench-press': [7, 7, 7] })
    const s2 = train({ 'bench-press': [8, 8, 8] })
    st().updateSession({ ...s1, completedAt: new Date(Date.now() + 60_000).toISOString() })
    st().deleteSession(s2.id)
    expect(kg('bench-press')).toBe(30) // what s1 left; only s2 earned 32.5
  })

  it('a forgotten workout logged late and dated back leaves the load to the newer one', () => {
    const today = train({ 'bench-press': [8, 8, 8] })
    expect(kg('bench-press')).toBe(32.5)
    st().setExerciseWeight('back-squat', 40) // another lift: untouched by all this
    st().startDay(0)
    st().setWorkingWeight('bench-press', 25)
    logAll('bench-press', 7, 7, 7)
    st().finishSession()
    const late = st().sessions.find((s) => s.id !== today.id)!
    expect(kg('bench-press')).toBe(25)
    const back = (iso: string) => new Date(Date.parse(iso) - 2 * 86_400_000).toISOString()
    st().updateSession({
      ...late,
      startedAt: back(late.startedAt),
      completedAt: back(late.completedAt!),
    })
    expect(kg('bench-press')).toBe(32.5)
    st().deleteSession(late.id)
    expect([kg('bench-press'), kg('back-squat')]).toEqual([32.5, 40])
  })

  /** Move a session's date back by this many days (or forward, when negative). */
  const daysAgo = (id: string, n: number) => {
    const s = st().sessions.find((x) => x.id === id)!
    const at = (iso: string) => new Date(Date.parse(iso) - n * 86_400_000).toISOString()
    st().updateSession({ ...s, startedAt: at(s.startedAt), completedAt: at(s.completedAt!) })
  }

  it.each(['a workout', 'one from before this was kept', 'hand'])(
    'a wrong date put right again gives the load back, where %s had set the one before',
    async (by) => {
      train({ 'bench-press': [7, 7, 7] })
      if (by === 'hand') st().setExerciseWeight('bench-press', 30)
      if (by.startsWith('one')) {
        const file = JSON.parse(JSON.stringify(st().getBackup())) as BackupFile
        for (const s of file.sessions) for (const e of s.exercises) delete e.before
        for (const p of file.progress) delete p.setBy
        await st().importData(file)
      }
      const s2 = train({ 'bench-press': [8, 8, 8] })
      daysAgo(s2.id, 9)
      expect(kg('bench-press')).toBe(30)
      daysAgo(s2.id, -9)
      expect(kg('bench-press')).toBe(32.5)
      // … but not once a hand has set it since, even to the same number.
      daysAgo(s2.id, 9)
      st().setExerciseWeight('bench-press', 30)
      daysAgo(s2.id, -9)
      expect(kg('bench-press')).toBe(30)
    },
  )

  it('nor once a newer workout has set it', () => {
    train({ 'bench-press': [7, 7, 7] })
    const s2 = train({ 'bench-press': [8, 8, 8] })
    daysAgo(s2.id, 9)
    const s3 = train({ 'bench-press': [7, 7, 7] })
    daysAgo(s2.id, -0.0001) // before s3 still
    daysAgo(s2.id, 9)
    expect(kg('bench-press')).toBe(30)
    expect(st().progress['bench-press'].setBy).toBe(s3.id)
  })

  it('keeps the “up” mark right on a session that no longer decides', () => {
    train({ 'bench-press': [7, 7, 7] })
    const s2 = train({ 'bench-press': [8, 8, 8] })
    const up = () => st().sessions.find((s) => s.id === s2.id)!.exercises[0].leveledUp
    daysAgo(s2.id, 9)
    expect(up()).toBe(true)
    edit(s2.id, 'bench-press', [8, 8, 7])
    expect(up()).toBeUndefined()
    edit(s2.id, 'bench-press', [8, 8, 8])
    expect(up()).toBe(true)
    expect(kg('bench-press')).toBe(30)
  })

  it('an older session edited up counts only once the newer one is gone', () => {
    const s1 = train({ 'bench-press': [8, 8, 8] })
    const s2 = train({ 'bench-press': [8, 8, 8] })
    expect(kg('bench-press')).toBe(35)
    edit(s1.id, 'bench-press', [7, 7, 7])
    edit(s1.id, 'bench-press', [8, 8, 8])
    expect(kg('bench-press')).toBe(35)
    st().deleteSession(s2.id)
    expect(kg('bench-press')).toBe(32.5) // as if it had never been edited
    st().deleteSession(s1.id)
    expect(kg('bench-press')).toBe(30)
  })

  it('a load set by hand since always wins, even at the same number', () => {
    const s1 = train({ 'bench-press': [8, 8, 8], 'back-squat': [8, 8, 8] })
    st().setExerciseWeight('bench-press', 50)
    st().setExerciseWeight('back-squat', 45)
    st().setExerciseWeight('back-squat', 42.5) // back where the session left it
    edit(s1.id, 'bench-press', [8, 8, 7])
    st().deleteSession(s1.id)
    expect([kg('bench-press'), kg('back-squat')]).toEqual([50, 42.5])
  })

  it('leaves loads alone for a session saved before this was kept', async () => {
    const s1 = train({ 'bench-press': [8, 8, 8] })
    const file = JSON.parse(JSON.stringify(st().getBackup())) as BackupFile
    for (const s of file.sessions) for (const e of s.exercises) delete e.before
    for (const p of file.progress) delete p.setBy
    await st().importData(file)
    edit(s1.id, 'bench-press', [8, 8, 7])
    expect(kg('bench-press')).toBe(32.5)
    st().deleteSession(s1.id)
    expect(kg('bench-press')).toBe(32.5)
    // The next session is kept with its start, old history or not.
    st().deleteSession(train({ 'bench-press': [8, 8, 8] }).id)
    expect(kg('bench-press')).toBe(32.5)
  })

  it('a split workout: each part takes back only its own lifts', () => {
    st().startDay(0)
    logAll('bench-press', 8, 8, 8)
    st().splitSession()
    logAll('back-squat', 8, 8, 8)
    st().finishSession()
    const [a, b] = st().sessions
    st().deleteSession(a.id)
    expect([kg('bench-press'), kg('back-squat')]).toEqual([30, 42.5])
    st().deleteSession(b.id)
    expect([kg('bench-press'), kg('back-squat')]).toEqual([30, 40])
  })

  it('the same lift twice in one session is taken back as one', () => {
    st().startDay(0)
    const active = st().activeSession!
    const bench = active.exercises.find((e) => e.exerciseId === 'bench-press')!
    const at = (weightKg: number, r: number): ExerciseLog => ({
      ...bench,
      weightKg,
      sets: Array.from({ length: 3 }, () => ({ reps: r, done: true })),
    })
    useStore.setState({ activeSession: { ...active, exercises: [at(30, 8), at(32.5, 8)] } })
    st().finishSession()
    expect(kg('bench-press')).toBe(35)
    // The second round falls short: the first still earned its step.
    const s1 = st().sessions[0]
    const [first, second] = s1.exercises
    st().updateSession({ ...s1, exercises: [first, { ...second, sets: at(32.5, 7).sets }] })
    expect(kg('bench-press')).toBe(32.5)
    expect(st().sessions[0].exercises.map((e) => e.leveledUp)).toEqual([true, undefined])
    st().deleteSession(s1.id)
    expect(kg('bench-press')).toBe(30)
  })

  it('timed lifts: a hold target and a kettlebell go back and up again', () => {
    st().toggleDayBlock(0, 'kb-core')
    st().startDay(0)
    for (const i of [0, 1, 2]) {
      logSet('kb-swing', i, 30, true)
      logSet('plank', i, 30, true)
    }
    st().finishSession()
    const id = st().sessions[0].id
    expect([kg('kb-swing'), st().progress['plank'].targetSeconds]).toEqual([18, 40])
    edit(id, 'plank', [30, 30, 25])
    expect([kg('kb-swing'), st().progress['plank'].targetSeconds]).toEqual([18, 30])
    edit(id, 'plank', [30, 30, 30])
    expect(st().progress['plank'].targetSeconds).toBe(40)
    st().deleteSession(id)
    expect([kg('kb-swing'), st().progress['plank'].targetSeconds]).toEqual([16, 30])
  })

  it('climbs again by the machine’s own step, from its own lightest weight', () => {
    st().updateSettings({
      increments: { machine: 2.5 },
      loadSteps: { 'cable-row': { kg: 5, from: 7 }, 'machine-chest-press': { kg: 7 } },
    })
    const s1 = train({ 'cable-row': [8, 8, 8], 'machine-chest-press': [8, 8, 8] })
    const both = () => [kg('cable-row'), kg('machine-chest-press')]
    expect(both()).toEqual([37, 35]) // 7, 12 … 37 and 7, 14 … 35
    edit(s1.id, 'cable-row', [8, 8, 7])
    edit(s1.id, 'machine-chest-press', [8, 8, 7])
    expect(both()).toEqual([35, 30])
    edit(s1.id, 'cable-row', [8, 8, 8])
    edit(s1.id, 'machine-chest-press', [8, 8, 8])
    expect(both()).toEqual([37, 35])
    // Another step since doesn't change where it started.
    st().updateSettings({ loadSteps: { 'cable-row': { kg: 10 } } })
    st().deleteSession(s1.id)
    expect(both()).toEqual([35, 30])
  })

  it('survives a backup: exported, imported, then deleted', async () => {
    const s1 = train({ 'bench-press': [8, 8, 8] })
    const file = JSON.parse(JSON.stringify(st().getBackup())) as BackupFile
    await st().resetEverything()
    await st().importData(file)
    expect(st().getBackup().sessions).toEqual(file.sessions)
    expect(kg('bench-press')).toBe(32.5)
    st().deleteSession(s1.id)
    expect(kg('bench-press')).toBe(30)
  })
})

describe('store: a workout left open', () => {
  beforeEach(async () => {
    await useStore.getState().resetEverything()
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const at = (iso: string) => vi.setSystemTime(new Date(iso))

  it('finished days later, it ends at its last set and starts at its first', () => {
    at('2026-11-09T06:00:00Z') // opened over breakfast
    useStore.getState().startDay(0)
    at('2026-11-09T18:00:00Z') // trained in the evening
    logSet('pull-up', 0, 6)
    at('2026-11-09T18:40:00Z')
    logSet('pull-up', 1, 6)
    useStore.getState().updateSet('pull-up', 1, { rir: 1 }) // an edit keeps the stamp
    at('2026-11-11T20:00:00Z') // Finish tapped two days on
    const summary = useStore.getState().finishSession()!
    const saved = useStore.getState().sessions[0]
    expect(saved.startedAt).toBe('2026-11-09T18:00:00.000Z')
    expect(saved.completedAt).toBe('2026-11-09T18:40:00.000Z')
    expect(summary.durationMin).toBe(40)
  })

  it('finished right after the last set, it ends now', () => {
    at('2026-11-09T18:00:00Z')
    useStore.getState().startDay(0)
    at('2026-11-09T18:05:00Z')
    logSet('pull-up', 0, 6)
    at('2026-11-09T18:50:00Z')
    logSet('pull-up', 1, 6)
    logSet('pull-up', 2, 6)
    useStore.getState().updateSet('pull-up', 2, { done: false }) // un-ticked: no stamp
    at('2026-11-09T18:55:00Z')
    useStore.getState().finishSession()
    const saved = useStore.getState().sessions[0]
    expect(saved.startedAt).toBe('2026-11-09T18:00:00.000Z') // warm-up counts
    expect(saved.completedAt).toBe('2026-11-09T18:55:00.000Z')
    expect(saved.exercises[0].sets.map((x) => x.at)).toEqual([
      '2026-11-09T18:05:00.000Z',
      '2026-11-09T18:50:00.000Z',
      undefined,
    ])
  })
})

describe('store: keeping your place', () => {
  beforeEach(async () => {
    await resetToPairsWeek()
    await flush()
  })

  /** What a cold start finds on the device. */
  async function relaunch() {
    await flush()
    useStore.setState({ activeSession: null, place: null, overlay: null })
    await useStore.getState().init()
    return useStore.getState()
  }

  it('comes back to the same exercise and rest after a relaunch', async () => {
    const s = useStore.getState()
    s.startDay(0)
    logSet('pull-up', 0, 6)
    s.goToExercise('bench-press')
    const end = Date.now() + 90_000
    s.setRestEnd(end)
    const after = await relaunch()
    expect(after.place).toEqual({
      sessionId: after.activeSession!.id,
      exerciseId: 'bench-press',
      restEndsAt: end,
    })
    expect(after.overlay).toEqual({ name: 'workout' }) // a set was just logged
  })

  it('stays on Today when nothing was logged, or not lately', async () => {
    useStore.getState().startDay(0)
    expect((await relaunch()).overlay).toBeNull()
    logSet('pull-up', 0, 6)
    const old = new Date(Date.now() - 46 * 60_000).toISOString()
    useStore.getState().updateSet('pull-up', 0, { at: old })
    expect((await relaunch()).overlay).toBeNull()
  })

  it('ignores a place that belongs to another workout', async () => {
    useStore.getState().startDay(0)
    await flush()
    const place = { sessionId: 'another', exerciseId: 'bench-press', restEndsAt: 1 }
    await commit([{ place }])
    expect((await relaunch()).place).toBeNull()
    expect((await loadAll()).place).toBeNull() // and forgets it
  })

  it('is cleared on finish, discard, import and reset, and never backed up', async () => {
    const s = useStore.getState()
    const nothingOpen = s.getBackup()
    const start = () => {
      s.startDay(0)
      logSet('pull-up', 0, 6)
      s.setRestEnd(Date.now() + 90_000)
    }
    const gone = async () => {
      expect(useStore.getState().place).toBeNull()
      await flush()
      expect((await loadAll()).place).toBeNull()
    }
    start()
    expect(JSON.stringify(s.getBackup())).not.toContain('restEndsAt')
    s.finishSession()
    await gone()
    start()
    s.cancelSession()
    await gone()
    start()
    await s.importData(nothingOpen)
    await gone()
    start()
    await s.resetEverything()
    await gone()
  })

  it('un-ticking the set that started the rest stops it, and drops its effort', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const s = useStore.getState()
    const rest = () => useStore.getState().place!.restEndsAt
    s.startDay(0)
    logSet('pull-up', 0, 6)
    vi.advanceTimersByTime(60_000)
    s.updateSet('pull-up', 1, { reps: 6, rir: 0, done: true })
    s.setRestEnd(Date.now() + 90_000)
    s.updateSet('pull-up', 0, { done: false }) // an earlier set: the rest goes on
    expect(rest()).not.toBeNull()
    s.updateSet('pull-up', 1, { done: false })
    expect(rest()).toBeNull()
    expect(useStore.getState().activeSession!.exercises[0].sets[1]).toEqual({
      reps: 6,
      done: false,
    })
    vi.useRealTimers()
  })

  it('removing the exercise you are on moves to its neighbour', () => {
    const s = useStore.getState()
    s.startDay(0)
    s.goToExercise('back-squat')
    s.removeFromSession('pull-up')
    expect(useStore.getState().place!.exerciseId).toBe('back-squat')
    s.removeFromSession('back-squat')
    expect(useStore.getState().place!.exerciseId).toBe('bench-press')
    s.goToExercise('back-extension')
    s.removeFromSession('back-extension')
    expect(useStore.getState().place!.exerciseId).toBe('pallof-press')
  })
})

describe('store: starting over a split leftover', () => {
  beforeEach(resetToPairsWeek)

  const split = () => {
    const s = useStore.getState()
    s.startDay(0)
    logSet('pull-up', 0, 6)
    s.splitSession()
    return useStore.getState().activeSession!
  }

  it('replaces it only while it is untouched', () => {
    const leftover = split()
    logSet('bench-press', 0, 6)
    useStore.getState().startDay(2)
    expect(useStore.getState().activeSession!.id).toBe(leftover.id) // a set is logged: kept

    useStore.getState().updateSet('bench-press', 0, { done: false })
    useStore.getState().startDay(2)
    expect(useStore.getState().activeSession).toMatchObject({ weekday: 2, part: 1 })
    expect(useStore.getState().sessions).toHaveLength(1) // part 1 is still saved
  })

  it('never replaces a first part, even with nothing logged', () => {
    useStore.getState().startDay(0)
    const { id } = useStore.getState().activeSession!
    useStore.getState().startDay(2)
    expect(useStore.getState().activeSession!.id).toBe(id)
  })

  it('a rest day leaves the leftover alone', () => {
    const leftover = split()
    useStore.getState().startDay(6)
    expect(useStore.getState().activeSession!.id).toBe(leftover.id)
  })
})
