import { useState, type ReactNode } from 'react'
import { ChevronRight } from './icons'

/** A quiet row that opens to show more — for what most visits don't need. */
export function Disclosure({
  title,
  sub,
  children,
}: {
  title: string
  sub?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="disclose" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">
          <span className="t">{title}</span>
          {sub && <span className="s">{sub}</span>}
        </span>
        <ChevronRight size={18} className={'turn' + (open ? ' open' : '')} />
      </button>
      {open && children}
    </>
  )
}
