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

Tomadas de este repositorio con datos sintéticos y sin los recursos que no se distribuyen (ver más abajo).

![Explorador de pacientes](docs/screenshots/pacientes.png)
![Variantes frecuentes](docs/screenshots/variantes.png)
![OncoPath](docs/screenshots/oncopath.png)

## Funcionalidades

| Área | Qué hace |
| --- | --- |
| Pacientes y ficha | Explorador de la cohorte, recorrido cronológico y vía de referencia |
| Variantes frecuentes | Secuencias completas con frecuencia, denominador y tiempos |
| Colon vs recto | Recorrido medio por localización |
| OncoPath | Árbol de continuaciones observadas, cuellos de botella y borrador TO-BE editable |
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

Algunos recursos originales (logotipo, mascota Nodi y uno de los modelos 3D) no se distribuyen: ver
[docs/ASSETS.md](docs/ASSETS.md). Sin ellos la aplicación arranca, pero su aspecto **no** es el que se presentó y **el campus 3D no se muestra**.

## Arquitectura y tecnologías

- `web/`: React 19, TypeScript, Vite, Tailwind CSS, MapLibre GL, Three.js con react-three-fiber y Recharts.
- `apps/`: adaptadores FastAPI finos. `src/hackcore/`: dominio en Python 3.12 (DuckDB, pandas).
- Contratos espejados entre `src/hackcore/contracts.py` y `web/src/lib/contracts.ts`.
- Dictado opcional en local (Whisper mediante `pywhispercpp`). El modelo no se descarga solo: añade
  `--with-voice-model` al arranque (unos 490 MB). La lectura en voz alta usa las voces del navegador.

## Pruebas

```sh
uv run --locked --extra api --extra excel --extra docs --extra stt pytest -q
node --test tests/web/*.test.ts
```

## Equipo y contribuciones

Según los commits del proyecto original fechados el 27 y 28 de noviembre de 2026, posteriores a su commit inicial:

- **Carlos Morales Artés** (`itsCarlosDev`): análisis OncoPath (cuellos de botella e insights), identidad visual y
  perfiles de demostración, integración del mapa y entrega.
- **RubenCamus**: primer visor 3D, mejoras de la vista de pacientes del perfil médico, tablero del editor de vías e
  integración de su explorador visual.
- **Francois0405**: mapa 2D con seguimiento de recorridos, rutas por el campus y ajustes de la vista de desarrollo.

El commit inicial incorporaba una base propia preparada antes del evento; su infraestructura de desarrollo no forma parte
de este repositorio.

## Limitaciones

- Sin autenticación ni autorización; pensado solo para loopback.
- Las frecuencias y tiempos describen datos sintéticos; no son resultados clínicos.
- El campus futuro y las rutas entre edificios son aproximaciones ilustrativas.
- La pantalla «Editor de vías» muestra un explorador HTML que no se distribuye porque el original contiene datos de
  pacientes. El editor TO-BE sí está disponible en OncoPath, pestaña «Diseño».
- El mapa 2D pide las teselas a proveedores externos (CARTO u OpenFreeMap).

## Créditos y licencias

**Sin licencia de reutilización: todos los derechos reservados por sus autores.**

- Datos cartográficos © [colaboradores de OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL.
- Modelo del Hospital General derivado de «Model Tridimensional d'edificacions CAD 3D»,
  [Ajuntament de Barcelona](https://portaldades.ajuntament.barcelona.cat/mapes/146), CC BY 4.0, convertido y adaptado.
- Vall d'Hebron es una denominación de sus titulares; este repositorio no implica respaldo institucional.
