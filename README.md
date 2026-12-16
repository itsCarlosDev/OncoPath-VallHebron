<!-- Adapted from Modern README Templates — Hackathon Showcase.
     Template attribution and MIT notice: docs/media/README-template-LICENSE.txt.
     This notice applies to the template, not to the OncoPath application. -->

<h1 align="center">OncoPath</h1>

<p align="center"><strong>From clinical pathways to a navigable 3D hospital campus.</strong></p>
<p align="center">A hackathon prototype for exploring colorectal cancer care pathways, visualising patient journeys and designing hypothetical alternatives.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.12" />
  <img src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/DuckDB-FFF000?style=flat-square&logo=duckdb&logoColor=black" alt="DuckDB" />
  <img src="https://img.shields.io/badge/Demo-synthetic%20data-45C9A5?style=flat-square" alt="Demo uses synthetic data" />
</p>

<p align="center">
  <a href="#demo">Demo</a> ·
  <a href="#highlights">Highlights</a> ·
  <a href="#how-it-works">Architecture</a> ·
  <a href="#run-locally">Run locally</a> ·
  <a href="#team">Team</a>
</p>

<p align="center">
  <a href="docs/media/01-campus-3d.gif"><img src="docs/media/campus-cover.webp" width="100%" alt="OncoPath interactive 3D recreation of the hospital campus" /></a>
</p>

## The challenge

Developed during the Vall d’Hebron Datathon 2026, OncoPath addresses a practical question: how can complex clinical journeys be understood both as sequences of healthcare activities and as movements through a hospital campus?

## Our solution

OncoPath brings together pathway analytics, interactive spatial visualisation and a clinical pathway editor. Rather than treating care events as isolated rows in a dataset, it links them into journeys that can be inspected, compared and used as a starting point for hypothetical pathway design.

## Demo

The recordings below show the actual application running with synthetic demonstration data. The campus is a conceptual reconstruction, not an official clinical floor plan or GPS tracking system.

### 01 · Explore the hospital campus in 3D

Orbit the campus, inspect buildings, change perspective and explore current (AS-IS) and proposed (TO-BE) campus views.

<p align="center"><img src="docs/media/01-campus-3d.gif" width="100%" alt="Animated orbit around the 3D hospital campus" /></p>

### 02 · Follow a patient's journey

Select a synthetic patient and replay their sequence of care activities in the spatial viewer. This example contains eight stages, six of which can be located on the map; the remaining two are explicitly shown as unknown.

<p align="center"><img src="docs/media/02-recorrido-paciente.gif" width="100%" alt="Synthetic patient journey with animated route, clinical stages and building labels" /></p>

### 03 · Design an alternative clinical pathway

Explore observed sequences, create an editable TO-BE proposal and adjust planned intervals. The recording demonstrates a hypothetical proposal changing from 24 to 20 days under manually entered assumptions. These values are not an observed clinical baseline or evidence of improved outcomes.

<p align="center"><img src="docs/media/03-as-is-to-be.gif" width="100%" alt="Clinical pathway editor with observed sequences, editable proposed nodes and hypothetical simulation" /></p>

## Highlights

| Capability | What it enables |
| --- | --- |
| Interactive 3D campus | Spatial exploration of hospital buildings and conceptual campus scenarios. |
| Patient journey replay | Connect sequential care events with inferred locations and pedestrian routes. |
| Pathway analytics | Explore frequent variants and compare colorectal care pathways. |
| AS-IS / TO-BE editor | Build and edit proposals from observed sequences without modifying the source pathway. |
| Hypothetical simulation | Evaluate planned intervals and dependencies, with assumptions made explicit. |
| Data management | Import structured CSV and Excel data and review data quality. |

## How it works

```mermaid
flowchart LR
    A[Structured care events] --> B[Validation and data processing]
    B --> C[Pathway analytics]
    B --> D[Patient journey reconstruction]
    C --> E[Observed AS-IS pathways]
    D --> F[Interactive 3D campus]
    E --> G[Editable TO-BE proposal]
    G --> H[Hypothetical simulation]
```

The system separates data processing and analysis in Python from the web application. A FastAPI layer exposes the results to the React and TypeScript interface. The 3D viewer connects care activities to inferred campus locations; unknown locations remain explicit instead of being presented as verified movements.

## Built with

| Layer | Technologies |
| --- | --- |
| Data and analytics | Python, DuckDB, pandas, NumPy |
| API | FastAPI |
| Frontend | React, TypeScript, Vite |
| Spatial visualisation | 3D campus models, OpenStreetMap data |
| Local environment | uv, Node.js, npm |

## Run locally

From the root of a local checkout, with Python 3.12, uv and the required Node.js/npm environment available:

```bash
uv run --locked python start.py
```

Use the bundled synthetic demonstration data. The separate clinical explorer and institution-specific resources are not part of this demonstration package.

## Team

Developed collaboratively during the hackathon. Contributors credited in the project records include:

| Contributor | Profile |
| --- | --- |
| Carlos Morales Artés | [@itsCarlosDev](https://github.com/itsCarlosDev) |
| François | [@Francois0405](https://github.com/Francois0405) |
| RubenCamus | [@RubenCamus](https://github.com/RubenCamus) |

## What we learned

Connecting temporal care pathways with a spatial model makes otherwise abstract sequences easier to explore. The project also illustrates the importance of explicit assumptions, unknown locations, and the separation between observed data and hypothetical proposals.

## Acknowledgements

- Vall d’Hebron Datathon 2026, its organisers and participating clinical professionals.
- [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) — ODbL attribution for the map data.
- Ajuntament de Barcelona — adapted 3D CAD volumes, CC BY 4.0, as credited in the application.
- README layout adapted from [Modern README Templates — Hackathon Showcase](https://github.com/itsCarlosDev/modern-readme-templates/blob/main/templates/hackathon-showcase.md).

## Project status and license

Hackathon research prototype; not a clinically validated system, medical device or official hospital application. The demonstration uses synthetic data. Map and third-party assets retain their respective attribution and license requirements. No repository-wide open-source license is asserted here. Public distribution remains subject to the relevant permissions.
