# RailPulse

> Nigeria Rail Data Platform — a personal, first-of-its-kind data platform for Nigeria's rail network — starting with the Abuja Light Rail (Abuja Metro) and the Abuja–Kaduna NRC corridor. No official API, GTFS feed, or live tracking exists for these systems today. This project builds that missing layer.

**This repo is structured for AI-assisted development.** Every file in `/docs` is a self-contained spec an AI coding agent (Claude Code or similar) can be pointed at to implement one slice of the system without needing the full conversation history that produced it.

## Read order for an AI agent picking this up cold

1. `ARCHITECTURE.md` — tech stack, folder layout, design patterns used throughout. Read this first, always.
2. `docs/DATA_MODEL.md` — the GTFS-based schema everything else depends on.
3. `docs/PHASE1_MAP.md` — build the interactive Leaflet map (start here for implementation)
4. `docs/PHASE2_SCHEDULE_PIPELINE.md` — schedule logging → GTFS pipeline
5. `docs/PHASE3_CROWDSOURCE.md` — rider-reported live position/delay ingestion
6. `docs/PHASE4_DATA_SCIENCE.md` — delay prediction & analysis
7. `CODING_STANDARDS.md` — conventions to follow in every phase

## Ground truth facts (verified, do not alter without a source)

- System: **Abuja Rail Mass Transit** ("Abuja Light Rail" / "Abuja Metro"), Federal Capital Territory, Nigeria
- 2 lines, 12 stations total, standard gauge (1,435 mm)
- **Yellow Line**: Abuja Metro (transport centre) — Stadium — Kukwaba I — Kukwaba II — Wupa — Idu — Bassanjiwa — Airport (Nnamdi Azikiwe International)
- **Blue Line**: Idu — Gwagwa — Dei Dei — Kagini — Gbazango (toward Kubwa)
- **Idu** is the system interchange, and also connects to the separate Abuja–Kaduna standard-gauge NRC line
- Approximate system center: `9.0611, 7.3546` (used only as a map default view — NOT a substitute for real per-station coordinates, see `DATA_MODEL.md`)
- No confirmed public RSS/API feed from NRC or FCT transport authorities as of this writing — must be re-checked as a first implementation task, not assumed

## Explicitly out of scope / ruled out

- **Physical GPS trackers placed on trains or infrastructure.** Ruled out — unauthorized placement on third-party property, real security risk given the network's history of incidents. Do not build or suggest this.
- Anything requiring paid/enterprise API access (e.g. X/Twitter API) as a hard dependency — the project must work with free-tier tools only.

## Project phases (build order)

| Phase | What it produces | Depends on |
|---|---|---|
| 1 — Map | Interactive Leaflet map, static hosted | OSM/Overpass data |
| 2 — Schedule | GTFS-formatted schedule dataset | Manual/semi-automated logging |
| 3 — Crowdsource | Rider-reported position/delay pings | Phase 1 (map hosts the report UI) |
| 4 — Data Science | Delay prediction, reliability analysis | Phases 2 + 3 (needs both scheduled and actual times) |

Each phase is a working deliverable on its own — none block on a later phase existing.
