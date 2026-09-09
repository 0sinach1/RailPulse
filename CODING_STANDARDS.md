# Coding Standards

## General

- Prefer plain, readable code over clever code. This project will be picked up in fragments by an AI agent across many sessions — optimize for a reader with zero prior context on any given file.
- Every module/script gets a top-of-file comment stating: what it does, what it reads, what it writes. No exceptions.
- No hardcoded secrets/API keys in any file. Use environment variables (`.env`, gitignored) even though most of this stack doesn't need paid keys.
- Commit small, one logical change per commit. An AI agent implementing a single doc file (e.g. `PHASE1_MAP.md`) should produce a self-contained commit or small set of commits, not a sprawling diff touching unrelated phases.

## JavaScript (map/)

- Vanilla JS, ES modules. No framework unless a specific interactive feature genuinely needs one (avoid pulling in React for what is fundamentally a static map + popups).
- One responsibility per file, matching the folder structure in `ARCHITECTURE.md` (`map.js` never renders markers, `stations.js` never touches the tile layer, etc.)
- All data access goes through `dataService.js` (Repository pattern — see `ARCHITECTURE.md`). Never `fetch()` a data file directly from inside a rendering module.

## Python (pipeline/, analysis/)

- pandas for all tabular manipulation — don't hand-roll CSV parsing.
- Every ingest adapter (`pipeline/ingest/*.py`) must:
  1. Accept a raw source (file path, API response, etc.)
  2. Return records in the exact normalized shape defined in `DATA_MODEL.md`
  3. Never write files directly — that's the transform stage's job
- Every transform script logs (not silently drops) any row it skips due to bad/incomplete data, so data quality issues are visible, not hidden.
- Type hints on all function signatures.

## Data files

- GTFS files follow the official field names/casing exactly (`stop_id`, not `stopId`) — this is a standard spec, don't improvise on it.
- `stations.json` (seed data) and any hand-maintained data file must include a `"source"` and `"last_verified"` field per record, so it's always clear which facts are confirmed vs. placeholder/TBD.
- Never invent a coordinate, timestamp, or schedule value to "fill a gap." Missing data is represented as `null`/absent, not a guessed value — this matters especially for delay analysis in Phase 4, where a fabricated data point would silently corrupt the model.

## Naming conventions

- Station IDs: lowercase, hyphenated, from the confirmed station list — e.g. `idu`, `kukwaba-1`, `kukwaba-2`, `cbd` (Central Business District), `airport`.
- Line IDs: `yellow-line`, `blue-line`.
- Trip IDs (GTFS): `{line-id}-{HHMM}-{direction}` e.g. `yellow-line-0700-outbound`.

## Testing expectations

- Phase 1 (map): manual check that all 12 stations render and popups open — no formal test suite needed at this scale.
- Phase 2 (pipeline): `validate_gtfs.py` must run and pass before any generated GTFS is considered a valid release — checks for orphaned trip references, missing required GTFS fields, duplicate station IDs.
- Phase 4 (analysis): any model/statistic reported must state its sample size (trip count) alongside the result — never present a delay estimate without the n it's based on, given how sparse this data will be.
