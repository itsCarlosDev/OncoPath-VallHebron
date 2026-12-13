import type { SceneEntity, SceneV2 } from '../types.ts'

export const VALL_HEBRON_PRESET_ID = 'vall-hebron'
export const VALL_HEBRON_SLOT = 'vall-d-hebron'

function entity(
  id: string, archetype: string, name: string, x: number, z: number,
  options: Partial<Pick<SceneEntity, 'scale' | 'rotationY' | 'params'>> = {},
): SceneEntity {
  return { id, archetype, name, description: '', position: [x, 0, z], scale: 1, rotationY: 0, params: {}, ...options }
}

export const vallHebron: SceneV2 = {
  version: 2,
  name: "Vall d'Hebron",
  seed: 2026,
  environment: {
    theme: VALL_HEBRON_PRESET_ID,
    palette: { sky: '#e9eff7', ground: '#a5b09d', accent: '#227e78' },
    ground: {
      color: '#a5b09d',
      patches: [
        { id: 'campus-walk', shape: 'rect', center: [0, 0], size: [9, 84], color: '#d8d3c4' },
        { id: 'campus-crossing', shape: 'rect', center: [-19.75, 0], size: [30.5, 7], color: '#d8d3c4' },
        { id: 'campus-crossing-east', shape: 'rect', center: [19.75, 0], size: [30.5, 7], color: '#d8d3c4' },
        { id: 'campus-rest-north', shape: 'rect', center: [-12, -13], size: [8, 6], color: '#d8d3c4' },
        { id: 'campus-rest-south', shape: 'rect', center: [-12, 13], size: [8, 6], color: '#d8d3c4' },
      ],
    },
    light: { ambientColor: '#ffffff', ambientIntensity: 1.2, sunColor: '#fff7e9', sunIntensity: 2.2, direction: [-0.5, -1, -0.3] },
    fog: { color: '#e9eff7', near: 160, far: 900, density: 0 },
    camera: { target: [0, 1, 0], distance: 110, polar: 0.93, azimuth: 0.55 },
  },
  entities: [
    entity('campus-tree-1', 'tree', 'Árbol junto al banco norte', -17, -14, { params: { form: 'lush', height: 5 } }),
    entity('campus-tree-2', 'tree', 'Árbol junto al banco sur', -18, 15, { params: { form: 'round', height: 4.5 } }),
    entity('campus-tree-3', 'tree', 'Árbol del paseo', 15, -18, { params: { form: 'round', height: 5 } }),
    entity('campus-tree-4', 'tree', 'Árbol de la plaza', 17, 14, { params: { form: 'lush', height: 5 } }),
    entity('campus-bench-1', 'bench', 'Banco norte', -12, -13, { rotationY: Math.PI / 2 }),
    entity('campus-bench-2', 'bench', 'Banco sur', -12, 13, { rotationY: Math.PI / 2 }),
    entity('campus-lamp-1', 'lamp', 'Farola norte', 6, -10, { scale: 1.35 }),
    entity('campus-lamp-2', 'lamp', 'Farola sur', 6, 12, { scale: 1.35 }),
    entity('campus-sign', 'sign', 'Señal del paseo', 9, 3, { rotationY: Math.PI / 2, scale: 1.4, params: { text: 'CAMPUS', color: '#227e78' } }),
    entity('campus-visitor-1', 'human', 'Visitante de demostración', -4, -5),
    entity('campus-visitor-2', 'human', 'Visitante de demostración 2', 3, 6),
  ],
  waypoints: [],
  routes: [],
  hotspots: [],
}
