/**
 * Recursos locales del NodyHero (variante A aprobada). Los genera `tools/nody_art/render_hero.py --pack web/public/nody/hero`:
 * `full` (1024 px, para el Nody grande: bienvenida, tutorial) y `small` (256 px, el MISMO arte reducido, para el dock a 44-64 px CSS).
 */
export type HeroPackName = 'full' | 'small'
export const HERO_BASE: Record<HeroPackName, string> = { full: '/nody/hero/', small: '/nody/hero-s/' }
export const heroPoster = (pack: HeroPackName) => `${HERO_BASE[pack]}poster.webp`
export const HERO_POSTER = heroPoster('full')
export const HERO_LAYERS = ['body', 'specular', 'front-glass', 'lobe-left', 'lobe-right'] as const
/** Por debajo de este lado (px CSS) basta el paquete pequeño: a @2x son ≤ 192 px físicos frente a texturas de 256. */
export const SMALL_PACK_MAX_SIZE = 96
export const packFor = (size: number): HeroPackName => (size <= SMALL_PACK_MAX_SIZE ? 'small' : 'full')
