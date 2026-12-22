// On-device persistence. A single user, no accounts — everything lives in
// IndexedDB and can be exported / re-imported as a JSON backup so a new phone
// or a cleared browser never means lost history.

import { openDB, unwrap, type DBSchema, type IDBPDatabase } from 'idb'
import { initialProgress } from '../program/progression'
import { firstPlace } from '../program/session'
import {
  DEFAULT_SETTINGS,
  type BackupFile,
  type BodyStat,
  type ExerciseProgress,
  type SessionLog,
  type Settings,
  type WorkoutPlace,
} from './types'

interface IronLadderDB extends DBSchema {
  sessions: { key: string; value: SessionLog }
  progress: { key: string; value: ExerciseProgress }
  bodyStats: { key: string; value: BodyStat }
  meta: { key: string; value: unknown }
}

const DB_NAME = 'iron-ladder'
const DB_VERSION = 1

/** How long the device gets to open, read or write the database before that counts as failed. */
const ANSWER_MS = 10_000

/** Fail `work` if it takes too long — Safari can leave a request unanswered for good. */
function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error('This device’s storage didn’t answer. Close other tabs with the app, then reload.')
      err.name = 'TimeoutError'
      reject(err)
    }, ANSWER_MS)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

type DB = IDBPDatabase<IronLadderDB>
let dbPromise: Promise<DB> | null = null

/** The open connection — or a new one, if it was lost or never came about. */
function getDB(): Promise<DB> {
  if (dbPromise) return dbPromise
  const opening = openDB<IronLadderDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('progress')) {
        db.createObjectStore('progress', { keyPath: 'exerciseId' })
      }
      if (!db.objectStoreNames.contains('bodyStats')) {
        db.createObjectStore('bodyStats', { keyPath: 'date' })
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta')
      }
    },
    // Another tab needs the database to itself (a newer version of the app).
    blocking: () => drop(),
    // The browser closed it: storage pressure, a crash, a long sleep.
    terminated: () => drop(),
  })
  const drop = () => {
    if (dbPromise === db) dbPromise = null
    opening.then((c) => c.close()).catch(() => {})
  }
  const db = withTimeout(opening)
  db.catch(drop)
  dbPromise = db
  return db
}

/** Run `work` on the database, once more on a new connection if this one turns out to be dead. */
async function onDB<T>(work: (db: DB) => Promise<T>): Promise<T> {
  const connection = getDB()
  try {
    return await work(await connection)
  } catch (err) {
    // What browsers throw on a closed (or, in Safari, a lost) connection, and
    // withTimeout on one that has stopped answering.
    const { name } = err as { name?: string }
    if (name !== 'InvalidStateError' && name !== 'UnknownError' && name !== 'TimeoutError') throw err
    if (dbPromise === connection) dbPromise = null
    void connection.then((db) => db.close()).catch(() => {})
    return work(await getDB())
  }
}

const STORES = ['sessions', 'progress', 'bodyStats', 'meta'] as const
type StoreName = (typeof STORES)[number]

// ---------- one live tab ----------
//
// Each tab holds the whole log in memory and saves it from there, so two of
// them would overwrite each other. The last one opened is the live one: it puts
// its name in the database, and every write checks that name in its own
// transaction. That holds without any messages between tabs; they only let the
// older tab say so straight away.

const TAB = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
/** This tab has put its name in the database. */
let claimed = false
const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DB_NAME) : null
let onTakenOver = () => {}

const isOther = (owner: unknown) => claimed && owner !== undefined && owner !== TAB

/** Make this the live tab. What the last one was saving is saved first. */
async function takeOver(): Promise<void> {
  await onDB((db) => db.put('meta', TAB, 'owner'))
  claimed = true
  tabs?.postMessage('taken over')
}

/** Call `then` once another tab is the live one; nothing is saved from here after that. */
export function whenTakenOver(then: () => void): void {
  onTakenOver = then
  const check = () => {
    onDB((db) => db.get('meta', 'owner')).then(
      (owner) => isOther(owner) && onTakenOver(),
      () => {}, // the next write finds out
    )
  }
  if (tabs) tabs.onmessage = check
  // A tab asleep in the background may have missed the message.
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', check)
}

/**
 * Write in one transaction: all of it is saved, or none is. `write` gets the
 * plain stores — a request that fails aborts the transaction, which reports it.
 */
function writeAll(write: (store: (name: StoreName) => IDBObjectStore) => void): Promise<void> {
  return onDB(async (db) => {
    const tx = db.transaction(STORES, 'readwrite')
    const raw = unwrap(tx)
    let reason: unknown
    const owner = raw.objectStore('meta').get('owner')
    owner.onsuccess = () => {
      try {
        if (isOther(owner.result)) {
          onTakenOver()
          throw new Error('Iron Ladder is open in another tab — nothing was changed.')
        }
        write((name) => raw.objectStore(name))
        raw.objectStore('meta').put(TAB, 'owner')
      } catch (err) {
        reason = err
        try {
          raw.abort()
        } catch {
          /* already aborted */
        }
      }
    }
    try {
      // Every later write waits for this one, so it can't be left hanging.
      await withTimeout(tx.done)
    } catch (err) {
      try {
        raw.abort() // timed out: don't let it through after its retry
      } catch {
        /* already over */
      }
      throw reason ?? err
    }
    claimed = true
  })
}

/**
 * Ask the browser to keep our storage durable (resists eviction under pressure).
 * Best-effort; iOS Safari grants it for installed PWAs.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      if (await navigator.storage.persisted()) return true
      return await navigator.storage.persist()
    }
  } catch {
    /* ignore */
  }
  return false
}

export interface AppData {
  sessions: SessionLog[]
  progress: ExerciseProgress[]
  bodyStats: BodyStat[]
  settings: Settings
  activeSession: SessionLog | null
  place: WorkoutPlace | null
}

/** Load everything, seeding fresh state on first run. This becomes the live tab. */
export function loadAll(): Promise<AppData> {
  return withTimeout(readAll())
}

async function readAll(): Promise<AppData> {
  // Storage too full even for that: show the log all the same. The first
  // write that works takes over.
  if (!claimed) await takeOver().catch(() => {})
  const [sessions, stored, bodyStats, storedSettings, activeSession, place] = await onDB((db) => {
    const tx = db.transaction(STORES)
    const meta = tx.objectStore('meta')
    return Promise.all([
      tx.objectStore('sessions').getAll(),
      tx.objectStore('progress').getAll(),
      tx.objectStore('bodyStats').getAll(),
      meta.get('settings') as Promise<Settings | undefined>,
      meta.get('activeSession') as Promise<SessionLog | undefined>,
      meta.get('workoutPlace') as Promise<WorkoutPlace | undefined>,
    ])
  })

  // First run: seed per-exercise progression and default settings.
  const progress = stored.length ? stored : initialProgress()
  const settings = storedSettings ?? { ...DEFAULT_SETTINGS }
  if (!stored.length) await commit([{ progress }])
  if (!storedSettings) await commit([{ settings }])

  return {
    sessions,
    progress,
    bodyStats,
    settings,
    activeSession: activeSession ?? null,
    place: place ?? null,
  }
}

/** Something to save. What is left out stays as it is on the device. */
export interface Change {
  sessions?: SessionLog[]
  deletedSession?: string
  progress?: ExerciseProgress[]
  bodyStat?: BodyStat
  /** The date of the entry. */
  deletedBodyStat?: string
  settings?: Settings
  /** null = no workout open any more. */
  activeSession?: SessionLog | null
  place?: WorkoutPlace | null
}

/**
 * Save changes, in order, in a single transaction — so finishing a workout
 * can't close it on the device without its session being there, too.
 */
export function commit(changes: Change[]): Promise<void> {
  return writeAll((store) => {
    const setMeta = (key: string, value: unknown) => {
      if (value === null) store('meta').delete(key)
      else if (value !== undefined) store('meta').put(value, key)
    }
    for (const c of changes) {
      if (c.deletedSession != null) store('sessions').delete(c.deletedSession)
      for (const s of c.sessions ?? []) store('sessions').put(s)
      for (const p of c.progress ?? []) store('progress').put(p)
      if (c.deletedBodyStat != null) store('bodyStats').delete(c.deletedBodyStat)
      if (c.bodyStat) store('bodyStats').put(c.bodyStat)
      setMeta('settings', c.settings)
      setMeta('activeSession', c.activeSession)
      setMeta('workoutPlace', c.place)
    }
  })
}

// ---------- backup / restore ----------

/** The backup file for this data. A workout in progress is in it; its place isn't. */
export function toBackup(data: Omit<AppData, 'place'>): BackupFile {
  const { sessions, progress, bodyStats, settings, activeSession } = data
  return {
    app: 'iron-ladder',
    version: settings.version ?? 1,
    exportedAt: new Date().toISOString(),
    sessions,
    progress,
    bodyStats,
    settings,
    ...(activeSession ? { activeSession } : {}),
  }
}

const isDate = (iso: unknown) => typeof iso === 'string' && !Number.isNaN(Date.parse(iso))

/**
 * Whether the app can show this session. An exercise it doesn't know is fine
 * (see getExercise); one missing its load or its sets isn't.
 */
function isSession(s: SessionLog): boolean {
  return (
    !!s &&
    typeof s.id === 'string' &&
    isDate(s.startedAt) &&
    (s.completedAt === undefined || isDate(s.completedAt)) &&
    Array.isArray(s.exercises) &&
    s.exercises.every(
      (e) =>
        !!e &&
        typeof e.exerciseId === 'string' &&
        typeof e.weightKg === 'number' &&
        Array.isArray(e.sets) &&
        e.sets.every((x) => !!x && typeof x === 'object'),
    )
  )
}

const isGoals = (goals: Settings['weeklyGoals']) =>
  goals === undefined ||
  (Array.isArray(goals) && goals.every((g) => isDate(g?.from) && typeof g.goal === 'number'))

/** Throw, saying why, unless `file` is a complete backup. */
export function checkBackup(file: BackupFile): void {
  if (!file || file.app !== 'iron-ladder') {
    throw new Error('Not an Iron Ladder backup file.')
  }
  const { sessions, progress, bodyStats, settings, activeSession: open } = file
  if (
    !Array.isArray(sessions) ||
    !sessions.every(isSession) ||
    !Array.isArray(progress) ||
    !progress.every((p) => typeof p?.exerciseId === 'string' && typeof p.currentWeightKg === 'number') ||
    !Array.isArray(bodyStats) ||
    !bodyStats.every((b) => typeof b?.date === 'string') ||
    typeof settings !== 'object' ||
    settings === null ||
    Array.isArray(settings) ||
    !isGoals(settings.weeklyGoals) ||
    (open != null && (!isSession(open) || !!open.completedAt || !open.exercises.length))
  ) {
    throw new Error('Backup file is incomplete or corrupted — nothing was changed.')
  }
}

export async function importBackup(file: BackupFile): Promise<void> {
  // Validate the whole payload BEFORE touching the database — a malformed
  // file must never be able to wipe existing data.
  checkBackup(file)
  const active = file.activeSession
  // Replace everything wholesale, atomically: any failure aborts the
  // transaction and rolls the clears back.
  await writeAll((store) => {
    store('sessions').clear()
    store('progress').clear()
    store('bodyStats').clear()
    for (const s of file.sessions) store('sessions').put(s)
    for (const p of file.progress) store('progress').put(p)
    for (const b of file.bodyStats) store('bodyStats').put(b)
    store('meta').put(file.settings, 'settings')
    store('meta').delete('activeSession')
    store('meta').delete('workoutPlace')
    if (active) {
      store('meta').put(active, 'activeSession')
      store('meta').put(firstPlace(active), 'workoutPlace')
    }
  })
}

/** Wipe all data and reseed a clean program. */
export function resetAll(): Promise<void> {
  return writeAll((store) => STORES.forEach((name) => store(name).clear()))
}
