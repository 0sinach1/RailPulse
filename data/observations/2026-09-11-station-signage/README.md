# Station signage timetable, observed 2026-09-11

`stop_times.txt` is the owner's unmodified transcription of the posted sign "Time Table for Abuja Rail Mass Transit Operation, Free Ride Period", photographed in person at a station.

- **Source:** posted operator signage (physical timetable board)
- **Observed / last_verified:** 2026-09-11
- **Covers:** Yellow and Blue Lines, 4 trips per direction per day, Monday to Friday

## Caveats

1. The sign shows no start or end date. `effective_from` in the schedule log is the observation date, not an announced start.
2. "Free Ride Period" suggests a temporary timetable. News reports describe free rides from May to December 2024, so the sign may be older than the day it was seen. Reconfirm it.
3. This is one sighting of one sign. Log a different sighting as a new dated observation; do not overwrite this one.
4. The intermediate stop times here are **not** in `data/gtfs/` yet: the schedule-event shape in `docs/DATA_MODEL.md` §3 has no field for them. Adding one is the project owner's decision.
