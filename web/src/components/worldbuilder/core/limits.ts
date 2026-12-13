export const MAX_SCENE_BYTES = 512 * 1024
export const MAX_ENTITIES = 400
export const MAX_MOVERS = 16
export const MAX_WAYPOINTS = 256
export const MAX_ROUTES = 128
export const MAX_HOTSPOTS = 128
export const MAX_STRING_LENGTH = 2000
export const MAX_ID_LENGTH = 64
export const MAX_ABSOLUTE_VALUE = 1000
export const MAX_VALIDATION_ERRORS = 80
export const MAX_BATCH_OPERATIONS = 200
export const MAX_BATCH_BYTES = 128 * 1024
export const MAX_SLOT_BYTES = MAX_SCENE_BYTES

export const SCENE_LIMITS = {
  maxBytes: MAX_SCENE_BYTES,
  maxEntities: MAX_ENTITIES,
  maxMovers: MAX_MOVERS,
  maxWaypoints: MAX_WAYPOINTS,
  maxRoutes: MAX_ROUTES,
  maxHotspots: MAX_HOTSPOTS,
  maxString: MAX_STRING_LENGTH,
  maxId: MAX_ID_LENGTH,
  maxAbs: MAX_ABSOLUTE_VALUE,
  maxErrors: MAX_VALIDATION_ERRORS,
} as const
