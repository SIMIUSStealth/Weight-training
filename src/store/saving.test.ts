import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackupFile, SessionLog } from '../storage/types'

// What reaches the device, and what happens when it doesn't. Each "launch"
// loads the modules afresh, so nothing in memory survives it — as in a reload.

type Store = typeof import('./useStore')['useStore']
let useStore: Store
const st = () => useStore.getState()

async function launch() {
  vi.resetModules()
  ;({ useStore } = await import('./useStore'))
  await st().init()
}

/** The real one, for the tests that fake time. */
const realTimeout = setTimeout

/** Let the writes in flight settle. */
const flush = () => new Promise((r) => setTimeout(r, 60))

const log = (exerciseId: string, ...reps: number[]) =>
  reps.forEach((r, i) => st().updateSet(exerciseId, i, { reps: r, done: true }))

/** Every write to `store` fails, by an error or by the browser aborting it (storage full). */
function failWrites(store: string, how: 'throw' | 'abort' = 'throw') {
  const put = IDBObjectStore.prototype.put
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name !== store) return put.apply(this, args)
    if (how === 'throw') throw new DOMException('Storage is full', 'QuotaExceededError')
    const request = put.apply(this, args)
    this.transaction.abort()
    return request
  })
}

/** The raw connections opened, to close them the way a browser does. */
const connections: IDBDatabase[] = []
const open = IDBFactory.prototype.open
beforeEach(async () => {
  connections.length = 0
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(function (this: IDBFactory, ...args) {
    const request = open.apply(this, args)
    request.addEventListener('success', () => connections.push(request.result))
    return request
  })
  await launch()
  await st().resetEverything()
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  await flush()
  connections.forEach((c) => c.close())
})

const ids = (sessions: SessionLog[]) => sessions.map((s) => s.id)

describe('finishing is all or nothing', () => {
  for (const how of ['throw', 'abort'] as const) {
    it(`keeps the open workout on the device when the session can't be saved (${how})`, async () => {
      st().startDay(0)
      log('db-bench-press', 8, 8, 8)
      const { id } = st().activeSession!
      await flush()
      const failing = failWrites('sessions', how)
      expect(st().finishSession()).not.toBeNull()
      await flush()
      expect(st().saveError).toBeTruthy()
      expect(ids(st().sessions)).toEqual([id]) // in memory it is finished, once

      failing.mockRestore()
      await launch()
      expect(st().sessions).toEqual([])
      expect(st().activeSession!.id).toBe(id)
      expect(st().activeSession!.exercises.flatMap((e) => e.sets).filter((s) => s.done)).toHaveLength(3)
      expect(st().progress['db-bench-press'].currentWeightKg).toBe(18) // its level-up waits too

      st().finishSession()
      await flush()
      await launch()
      expect(ids(st().sessions)).toEqual([id])
      expect(st().activeSession).toBeNull()
      expect(st().progress['db-bench-press'].currentWeightKg).toBe(20)
    })
  }

  it('keeps the whole workout when a split can’t be saved', async () => {
    st().startDay(0)
    log('db-bench-press', 8, 8, 8)
    const before = st().activeSession!
    await flush()
    const failing = failWrites('sessions')
    st().splitSession()
    await flush()
    expect(st().saveError).toBeTruthy()
    failing.mockRestore()
    await launch()
    expect(st().sessions).toEqual([])
    expect(st().activeSession).toEqual(before)
  })

  it('a workout started after a failed finish doesn’t overwrite it', async () => {
    st().startDay(0)
    log('db-bench-press', 8, 8, 8)
    const first = st().activeSession!.id
    await flush()
    const failing = failWrites('sessions')
    st().finishSession()
    st().startDay(2)
    await flush()
    failing.mockRestore()
    await launch()
    expect(st().activeSession!.id).toBe(first)
  })

  it('saves everything that was waiting with the next write that works, and says so', async () => {
    st().startDay(0)
    log('db-bench-press', 8, 8, 8)
    const { id } = st().activeSession!
    await flush()
    const failing = failWrites('sessions')
    st().finishSession()
    await flush()
    failing.mockRestore()
    st().updateSettings({ restSeconds: 120 })
    await flush()
    expect(st().saveError).toBeNull()
    await launch()
    expect(ids(st().sessions)).toEqual([id])
    expect(st().activeSession).toBeNull()
    expect(st().settings.restSeconds).toBe(120)
  })

  it('saves it from the banner’s Try again', async () => {
    st().startDay(0)
    log('db-bench-press', 8, 8, 8)
    const { id } = st().activeSession!
    await flush()
    const failing = failWrites('sessions')
    st().finishSession()
    await flush()
    st().retrySave()
    await flush()
    expect(st().saveError).toBeTruthy() // still failing
    failing.mockRestore()
    st().retrySave()
    await flush()
    expect(st().saveError).toBeNull()
    await launch()
    expect(ids(st().sessions)).toEqual([id])
    expect(st().activeSession).toBeNull()
  })

  it('after a backup the banner says it is backed up, but not saved', async () => {
    const failing = failWrites('meta')
    st().startDay(0)
    await flush()
    expect(st().saveError).toMatch(/Back up now/)
    st().recordBackup()
    await flush()
    expect(st().saveError).toMatch(/^Backed up, but still not saved/)
    log('db-bench-press', 8) // newer than the backup
    await flush()
    expect(st().saveError).toMatch(/Back up now/)
    failing.mockRestore()
    st().recordBackup()
    await flush()
    expect(st().saveError).toBeNull()
  })

  it('a workout already in the log is finished in place, not a second time', async () => {
    st().startDay(0)
    log('db-bench-press', 8, 8, 8)
    const active = st().activeSession!
    st().finishSession()
    // Left behind by a version that saved the two apart.
    useStore.setState({ activeSession: active })
    st().finishSession()
    expect(ids(st().sessions)).toEqual([active.id])
    expect(st().progress['db-bench-press'].currentWeightKg).toBe(20)
  })

  it('an import drops what was waiting for the data it replaces', async () => {
    const empty = st().getBackup()
    st().startDay(0)
    log('db-bench-press', 8)
    await flush()
    const failing = failWrites('sessions')
    st().finishSession()
    await flush()
    failing.mockRestore()
    await st().importData(empty)
    st().updateSettings({ restSeconds: 60 })
    await flush()
    await launch()
    expect(st().sessions).toEqual([])
    expect(st().saveError).toBeNull()
  })
})

describe('a lost database connection', () => {
  it('is opened again when the browser closes it mid-workout', async () => {
    st().startDay(0)
    await flush()
    connections.forEach((c) => c.close()) // no event: the next write finds out
    log('db-bench-press', 8)
    await flush()
    expect(st().saveError).toBeNull()
    await launch()
    expect(st().activeSession!.exercises.some((e) => e.sets.some((s) => s.done))).toBe(true)
  })

  it('is opened again after the close event', async () => {
    const opened = connections.length
    connections.forEach((c) => {
      c.close()
      // fake-indexeddb only dispatches events of its own making
      const close = { type: 'close', initialized: true, eventPath: [], AT_TARGET: 2 }
      c.dispatchEvent(close as unknown as Event)
    })
    st().startDay(0)
    await flush()
    expect(connections.length).toBe(opened + 1)
    expect(st().saveError).toBeNull()
  })

  it('gives way to another tab that needs the database', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('iron-ladder')
      request.onsuccess = () => resolve()
      request.onblocked = () => reject(new Error('blocked'))
    })
  })

  it('a write that never answers doesn’t hold up the ones after it', async () => {
    st().startDay(0)
    log('db-bench-press', 8)
    await flush()
    // One transaction that stays busy until something ends it.
    const put = IDBObjectStore.prototype.put
    let hung = false
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (!hung) {
        hung = true
        const again = () => {
          try {
            this.get('nothing').onsuccess = again
          } catch {
            /* ended */
          }
        }
        again()
      }
      return put.apply(this, args)
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    log('db-bench-press', 8, 7)
    st().finishSession()
    for (let i = 0; i < 40; i++) {
      await vi.advanceTimersByTimeAsync(500)
      await new Promise((r) => realTimeout(r, 2))
    }
    vi.useRealTimers()
    await flush()
    spy.mockRestore()
    expect(hung).toBe(true)
    await launch()
    expect(st().activeSession).toBeNull()
    expect(st().sessions).toHaveLength(1)
    expect(st().sessions[0].exercises[0].sets.filter((x) => x.done)).toHaveLength(2)
  })

  it('tries again on the error Safari gives for a lost connection', async () => {
    const transaction = IDBDatabase.prototype.transaction
    const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => {
      throw new DOMException('Connection to Indexed Database server lost', 'UnknownError')
    })
    st().startDay(0)
    await flush()
    expect(spy.mock.calls.length).toBeGreaterThan(1)
    expect(IDBDatabase.prototype.transaction).not.toBe(transaction)
    expect(st().saveError).toBeNull()
    await launch()
    expect(st().activeSession).not.toBeNull()
  })

  it('a failed open is not remembered', async () => {
    vi.resetModules()
    ;({ useStore } = await import('./useStore'))
    const failing = vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(function (
      this: IDBFactory,
      name,
    ) {
      return open.call(this, name, 0.5) // refused
    })
    await expect(st().init()).rejects.toThrow()
    failing.mockRestore()
    await st().init()
    expect(st().loaded).toBe(true)
  })

  it('an open that never answers is an error, not a wait for ever', async () => {
    vi.resetModules()
    ;({ useStore } = await import('./useStore'))
    vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(
      () => Object.create(IDBRequest.prototype, { addEventListener: { value: () => {} } }),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const init = expect(st().init()).rejects.toThrow(/answer/)
    await vi.advanceTimersByTimeAsync(60_000)
    await init
    expect(st().loaded).toBe(false)
  })
})

describe('backing up with a workout open', () => {
  const file = () => JSON.parse(JSON.stringify(st().getBackup())) as BackupFile

  it('carries the open workout, and brings it back', async () => {
    st().startDay(0)
    log('db-bench-press', 8, 7)
    const active = st().activeSession!
    const backup = file()
    await st().resetEverything()
    expect(st().activeSession).toBeNull()
    await st().importData(backup)
    expect(st().activeSession).toEqual(active)
    await flush()
    await launch()
    expect(st().activeSession).toEqual(active)
    st().finishSession()
    expect(ids(st().sessions)).toEqual([active.id])
  })

  it('without one it says nothing, and restoring it closes the workout here', async () => {
    const backup = file()
    expect(backup).not.toHaveProperty('activeSession')
    st().startDay(0)
    await st().importData(backup)
    expect(st().activeSession).toBeNull()
    await launch()
    expect(st().activeSession).toBeNull()
  })

  it('turns down a file whose open workout is broken, and changes nothing', async () => {
    st().startDay(0)
    log('db-bench-press', 8)
    const active = st().activeSession!
    const good = file()
    const broken: unknown[] = [
      'yes',
      [],
      {},
      { ...good.activeSession, id: undefined },
      { ...good.activeSession, startedAt: 'yesterday' },
      { ...good.activeSession, completedAt: '2026-01-01T10:00:00Z' },
      { ...good.activeSession, exercises: [] },
      { ...good.activeSession, exercises: [null] },
      { ...good.activeSession, exercises: [{ weightKg: 1, sets: [] }] },
      { ...good.activeSession, exercises: [{ exerciseId: 'plank', weightKg: '1', sets: [] }] },
      { ...good.activeSession, exercises: [{ exerciseId: 'plank', weightKg: 1, sets: [null] }] },
    ]
    for (const activeSession of broken) {
      await expect(
        st().importData({ ...good, activeSession } as BackupFile),
        JSON.stringify(activeSession)?.slice(0, 80),
      ).rejects.toThrow(/nothing was changed/)
    }
    await launch()
    expect(st().activeSession).toEqual(active)
    await st().importData({ ...good, activeSession: null as never }) // none
    expect(st().activeSession).toBeNull()
  })
})

describe('writing only what changed', () => {
  const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}T10:00:00.000Z`
  const past = (n: number, reps: number): SessionLog => ({
    id: `s${n}`,
    startedAt: day(n),
    completedAt: day(n),
    exercises: [
      { exerciseId: 'bench-press', weightKg: 60, sets: [{ reps, done: true }] },
    ],
  })
  /** Session ids written since the last call. */
  let written: string[]
  beforeEach(async () => {
    await st().importData({ ...st().getBackup(), sessions: [past(1, 6), past(2, 7), past(3, 8)] })
    st().updateSession({ ...st().sessions[0], exercises: [{ ...past(1, 5).exercises[0] }] })
    await flush() // records are stamped now
    written = []
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === 'sessions') written.push((args[0] as SessionLog).id)
      return put.apply(this, args)
    })
  })

  it('a note writes its own session, and nothing at all when it is the same', async () => {
    st().updateSession({ ...st().sessions[1], notes: 'Good one' })
    await flush()
    expect(written).toEqual(['s2'])
    expect(st().sessions[1]).toMatchObject({ notes: 'Good one', prs: [{ kind: 'onerm' }] })
    st().updateSession({ ...st().sessions[1], notes: ' Good one ' })
    await flush()
    expect(written).toEqual(['s2'])
  })

  it('an edit writes the sessions whose records it moves, and only those', async () => {
    const s = st().sessions[1]
    st().updateSession({ ...s, exercises: [{ ...s.exercises[0], sets: [{ reps: 12, done: true }] }] })
    await flush()
    expect(written.sort()).toEqual(['s2', 's3'])
    expect(st().sessions[2]).not.toHaveProperty('prs')
  })
})

describe('exercises that were never planned', () => {
  it('take a load and a hold target set by hand', async () => {
    expect(st().progress['hip-thrust']).toBeUndefined()
    st().updateSettings({ weeklyPlan: Array.from({ length: 7 }, () => ({ blocks: [] })) })
    useStore.setState({ progress: {} })
    expect(st().progress['plank']).toBeUndefined()
    st().setExerciseWeight('hip-thrust', 55)
    st().setTimeTarget('plank', 50)
    await flush()
    await launch()
    expect(st().progress['hip-thrust']).toMatchObject({ currentWeightKg: 55 })
    expect(st().progress['plank']).toMatchObject({ targetSeconds: 50 })
  })
})

describe('Part 2 of a split', () => {
  it('keeps the notes and loads prepared for it', () => {
    st().startDay(0)
    log('db-bench-press', 8)
    st().setExerciseNote('cable-row', 'Seat 4')
    st().setSetWeight('cable-row', 1, 40)
    st().updateSet('cable-row', 0, { reps: 9 }) // typed, not ticked
    const prepared = st().activeSession!.exercises.find((e) => e.exerciseId === 'cable-row')
    st().splitSession()
    expect(st().activeSession!.exercises.find((e) => e.exerciseId === 'cable-row')).toEqual(prepared)
  })

  it('stays on its first exercise when one that sorts before it is added', async () => {
    st().startDay(0)
    const first = st().activeSession!.exercises[0].exerciseId
    log(first, 8)
    st().splitSession()
    const { id, exercises } = st().activeSession!
    const place = { sessionId: id, exerciseId: exercises[0].exerciseId, restEndsAt: null }
    st().addToSession(first)
    expect(st().activeSession!.exercises[0].exerciseId).toBe(first)
    expect(st().place).toEqual(place)
    await flush()
    await launch()
    expect(st().place).toEqual(place)
  })
})

describe('reloading for an update', () => {
  it('waits for the open workout, an edit on screen and unsaved changes', async () => {
    const { whenIdle } = await import('./useStore')
    const reload = vi.fn()
    st().startDay(0)
    log('db-bench-press', 8)
    whenIdle(reload)
    await flush()
    st().closeOverlay() // minimised between sets
    await flush()
    expect(reload).not.toHaveBeenCalled()
    st().openOverlay({ name: 'workout' })
    const failing = failWrites('sessions')
    st().finishSession()
    await flush()
    st().openOverlay({ name: 'session', sessionId: st().sessions[0].id })
    await flush()
    st().closeOverlay()
    await flush()
    expect(reload).not.toHaveBeenCalled() // the workout isn't on the device yet
    failing.mockRestore()
    st().retrySave()
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
    st().setTab('history')
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits for a dialog, and notices by itself when it closes', async () => {
    const { whenIdle } = await import('./useStore')
    const reload = vi.fn()
    await flush()
    let dialog: object | null = {}
    vi.stubGlobal('document', { querySelector: () => dialog })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    whenIdle(reload)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reload).not.toHaveBeenCalled()
    dialog = null
    await vi.advanceTimersByTimeAsync(4000)
    vi.unstubAllGlobals()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('happens straight away when nothing is open', async () => {
    const { whenIdle } = await import('./useStore')
    const reload = vi.fn()
    whenIdle(reload)
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('restoring a file that isn’t quite right', () => {
  const session = (over: object = {}): SessionLog => ({
    id: 'a',
    startedAt: '2026-10-01T10:00:00.000Z',
    completedAt: '2026-10-01T11:00:00.000Z',
    exercises: [
      { exerciseId: 'bench-press', weightKg: 60, sets: [{ reps: 8, done: true }] },
    ],
    ...over,
  })

  it('turns down a file with a session it couldn’t show, and changes nothing', async () => {
    const good = st().getBackup()
    await st().importData({ ...good, sessions: [session()] })
    const broken: unknown[] = [
      null,
      session({ id: undefined }),
      session({ startedAt: undefined }),
      session({ completedAt: 'late' }),
      session({ exercises: undefined }),
      session({ exercises: [{ exerciseId: 'bench-press', weightKg: 60 }] }),
      session({ exercises: [{ exerciseId: 'bench-press', sets: [] }] }),
    ]
    await expect(
      st().importData({ ...good, settings: { ...good.settings, weeklyGoals: [null as never] } }),
    ).rejects.toThrow(/nothing was changed/)
    for (const bad of broken) {
      await expect(
        st().importData({ ...good, sessions: [session({ id: 'b' }), bad as SessionLog] }),
        JSON.stringify(bad),
      ).rejects.toThrow(/nothing was changed/)
    }
    await launch()
    expect(ids(st().sessions)).toEqual(['a'])
  })

  it('keeps exercises it doesn’t know, records included, through load, edit and backup', async () => {
    const unknown = { exerciseId: 'cable-y-raise', weightKg: 12, sets: [{ reps: 9, done: true }] }
    const prs = [{ exerciseId: 'cable-y-raise', kind: 'onerm' as const, weightKg: 12, reps: 9, value: 15.6 }]
    const a = session({ exercises: [unknown], prs })
    await st().importData({ ...st().getBackup(), sessions: [a] })
    await launch()
    expect(st().getBackup().sessions).toEqual([a])
    st().updateSession({ ...a, exercises: [{ ...unknown, sets: [{ reps: 10, done: true }] }] })
    expect(st().sessions[0]).toMatchObject({ prs, exercises: [{ weightKg: 12, sets: [{ reps: 10 }] }] })
  })

  it('brings record stamps up to date once, writing only the ones that change', async () => {
    const b = session({ id: 'b', completedAt: '2026-10-03T11:00:00.000Z' })
    b.exercises = [{ exerciseId: 'bench-press', weightKg: 60, sets: [{ reps: 9, done: true }] }]
    const stale = { ...session(), prs: [{ exerciseId: 'bench-press', kind: 'reps' as const, value: 8 }] }
    const written: string[] = []
    await st().importData({ ...st().getBackup(), sessions: [stale, b, session({ id: 'c' })] })
    expect(st().sessions.map((s) => s.prs?.[0].kind)).toEqual([undefined, 'onerm', undefined])
    await flush()
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === 'sessions') written.push((args[0] as SessionLog).id)
      return put.apply(this, args)
    })
    await launch()
    await flush()
    expect(written).toEqual([])
    expect(st().sessions[1].prs).toHaveLength(1)
  })
})

describe('two tabs', () => {
  const tellTabs = () => new BroadcastChannel('iron-ladder').postMessage('taken over')

  /** A second copy of the app on the same database; the first stays as it is. */
  async function secondTab() {
    const first = useStore
    await launch()
    return { first, second: useStore }
  }

  it('the one opened last is the live one: the older saves nothing over it', async () => {
    st().startDay(0)
    log('db-bench-press', 8)
    const { first, second } = await secondTab()
    log('db-bench-press', 8, 8, 8)
    await flush()
    expect(first.getState()).toMatchObject({ takenOver: true, saveError: null })
    expect(second.getState().takenOver).toBe(false)
    first.getState().updateSet('db-rdl', 0, { reps: 5, done: true })
    first.getState().finishSession()
    await flush()
    await expect(first.getState().resetEverything()).rejects.toThrow(/another tab/)
    await launch()
    expect(st().sessions).toEqual([])
    expect(st().activeSession!.exercises.flatMap((e) => e.sets).filter((s) => s.done)).toHaveLength(3)
    expect(second.getState().saveError).toBeNull()
  })

  it('works without messages between tabs: the older one finds out when it saves', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    await launch()
    st().startDay(0)
    const { first } = await secondTab()
    vi.unstubAllGlobals()
    log('db-bench-press', 8, 8)
    await flush()
    expect(first.getState().takenOver).toBe(false)
    first.getState().cancelSession()
    await flush()
    expect(first.getState().takenOver).toBe(true)
    expect(first.getState().saveError).toBeTruthy() // that change is only in the older tab
    await launch()
    expect(st().activeSession).not.toBeNull()
  })

  it('what the older tab was still saving is there when the new one reads', async () => {
    st().startDay(0)
    log('db-bench-press', 8, 8, 8)
    st().finishSession()
    await secondTab() // at once
    expect(st().sessions).toHaveLength(1)
    expect(st().activeSession).toBeNull()
  })

  it('a single tab never sees it: not after a reset, an import or loading again', async () => {
    await st().importData(st().getBackup())
    await st().resetEverything()
    await st().init()
    st().startDay(0)
    await flush()
    tellTabs()
    await flush()
    expect(st().takenOver).toBe(false)
  })
})

describe('what a finish says', () => {
  const finishAt = (kg: number, ...reps: number[]) => {
    st().startDay(0)
    st().setWorkingWeight('db-bench-press', kg)
    log('db-bench-press', ...reps)
  }

  it('a level-up starts from the load trained at, up in every case', () => {
    st().setExerciseWeight('db-bench-press', 30)
    finishAt(20, 8, 8, 8)
    expect(st().finishSession()!.levelUps).toMatchObject([{ from: '20 kg', to: '22 kg' }])
    finishAt(18, 8, 8, 8)
    expect(st().splitSession()!.levelUps).toMatchObject([{ from: '18 kg', to: '20 kg' }])
  })

  it('assisted lifts: from the help you had to less of it', () => {
    st().setExerciseWeight('pull-up', 0)
    st().startDay(0)
    st().setWorkingWeight('pull-up', -10)
    log('pull-up', 10, 10, 10)
    expect(st().finishSession()!.levelUps).toMatchObject([
      { from: '10 kg assist', to: '8 kg assist' },
    ])
  })

  it('never ends before it starts, whatever the clock did', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'))
    st().startDay(0)
    log('db-bench-press', 8)
    vi.setSystemTime(new Date('2026-11-09T16:00:00Z'))
    log('db-bench-press', 8, 8)
    const summary = st().finishSession()!
    expect(summary.durationMin).toBe(0)
    expect(st().sessions[0].completedAt).toBe('2026-11-09T18:00:00.000Z')
  })
})
