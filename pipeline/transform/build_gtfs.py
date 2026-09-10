# build_gtfs.py — GTFS generation and transformation module.
# Follows the Factory pattern (ARCHITECTURE.md §5) and Pipeline / ETL pattern (§3).
# What it does: Reshapes normalized schedule-event records and station reference data into standard GTFS files.
# What it reads: Normalized schedule-event records (from sheets_adapter), data/stations.json.
# What it writes: data/gtfs/stops.txt, routes.txt, trips.txt, stop_times.txt, calendar.txt.

import json
import logging
import math
import os
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple
import pandas as pd

logger = logging.getLogger(__name__)

EARTH_RADIUS_METERS = 6371000.0


def haversine_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculates distance in meters between two lat/lng points using the Haversine formula."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = math.sin(delta_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return EARTH_RADIUS_METERS * c


def parse_iso_time(iso_str: str) -> datetime:
    """Parses an ISO 8601 timestamp string into a datetime object."""
    return datetime.fromisoformat(iso_str)


def format_gtfs_time(dt: datetime) -> str:
    """Formats datetime as HH:MM:SS."""
    return dt.strftime("%H:%M:%S")


def format_gtfs_date(date_str: str, default_distant: str = "20271231") -> str:
    """Converts YYYY-MM-DD to GTFS YYYYMMDD."""
    if not date_str:
        return default_distant
    cleaned = date_str.replace("-", "").strip()
    if len(cleaned) == 8 and cleaned.isdigit():
        return cleaned
    try:
        dt = datetime.fromisoformat(date_str)
        return dt.strftime("%Y%m%d")
    except Exception:
        return default_distant


WEEKDAY_ORDER = {
    "monday": 1,
    "tuesday": 2,
    "wednesday": 3,
    "thursday": 4,
    "friday": 5,
    "saturday": 6,
    "sunday": 7,
}


def create_trip(
    route: Dict[str, Any],
    scheduled_time: str,
    calendar_pattern: Any = None,
    direction: str = "outbound",
    headsign: Optional[str] = None,
    service_id: Optional[str] = None,
) -> Dict[str, str]:
    """
    Factory pattern constructor (ARCHITECTURE.md §5) for GTFS trip records.
    Standardizes trip_id formatting ({line-id}-{HHMM}-{direction}) and headsigns.
    Accepts (route, scheduled_time, calendar_pattern) per ARCHITECTURE.md or explicit service_id.
    """
    actual_service_id = service_id
    if not actual_service_id:
        if isinstance(calendar_pattern, str):
            actual_service_id = calendar_pattern
        elif isinstance(calendar_pattern, dict) and "service_id" in calendar_pattern:
            actual_service_id = calendar_pattern["service_id"]
        else:
            actual_service_id = "service-default"

    hhmm = scheduled_time.replace(":", "")[:4]
    trip_id = f"{route['id']}-{hhmm}-{direction}"

    if not headsign:
        headsign = route.get("terminus_b_name", "") if direction == "outbound" else route.get("terminus_a_name", "")

    return {
        "trip_id": trip_id,
        "route_id": route["id"],
        "service_id": actual_service_id,
        "trip_headsign": headsign,
    }


def generate_service_id(days_active: List[str], effective_from: str, effective_to: Optional[str]) -> str:
    """Generates a deterministic, unique service_id to preserve schedule history."""
    sorted_days = sorted(days_active, key=lambda d: WEEKDAY_ORDER.get(d, 99))
    if sorted_days == ["monday", "tuesday", "wednesday", "thursday", "friday"]:
        short_days = "weekday"
    elif sorted_days == ["saturday", "sunday"]:
        short_days = "weekend"
    elif len(sorted_days) == 7:
        short_days = "daily"
    else:
        short_days = "-".join(d[:3] for d in sorted_days)

    start_fmt = format_gtfs_date(effective_from)
    end_fmt = format_gtfs_date(effective_to, default_distant="open")
    return f"service-{short_days}-{start_fmt}-{end_fmt}"


def load_stations_reference(stations_path: str) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Loads station reference JSON and returns lines dict and stations list."""
    with open(stations_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    lines = {line["id"]: line for line in data["lines"]}
    stations = data["stations"]
    return lines, stations


def build_gtfs_datasets(
    normalized_records: List[Dict[str, Any]],
    stations_path: str,
    output_dir: str,
) -> Dict[str, pd.DataFrame]:
    """
    Transforms normalized schedule events and station data into standard GTFS files:
    stops.txt, routes.txt, trips.txt, stop_times.txt, calendar.txt.
    """
    lines_meta, stations_data = load_stations_reference(stations_path)
    station_lookup = {s["id"]: s for s in stations_data}

    # Augment lines_meta with terminus names
    for line_id, line in lines_meta.items():
        term_a_id = line.get("terminus_a")
        term_b_id = line.get("terminus_b")
        line["terminus_a_name"] = station_lookup[term_a_id]["name"] if term_a_id in station_lookup else ""
        line["terminus_b_name"] = station_lookup[term_b_id]["name"] if term_b_id in station_lookup else ""

    # 1. Build stops.txt
    stops_rows = []
    for station in stations_data:
        stops_rows.append({
            "stop_id": station["id"],
            "stop_name": station["name"],
            "stop_lat": station["lat"],
            "stop_lon": station["lng"],
        })
    df_stops = pd.DataFrame(stops_rows)

    # 2. Build routes.txt
    routes_rows = []
    for line_id, line in lines_meta.items():
        routes_rows.append({
            "route_id": line["id"],
            "route_short_name": line["name"].replace(" Line", ""),
            "route_long_name": line["name"],
            "route_color": line["color"],
        })
    df_routes = pd.DataFrame(routes_rows)

    # 3. Build calendar.txt, trips.txt, and stop_times.txt
    calendar_map: Dict[str, Dict[str, Any]] = {}
    trips_rows: List[Dict[str, str]] = []
    stop_times_rows: List[Dict[str, Any]] = []

    for rec in normalized_records:
        route_id = rec["route_id"]
        if route_id not in lines_meta:
            logger.warning(f"Skipping record with unknown route_id '{route_id}'")
            continue

        route = lines_meta[route_id]
        days_active = rec["days_active"]
        effective_from = rec["effective_from"]
        effective_to = rec.get("effective_to")
        direction = rec.get("direction", "outbound")

        # Parse departure and arrival times
        try:
            dep_dt = parse_iso_time(rec["scheduled_departure"])
            arr_dt = parse_iso_time(rec["scheduled_arrival_terminus"])
        except Exception as exc:
            logger.warning(f"Skipping record with unparseable timestamps: {exc}")
            continue

        if arr_dt <= dep_dt:
            logger.warning(f"Skipping record where arrival ({arr_dt}) is not after departure ({dep_dt})")
            continue

        total_duration_sec = (arr_dt - dep_dt).total_seconds()

        # Generate service_id
        service_id = generate_service_id(days_active, effective_from, effective_to)
        if service_id not in calendar_map:
            start_date_gtfs = format_gtfs_date(effective_from)
            end_date_gtfs = format_gtfs_date(effective_to)
            all_days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
            cal_entry: Dict[str, Any] = {"service_id": service_id}
            for d in all_days:
                cal_entry[d] = 1 if d in days_active else 0
            cal_entry["start_date"] = start_date_gtfs
            cal_entry["end_date"] = end_date_gtfs
            calendar_map[service_id] = cal_entry

        # Generate trip using Factory function
        dep_time_str = format_gtfs_time(dep_dt)
        trip_dict = create_trip(
            route=route,
            scheduled_time=dep_time_str,
            calendar_pattern=service_id,
            direction=direction,
            headsign=rec.get("headsign"),
        )
        trip_id = trip_dict["trip_id"]

        # Prevent duplicate trip_ids
        existing_trip_ids = {t["trip_id"] for t in trips_rows}
        if trip_id in existing_trip_ids:
            suffix = 2
            while f"{trip_id}-{suffix}" in existing_trip_ids:
                suffix += 1
            trip_id = f"{trip_id}-{suffix}"
            trip_dict["trip_id"] = trip_id

        trips_rows.append(trip_dict)

        # Get stations for route ordered by sequence
        route_stations = [s for s in stations_data if route_id in s["line_ids"]]
        route_stations.sort(key=lambda s: s["sequence"][route_id])

        if direction == "inbound":
            route_stations = list(reversed(route_stations))

        # Calculate cumulative along-track distances between stops
        cumulative_dist = [0.0]
        for i in range(1, len(route_stations)):
            prev_s = route_stations[i - 1]
            curr_s = route_stations[i]
            dist = haversine_distance(prev_s["lat"], prev_s["lng"], curr_s["lat"], curr_s["lng"])
            cumulative_dist.append(cumulative_dist[-1] + dist)

        total_dist = cumulative_dist[-1] if cumulative_dist[-1] > 0 else 1.0

        # Generate stop_times rows with distance-interpolated arrival and departure times
        for seq_idx, station in enumerate(route_stations, start=1):
            fraction = cumulative_dist[seq_idx - 1] / total_dist
            stop_dt = dep_dt + timedelta(seconds=fraction * total_duration_sec)
            stop_time_str = format_gtfs_time(stop_dt)

            stop_times_rows.append({
                "trip_id": trip_id,
                "stop_id": station["id"],
                "stop_sequence": seq_idx,
                "arrival_time": stop_time_str,
                "departure_time": stop_time_str,
            })

    df_calendar = pd.DataFrame(list(calendar_map.values()))
    df_trips = pd.DataFrame(trips_rows)
    df_stop_times = pd.DataFrame(stop_times_rows)

    os.makedirs(output_dir, exist_ok=True)

    # Save to standard GTFS CSVs (comma-separated, official GTFS naming)
    df_stops.to_csv(os.path.join(output_dir, "stops.txt"), index=False)
    df_routes.to_csv(os.path.join(output_dir, "routes.txt"), index=False)
    df_trips.to_csv(os.path.join(output_dir, "trips.txt"), index=False)
    df_stop_times.to_csv(os.path.join(output_dir, "stop_times.txt"), index=False)
    df_calendar.to_csv(os.path.join(output_dir, "calendar.txt"), index=False)

    logger.info(f"GTFS dataset successfully built in {output_dir}:")
    logger.info(f" - stops.txt: {len(df_stops)} rows")
    logger.info(f" - routes.txt: {len(df_routes)} rows")
    logger.info(f" - trips.txt: {len(df_trips)} rows")
    logger.info(f" - stop_times.txt: {len(df_stop_times)} rows")
    logger.info(f" - calendar.txt: {len(df_calendar)} rows")

    return {
        "stops": df_stops,
        "routes": df_routes,
        "trips": df_trips,
        "stop_times": df_stop_times,
        "calendar": df_calendar,
    }
