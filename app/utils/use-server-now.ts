import { useEffect, useRef, useState } from 'react'

/**
 * Server-clock seconds, ticking locally between polls. Countdowns use it so a wrong phone clock never
 * changes what the player sees; the server alone decides what is open or closed.
 */
export function useServerNow(serverNow: number | undefined) {
  const base = useRef<{ server: number; local: number } | null>(null)
  useEffect(() => {
    if (serverNow) base.current = { server: serverNow, local: Date.now() / 1000 }
  }, [serverNow])
  const [now, setNow] = useState(() => serverNow ?? Date.now() / 1000)
  useEffect(() => {
    const id = setInterval(() => {
      const b = base.current
      setNow(b ? b.server + (Date.now() / 1000 - b.local) : Date.now() / 1000)
    }, 250)
    return () => clearInterval(id)
  }, [])
  return now
}
