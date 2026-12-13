import { Link, usePathname } from '@/app/router'
import { routes } from '@/app/routes'
import { useDemoView } from '@/app/DemoViewProvider'
import { routesForView } from '@/app/demoView'

export default function NotFoundPage() {
  const pathname = usePathname()
  const { view } = useDemoView()
  const visibleRoutes = routesForView(routes, view)
  return (
    <section className="py-10">
      <h1 className="text-2xl font-semibold">Página no encontrada</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        No existe ninguna página en <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">{pathname}</code>.
      </p>
      <ul className="mt-4 flex flex-wrap gap-2">
        {visibleRoutes.map((route) => (
          <li key={route.id}>
            <Link to={route.path} className="inline-flex h-9 items-center rounded-lg border px-3 text-sm outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
              {route.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
