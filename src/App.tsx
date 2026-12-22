import { useEffect, useState } from 'react'
import { useStore, type Tab } from './store/useStore'
import { Today } from './screens/Today'
import { Progress } from './screens/Progress'
import { History } from './screens/History'
import { Settings } from './screens/Settings'
import { Stretch } from './screens/Stretch'
import { Workout } from './overlays/Workout'
import { ExerciseDetail } from './overlays/ExerciseDetail'
import { SessionDetail } from './overlays/SessionDetail'
import { Summary } from './overlays/Summary'
import { DayPlanView } from './overlays/DayPlanView'
import { performBackup } from './ui/backup'
import { Alert, Chart, Gear, History as HistoryIcon, Home, Reach, X } from './ui/icons'

const TABS: { id: Tab; label: string; Icon: typeof Home }[] = [
  { id: 'today', label: 'Today', Icon: Home },
  { id: 'progress', label: 'Progress', Icon: Chart },
  { id: 'history', label: 'History', Icon: HistoryIcon },
  { id: 'stretch', label: 'Stretch', Icon: Reach },
  { id: 'settings', label: 'Settings', Icon: Gear },
]

export default function App() {
  const loaded = useStore((s) => s.loaded)
  const init = useStore((s) => s.init)
  const tab = useStore((s) => s.tab)
  const setTab = useStore((s) => s.setTab)
  const overlay = useStore((s) => s.overlay)
  const saveError = useStore((s) => s.saveError)
  const dismissSaveError = useStore((s) => s.dismissSaveError)
  const getBackup = useStore((s) => s.getBackup)
  const recordBackup = useStore((s) => s.recordBackup)
  const retrySave = useStore((s) => s.retrySave)
  const takenOver = useStore((s) => s.takenOver)
  const [initError, setInitError] = useState<Error | null>(null)

  useEffect(() => {
    init().catch((err) => setInitError(err instanceof Error ? err : new Error(String(err))))
  }, [init])

  if (takenOver) return <TakenOver />
  if (initError) throw initError // to the ErrorBoundary: a way out instead of a spinner

  if (!loaded) {
    return (
      <div className="app">
        <div className="spinner" />
      </div>
    )
  }

  return (
    <div className="app">
      {tab === 'today' && <Today />}
      {tab === 'progress' && <Progress />}
      {tab === 'history' && <History />}
      {tab === 'stretch' && <Stretch />}
      {tab === 'settings' && <Settings />}

      <nav className="bottom-nav">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={'nav-btn' + (tab === id ? ' active' : '')}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setTab(id)}
          >
            <Icon size={22} />
            {label}
          </button>
        ))}
      </nav>

      {overlay?.name === 'workout' && <Workout />}
      {overlay?.name === 'exercise' && (
        <ExerciseDetail exerciseId={overlay.exerciseId} />
      )}
      {overlay?.name === 'session' && <SessionDetail sessionId={overlay.sessionId} />}
      {overlay?.name === 'summary' && <Summary summary={overlay.summary} />}
      {overlay?.name === 'day' && <DayPlanView weekday={overlay.weekday} />}

      {/* a write to the device failed — the log is still in memory: get it out */}
      {saveError && (
        <div className="save-error" role="alert">
          <Alert size={18} />
          <span className="grow">{saveError}</span>
          <button className="icon-btn" onClick={dismissSaveError} aria-label="dismiss">
            <X size={16} />
          </button>
          <div className="row">
            <button className="btn btn-sm" onClick={retrySave}>
              Try again
            </button>
            <button
              className="btn btn-sm"
              onClick={async () => {
                const res = await performBackup(getBackup())
                // Saving that date also tries the rest again; the banner says how it went.
                if (res !== 'cancelled') recordBackup()
              }}
            >
              Back up
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** The app was opened in another tab, which is the one that saves from now on. */
function TakenOver() {
  const saveError = useStore((s) => s.saveError)
  const getBackup = useStore((s) => s.getBackup)
  return (
    <div className="app">
      <div className="screen" style={{ paddingTop: 'calc(var(--safe-top) + 48px)' }}>
        <h1 style={{ marginBottom: 6 }}>Iron Ladder is open in another tab</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          It runs in one tab at a time, so that two don&rsquo;t overwrite each other.{' '}
          {saveError
            ? 'Your latest changes in this tab couldn’t be saved: back them up before you go on.'
            : 'What you logged here is there too.'}
        </p>
        <button className="btn btn-primary btn-block btn-lg" onClick={() => window.location.reload()}>
          Use it here
        </button>
        {saveError && (
          <button
            className="btn btn-block"
            style={{ marginTop: 10 }}
            onClick={() => void performBackup(getBackup())}
          >
            Back up what this tab couldn&rsquo;t save
          </button>
        )}
      </div>
    </div>
  )
}
