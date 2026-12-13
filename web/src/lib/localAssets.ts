// Recursos que no se distribuyen (docs/ASSETS.md). Sin ellos la interfaz no los pide; con ellos no cambia nada.
// Los valores los define vite.config.ts; en las pruebas de Node no existen y se asume que están.
export const HAS_BRAND = typeof __HAS_BRAND__ === 'undefined' || __HAS_BRAND__
export const HAS_NODY = typeof __HAS_NODY__ === 'undefined' || __HAS_NODY__
export const HAS_VH2 = typeof __HAS_VH2__ === 'undefined' || __HAS_VH2__
