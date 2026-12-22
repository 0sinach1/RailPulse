# Phase 2 Schedule Pipeline

This directory contains the schedule ingestion, transformation, and validation pipeline that converts raw timetable announcements into standard GTFS feeds.

## Operational Source Feed Verification

Per `README.md` ("No confirmed public RSS/API feed... must be re-checked as a first implementation task"):
- **NRC (`nrc.gov.ng`)**: publishes a public RSS feed at `https://nrc.gov.ng/feed/` (checked 2026-12-22; an earlier version of this file wrongly said there was none). It carries news posts, some of which contain timetables, such as the Abuja–Kaduna changes effective 2026-03-06. It is not GTFS or live tracking, and it showed only the latest post when checked.
- **FCT Administration (`fcta.gov.ng`)**: also has an RSS feed, `https://fcta.gov.ng/feed/` (checked 2026-12-22). Its items were general government notices, and a site search for "timetable" returned nothing.
- **Status**: neither feed is integrated. `AGENT_INSTRUCTIONS.md` requires the project owner to review a newly found official feed first. Until then, collection is manual logging into `data/schedule_log.csv`, which this pipeline ingests.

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

- **Intermediate stop times** are published only if the log row gives them (`stop_times`, `docs/DATA_MODEL.md` §3). Otherwise they are left blank.
- **An unknown `effective_to`** gives a blank `end_date`, with a warning.
- **A row with a missing direction, malformed or out-of-order `stop_times`, an unrecognized day or an unparseable date** is skipped and logged.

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
