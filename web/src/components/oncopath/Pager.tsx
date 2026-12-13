import { Button } from '@/components/ui/button'

export function Pager({ page, pages, onPage, label }: { page: number; pages: number; onPage: (page: number) => void; label: string }) {
  if (pages <= 1) return null
  return <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2 text-sm print:hidden">
    <Button size="sm" variant="outline" disabled={page === 0} onClick={() => onPage(page - 1)}>Anterior</Button>
    <span className="tabular-nums text-muted-foreground" aria-live="polite">Página {page + 1} de {pages}</span>
    <Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Siguiente</Button>
  </nav>
}
