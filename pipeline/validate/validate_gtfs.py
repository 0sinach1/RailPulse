# validate_gtfs.py — GTFS validation module and CLI verification gate.
# Follows the Pipeline / ETL pattern (ARCHITECTURE.md §3).
# What it does: Runs comprehensive consistency and integrity checks on generated GTFS datasets.
# What it reads: data/gtfs/stops.txt, routes.txt, trips.txt, stop_times.txt, calendar.txt.
# What it writes: Nothing (prints diagnostic results, exits with 0 on pass or 1 on failure).

import argparse
import logging
import os
import re
import sys
from typing import List, Tuple
import pandas as pd

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)

TIME_REGEX = re.compile(r"^\d{2}:\d{2}:\d{2}$")

# Required columns per file, as defined in DATA_MODEL.md §2.
REQUIRED_COLUMNS = {
    "stops.txt": ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    "routes.txt": ["route_id", "route_short_name", "route_long_name", "route_color"],
    "trips.txt": ["trip_id", "route_id", "service_id", "trip_headsign"],
    "stop_times.txt": ["trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time"],
    "calendar.txt": [
        "service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
        "start_date", "end_date",
    ],
}


def validate_gtfs_directory(gtfs_dir: str) -> Tuple[bool, List[str]]:
    """
    Validates GTFS files in gtfs_dir against integrity and schema rules.
    Returns (is_valid, list_of_errors).
    """
    errors: List[str] = []

    for filename in REQUIRED_COLUMNS:
        filepath = os.path.join(gtfs_dir, filename)
        if not os.path.exists(filepath):
            errors.append(f"Missing required GTFS file: {filename}")

    if errors:
        return False, errors

    try:
        stops_df = pd.read_csv(os.path.join(gtfs_dir, "stops.txt"), dtype=str)
        routes_df = pd.read_csv(os.path.join(gtfs_dir, "routes.txt"), dtype=str)
        trips_df = pd.read_csv(os.path.join(gtfs_dir, "trips.txt"), dtype=str)
        stop_times_df = pd.read_csv(os.path.join(gtfs_dir, "stop_times.txt"), dtype=str)
        calendar_df = pd.read_csv(os.path.join(gtfs_dir, "calendar.txt"), dtype=str)
    except Exception as exc:
        return False, [f"Failed to load GTFS files: {exc}"]

    frames = dict(zip(REQUIRED_COLUMNS, [stops_df, routes_df, trips_df, stop_times_df, calendar_df]))
    for filename, columns in REQUIRED_COLUMNS.items():
        missing = [column for column in columns if column not in frames[filename].columns]
        if missing:
            errors.append(f"{filename} is missing required fields: {missing}")
    if errors:
        return False, errors

    # 1. Duplicate checks
    if stops_df["stop_id"].duplicated().any():
        dups = stops_df[stops_df["stop_id"].duplicated()]["stop_id"].tolist()
        errors.append(f"Duplicate stop_id found in stops.txt: {dups}")

    if routes_df["route_id"].duplicated().any():
        dups = routes_df[routes_df["route_id"].duplicated()]["route_id"].tolist()
        errors.append(f"Duplicate route_id found in routes.txt: {dups}")

    if trips_df["trip_id"].duplicated().any():
        dups = trips_df[trips_df["trip_id"].duplicated()]["trip_id"].tolist()
        errors.append(f"Duplicate trip_id found in trips.txt: {dups}")

    if calendar_df["service_id"].duplicated().any():
        dups = calendar_df[calendar_df["service_id"].duplicated()]["service_id"].tolist()
        errors.append(f"Duplicate service_id found in calendar.txt: {dups}")

    # 2. Foreign key checks
    valid_routes = set(routes_df["route_id"])
    valid_services = set(calendar_df["service_id"])
    valid_trips = set(trips_df["trip_id"])
    valid_stops = set(stops_df["stop_id"])

    # Trips -> Routes and Services
    for index, row in trips_df.iterrows():
        if row["route_id"] not in valid_routes:
            errors.append(f"Trip '{row['trip_id']}' references unknown route_id '{row['route_id']}'")
        if row["service_id"] not in valid_services:
            errors.append(f"Trip '{row['trip_id']}' references unknown service_id '{row['service_id']}'")

    # Stop_times -> Trips and Stops
    for index, row in stop_times_df.iterrows():
        if row["trip_id"] not in valid_trips:
            errors.append(f"stop_times row {index + 2} references unknown trip_id '{row['trip_id']}'")
        if row["stop_id"] not in valid_stops:
            errors.append(f"stop_times row {index + 2} references unknown stop_id '{row['stop_id']}'")

    # 3. Stop sequence ascending with no gaps per trip
    grouped_stops = stop_times_df.groupby("trip_id")
    for trip_id, group in grouped_stops:
        try:
            sequences = group["stop_sequence"].astype(int).tolist()
            expected = list(range(1, len(sequences) + 1))
            if sequences != expected:
                errors.append(f"Trip '{trip_id}' has invalid stop_sequence order or gaps: {sequences} (expected {expected})")
        except ValueError:
            errors.append(f"Trip '{trip_id}' has non-integer stop_sequence values")

    # 4. Check that no active station has null or missing coordinates
    active_stops = set(stop_times_df["stop_id"])
    for index, row in stops_df.iterrows():
        stop_id = row["stop_id"]
        if stop_id in active_stops:
            lat = row.get("stop_lat")
            lon = row.get("stop_lon")
            if pd.isna(lat) or pd.isna(lon) or str(lat).strip() == "" or str(lon).strip() == "" or str(lat).lower() == "null":
                errors.append(f"Active station '{stop_id}' in active trip has null or missing coordinates in stops.txt")

    # 5. Time format and monotonic increase. Untimed intermediate stops (both times blank) are valid
    #    GTFS and mean "not known"; the first and last stop of a trip must always be timed.
    for trip_id, group in grouped_stops:
        prev_seconds = -1
        first_index, last_index = group.index[0], group.index[-1]
        for index, row in group.iterrows():
            if pd.isna(row["arrival_time"]) and pd.isna(row["departure_time"]):
                if index in (first_index, last_index):
                    errors.append(f"Trip '{trip_id}' has no time at its first or last stop '{row['stop_id']}'")
                continue
            arr = str(row["arrival_time"]).strip()
            dep = str(row["departure_time"]).strip()
            if not TIME_REGEX.match(arr) or not TIME_REGEX.match(dep):
                errors.append(f"Trip '{trip_id}' stop '{row['stop_id']}' has invalid time format (arr: {arr}, dep: {dep})")
                continue

            h, m, s = map(int, arr.split(":"))
            arr_sec = h * 3600 + m * 60 + s
            dh, dm, ds = map(int, dep.split(":"))
            dep_sec = dh * 3600 + dm * 60 + ds

            if dep_sec < arr_sec:
                errors.append(f"Trip '{trip_id}' stop '{row['stop_id']}' departure ({dep}) is earlier than arrival ({arr})")
            if arr_sec < prev_seconds:
                errors.append(f"Trip '{trip_id}' stop '{row['stop_id']}' arrival ({arr}) is earlier than preceding stop time")
            prev_seconds = dep_sec

    # 6. Calendar date validation
    for index, row in calendar_df.iterrows():
        start = str(row["start_date"]).strip()
        if pd.isna(row["end_date"]):
            logger.warning(
                f"Calendar service '{row['service_id']}' has no end_date: none has been announced. "
                "Strict GTFS consumers require one, so this feed is for RailPulse's own use until it is known."
            )
            end = start
        else:
            end = str(row["end_date"]).strip()
        if len(start) != 8 or not start.isdigit() or len(end) != 8 or not end.isdigit():
            errors.append(f"Calendar service '{row['service_id']}' has invalid date format (start: {start}, end: {end})")
        elif int(start) > int(end):
            errors.append(f"Calendar service '{row['service_id']}' start_date ({start}) is after end_date ({end})")

    is_valid = len(errors) == 0
    return is_valid, errors


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate generated GTFS directory")
    parser.add_argument("--gtfs-dir", default="data/gtfs", help="Path to GTFS directory")
    args = parser.parse_args()

    logger.info(f"Validating GTFS directory: {args.gtfs_dir}")
    gtfs_dir = args.gtfs_dir

    is_valid, errors = validate_gtfs_directory(gtfs_dir)
    if is_valid:
        logger.info("VALIDATION PASSED: All GTFS consistency and schema checks passed successfully.")
        sys.exit(0)
    else:
        logger.error(f"VALIDATION FAILED: Found {len(errors)} errors:")
        for err in errors:
            logger.error(f" - {err}")
        sys.exit(1)


if __name__ == "__main__":
    main()
