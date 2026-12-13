// Catálogo de estilos de mapa base (vector, para MapLibre). SIN credenciales: solo estilos públicos sin clave.
// Distingue: FUENTE de datos (OpenStreetMap, ODbL) · PROVEEDOR de tiles/estilo (CARTO, OpenFreeMap) · ESTILO visual · MOTOR (MapLibre).
// Comparación, límites y costes: docs/UI_CATALOG.md (sección GEO). MapTiler/Mapbox exigen clave: no están aquí (ver docs).

export type MapStyleOption = {
  id: string
  label: string
  provider: 'CARTO' | 'OpenFreeMap'
  tone: 'dark' | 'light'
  url: string
}

export const MAP_STYLES: readonly MapStyleOption[] = [
  { id: 'ofm-dark', label: 'OpenFreeMap Dark', provider: 'OpenFreeMap', tone: 'dark', url: 'https://tiles.openfreemap.org/styles/dark' },
  { id: 'ofm-fiord', label: 'OpenFreeMap Fiord', provider: 'OpenFreeMap', tone: 'dark', url: 'https://tiles.openfreemap.org/styles/fiord' },
  { id: 'ofm-positron', label: 'OpenFreeMap Positron', provider: 'OpenFreeMap', tone: 'light', url: 'https://tiles.openfreemap.org/styles/positron' },
  { id: 'ofm-liberty', label: 'OpenFreeMap Liberty', provider: 'OpenFreeMap', tone: 'light', url: 'https://tiles.openfreemap.org/styles/liberty' },
  { id: 'carto-dark', label: 'CARTO Dark Matter', provider: 'CARTO', tone: 'dark', url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' },
  { id: 'carto-light', label: 'CARTO Positron', provider: 'CARTO', tone: 'light', url: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json' },
]

export const styleById = (id: string): MapStyleOption => MAP_STYLES.find((s) => s.id === id) ?? MAP_STYLES[0]

/** Estilo por defecto de `/mapa` según el tema (CARTO, el proveedor actual). */
export const DEFAULT_STYLE_BY_THEME = { light: 'carto-light', dark: 'carto-dark' } as const
