import { useId, useMemo } from 'react'
import { NODE_H, NODE_W, layoutGraph, nodeLabel } from '@/lib/clinicalPathway'
import type { ReferenceGraph } from '@/lib/clinicalPathway'
import { cn } from '@/lib/utils'

const clip = (text: string, max = 24) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** Grafo de solo lectura (diseño por capas reutilizado de la vía de referencia). `caption(id)` añade una línea bajo el nombre. */
export function PathwayGraph({ graph, caption, selectedId, label }: { graph: ReferenceGraph; caption?: (id: string) => string | null; selectedId?: string | null; label: string }) {
  const layout = useMemo(() => layoutGraph(graph, new Map()), [graph])
  const marker = useId()
  const pad = 8
  return (
    <div className="overflow-auto rounded-xl border bg-card/40 p-2" tabIndex={0} aria-label={`${label} (desplazable)`}>
      <svg role="img" aria-label={label} width={layout.width + pad * 2} height={layout.height + pad * 2} className="max-w-none">
        <defs>
          <marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0L8 4L0 8z" className="fill-muted-foreground" />
          </marker>
        </defs>
        {layout.edges.map(({ id, from, to }) => {
          const ax = from.x + pad + NODE_W
          const ay = from.y + pad + NODE_H / 2
          const bx = to.x + pad
          const by = to.y + pad + NODE_H / 2
          const mid = (ax + bx) / 2
          return <path key={id} d={`M${ax} ${ay}C${mid} ${ay} ${mid} ${by} ${bx - 1} ${by}`} fill="none" className="stroke-muted-foreground/60" strokeWidth={1} markerEnd={`url(#${marker})`} />
        })}
        {layout.nodes.map((n) => {
          const extra = caption?.(n.id) ?? null
          return (
            <g key={n.id} transform={`translate(${n.x + pad} ${n.y + pad})`}>
              <rect width={NODE_W} height={NODE_H} rx={8} className={cn('fill-card stroke-border', n.role === 'decision' && '[stroke-dasharray:4_3]', selectedId === n.id && 'stroke-primary')} strokeWidth={selectedId === n.id ? 2.5 : 1.25} />
              <text x={8} y={extra ? 18 : 27} className="fill-foreground text-[11px] font-medium">
                {clip(nodeLabel(n))}
              </text>
              {extra && (
                <text x={8} y={34} className="fill-muted-foreground text-[10px]">
                  {clip(extra, 30)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
