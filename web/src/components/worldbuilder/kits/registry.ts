import { createRegistry } from '../core/index.ts'
import { allArchetypes } from './index.ts'

export function createWorldBuilderRegistry() {
  const registry = createRegistry()
  for (const archetype of allArchetypes) registry.register(archetype)
  return registry
}
