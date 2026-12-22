# Data Model

This is the single source of truth for every data shape used across all four phases. Every phase's spec doc references this file rather than redefining shapes locally.

## 1. Station reference data (`data/stations.json`)

Seed data for Phase 1. One record per station.

```json
{
  "id": "idu",
  "name": "Idu",
  "line_ids": ["yellow-line", "blue-line"],
  "is_interchange": true,
  "connects_to": ["abuja-kaduna-nrc-line"],
  "lat": null,
  "lng": null,
  "fare_zone": null,
  "notes": "System interchange; also connects to the separate Abuja–Kaduna standard-gauge NRC line.",
  "source": "Wikipedia: Abuja Light Rail; cross-referenced Sept 2026",
  "last_verified": "2026-09-07"
}
```

**Important — coordinates are intentionally `null` in the seed data.** No verified per-station lat/lng was available at spec-writing time. Do not fabricate coordinates. The first Phase 1 implementation task is to resolve real coordinates via one of:
- Overpass API query against OSM (`railway=station` nodes in the Abuja area), matched to these station names
- Manual geocoding cross-check against satellite imagery
Any coordinate populated must update `last_verified` and add a note on how it was obtained.

**Full confirmed station list** (12 stations, names only — coordinates TBD per above):

Yellow Line: `abuja-metro` (transport centre), `stadium`, `kukwaba-1`, `kukwaba-2`, `wupa`, `idu`, `bassanjiwa`, `airport`

Blue Line: `idu`, `gwagwa`, `dei-dei`, `kagini`, `gbazango`

(`idu` appears once in the dataset with both line IDs in `line_ids` — it is not two separate stations.)

## 2. GTFS files (`data/gtfs/`)

Standard GTFS field names, minimal required subset only (per `ARCHITECTURE.md` — skip fare_rules, shapes, transfers).

**`stops.txt`**
| stop_id | stop_name | stop_lat | stop_lon |
|---|---|---|---|

One row per station, `stop_id` = the station `id` from `stations.json`.

**`routes.txt`**
| route_id | route_short_name | route_long_name | route_color |
|---|---|---|---|

`route_id` = `yellow-line` / `blue-line`. `route_color` as hex, no `#` prefix (GTFS convention), e.g. `FFD700` / `1E90FF`.

**`trips.txt`**
| trip_id | route_id | service_id | trip_headsign |
|---|---|---|---|

`trip_id` per the naming convention in `CODING_STANDARDS.md`. `service_id` links to `calendar.txt`.

**`stop_times.txt`**
| trip_id | stop_id | stop_sequence | arrival_time | departure_time |
|---|---|---|---|---|

One row per station per trip, in order. Times in GTFS `HH:MM:SS` (24hr+, can exceed 24:00:00 for overnight — not expected to apply here).

**`calendar.txt`**
| service_id | monday | tuesday | wednesday | thursday | friday | saturday | sunday | start_date | end_date |
|---|---|---|---|---|---|---|---|---|---|

Binary (0/1) per day. Used to represent "weekday schedule" vs. any ad-hoc pattern (e.g. election-period adjusted schedule) as its own `service_id` with its own date range — this is how one-off NRC schedule changes get represented without breaking the standing schedule.

## 3. Normalized schedule-event record (internal, pre-GTFS)

This is what every `pipeline/ingest/*.py` adapter must output, regardless of source (Google Sheet row, future RSS item, manually logged post). `build_gtfs.py` only ever consumes this shape.

```json
{
  "route_id": "yellow-line",
  "direction": "outbound",
  "scheduled_departure": "2026-09-07T07:00:00+01:00",
  "scheduled_arrival_terminus": "2026-09-07T08:15:00+01:00",
  "stop_times": [
    { "stop_id": "stadium", "arrival_time": "07:03:50", "departure_time": "07:04:50" }
  ],
  "days_active": ["monday", "tuesday", "wednesday", "thursday", "friday"],
  "effective_from": "2026-09-07",
  "effective_to": null,
  "source_type": "official_post",
  "source_url": "",
  "notes": "",
  "logged_at": "2026-09-07T09:00:00+01:00"
}
```

`direction` enum, required: `outbound` (from the line's `terminus_a` to `terminus_b` in `stations.json`), `inbound` (the reverse). A row without it is skipped, never assumed.

`stop_times`, optional: published times at intermediate stops, in travel order. Termini are not listed; their times are `scheduled_departure` and `scheduled_arrival_terminus`. An empty list means the source gave none. Any stop not listed gets blank times in `stop_times.txt`, never an estimate. In the schedule log CSV/Sheet this is one text cell: `stadium 07:03:50/07:04:50; kukwaba-1 07:07:30/07:08:30` (arrival/departure).

`source_type` enum: `official_post` (NRC/AMRC statement), `nrc_site` (schedules page), `manual_observation` (you riding and confirming a time).

## 4. Crowdsourced ping record (`data/pings/pings.csv`, Phase 3)

The common output shape for both the Telegram bot and the fallback web form (Strategy pattern, per `ARCHITECTURE.md`) — consumers never know which channel produced a row.

| field | type | notes |
|---|---|---|
| ping_id | string | UUID, generated at ingestion |
| route_id | string | `yellow-line` / `blue-line`, nullable if reporter unsure |
| nearest_station_id | string | from the station id list |
| reported_status | enum | `on_time`, `delayed`, `waiting_no_train`, `boarded`, `other` |
| delay_minutes_estimate | number, nullable | only if reporter gives one; never inferred/guessed by the system |
| reported_at | timestamp | when the report was sent |
| channel | enum | `telegram`, `web_form` |
| raw_text | string, nullable | original free-text message if from Telegram, for later re-parsing if the parser missed something |
| gps_lat / gps_lng | number, nullable | only if reporter's device provided it; optional in both channels |

## 5. Delay analysis record (derived, Phase 4 input)

Produced by joining `stop_times.txt` (scheduled) against `pings.csv` (actual), one row per matched trip-station pair with both a scheduled and an actual time.

| field | type |
|---|---|
| trip_id | string |
| stop_id | string |
| scheduled_time | timestamp |
| actual_time | timestamp (derived from nearest matching ping) |
| delay_minutes | number (actual − scheduled) |
| day_of_week | string |
| hour_of_day | int |

This is the only table Phase 4 models train on. If a trip-station pair has no matching ping within a reasonable time window, it is excluded, not imputed.
