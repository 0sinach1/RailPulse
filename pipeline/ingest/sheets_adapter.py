# sheets_adapter.py — Ingest adapter for raw schedule announcements / Google Sheets exports.
# Follows the Adapter pattern (ARCHITECTURE.md §2).
# What it does: Reads raw schedule CSV rows, validates required fields, and normalizes them into standard schedule-event dicts.
# What it reads: Path to raw schedule CSV (e.g. data/schedule_log.csv or exported Google Sheet).
# What it writes: Nothing directly (returns a list of normalized dicts to the transform stage).

import logging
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


def parse_days_active(raw_value: Any) -> Optional[List[str]]:
    """Normalizes the days_active value into a list of lowercase weekday names."""
    if pd.isna(raw_value):
        return None
    if isinstance(raw_value, list):
        days = [str(d).strip().lower() for d in raw_value]
    elif isinstance(raw_value, str):
        # Support semicolon, comma, or space separated
        delimiters = [";", ","]
        text = raw_value.strip()
        for delim in delimiters:
            if delim in text:
                days = [d.strip().lower() for d in text.split(delim)]
                break
        else:
            days = [text.lower()]
    else:
        return None

    valid = [d for d in days if d in VALID_DAYS]
    return valid if valid else None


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

        direction = str(row.get("direction", "outbound")).strip().lower()
        if direction not in ("outbound", "inbound"):
            direction = "outbound"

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
            "source_type": source_type,
            "source_url": source_url,
            "notes": notes,
            "logged_at": str(row["logged_at"]).strip(),
        }
        records.append(record)

    logger.info(f"Successfully normalized {len(records)} schedule records ({len(df) - len(records)} skipped).")
    return records
