# Phase 2 — Schedule Logging → GTFS Pipeline

## Goal
Turn irregularly-posted NRC/AMRC schedule announcements into a structured, versioned GTFS dataset that Phase 4 can compare real reports against.

## Data collection (manual/semi-automated — see `ARCHITECTURE.md` for why no scraping)
- A Google Sheet is the primary logging surface. One row per schedule announcement/observation, matching the normalized schedule-event shape in `DATA_MODEL.md` (route, scheduled times, days active, effective dates, source type/URL, notes).
- First implementation task: check whether `nrc.gov.ng` (or FCT transport authority equivalents) expose an RSS feed (`/feed`, or a `<link rel="alternate" type="application/rss+xml">` tag in page source). If yes, an n8n workflow polls it and appends new items to the Sheet as draft rows for manual confirmation (never auto-publish unverified rows straight to GTFS — a human confirms each row before it feeds the pipeline). If no RSS exists, n8n can still poll the page on a schedule and flag content changes for manual review.
- Manual observations (you riding and confirming an actual scheduled time) log through the same Sheet, `source_type: manual_observation`.

## Pipeline stages (strict separation — see ETL pattern in `ARCHITECTURE.md`)

### Ingest (`pipeline/ingest/sheets_adapter.py`)
- Reads the exported Sheet CSV.
- Validates each row has the required fields for the normalized schedule-event shape.
- Rows missing required fields are logged as skipped (with reason), never silently dropped, never guessed.
- Outputs a list of normalized schedule-event records — nothing else.

### Transform (`pipeline/transform/build_gtfs.py`)
- Consumes only normalized schedule-event records (never touches the raw Sheet).
- Uses a single `create_trip(route, scheduled_time, calendar_pattern)` factory function (Factory pattern) for every trip generated — this is the one place trip_id formatting and required-field population happens.
- Writes `stops.txt`, `routes.txt`, `trips.txt`, `stop_times.txt`, `calendar.txt` into `data/gtfs/`.
- Each schedule *change* (e.g. the election-period adjustment, a post-disruption reduced schedule) becomes its own `service_id`/`calendar.txt` row with its own `effective_from`/`effective_to` range, rather than overwriting the standing schedule. This preserves history — Phase 4 needs to know "what was scheduled on this date," not just "what's scheduled now."

### Validate (`pipeline/validate/validate_gtfs.py`)
Run before any generated GTFS is considered a valid release. Checks:
- Every `trip_id` referenced in `stop_times.txt` exists in `trips.txt`
- Every `stop_id` referenced exists in `stops.txt`
- No duplicate `stop_id`/`route_id` values
- `stop_times.txt` sequences are in ascending `stop_sequence` order per trip with no gaps
- No station coordinate is `null` if that station appears in an active trip (catches the Phase 1 "unresolved coordinate" case leaking into schedule data)

## Definition of done
- A Sheet is live and at least one real NRC schedule announcement (or the Kubwa–Idu example schedule) is logged in the normalized shape.
- Running the pipeline end-to-end (ingest → transform → validate) produces a valid GTFS folder with no validation errors.
- Re-running the pipeline after adding a new logged row correctly adds a new `service_id` rather than overwriting existing schedule history.
