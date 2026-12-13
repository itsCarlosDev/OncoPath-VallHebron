# Recursos que no se distribuyen

No consta permiso de redistribución para estos recursos, así que Git los ignora:

| Recurso | Motivo | Sin él |
| --- | --- | --- |
| Logotipo, símbolo y favicon de Vall d'Hebron | Marca institucional sin autorización para distribuir | Sin animación de entrada ni logotipo |
| Ilustración y capas de Nodi (`web/public/nody/`) | Derechos de la obra pendientes | El asistente funciona sin la mascota |
| `web/public/models/vall-hebron/vh2.glb` | Generado con Cesium ion; redistribución no acreditada | El campus 3D no puede mostrarse |

Quien tenga una copia autorizada del proyecto original puede cargarlos en su máquina:

```sh
uv run --no-project python scripts/import_local_assets.py RUTA_AL_ORIGINAL
uv run --locked python start.py
```

No compartas la carpeta resultante ni el build (`web/dist`): contienen esos recursos.
