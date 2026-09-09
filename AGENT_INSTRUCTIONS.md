# Agent Instructions (Devin)

These are operating instructions for any AI coding agent (Devin or similar) picking up development work on RailPulse. Read this file first, before touching any code.

## Before writing anything

1. Read `README.md`, then `ARCHITECTURE.md`, then `CODING_STANDARDS.md`. These three are non-negotiable context — do not start on a phase doc without them.
2. Read the specific phase doc for the task you've been assigned (`docs/PHASE1_MAP.md`, etc.) in full before writing code, not just the section that looks relevant.
3. Read `docs/DATA_MODEL.md` for any task touching data — every data shape used anywhere in this project is defined there. Do not invent a new field name or shape; if something seems missing from the model, flag it rather than improvising one.

## Scope discipline

- Work on **one phase doc at a time**. Do not open, edit, or "improve" files belonging to a phase you weren't assigned, even if you notice something that looks wrong there — flag it in your output instead.
- If a phase doc references something not yet built (e.g. Phase 3's spec references a "Report a delay" button that Phase 1 leaves as an unbuilt integration point), build only the placeholder/interface described — do not fully implement the other phase's logic to "get ahead."
- If a task is ambiguous or a doc seems to contradict itself, stop and ask rather than guessing and proceeding. This project has already had "no fabricated data" established as a hard rule (see below) — the same caution applies to filling ambiguous specs with invented behavior.

## Data integrity — the one rule that overrides convenience

- **Never fabricate a coordinate, timestamp, schedule value, or any other data point to fill a gap or make something render/pass.** `data/stations.json` ships with `lat`/`lng` as `null` on purpose — resolve them for real (Overpass API, manual geocoding with the source noted) or leave them null and handle the gap gracefully in the UI. A placeholder `0,0` or an invented value is treated as a bug, not a shortcut.
- Every hand-maintained data record must carry `source` and `last_verified` fields, per `CODING_STANDARDS.md`. If you add or correct a data record, fill both.
- Missing data is represented as `null`/absent, never imputed or guessed — this applies everywhere, but matters most in Phase 4's delay analysis, where a fabricated data point would silently corrupt a model.

## Design patterns — use what's specified, don't introduce new architecture

`ARCHITECTURE.md` names seven patterns and exactly where each applies (Repository for map data access, Adapter for schedule ingestion, ETL for the pipeline, Strategy for report channels, Factory for GTFS trip creation, event-driven n8n workflows, fail-soft degradation as a cross-cutting principle). Default to these. If a task seems to need a different pattern, explain why in your output rather than silently introducing it — architectural decisions in this project are made deliberately, not incrementally by whichever agent happens to touch the code that day.

## Constraints that shape every decision

- **Zero/near-zero budget.** Don't introduce a paid API, paid tier, or paid hosting dependency without flagging it first — every tool in the current stack has a sufficient free tier.
- **Phone-first, low-data-cost environment.** Keep bundle sizes, asset sizes (especially any 3D model files, per `PHASE1_MAP.md`), and network requests minimal. If a library or asset adds meaningful weight, note the tradeoff rather than adding it silently.
- **No official live-data feed exists.** Do not write code that assumes NRC/AMRC provide an API, GTFS feed, or live tracking — every layer above raw OSM geometry is this project's own construction. If you find what looks like an official feed during implementation, flag it for review rather than integrating it immediately — verify credibility first.
- **Physical trackers on trains are permanently out of scope.** Do not implement, scaffold, or suggest anything involving hardware placed on trains or rail infrastructure.

## Definition of done, per task

- Meet the "Definition of done" checklist at the bottom of the relevant phase doc exactly — don't consider a task complete because the code runs; consider it complete when the specific checklist items are verifiably true.
- For anything touching Phase 4 output: any number, chart, or statistic must display its sample size (trip count) alongside it. Code that produces a delay estimate without visibly stating its n is not done, per `PHASE4_DATA_SCIENCE.md`'s sample-size gate — this gate must be enforced in code (a real check that blocks/warns), not just documented as a guideline.

## When you're unsure

Default to asking rather than assuming, especially on:
- Anything involving real coordinates, real schedule data, or real user-facing numbers
- Any design pattern deviation
- Any new external dependency, paid or free
- Any ambiguity between what a phase doc says and what the data model defines

Silence and a plausible-looking guess is worse than a flagged question in this project — it was explicitly built with "no mistakes" as a stated requirement from the project owner.
