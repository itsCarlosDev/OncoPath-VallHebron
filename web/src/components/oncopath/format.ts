import type { OncoPathExplore } from '@/lib/oncopathApi'

const n = new Intl.NumberFormat('es-ES')

export const gapText = (g?: OncoPathExplore['variants'][number]['gaps_days'][number]) =>
  g?.median == null ? 'Sin intervalo' : `${n.format(g.median)} d [${g.q1 == null ? '—' : n.format(g.q1)}–${g.q3 == null ? '—' : n.format(g.q3)}], n=${g.n}`
