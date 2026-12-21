import { getExercise } from '../program/exercises'
import { localDateKey } from '../program/history'
import { defaultWeeklyPlan } from '../program/plan'
import { defaultProgress } from '../program/progression'
import {
  DEFAULT_SETTINGS,
  type BackupFile,
  type BodyStat,
  type ExerciseProgress,
  type SessionLog,
  type Settings,
} from '../storage/types'

/** What a restore would replace. */
export interface OnDevice {
  sessions: SessionLog[]
  bodyStats: BodyStat[]
  activeSession: SessionLog | null
  settings: Settings
  progress: Record<string, ExerciseProgress>
}

/** Whether a restore would replace anything of yours — false only on a fresh install. */
export function hasDataToLose(d: OnDevice): boolean {
  if (d.sessions.length || d.bodyStats.length || d.activeSession) return true
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const untouched: Settings = { ...DEFAULT_SETTINGS, weeklyPlan: defaultWeeklyPlan() }
  const changed = (Object.keys(d.settings) as (keyof Settings)[]).some(
    (k) => k !== 'lastBackupAt' && !same(d.settings[k], untouched[k]),
  )
  return (
    changed ||
    Object.values(d.progress).some((p) => !same(p, defaultProgress(getExercise(p.exerciseId))))
  )
}

export function backupFilename(b: BackupFile): string {
  return `iron-ladder-backup-${localDateKey(new Date(b.exportedAt))}.json`
}

type BackupResult = 'shared' | 'downloaded' | 'cancelled'

/**
 * Hand the backup to the OS. On iPhone this opens the share sheet, where
 * "Mail" attaches the file (email it to yourself) or "Save to Files" drops it
 * in iCloud Drive. Elsewhere (or if sharing a file isn't supported) it falls
 * back to a normal download.
 *
 * Build the File synchronously and call share() with no awaits before it, so
 * iOS still treats it as part of the originating tap (a gesture requirement).
 */
export async function performBackup(backup: BackupFile): Promise<BackupResult> {
  const json = JSON.stringify(backup, null, 2)
  const name = backupFilename(backup)
  const nav = navigator as Navigator & {
    canShare?: (data?: { files?: File[] }) => boolean
  }

  try {
    const file = new File([json], name, { type: 'application/json' })
    if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      await nav.share({
        files: [file],
        title: 'Iron Ladder backup',
        text: 'My Iron Ladder workout backup.',
      })
      return 'shared'
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return 'cancelled'
    // any other share failure → fall through to download
  }

  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return 'downloaded'
}

/** Whole days since an ISO timestamp, or null if never. */
export function daysSince(iso: string | undefined): number | null {
  if (!iso) return null
  return Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
}
