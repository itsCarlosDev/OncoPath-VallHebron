# OncoPath — recorridos de pacientes con cáncer colorrectal

Proyecto del equipo para **VallHebron GenAI Hack 2026**. Aplicación web local para entender cómo recorren el hospital
los pacientes con cáncer de colon y recto: qué pruebas se suceden, cuánto se tarda, dónde se acumulan las esperas y
cómo se compara lo observado con la vía de referencia.

> **No es un producto sanitario.** No tiene autenticación ni validación clínica y funciona **solo con datos sintéticos**.
> No introduzcas datos de pacientes reales.

## El problema

El recorrido diagnóstico y terapéutico de un paciente oncológico queda repartido en registros de prestaciones que no
muestran el proceso. La aplicación reconstruye esa secuencia por paciente y por cohorte para que un equipo clínico
pueda revisarla.

## Capturas

Tomadas de un clon limpio de este repositorio, con datos sintéticos y sin los recursos que no se distribuyen (ver más abajo).

![Explorador de pacientes](docs/screenshots/pacientes.png)
![Variantes frecuentes](docs/screenshots/variantes.png)
![OncoPath](docs/screenshots/oncopath.png)
![Editor de vías](docs/screenshots/editor-vias.png)
![Campus 3D](docs/screenshots/campus-3d.png)

## Funcionalidades

| Área | Qué hace |
| --- | --- |
| Pacientes y ficha | Explorador de la cohorte, recorrido cronológico y vía de referencia |
| Variantes frecuentes | Secuencias completas con frecuencia, denominador y tiempos |
| Colon vs recto | Recorrido medio por localización |
| OncoPath | Árbol de continuaciones observadas, cuellos de botella y borrador TO-BE editable |
| Editor de vías | Tablero de continuaciones observadas paso a paso y propuesta TO-BE a partir de la vía elegida |
| Anomalías y datos | Revisión de alertas; importación de Excel revisado y reglas versionadas |
| Mapa 2D y campus 3D | Recorrido animado de un paciente y vista de campus futuro (recreación ilustrativa) |
| Asistente | Preguntas por texto o voz, resueltas con reglas y cálculos locales |

El selector de perfil (Jefe de servicio, Médico, Desarrollador) cambia la navegación; **no es control de acceso**.

## Arranque

Requisitos: `uv`, Node.js 24 con npm y conexión la primera vez.

```sh
uv run --locked python start.py
```

Instala las dependencias bloqueadas, compila la interfaz, arranca un único servidor en `127.0.0.1` y abre el navegador.
Carga una cohorte sintética y determinista de 96 pacientes y 813 prestaciones. Las reglas y el historial de «Administración de
datos» se conservan; un CSV confirmado sustituye a la cohorte solo hasta el siguiente arranque (`--keep-imports` lo recupera). Otras opciones: `--fixtures` (datos mínimos de las pruebas),
`--port`, `--no-browser`, `--skip-build`. Lo que se guarda queda fuera del repositorio
(`%LOCALAPPDATA%/OncoPath-VH`, `~/Library/Application Support/OncoPath-VH` o `~/.local/share/OncoPath-VH`).

Algunos recursos originales (logotipo, mascota Nodi y el modelo 3D del campus) no se distribuyen: ver
[docs/ASSETS.md](docs/ASSETS.md). Sin ellos la aplicación funciona, pero su aspecto **no** es exactamente el que se presentó:
no aparecen el logotipo ni la mascota, y el campus 3D se dibuja con volúmenes generados a partir de datos abiertos.

## Arquitectura y tecnologías

- `web/`: React 19, TypeScript, Vite, Tailwind CSS, MapLibre GL, Three.js con react-three-fiber y Recharts.
- `apps/`: adaptadores FastAPI finos. `src/hackcore/`: dominio en Python 3.12 (DuckDB, pandas).
- Contratos espejados entre `src/hackcore/contracts.py` y `web/src/lib/contracts.ts`.
- Dictado opcional en local (Whisper mediante `pywhispercpp`). El modelo no se descarga solo: añade
  `--with-voice-model` al arranque (unos 490 MB). La lectura en voz alta usa las voces del navegador; con `--with-tts`
  se instala además la voz neuronal local (Piper, GPL-3.0; voz castellana CC0 y catalana CC BY-SA 3.0 ES). Ni el motor
  ni las voces se distribuyen con este repositorio. Ambas voces están afinadas a partir de la voz inglesa «lessac», cuyo
  corpus tiene una [licencia solo para investigación, no comercial](https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/license.html);
  revísala antes de usarlas.

## Pruebas

```sh
uv run --locked --extra api --extra excel --extra stt pytest -q
node --test tests/web/*.test.ts
```

## Equipo y contribuciones

Según los commits del proyecto original fechados el 27 y 28 de noviembre de 2026, posteriores a su commit inicial:

- **Carlos Morales Artés** (`itsCarlosDev`): análisis OncoPath (cuellos de botella e insights), identidad visual y
  perfiles de demostración, integración del mapa y entrega.
- **RubenCamus**: primer visor 3D, mejoras de la vista de pacientes del perfil médico, tablero del editor de vías e
  integración de su explorador visual.
- **Francois0405**: mapa 2D con seguimiento de recorridos, rutas por el campus y ajustes de la vista de desarrollo.

El commit inicial incorporaba una base propia preparada antes del evento. Parte de ese código se conserva porque el
producto lo usa (por ejemplo, la estructura de la interfaz, la voz, los avisos y el motor 3D); la infraestructura de
desarrollo de esa base no forma parte de este repositorio.

## Limitaciones

- Sin autenticación ni autorización; pensado solo para loopback.
- Las frecuencias y tiempos describen datos sintéticos; no son resultados clínicos.
- El campus futuro y las rutas entre edificios son aproximaciones ilustrativas. Tres edificios que el CAD municipal no
  incluye se dibujan como prismas con la huella y las plantas de OpenStreetMap. Algún rótulo puede quedar oculto al
  solaparse con otro (por ejemplo, VHIR Collserola en la vista inicial).
- El proyecto original podía mostrar además, en «Editor de vías», un explorador HTML que no se distribuye porque contiene
  datos de pacientes. Sin él, la pantalla muestra el tablero de vías sobre la cohorte sintética. Quien disponga del
  HTML puede verlo en local con `start.py --explorer-html RUTA` (fuera del repositorio; se sirve aislado y sin red).
- El dictado y la lectura en voz alta se han probado solo en Windows con Chrome.
- El mapa 2D pide las teselas a proveedores externos (CARTO u OpenFreeMap).

## Créditos y licencias

**El código y el material propio del equipo no tienen licencia de reutilización: todos los derechos reservados por sus
autores.** Los datos y recursos de terceros conservan sus propias licencias:

- Datos cartográficos © [colaboradores de OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL.
- Modelos del Hospital General y del campus (`web/public/models/`) derivados de «Model Tridimensional d'edificacions
  CAD 3D», [Ajuntament de Barcelona](https://portaldades.ajuntament.barcelona.cat/mapes/146),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Adaptaciones: conversión desde DWG, recorte del entorno,
  alineación con el mapa, eliminación de duplicados, triangulación y asignación de edificios. El modelo del campus
  usa además datos de OpenStreetMap (ODbL): contornos para identificar edificios, y huella y plantas para los tres que
  faltan en el CAD. Se regenera con `scripts/build_campus_cad.py`.
- Vall d'Hebron es una denominación de sus titulares; este repositorio no implica respaldo institucional.
