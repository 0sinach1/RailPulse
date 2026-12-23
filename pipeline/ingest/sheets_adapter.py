# sheets_adapter.py — Ingest adapter for raw schedule announcements / Google Sheets exports.
# Follows the Adapter pattern (ARCHITECTURE.md §2).
# What it does: Reads raw schedule CSV rows, validates required fields, and normalizes them into standard schedule-event dicts.
# What it reads: Path to raw schedule CSV (e.g. data/schedule_log.csv or exported Google Sheet).
# What it writes: Nothing directly (returns a list of normalized dicts to the transform stage).

import logging
import re
from typing import Any, Dict, List, Optional
import pandas as pd

logger = logging.getLogger(__name__)

REQUIRED_FIELDS = [
    "route_id",
    "scheduled_departure",
    "scheduled_arrival_terminus",
    "days_active",
    "effective_from",
    "source_type",
    "logged_at",
]

VALID_SOURCE_TYPES = {"official_post", "nrc_site", "manual_observation"}
VALID_DAYS = {"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"}
VALID_ROUTES = {"yellow-line", "blue-line"}
VALID_DIRECTIONS = {"outbound", "inbound"}

# One entry of the stop_times cell: "stadium 08:03:50/08:04:50" (DATA_MODEL.md §3).
STOP_TIME_ENTRY = re.compile(r"^(?P<stop_id>[a-z0-9-]+)\s+(?P<arrival_time>\d{2}:[0-5]\d:[0-5]\d)/(?P<departure_time>\d{2}:[0-5]\d:[0-5]\d)$")

DAY_NAME_MAP = {
    "mon": "monday",
    "monday": "monday",
    "tue": "tuesday",
    "tues": "tuesday",
    "tuesday": "tuesday",
    "wed": "wednesday",
    "wednesday": "wednesday",
    "thu": "thursday",
    "thur": "thursday",
    "thurs": "thursday",
    "thursday": "thursday",
    "fri": "friday",
    "friday": "friday",
    "sat": "saturday",
    "saturday": "saturday",
    "sun": "sunday",
    "sunday": "sunday",
}


def parse_days_active(raw_value: Any) -> Optional[List[str]]:
    """
    Normalizes the days_active value into a list of lowercase weekday names.
    Returns None if any token is unrecognized: publishing only the days that happened to parse
    would silently change the schedule.
    """
    if pd.isna(raw_value):
        return None
    if isinstance(raw_value, list):
        raw_tokens = [str(d).strip().lower() for d in raw_value]
    elif isinstance(raw_value, str):
        delimiters = [";", ","]
        text = raw_value.strip()
        for delim in delimiters:
            if delim in text:
                raw_tokens = [d.strip().lower() for d in text.split(delim)]
                break
        else:
            raw_tokens = [text.lower()]
    else:
        return None

    normalized_days: List[str] = []
    for token in raw_tokens:
        clean_token = DAY_NAME_MAP.get(token)
        if clean_token is None:
            return None
        if clean_token not in normalized_days:
            normalized_days.append(clean_token)

    return normalized_days if normalized_days else None


def parse_stop_times(raw_value: Any) -> Optional[List[Dict[str, str]]]:
    """
    Parses the stop_times cell into a list of intermediate stop times. A blank cell gives [].
    Returns None if any entry is malformed, so a typo is reported rather than dropped.
    """
    if pd.isna(raw_value) or not str(raw_value).strip():
        return []
    matches = [STOP_TIME_ENTRY.match(entry.strip()) for entry in str(raw_value).strip().rstrip(";").split(";")]
    return None if None in matches else [match.groupdict() for match in matches]


def ingest_schedule_sheet(source_path: str) -> List[Dict[str, Any]]:
    """
    Reads a raw schedule CSV and returns a list of normalized schedule-event records.
    Rows missing required fields or containing invalid data are logged with reasons and skipped.
    """
    logger.info(f"Ingesting raw schedule data from: {source_path}")
    try:
        df = pd.read_csv(source_path)
    except Exception as exc:
        logger.error(f"Failed to read CSV at {source_path}: {exc}")
        raise

    records: List[Dict[str, Any]] = []

    for index, row in df.iterrows():
        row_num = index + 2  # 1-indexed accounting for CSV header
        skip_reasons: List[str] = []

        # Check required fields
        for field in REQUIRED_FIELDS:
            if field not in df.columns or pd.isna(row.get(field)) or str(row.get(field)).strip() == "":
                skip_reasons.append(f"Missing required field '{field}'")

        if skip_reasons:
            logger.warning(f"Row {row_num} skipped: {'; '.join(skip_reasons)}")
            continue

        route_id = str(row["route_id"]).strip().lower()
        if route_id not in VALID_ROUTES:
            logger.warning(f"Row {row_num} skipped: unknown route_id '{route_id}' (must be one of {VALID_ROUTES})")
            continue

        source_type = str(row["source_type"]).strip().lower()
        if source_type not in VALID_SOURCE_TYPES:
            logger.warning(f"Row {row_num} skipped: invalid source_type '{source_type}' (must be one of {VALID_SOURCE_TYPES})")
            continue

        days_active = parse_days_active(row["days_active"])
        if not days_active:
            logger.warning(f"Row {row_num} skipped: invalid or empty days_active '{row['days_active']}'")
            continue

        effective_from = str(row["effective_from"]).strip()
        effective_to = str(row["effective_to"]).strip() if "effective_to" in df.columns and not pd.isna(row["effective_to"]) and str(row["effective_to"]).strip() else None

        raw_direction = row.get("direction")
        direction = "" if pd.isna(raw_direction) else str(raw_direction).strip().lower()
        if direction not in VALID_DIRECTIONS:
            logger.warning(f"Row {row_num} skipped: missing or invalid direction '{raw_direction}' (must be one of {VALID_DIRECTIONS}; never assumed)")
            continue

        stop_times = parse_stop_times(row.get("stop_times"))
        if stop_times is None:
            logger.warning(f"Row {row_num} skipped: malformed stop_times '{row['stop_times']}'")
            continue

        notes = str(row["notes"]).strip() if "notes" in df.columns and not pd.isna(row["notes"]) else ""
        source_url = str(row["source_url"]).strip() if "source_url" in df.columns and not pd.isna(row["source_url"]) else ""

        record: Dict[str, Any] = {
            "route_id": route_id,
            "scheduled_departure": str(row["scheduled_departure"]).strip(),
            "scheduled_arrival_terminus": str(row["scheduled_arrival_terminus"]).strip(),
            "days_active": days_active,
            "effective_from": effective_from,
            "effective_to": effective_to,
            "direction": direction,
            "stop_times": stop_times,
            "source_type": source_type,
            "source_url": source_url,
            "notes": notes,
            "logged_at": str(row["logged_at"]).strip(),
        }
        records.append(record)

    logger.info(f"Successfully normalized {len(records)} schedule records ({len(df) - len(records)} skipped).")
    return records
