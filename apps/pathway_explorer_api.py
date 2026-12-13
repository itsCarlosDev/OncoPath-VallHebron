"""Adaptador del explorador visual de vías: sirve el HTML privado configurado. Sin lógica."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from hackcore.pathways.explorer_page import ExplorerPageError, load_explorer_page

router = APIRouter(prefix="/api", tags=["pathways"])

# El HTML usa scripts y estilos en línea y no necesita red: `connect-src 'none'` impide que los
# datos embebidos salgan del navegador aunque se abra fuera del iframe. `frame-ancestors 'self'`
# solo deja incrustarlo en la propia aplicación.
CSP = "; ".join(
    (
        "default-src 'none'",
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        "img-src data: blob:",
        "font-src data:",
        "connect-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
        "frame-ancestors 'self'",
    )
)
HEADERS = {
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
}


@router.api_route("/pathway-explorer", methods=["GET", "HEAD"], include_in_schema=False)
def pathway_explorer() -> Response:
    try:
        body = load_explorer_page()
    except ExplorerPageError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc
    return Response(content=body, media_type="text/html; charset=utf-8", headers=HEADERS)
