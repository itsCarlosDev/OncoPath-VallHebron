# Recursos que no se distribuyen

No consta permiso de redistribución para estos recursos, así que Git los ignora:

| Recurso | Motivo | Sin él |
| --- | --- | --- |
| Logotipo, símbolo y favicon de Vall d'Hebron | Marca institucional sin autorización para distribuir | Sin animación de entrada ni logotipo |
| Ilustración y capas de Nodi (`web/public/nody/`) | Derechos de la obra pendientes | El asistente funciona sin la mascota |
| `web/public/models/vall-hebron/vh2.glb` | Exportado de Cesium ion; sus condiciones no permiten redistribuirlo | El campus 3D usa `web/public/models/campus-cad/campus.glb` |

`campus.glb` se genera con `scripts/build_campus_cad.py` a partir de las hojas CAD 3D del Ajuntament de Barcelona
(CC BY 4.0) y datos de OpenStreetMap (ODbL). VHIR Central, el aparcamiento BSM de Sant Genís y el depósito municipal no
están en esas hojas: se extruyen de su huella con las plantas que declara OpenStreetMap. El campus conserva el visor, las
etiquetas y los recorridos, pero no es idéntico al original: cambian detalles de volumetría y cubiertas. La atribución va en
el propio archivo y en pantalla. Con `?campus=cad` se puede ver aunque `vh2.glb` esté instalado.

Quien tenga una copia autorizada del proyecto original puede cargarlos en su máquina:

```sh
uv run --no-project python scripts/import_local_assets.py RUTA_AL_ORIGINAL
uv run --locked python start.py
```

No compartas la carpeta resultante ni el build (`web/dist`): contienen esos recursos.
