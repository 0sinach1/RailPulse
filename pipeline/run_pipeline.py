# run_pipeline.py — End-to-end runner for the Phase 2 Schedule Pipeline.
# Orchestrates: Ingest (sheets_adapter) -> Transform (build_gtfs) -> Validate (validate_gtfs).
# Follows the Pipeline / ETL pattern (ARCHITECTURE.md §3).
# What it does: Runs the entire schedule-to-GTFS pipeline in a single command with diagnostics.
# What it reads: Path to schedule sheet CSV, data/stations.json.
# What it writes: data/gtfs/stops.txt, routes.txt, trips.txt, stop_times.txt, calendar.txt.

import argparse
import logging
import os
import shutil
import sys
import tempfile

# Ensure repository root is on sys.path
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from pipeline.ingest.sheets_adapter import ingest_schedule_sheet
from pipeline.transform.build_gtfs import build_gtfs_datasets
from pipeline.validate.validate_gtfs import validate_gtfs_directory

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("pipeline")


def run(schedule_csv: str, stations_json: str, output_dir: str) -> None:
    """Executes the pipeline end-to-end. output_dir is only touched once validation has passed."""
    logger.info("=== STEP 1: INGEST ===")
    records = ingest_schedule_sheet(schedule_csv)
    if not records:
        logger.error("No valid schedule records found. Aborting pipeline.")
        sys.exit(1)

    logger.info(f"Ingested {len(records)} normalized records.")

    with tempfile.TemporaryDirectory() as staging_dir:
        logger.info("=== STEP 2: TRANSFORM ===")
        build_gtfs_datasets(records, stations_json, staging_dir)
        logger.info("Transformation to GTFS completed.")

        logger.info("=== STEP 3: VALIDATE ===")
        is_valid, errors = validate_gtfs_directory(staging_dir)
        if not is_valid:
            logger.error(f"Validation failed with {len(errors)} errors; {output_dir} was left unchanged:")
            for err in errors:
                logger.error(f" - {err}")
            sys.exit(1)

        os.makedirs(output_dir, exist_ok=True)
        for filename in os.listdir(staging_dir):
            shutil.copyfile(os.path.join(staging_dir, filename), os.path.join(output_dir, filename))

    logger.info("=== PIPELINE RUN COMPLETE: GTFS IS VALID AND READY ===")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run RailPulse Schedule -> GTFS pipeline")
    parser.add_argument("--input", default="data/schedule_log.csv", help="Path to raw schedule CSV")
    parser.add_argument("--stations", default="data/stations.json", help="Path to station reference JSON")
    parser.add_argument("--output", default="data/gtfs", help="Directory for output GTFS files")
    args = parser.parse_args()

    run(args.input, args.stations, args.output)


if __name__ == "__main__":
    main()
