import type { Quality } from '../core/types.ts'

export type QualityProfile = {
  quality: Quality
  maxDpr: number
  shadows: boolean
  shadowMapSize: number
  antialias: boolean
  lights: number
  planQuality: Quality
  fogFar: number
  maxAnimated: number
}

const profiles: Record<Quality, QualityProfile> = {
  low: {
    quality: 'low',
    maxDpr: 1,
    shadows: false,
    shadowMapSize: 0,
    antialias: false,
    lights: 1,
    planQuality: 'low',
    fogFar: 50,
    maxAnimated: 16,
  },
  medium: {
    quality: 'medium',
    maxDpr: 1.5,
    shadows: true,
    shadowMapSize: 1024,
    antialias: true,
    lights: 2,
    planQuality: 'medium',
    fogFar: 72,
    maxAnimated: 48,
  },
  high: {
    quality: 'high',
    maxDpr: 2,
    shadows: true,
    shadowMapSize: 2048,
    antialias: true,
    lights: 3,
    planQuality: 'high',
    fogFar: 100,
    maxAnimated: 96,
  },
}

export function profileFor(
  quality: Quality,
  options: { isMobile?: boolean } = {},
): QualityProfile {
  const source = profiles[quality]
  const mobileDpr = quality === 'high' ? 1.5 : quality === 'medium' ? 1.25 : 1
  return {
    ...source,
    maxDpr: options.isMobile ? Math.min(source.maxDpr, mobileDpr) : source.maxDpr,
  }
}
