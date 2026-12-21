// The rest countdown above the workout's Next button. Past zero it stays, says
// so and counts up, until the next set is logged or it is dismissed.

import { formatSeconds } from '../../program/analytics'
import { Timer } from '../../ui/icons'
import { formatClock, useRestLeft } from './timers'

export function RestBar({
  endsAt,
  planned,
  onClockBack,
  onBump,
  onStop,
}: {
  endsAt: number
  /** The rest's full length in seconds. */
  planned: number
  /** The clock was set back: the end to use instead. */
  onClockBack: (endsAt: number) => void
  onBump: () => void
  onStop: () => void
}) {
  const left = useRestLeft(endsAt, planned, onClockBack)
  const over = left <= 0
  return (
    <div className={'rest-sheet' + (over ? ' over' : '')}>
      <Timer size={22} />
      <div className="grow">
        {over && <div className="rest-over">Rest over</div>}
        <div className="rest-time">{over ? `+${formatClock(-left)}` : formatSeconds(left)}</div>
      </div>
      <span className="sr-only" role="status">
        {over ? 'Rest over' : ''}
      </span>
      <button className="btn btn-sm" onClick={onBump}>
        +15s
      </button>
      <button className="btn btn-sm btn-ghost" onClick={onStop}>
        {over ? 'Dismiss' : 'Skip'}
      </button>
    </div>
  )
}
