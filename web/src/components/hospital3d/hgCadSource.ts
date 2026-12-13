// Parte pura (sin three ni DOM) de la geometría del Hospital General derivada del CAD 3D municipal. Ver hgCad.ts.

export const HG_CAD_URL = '/models/vall-hebron/hg-cad-bcn.glb'
export const HG_CAD_ATTRIBUTION = 'Hospital General: CAD 3D © Ajuntament de Barcelona (CC BY 4.0)'

export type HgCadSource = 'cad' | 'osm'

/** ¿Es una pieza del Hospital General en vh2.glb? (la que se oculta cuando se muestra la geometría del CAD). */
export const isHospitalGeneral = (record: { name?: string }): boolean => /^1\s*-\s*Hospital General/i.test(record.name ?? '')

/** Fuente del HG: CAD 3D por defecto; `?hg=osm` vuelve a la geometría original de vh2.glb (reversible). */
export function hgSourceFromUrl(search: string): HgCadSource {
  return new URLSearchParams(search).get('hg') === 'osm' ? 'osm' : 'cad'
}
