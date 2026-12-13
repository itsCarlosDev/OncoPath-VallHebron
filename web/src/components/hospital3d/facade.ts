// Material procedural de fachadas y cubiertas (sin UV ni imágenes). Cada vértice lleva el atributo `facade`:
//   x = altura sobre la base de su edificio (m), y = altura del edificio (m), z = altura de planta (m),
//   w = familia de fachada (entero, ver FACADE_STYLES) + semilla 0..1 en la parte fraccionaria.
// La familia y las plantas proceden de OSM. Ritmos, colores y detalles son una interpretación ilustrativa.
import { Color, MeshStandardMaterial } from 'three'

/** Colores en sRGB; el shader los recibe en lineal (espacio de trabajo de three). */
const SRGB = {
  campusA: '#e9e6df', campusB: '#d9d7d1', campusFin: '#f4f2ec',
  brickA: '#a07563', brickB: '#ab8371',
  civicA: '#d8ccb4', civicB: '#c9b99c',
  resA: '#e6d7bd', resB: '#d6bd99', resC: '#e8e2d6', resD: '#c7a990',
  service: '#bdbab3',
  glassCampus: '#5d7686', glassWarm: '#4f5a60', blind: '#d9d2c2', frame: '#6c6f71',
  roofA: '#c3c1ba', roofB: '#d2ccbf', roofBrick: '#a99a8a',
}
const lin = (hex: string) => {
  const c = new Color(hex)
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
}
const C = Object.fromEntries(Object.entries(SRGB).map(([k, v]) => [k, lin(v)])) as Record<keyof typeof SRGB, string>

const DECL = `
attribute vec4 facade;
varying vec4 vFacade;
varying vec3 vFacadePos;
varying vec3 vFacadeNormal;
`
const FRAG_DECL = `
varying vec4 vFacade;
varying vec3 vFacadePos;
varying vec3 vFacadeNormal;
float facadeGlass = 0.0;
float facadeHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float facadePulse(float a, float b, float x, float w) { return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x); }
`

const FRAGMENT = `
  vec3 fn = normalize(vFacadeNormal);
  float wall = 1.0 - smoothstep(0.35, 0.65, abs(fn.y));
  float styleId = floor(vFacade.w + 0.001);
  float seed = fract(vFacade.w);
  float relY = max(vFacade.x, 0.0);
  float bh = max(vFacade.y, 1.0);
  float fh = max(vFacade.z, 2.6);
  vec2 hz = normalize(fn.xz + vec2(1e-5));
  float u = dot(vFacadePos.xz, vec2(-hz.y, hz.x));

  float bay = 3.0;
  vec2 wx = vec2(0.25, 0.75);
  vec2 wy = vec2(0.22, 0.8);
  vec3 wallCol = ${C.resA};
  vec3 glassCol = ${C.glassWarm};
  vec3 roofCol = mix(${C.roofA}, ${C.roofB}, seed);
  float band = 0.0;
  float fins = 0.0;
  if (styleId < 0.5) {
    bay = 1.5; wx = vec2(0.04, 0.96); wy = vec2(0.32, 0.88);
    wallCol = mix(${C.campusA}, ${C.campusB}, seed); glassCol = ${C.glassCampus}; band = 1.0; fins = 1.0;
  } else if (styleId < 1.5) {
    bay = 2.4; wx = vec2(0.22, 0.78); wy = vec2(0.26, 0.84);
    wallCol = mix(${C.brickA}, ${C.brickB}, seed); glassCol = ${C.glassCampus}; roofCol = ${C.roofBrick}; band = 1.0;
  } else if (styleId < 2.5) {
    bay = 2.1; wx = vec2(0.3, 0.7); wy = vec2(0.16, 0.86);
    wallCol = mix(${C.civicA}, ${C.civicB}, seed); band = 1.0;
  } else if (styleId < 3.5) {
    bay = 2.9 + seed * 0.7;
    float pick = fract(seed * 7.31);
    wallCol = pick < 0.3 ? ${C.resA} : pick < 0.55 ? ${C.resB} : pick < 0.8 ? ${C.resC} : ${C.resD};
  } else {
    bay = 6.0; wx = vec2(0.08, 0.92); wy = vec2(0.66, 0.88);
    wallCol = ${C.service}; roofCol = ${C.roofA} * 0.95;
  }

  vec2 g = vec2(u / bay, relY / fh);
  vec2 cell = fract(g);
  vec2 fw = max(fwidth(g), vec2(1e-4));
  float floorIdx = floor(g.y);
  // Planta baja más acristalada en el campus y equipamientos.
  if (floorIdx < 0.5 && styleId < 2.5) wy = vec2(0.1, 0.9);
  // Filtrado por eje: cuando un eje del patrón ocupa menos de unos píxeles, su pulso se sustituye por su cobertura media.
  // Así, de lejos, la fachada conserva las bandas de planta y pierde solo el detalle fino (sin moiré ni fachadas lisas).
  vec2 far2 = smoothstep(vec2(0.14), vec2(0.42), fw);
  float px = mix(facadePulse(wx.x, wx.y, cell.x, fw.x), wx.y - wx.x, far2.x);
  float py = mix(facadePulse(wy.x, wy.y, cell.y, fw.y), wy.y - wy.x, far2.y);
  float win = px * py;
  // Sin ventanas en el peto ni en los muros muy bajos; algunas crujías ciegas en vivienda (escaleras, medianeras).
  float parapet = smoothstep(bh - 1.0, bh - 0.8, relY);
  win *= 1.0 - parapet;
  win *= step(1.2, bh);
  // Aleatoriedad por ventana ligada a la posición en el mundo, no a la pieza: las piezas OSM coplanarias coinciden.
  float rnd = facadeHash(floor(g) + styleId * 17.0);
  if (styleId > 2.5 && styleId < 3.5) win *= step(0.12, facadeHash(vec2(floor(g.x), styleId * 31.0)));

  // Forjados marcados y aletas verticales cada cuatro módulos en los edificios del campus.
  float slab = band * mix(facadePulse(-0.02, 0.07, cell.y, fw.y), 0.09, far2.y);
  float fin = fins * mix(facadePulse(0.0, 0.05, fract(g.x / 4.0), fw.x / 4.0), 0.05, smoothstep(0.14, 0.42, fw.x / 4.0));
  // Las variaciones por ventana (estores, tono del vidrio) se apagan con la distancia para no centellear.
  float detail = 1.0 - max(far2.x, far2.y);
  vec3 glass = mix(glassCol, ${C.blind}, step(0.72, rnd) * 0.55 * detail);
  glass *= 1.0 + (0.3 * facadeHash(floor(g) + 3.0) - 0.15) * detail;
  vec3 col = mix(wallCol, glass, win);
  col = mix(col, wallCol * 0.9, slab * (1.0 - win));
  col = mix(col, ${C.campusFin}, fin);
  col = mix(col, wallCol * 1.06, parapet);
  // Oclusión de contacto: el pie de la fachada se oscurece ligeramente.
  col *= mix(0.78, 1.0, smoothstep(0.0, 3.5, relY));

  // Cubiertas: grano fino de 2 m que se apaga con la distancia (sin bloques ni centelleo).
  vec2 gritUv = vFacadePos.xz * 0.5;
  float grit = (facadeHash(floor(gritUv)) - 0.5) * 0.08 * (1.0 - smoothstep(0.25, 0.8, max(fwidth(gritUv).x, fwidth(gritUv).y)));
  vec3 roof = roofCol * (0.97 + grit);
  diffuseColor.rgb = mix(roof, col, wall);
  facadeGlass = win * wall;
`

/**
 * Material de edificios: ritmo de fachada por familia y plantas OSM, vidrio con reflejo discreto (necesita
 * `scene.environment` para reflejar) y cubiertas de grava. Sin el atributo `facade` el shader usa valores neutros.
 */
export function createFacadeMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.86, metalness: 0, envMapIntensity: 0.9 })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${DECL}`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vFacade = facade;
        vFacadePos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vFacadeNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_DECL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.14, facadeGlass);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.6, facadeGlass);')
  }
  material.customProgramCacheKey = () => 'crowdflow-facade-v2'
  return material
}
