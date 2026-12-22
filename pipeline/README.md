# Phase 2 Schedule Pipeline

This directory contains the schedule ingestion, transformation, and validation pipeline that converts raw timetable announcements into standard GTFS feeds.

## Operational Source Feed Verification

Per `README.md` ("No confirmed public RSS/API feed... must be re-checked as a first implementation task"):
- **NRC (`nrc.gov.ng`)**: Re-checked September 2026. The Nigerian Railway Corporation website has no public RSS feed (`/feed`), API, or structured GTFS feed for the Abuja Light Rail or the Abuja–Kaduna corridor.
- **FCT Administration (`fcta.gov.ng`)**: No RSS or live data feed. Operational timetable announcements and updates are released as periodic official public statements and station notices.
- **Result**: Data collection relies on structured manual and semi-automated logging into the schedule log sheet (`data/schedule_log.csv`), which this pipeline ingests.

## Architecture

Follows the ETL, Adapter, and Factory design patterns outlined in `ARCHITECTURE.md`:

```
pipeline/
├── ingest/
│   └── sheets_adapter.py    # Adapter pattern: reads raw CSV, normalizes into DATA_MODEL.md §3 shape
├── transform/
│   └── build_gtfs.py        # Factory pattern: builds GTFS stops, routes, trips, stop_times, calendar
├── validate/
│   └── validate_gtfs.py     # Validation gate: schema and integrity checks; data/gtfs is only replaced if they pass
└── run_pipeline.py          # Unified CLI runner
```

## What the pipeline will not guess

- **Intermediate stop times** are left blank. The log records terminus times only.
- **An unknown `effective_to`** gives a blank `end_date`, with a warning.
- **A row with a missing direction, an unrecognized day or an unparseable date** is skipped and logged.

## Running the Pipeline

To run the pipeline end-to-end:

```powershell
python pipeline/run_pipeline.py --input data/schedule_log.csv --stations data/stations.json --output data/gtfs
```

To run the GTFS validation gate independently:

```powershell
python pipeline/validate/validate_gtfs.py --gtfs-dir data/gtfs
```

To run the test suite:

```powershell
python -m unittest tests/test_pipeline.py
```
