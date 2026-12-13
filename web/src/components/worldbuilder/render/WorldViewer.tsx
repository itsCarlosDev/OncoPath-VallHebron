import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { Canvas, events } from '@react-three/fiber'
import type { WorldViewerProps } from './viewerContract.ts'
import { applyCameraAction, CAMERA_LIMITS, cameraKeyAction, type CameraAction } from './cameraRig.ts'
import { CameraControls } from './CameraControls.tsx'
import { HotspotOverlay } from './HotspotOverlay.tsx'
import { WorldScene } from './WorldScene.tsx'
import type { CameraState, HotspotNodes, WorldBackdrop } from './WorldTypes.ts'
import { profileFor } from './qualityProfile.ts'
import { useVisibilityPause } from './useVisibilityPause.ts'

export default function WorldViewer(props: WorldViewerProps & { backdrop?: WorldBackdrop }) {
  const backdropCamera = props.backdrop?.camera
  const [camera, setCamera] = useState<CameraState>(() => backdropCamera?.home ?? props.scene.environment.camera)
  const [activeView, setActiveView] = useState<string | null>(() => backdropCamera?.views?.[0]?.id ?? null)
  const [status, setStatus] = useState<'ready' | 'fallback' | 'lost'>('ready')
  const isPaused = useVisibilityPause(props.paused)
  const nodes = useRef<HotspotNodes>(new Map())
  const profile = profileFor(props.quality, { isMobile: isMobileDevice() })
  const hotspots = props.hotspotsVisible === false ? [] : props.scene.hotspots
  const [canvasElement, setCanvasElement] = useState<HTMLCanvasElement | null>(null)
  const maxDistance = props.backdrop?.maxDistance ?? CAMERA_LIMITS.maxDistance
  const cameraAction = (action: CameraAction) => {
    setActiveView(action.type === 'reset' ? backdropCamera?.views?.[0]?.id ?? null : null)
    setCamera((current) => applyCameraAction(current, action, props.scene.environment, 96, 96, maxDistance, backdropCamera))
  }
  const onCameraChange = useCallback((value: CameraState) => {
    setActiveView(null)
    setCamera(value)
  }, [])
  const onRendererStatus = props.onRendererStatus

  useEffect(() => {
    if (!canvasElement) return
    const onLost = () => {
      setStatus('lost')
      onRendererStatus?.('lost')
    }
    const onRestored = () => {
      setStatus('ready')
      onRendererStatus?.('ready')
    }
    canvasElement.addEventListener('webglcontextlost', onLost)
    canvasElement.addEventListener('webglcontextrestored', onRestored)
    return () => {
      canvasElement.removeEventListener('webglcontextlost', onLost)
      canvasElement.removeEventListener('webglcontextrestored', onRestored)
    }
  }, [canvasElement, onRendererStatus])

  return (
    <div
      className="worldbuilder-viewer focus-visible:outline focus-visible:outline-inset focus-visible:outline-ring"
      style={viewerStyle}
      tabIndex={props.backdrop ? 0 : undefined}
      aria-label={props.backdrop ? 'Campus 3D. + y − para acercar y alejar. R para restablecer.' : undefined}
      onKeyDown={props.backdrop ? (event) => {
        if (event.target !== event.currentTarget) return
        const action = cameraKeyAction(event.key)
        if (!action) return
        event.preventDefault()
        event.stopPropagation()
        cameraAction(action)
      } : undefined}
    >
      <div className="worldbuilder-canvas-layer" style={canvasLayerStyle}>
        <ViewerErrorBoundary
          onError={() => {
            setStatus('fallback')
            props.onRendererStatus?.('fallback')
          }}
        >
          <Canvas
            events={props.backdrop ? canvasEvents : undefined}
            shadows={profile.shadows ? 'percentage' : false}
            dpr={[1, profile.maxDpr]}
            camera={{ fov: 38, near: props.backdrop?.near ?? 0.1, far: props.backdrop?.far ?? 220 }}
            frameloop={isPaused ? 'never' : 'always'}
            gl={{ antialias: profile.antialias, alpha: false, powerPreference: 'high-performance' }}
            onCreated={({ gl }) => {
              setCanvasElement(gl.domElement)
              setStatus('ready')
              props.onRendererStatus?.('ready')
            }}
            onPointerMissed={() => props.onSelect(null)}
          >
            <CameraControls
              cameraState={camera}
              environment={props.scene.environment}
              setCamera={backdropCamera ? onCameraChange : setCamera}
              maxDistance={maxDistance}
              minDistance={backdropCamera?.bounds.minDistance}
              bounds={backdropCamera?.bounds}
              animate={!!backdropCamera}
              globalKeys={!props.backdrop}
            />
            <WorldScene
              props={props}
              backdrop={props.backdrop}
              hotspotNodes={nodes}
            />
          </Canvas>
        </ViewerErrorBoundary>
      </div>
      <HotspotOverlay
        hotspots={hotspots}
        onHotspot={props.onHotspot}
        nodes={nodes}
      />
      {props.backdrop && props.mode === 'view' && status === 'ready' && (
        <div className="absolute top-3 right-3 z-10 flex flex-col gap-1.5">
          <Button variant="outline" size="icon" aria-label="Acercar" onClick={() => cameraAction({ type: 'zoom', factor: 0.8 })}>
            <Plus aria-hidden="true" />
          </Button>
          <Button variant="outline" size="icon" aria-label="Alejar" onClick={() => cameraAction({ type: 'zoom', factor: 1.25 })}>
            <Minus aria-hidden="true" />
          </Button>
          <Button variant="outline" size="icon" aria-label="Restablecer vista" onClick={() => cameraAction({ type: 'reset' })}>
            <RotateCcw aria-hidden="true" />
          </Button>
        </div>
      )}
      {backdropCamera?.views && props.mode === 'view' && status === 'ready' && (
        <div className="absolute bottom-3 left-3 z-10 flex max-w-[calc(100%-1.5rem)] gap-1 overflow-x-auto rounded-lg border bg-card/90 p-1 shadow-sm backdrop-blur [scrollbar-width:none]" role="group" aria-label="Vistas de cámara">
          {backdropCamera.views.map((view) => (
            <Button
              key={view.id}
              size="sm"
              variant={activeView === view.id ? 'secondary' : 'ghost'}
              aria-pressed={activeView === view.id}
              className="h-7 shrink-0 px-2.5 text-xs"
              onClick={() => {
                setActiveView(view.id)
                setCamera(view.camera)
              }}
            >
              {view.label}
            </Button>
          ))}
        </div>
      )}
      {status !== 'ready' && (
        <div role="status" style={statusStyle}>
          {status === 'lost'
            ? 'Se perdió el contexto gráfico. Recarga la escena para continuar.'
            : 'Vista 3D no disponible en este navegador.'}
        </div>
      )}
    </div>
  )
}

const canvasEvents: typeof events = (store) => ({
  ...events(store),
  compute(event, state) {
    const rect = state.gl.domElement.getBoundingClientRect()
    state.pointer.set(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      -(event.clientY - rect.top) / rect.height * 2 + 1,
    )
    state.raycaster.setFromCamera(state.pointer, state.camera)
  },
})

class ViewerErrorBoundary extends React.Component<{
  children: React.ReactNode
  onError(): void
}, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    this.props.onError()
  }

  render() {
    if (this.state.failed) {
      return <div role="status" style={statusStyle}>Vista 3D no disponible en este navegador.</div>
    }
    return this.props.children
  }
}

function isMobileDevice(): boolean {
  return typeof navigator !== 'undefined'
    && /Android|iPhone|iPad/i.test(navigator.userAgent)
}

const viewerStyle: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  height: '100%',
  minHeight: 0,
  overflow: 'hidden',
}

const canvasLayerStyle: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  overflow: 'hidden',
}

const statusStyle: React.CSSProperties = {
  position: 'absolute',
  inset: 'auto 1rem 1rem',
  padding: '0.75rem 1rem',
  borderRadius: 12,
  background: 'rgba(35,38,32,.84)',
  color: '#fff3df',
}
