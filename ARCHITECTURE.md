# Architecture

## Guiding constraints (read before choosing any tool)

- **Zero/near-zero budget.** Every tool choice must have a free tier sufficient for a solo, low-traffic project.
- **Phone-first developer environment.** Prefer tools/workflows that don't require a persistent desktop (static hosting, browser-based editing, n8n cloud free tier over self-hosted).
- **No official data feed exists.** Every layer above raw OSM geometry is assembled by this project, not fetched from an authority. Treat all schedule/live data as "our own dataset," not "synced from source."
- **Data will be sparse and irregular**, especially in Phase 3. Every component must degrade gracefully with partial/missing data — no design should assume complete records.

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Map rendering | **Leaflet.js** (vanilla JS or thin React wrapper) | Free, lightweight, pairs natively with OSM tiles, no API key required |
| Base map data | **OpenStreetMap** via **Overpass API** | Free, only realistic source for Nigerian rail geometry |
| Map tiles | OSM standard tile layer (or MapTiler free tier if styling needed) | Free tier sufficient at low traffic |
| Static hosting | **GitHub Pages** or **Netlify** | Free, git-based deploy, fits Phase 1 deliverable (single HTML/JS bundle) |
| Schedule data storage | **Google Sheets** → exported CSV | Phone-editable, zero setup, good enough at this data volume |
| Automation / ETL | **n8n** (cloud free tier) | Already used elsewhere in this person's work; handles polling, form-to-sheet, scheduled jobs |
| Data reshaping (CSV → GTFS) | **Python + pandas**, run as a script (locally or in a scheduled n8n step calling a small Python service) | Standard tool for this exact job |
| Crowdsourced live pings | **Telegram Bot API** (primary), simple web form embedded in the map (fallback) | Structured input, free |
| Report bot and storage (Phase 3) | **Cloudflare Workers + D1** free plan | Replaces n8n for reports: n8n Cloud has only a trial. Over the free limit, requests fail until the next day (UTC) |
| Data science / modeling | **Python**: pandas, scikit-learn, statsmodels; **matplotlib/plotly** for charts | Standard, well-documented, matches stated ML background |
| Version control | Git repo, this folder structure | — |

Nothing here requires a paid API key. If a future step seems to need one, that's a signal to redesign the step, not to introduce a paid dependency.

## Folder structure

```
rail-project/
├── README.md
├── ARCHITECTURE.md
├── CODING_STANDARDS.md
├── docs/
│   ├── DATA_MODEL.md
│   ├── PHASE1_MAP.md
│   ├── PHASE2_SCHEDULE_PIPELINE.md
│   ├── PHASE3_CROWDSOURCE.md
│   └── PHASE4_DATA_SCIENCE.md
├── data/
│   ├── stations.json          # seed station reference data (Phase 1)
│   ├── track.json             # real track geometry from OpenStreetMap (Phase 1)
│   ├── gtfs/                  # generated GTFS CSVs (Phase 2 output)
│   │   ├── stops.txt
│   │   ├── routes.txt
│   │   ├── trips.txt
│   │   ├── stop_times.txt
│   │   └── calendar.txt
│   └── pings/                 # cleaned report export only, not built yet; raw reports stay in D1
│       └── pings.csv
├── map/                        # Phase 1 — the deployable static site
│   ├── index.html
│   ├── src/
│   │   ├── map.js              # Leaflet init, tile layer, view bounds
│   │   ├── lines.js             # renders route polylines from stations.json
│   │   ├── stations.js          # renders station markers + popups
│   │   ├── reportWidget.js      # Phase 3 "report a delay" UI, embedded here
│   │   └── dataService.js       # single module that fetches/reads all data (see Repository pattern)
│   └── style.css
├── pipeline/                    # Phase 2 — schedule logging → GTFS
│   ├── ingest/                  # adapters that bring raw logged data in (see Adapter pattern)
│   │   └── sheets_adapter.py
│   ├── transform/
│   │   └── build_gtfs.py        # pandas reshaping logic
│   └── validate/
│       └── validate_gtfs.py     # sanity checks before publishing a new GTFS version
├── wrangler.jsonc                # Cloudflare settings for the report bot
├── bot/                          # Phase 3 — Telegram bot
│   ├── trial_logger.py           # temporary train captain trial tool
│   └── worker/                   # report bot, a Cloudflare Worker
│       ├── index.js              # web entry point, Telegram connection
│       ├── conversation.js       # messages and buttons
│       ├── parseReport.js        # reads typed reports
│       ├── network.js            # stations and directions, from stations.json
│       ├── keyedHash.js          # reporter codes and the Telegram secret
│       └── reportStore.js        # only module that touches the database
└── analysis/                     # Phase 4 — notebooks/scripts
    ├── delay_eda.py               # exploratory analysis, the ~100-trip checkpoint chart
    └── delay_model.py             # regression/prediction model
```

## Design patterns to use (and where)

Keep this list authoritative — an AI agent implementing any phase should default to these rather than inventing new structure.

### 1. Repository pattern — `map/src/dataService.js`
All map code (lines.js, stations.js, reportWidget.js) reads data through one module (`dataService.js`), never fetching `stations.json` or GTFS files directly. This means the underlying source (static JSON now → API later, if ever) can change without touching rendering code.

### 2. Adapter pattern — `pipeline/ingest/`
Each raw data source (Google Sheets export, a future RSS poller, a future FOI-obtained file) gets its own adapter module that normalizes it into one common internal schedule-event shape (defined in `DATA_MODEL.md`). `build_gtfs.py` only ever consumes the normalized shape — it never knows or cares where a record originally came from. Adding a new data source later means writing one new adapter, not touching the transform step.

### 3. Pipeline / ETL pattern — `pipeline/`
Strict separation of **ingest → transform → validate**. Each stage is a pure function/script that takes the previous stage's output as input and writes its own output. No stage reaches back into an earlier stage's internals. This makes each stage independently testable and re-runnable.

### 4. Strategy pattern — delay-report ingestion in Phase 3
Telegram bot input and the fallback web form both produce the *same* ping record shape (defined in `DATA_MODEL.md`), via two interchangeable "report strategies." Downstream code (`pings.csv` consumers, Phase 4 analysis) never branches on which channel a ping came from.

### 5. Factory pattern — GTFS trip generation in `build_gtfs.py`
A single `create_trip(route, scheduled_time, calendar_pattern)` factory function is the only place that constructs a GTFS trip record. Prevents inconsistent trip-id formatting or missing fields as more schedule sources get added over time.

### 6. Observer-ish / event-driven — n8n workflows
n8n workflows (RSS poll → sheet row) and the report bot (Telegram message → `pings` row) are treated as event producers. They don't call analysis code directly; they only ever append normalized rows to a data store. Anything downstream (GTFS build, delay analysis) runs independently and reads from that store. This keeps ingestion and analysis fully decoupled — one can be down/broken without affecting the other.

### 7. Fail-soft / graceful degradation (a principle, not a formal pattern)
Every component must assume the data feeding it is incomplete: the map must render with partial station data, `build_gtfs.py` must skip malformed rows with a logged warning rather than crashing, and Phase 4 models must handle small/sparse samples without failing outright (e.g., fall back to simple descriptive stats below the ~100-trip threshold rather than attempting regression on insufficient data — see `PHASE4_DATA_SCIENCE.md`).

## What NOT to build

- No custom backend server/database for Phase 1–2. Static files + Sheets/CSV are sufficient at this scale and keep hosting free.
- No native mobile app. A mobile-responsive web map + Telegram bot covers the phone-first requirement without app-store overhead.
- No attempt to reverse-engineer or scrape a private/authenticated NRC system. All data collection stays within public posts, OSM, and voluntary rider reports.
