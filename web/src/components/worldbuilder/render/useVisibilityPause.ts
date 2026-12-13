import { useEffect, useState } from 'react'

export function useVisibilityPause(paused = false): boolean {
  const [hidden, setHidden] = useState(
    typeof document !== 'undefined' && document.hidden,
  )
  useEffect(() => {
    const update = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return paused || hidden
}
