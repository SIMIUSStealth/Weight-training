import { useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { relativeDay } from '../program/analytics'
import { setsLogged } from '../program/session'
import { checkBackup } from '../storage/db'
import {
  INCREMENT_OPTIONS,
  formatKg,
  resolveIncrements,
  type Increments,
} from '../program/ladder'
import { consistency, withWeeklyGoal } from '../program/metrics'
import { performBackup, daysSince, hasDataToLose } from '../ui/backup'
import { Modal, Segmented, Stepper } from '../ui/components'
import { Download, Trash, Upload } from '../ui/icons'
import type { BackupFile, SessionLog } from '../storage/types'

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`

/** Restoring and resetting both delete the workout in progress: say so. */
function OpenWorkoutWarning({ open }: { open: SessionLog | null }) {
  if (!open) return null
  return (
    <p className="small" style={{ color: 'var(--danger)', fontWeight: 700 }}>
      The workout you have open ({count(setsLogged(open), 'set')} logged) will be deleted too.
    </p>
  )
}

export function Settings() {
  const settings = useStore((s) => s.settings)
  const updateSettings = useStore((s) => s.updateSettings)
  const getBackup = useStore((s) => s.getBackup)
  const recordBackup = useStore((s) => s.recordBackup)
  const importData = useStore((s) => s.importData)
  const resetEverything = useStore((s) => s.resetEverything)
  const sessions = useStore((s) => s.sessions)
  const bodyStats = useStore((s) => s.bodyStats)
  const progress = useStore((s) => s.progress)
  const activeSession = useStore((s) => s.activeSession)

  const fileRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  // A backup read and checked, waiting for the go-ahead to replace what's here.
  const [toRestore, setToRestore] = useState<BackupFile | null>(null)
  const [showAbout, setShowAbout] = useState(false)

  const backupNow = async () => {
    const res = await performBackup(getBackup())
    if (res === 'cancelled') return
    recordBackup()
    setStatus(res === 'shared' ? 'Backup shared. ✓' : 'Backup downloaded. ✓')
  }

  const lastBackup = daysSince(settings.lastBackupAt)
  const increments = resolveIncrements(settings.increments)
  const setIncrement = (key: keyof Increments, value: number) =>
    updateSettings({ increments: { ...increments, [key]: value } })
  const incrementRows: { key: keyof Increments; name: string; label: string; hint: string }[] = [
    { key: 'dumbbell', name: 'Dumbbell', label: 'Dumbbell rack', hint: 'Gap between dumbbells.' },
    { key: 'barbell', name: 'Barbell', label: 'Barbell', hint: 'Smallest jump (plates on both sides).' },
    { key: 'machine', name: 'Machine and cable', label: 'Machines & cables', hint: 'One pin hole. If a machine differs, set its step on the exercise’s page.' },
    { key: 'assist', name: 'Assisted machine', label: 'Assisted machine', hint: 'Help taken off per level-up (pull-up, dip).' },
  ]

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const json = JSON.parse(text) as BackupFile
      checkBackup(json)
      // A fresh install has nothing to lose: restore straight away.
      if (hasDataToLose({ sessions, bodyStats, activeSession, settings, progress })) setToRestore(json)
      else await restore(json)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not read that file.')
    }
  }

  const restore = async (file: BackupFile) => {
    setToRestore(null)
    try {
      await importData(file)
      setStatus('Backup restored.')
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not restore that file.')
    }
  }

  return (
    <div className="screen fade-in">
      <div className="topbar">
        <div>
          <h1>Settings</h1>
          <div className="sub">Tune the app and look after your data.</div>
        </div>
      </div>

      <div className="eyebrow">Your goal</div>
      <div className="card">
        <div className="row between">
          <div style={{ fontWeight: 700 }}>Workouts per week</div>
          <Stepper
            label="workouts per week"
            value={consistency(settings, sessions).goal}
            min={1}
            max={7}
            onChange={(goal) => updateSettings({ weeklyGoals: withWeeklyGoal(settings, goal) })}
          />
        </div>
        <div className="tiny muted" style={{ marginTop: 10 }}>
          Your streak counts the weeks you reach it. A change starts this week; past weeks keep
          the goal they had.
        </div>
      </div>

      <div className="eyebrow">Rest timer</div>
      <div className="card">
        <div className="row between">
          <div>
            <div style={{ fontWeight: 700 }}>Between sets</div>
            <div className="tiny faint">Sessions A &amp; B set their own (60–90 s).</div>
          </div>
          <Stepper
            label="rest between sets"
            value={settings.restSeconds}
            min={30}
            max={210}
            step={15}
            unit="s"
            onChange={(v) => updateSettings({ restSeconds: v })}
          />
        </div>
        <div className="divider" />
        <div className="row between">
          <div style={{ fontWeight: 700 }}>Alert when rest ends</div>
          <div style={{ width: 130 }}>
            <Segmented
              label="Alert when rest ends"
              value={settings.restAlert ? 'on' : 'off'}
              onChange={(v) => updateSettings({ restAlert: v === 'on' })}
              options={[
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off' },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="eyebrow">During a workout</div>
      <div className="card">
        <div className="row between">
          <div>
            <div style={{ fontWeight: 700 }}>Keep the screen on</div>
            <div className="tiny faint">So the rest timer stays in view between sets.</div>
          </div>
          <div style={{ width: 130, flexShrink: 0 }}>
            <Segmented
              label="Keep the screen on"
              value={settings.keepAwake === false ? 'off' : 'on'}
              onChange={(v) => updateSettings({ keepAwake: v === 'on' })}
              options={[
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off' },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="eyebrow">Gym equipment</div>
      <div className="card">
        <div className="tiny faint" style={{ marginBottom: 12 }}>
          The weight steps your gym has — level-ups move exactly one step.
        </div>
        {incrementRows.map((row, i) => (
          <div key={row.key}>
            {i > 0 && <div className="divider" />}
            <div className="row between" style={{ gap: 12 }}>
              <div>
                <div style={{ fontWeight: 700 }}>{row.label}</div>
                <div className="tiny faint">{row.hint}</div>
              </div>
              <div style={{ width: INCREMENT_OPTIONS[row.key].length * 56, flexShrink: 0 }}>
                <Segmented
                  label={`${row.name} step`}
                  value={String(increments[row.key])}
                  onChange={(v) => setIncrement(row.key, Number(v))}
                  options={INCREMENT_OPTIONS[row.key].map((kg) => ({
                    value: String(kg),
                    label: formatKg(kg).replace(' kg', ''),
                    say: formatKg(kg),
                  }))}
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="eyebrow">Backup &amp; data</div>
      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <div className="small muted">Last backed up</div>
          <div
            className="small"
            style={{
              fontWeight: 700,
              color:
                lastBackup == null || lastBackup >= 7
                  ? 'var(--accent-ink)'
                  : 'var(--success)',
            }}
          >
            {settings.lastBackupAt ? relativeDay(settings.lastBackupAt) : 'never'}
          </div>
        </div>
        <div className="small muted" style={{ marginBottom: 12 }}>
          Your data lives on this device. Back up weekly — on iPhone, tap below
          and choose <strong>Mail</strong> to email it to yourself, or{' '}
          <strong>Save to Files</strong> for iCloud.
        </div>
        <button className="btn btn-primary btn-block" onClick={backupNow}>
          <Download size={18} /> Back up now
        </button>
        <button
          className="btn btn-block"
          style={{ marginTop: 10 }}
          onClick={() => fileRef.current?.click()}
        >
          <Upload size={18} /> Restore from a backup
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden-input"
          onChange={onFile}
        />
        {status && (
          <div className="tiny" style={{ marginTop: 10, color: 'var(--info)' }}>
            {status}
          </div>
        )}
      </div>

      <div className="eyebrow">The program</div>
      <button
        className="btn btn-block btn-ghost"
        style={{ justifyContent: 'space-between' }}
        onClick={() => setShowAbout((v) => !v)}
      >
        <span>How progression works</span>
        <span className="faint">{showAbout ? 'hide' : 'show'}</span>
      </button>
      {showAbout && (
        <div className="card fade-in" style={{ marginTop: 10 }}>
          <p className="small" style={{ marginTop: 0 }}>
            <strong>Double progression.</strong> Each session, add reps toward the
            top of the range on every set. Once all three sets hit the top, the app
            moves you up one step — the next plate, dumbbell, pin or kettlebell.
            Reps drop after a jump — work them back up, then climb again.
          </p>
          <p className="small">
            <strong>Bodyweight lifts.</strong> Pull-ups and dips climb from the
            assisted machine (minus kg) to bodyweight to added weight on a belt.
            Pairs and the core triplet are done alternating: one set of each, rest,
            round again.
          </p>
          <p className="small">
            <strong>Effort drives growth.</strong> Take each working set to roughly
            1–3 reps short of failure. Keep form strict — a rep only counts if it
            looks like the cue.
          </p>
          <p className="small">
            <strong>Raw materials.</strong> Protein 1.6–2.2 g/kg/day, a slight
            calorie surplus, and 7–9 h sleep. Reassess the whole plan every 8–12
            weeks.
          </p>
          <p className="small muted" style={{ marginBottom: 0 }}>
            3 sessions/week on non-consecutive days · 40–60 min of strength work ·
            three pairs + a core triplet, isolations as extras.
          </p>
        </div>
      )}

      <div className="eyebrow">Danger zone</div>
      <button
        className="btn btn-danger btn-block"
        onClick={() => setConfirmReset(true)}
      >
        <Trash size={18} /> Reset all data
      </button>
      <div className="tiny faint" style={{ textAlign: 'center', margin: '18px 0' }}>
        Iron Ladder · {sessions.length} sessions · build {__BUILD__}
      </div>

      {toRestore && (
        <Modal title="Replace everything on this device?" onClose={() => setToRestore(null)}>
          <p className="small muted" style={{ marginTop: 0 }}>
            The backup{' '}
            {toRestore.exportedAt ? `from ${relativeDay(toRestore.exportedAt)} ` : ''}has{' '}
            <strong>{count(toRestore.sessions.length, 'session')}</strong>. It replaces your{' '}
            {sessions.length > 0 && (
              <>
                <strong>{count(sessions.length, 'session')}</strong>,{' '}
              </>
            )}
            current loads, body stats, weekly plan and settings. This can&rsquo;t be undone.
          </p>
          {activeSession && (
            <p className="small" style={{ color: 'var(--danger)', fontWeight: 700 }}>
              The workout you have open ({count(setsLogged(activeSession), 'set')} logged) will be{' '}
              {toRestore.activeSession ? 'replaced by the one open in the backup' : 'deleted too'}.
            </p>
          )}
          {toRestore.activeSession && (
            <p className="small muted">
              The backup has a workout still open, with{' '}
              {count(setsLogged(toRestore.activeSession), 'set')} logged. You can carry on with it.
            </p>
          )}
          <button className="btn btn-danger btn-block" onClick={() => void restore(toRestore)}>
            Replace with the backup
          </button>
          <button
            className="btn btn-block"
            style={{ marginTop: 8 }}
            onClick={() => setToRestore(null)}
          >
            Cancel
          </button>
        </Modal>
      )}

      {confirmReset && (
        <Modal title="Reset everything?" onClose={() => setConfirmReset(false)}>
          <p className="small muted" style={{ marginTop: 0 }}>
            This deletes all sessions, progress and body stats, and starts the
            routine fresh from its starting weights. Consider exporting a backup
            first.
          </p>
          <OpenWorkoutWarning open={activeSession} />
          <button
            className="btn btn-danger btn-block"
            onClick={async () => {
              try {
                await resetEverything()
                setStatus('All data reset.')
              } catch (err) {
                setStatus(`Nothing was reset: ${(err as Error).message}`)
              }
              setConfirmReset(false)
            }}
          >
            Yes, reset everything
          </button>
        </Modal>
      )}
    </div>
  )
}
