import { useEffect, useMemo } from 'react'
import {
  BufferAttribute, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, PlaneGeometry, RGBAFormat,
  SRGBColorSpace,
} from 'three'
import { DEFAULT_GROUND_STYLE, DISTANCE_RANGE, GROUND_PALETTE, groundTexture, type GroundGrid } from './campusGround'
import { noRaycast } from './raycast'

/** El anillo exterior se estira para que el borde del terreno quede dentro de la niebla. */
const SKIRT = 6

const glsl = (rgb: readonly number[]) => {
  const c = new Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, SRGBColorSpace)
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
}
const f = (n: number) => n.toFixed(2)

/**
 * Material del terreno: el color del jardín viene de la textura y el pavimento perimetral se recorta en el shader con el
 * campo de distancias del canal alfa, con antialiasing por derivadas (bordillos nítidos de cerca y de lejos).
 */
function createTerrainMaterial(map: DataTexture): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ map, roughness: 0.96, metalness: 0 })
  const s = DEFAULT_GROUND_STYLE
  const P = GROUND_PALETTE
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float gd = diffuseColor.a * ${f(DISTANCE_RANGE)};
        float gr = length(vGround);
        float campus = 1.0 - smoothstep(${f(s.campusRadius * 0.8)}, ${f(s.campusRadius * 1.2)}, gr);
        float width = mix(${f(s.paving)}, ${f(s.pavingCampus)}, campus);
        float aa = max(fwidth(gd), 0.03);
        float pave = 1.0 - smoothstep(width - aa, width + aa, gd);
        float curb = pave * smoothstep(width - 0.6 - aa, width - 0.6 + aa, gd);
        vec3 paving = mix(${glsl(P.paving)}, ${glsl(P.pavingCampus)}, campus);
        vec3 ground = mix(diffuseColor.rgb, paving, pave);
        ground = mix(ground, ${glsl(P.curb)}, curb);
        float haze = smoothstep(${f(s.fadeStart)}, ${f(s.fadeEnd)}, gr) * 0.85;
        diffuseColor.rgb = mix(ground, ${glsl(P.distant)}, haze * pave);
        diffuseColor.a = 1.0;`,
      )
  }
  material.customProgramCacheKey = () => 'crowdflow-campus-ground-v1'
  return material
}

/**
 * Terreno ilustrativo del entorno, en el marco del modelo. La cota sigue la base de los edificios y deja libre la zona
 * editable (`sample`). El color procede de la rejilla de huellas: pavimento perimetral, jardín y tierra seca.
 */
export function CampusTerrain({ sample, grid, extent, segments = 192 }: {
  sample: (x: number, z: number) => number
  grid: GroundGrid
  extent: number
  segments?: number
}) {
  const geometry = useMemo(() => {
    const plane = new PlaneGeometry(extent * 2, extent * 2, segments, segments)
    plane.rotateX(-Math.PI / 2)
    const pos = plane.getAttribute('position')
    const uv = new Float32Array(pos.count * 2)
    const span = grid.size * grid.cell
    for (let i = 0; i < pos.count; i++) {
      const col = i % (segments + 1)
      const row = Math.floor(i / (segments + 1))
      const edge = col === 0 || row === 0 || col === segments || row === segments
      const x = pos.getX(i)
      const z = pos.getZ(i)
      pos.setXYZ(i, edge ? x * SKIRT : x, sample(x, z), edge ? z * SKIRT : z)
      uv[i * 2] = (x - grid.origin[0]) / span
      uv[i * 2 + 1] = (z - grid.origin[1]) / span
    }
    plane.setAttribute('uv', new BufferAttribute(uv, 2))
    plane.computeVertexNormals()
    plane.computeBoundingSphere()
    return plane
  }, [extent, grid, sample, segments])
  useEffect(() => () => geometry.dispose(), [geometry])

  const material = useMemo(() => {
    const map = new DataTexture(groundTexture(grid), grid.size, grid.size, RGBAFormat)
    map.colorSpace = SRGBColorSpace
    map.magFilter = LinearFilter
    map.minFilter = LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.anisotropy = 8
    map.needsUpdate = true
    return createTerrainMaterial(map)
  }, [grid])
  useEffect(() => () => {
    material.map?.dispose()
    material.dispose()
  }, [material])

  return <mesh geometry={geometry} material={material} receiveShadow raycast={noRaycast} matrixAutoUpdate={false} />
}
