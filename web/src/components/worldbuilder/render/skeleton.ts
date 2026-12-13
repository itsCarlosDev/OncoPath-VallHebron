import type { JointDef, MeshPlan, Pose, SceneEntity, Vec3 } from '../core/types.ts'

export type Transform = Pick<SceneEntity, 'position' | 'rotationY' | 'scale'>

export type SkeletonBuffer = {
  matrices: Float32Array
  joints: Map<string, Float32Array>
  jointLocals: Map<string, Float32Array>
  scratch: Float32Array[]
  resolving: Set<string>
  resolved: Set<string>
}

const ZERO: Vec3 = [0, 0, 0]

function identity(matrix: Float32Array): void {
  matrix.fill(0)
  matrix[0] = 1
  matrix[5] = 1
  matrix[10] = 1
  matrix[15] = 1
}

function multiply(a: Float32Array, b: Float32Array, out: Float32Array): void {
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      const offset = column * 4 + row
      out[offset] = a[row] * b[column * 4]
        + a[4 + row] * b[column * 4 + 1]
        + a[8 + row] * b[column * 4 + 2]
        + a[12 + row] * b[column * 4 + 3]
    }
  }
}

function translation(matrix: Float32Array, x: number, y: number, z: number): void {
  identity(matrix)
  matrix[12] = x
  matrix[13] = y
  matrix[14] = z
}

function euler(matrix: Float32Array, rotation: Vec3): void {
  const [x, y, z] = rotation
  const cosX = Math.cos(x)
  const sinX = Math.sin(x)
  const cosY = Math.cos(y)
  const sinY = Math.sin(y)
  const cosZ = Math.cos(z)
  const sinZ = Math.sin(z)

  matrix[0] = cosY * cosZ
  matrix[1] = cosX * sinZ + sinX * sinY * cosZ
  matrix[2] = sinX * sinZ - cosX * sinY * cosZ
  matrix[3] = 0
  matrix[4] = -cosY * sinZ
  matrix[5] = cosX * cosZ - sinX * sinY * sinZ
  matrix[6] = sinX * cosZ + cosX * sinY * sinZ
  matrix[7] = 0
  matrix[8] = sinY
  matrix[9] = -sinX * cosY
  matrix[10] = cosX * cosY
  matrix[11] = 0
  matrix[12] = 0
  matrix[13] = 0
  matrix[14] = 0
  matrix[15] = 1
}

function jointLocal(
  definition: JointDef,
  delta: Pose[string] | undefined,
  output: Float32Array,
  scratch: Float32Array[],
): void {
  const [px, py, pz] = definition.pivot
  const [dx, dy, dz] = delta?.position ?? ZERO
  const rotation = delta?.rotation ?? ZERO
  translation(scratch[12], px + dx, py + dy, pz + dz)
  euler(scratch[13], rotation)
  translation(scratch[14], -px, -py, -pz)
  multiply(scratch[12], scratch[13], scratch[15])
  multiply(scratch[15], scratch[14], output)
}

export function createSkeletonBuffer(plan: MeshPlan): SkeletonBuffer {
  const joints = new Map(
    Object.keys(plan.joints).map((id) => [id, new Float32Array(16)]),
  )
  return {
    matrices: new Float32Array(plan.parts.length * 16),
    joints,
    jointLocals: new Map(
      Object.keys(plan.joints).map((id) => [id, new Float32Array(16)]),
    ),
    scratch: Array.from({ length: 16 }, () => new Float32Array(16)),
    resolving: new Set(),
    resolved: new Set(),
  }
}

/** Writes column-major world matrices into a reusable buffer in plan.parts order. */
export function computeSkeletonMatrices(
  plan: MeshPlan,
  pose: Pose,
  entity: Transform,
  buffer = createSkeletonBuffer(plan),
  override?: Partial<Transform>,
): Float32Array {
  const position = override?.position ?? entity.position
  const rotationY = override?.rotationY ?? entity.rotationY
  const scale = override?.scale ?? entity.scale
  const scratch = buffer.scratch
  const entityMatrix = scratch[0]
  const rootRotation = scratch[1]

  euler(rootRotation, [0, rotationY, 0])
  entityMatrix.set(rootRotation)
  for (const column of [0, 4, 8]) {
    entityMatrix[column] *= scale
    entityMatrix[column + 1] *= scale
    entityMatrix[column + 2] *= scale
  }
  entityMatrix[12] = position[0]
  entityMatrix[13] = position[1]
  entityMatrix[14] = position[2]
  buffer.resolving.clear()
  buffer.resolved.clear()

  const resolveJoint = (id: string): Float32Array => {
    const output = buffer.joints.get(id)
    const definition = plan.joints[id]
    if (!output || !definition || buffer.resolving.has(id)) return entityMatrix
    if (buffer.resolved.has(id)) return output

    buffer.resolving.add(id)
    const local = buffer.jointLocals.get(id)!
    jointLocal(definition, pose[id], local, scratch)
    const parent = definition.parent ? resolveJoint(definition.parent) : entityMatrix
    multiply(parent, local, output)
    buffer.resolving.delete(id)
    buffer.resolved.add(id)
    return output
  }

  for (const id of Object.keys(plan.joints)) resolveJoint(id)
  writePartMatrices(plan, buffer, entityMatrix)
  return buffer.matrices
}

function writePartMatrices(
  plan: MeshPlan,
  buffer: SkeletonBuffer,
  entityMatrix: Float32Array,
): void {
  const scratch = buffer.scratch
  for (let index = 0; index < plan.parts.length; index++) {
    const part = plan.parts[index]
    const parent = part.joint
      ? buffer.joints.get(part.joint) ?? entityMatrix
      : entityMatrix
    translation(scratch[8], part.position[0], part.position[1], part.position[2])
    euler(scratch[9], part.rotation)
    multiply(scratch[8], scratch[9], scratch[10])
    scaleMatrix(scratch[10], part.size)
    multiply(parent, scratch[10], scratch[11])
    buffer.matrices.set(scratch[11], index * 16)
  }
}

function scaleMatrix(matrix: Float32Array, size: Vec3): void {
  for (let row = 0; row < 3; row++) {
    matrix[row] *= size[0]
    matrix[4 + row] *= size[1]
    matrix[8 + row] *= size[2]
  }
}
