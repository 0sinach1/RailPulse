# test_pipeline.py — Unit and integration tests for the Phase 2 Schedule Pipeline.
# What it does: Tests the ingest adapter, GTFS generation, validator, runner, and schedule history preservation.
# What it reads: data/stations.json, data/schedule_log.csv, data/gtfs/, data/observations/.
# What it writes: Nothing outside temporary directories.

import os
import tempfile
import unittest

import pandas as pd

from pipeline.ingest.sheets_adapter import ingest_schedule_sheet, parse_days_active, parse_stop_times
from pipeline.run_pipeline import run
from pipeline.transform.build_gtfs import build_gtfs_datasets, create_trip, format_gtfs_date, generate_service_id
from pipeline.validate.validate_gtfs import validate_gtfs_directory

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
STATIONS = os.path.join(REPO_ROOT, "data", "stations.json")
SCHEDULE_LOG = os.path.join(REPO_ROOT, "data", "schedule_log.csv")
PUBLISHED_GTFS = os.path.join(REPO_ROOT, "data", "gtfs")
SIGNAGE = os.path.join(REPO_ROOT, "data", "observations", "2026-09-11-station-signage", "stop_times.txt")
GTFS_FILES = ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt", "calendar.txt"]

HEADER = (
    "route_id,scheduled_departure,scheduled_arrival_terminus,days_active,effective_from,"
    "effective_to,direction,stop_times,source_type,source_url,notes,logged_at\n"
)


def fixture_row(hour="08", days="monday;tuesday", start="2030-01-01", end="", direction="outbound", stops="") -> str:
    """One synthetic test row. Not real schedule data."""
    return (
        f"yellow-line,2030-01-01T{hour}:00:00+01:00,2030-01-01T{hour}:40:00+01:00,{days},"
        f"{start},{end},{direction},{stops},manual_observation,,test fixture,2030-01-01\n"
    )


class TestPipeline(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = temp.name
        self.gtfs_out = os.path.join(self.temp_dir, "gtfs")

    def write_log(self, *rows: str) -> str:
        path = os.path.join(self.temp_dir, "schedule.csv")
        with open(path, "w", encoding="utf-8") as f:
            f.write(HEADER + "".join(rows))
        return path

    def build(self, *rows: str):
        return build_gtfs_datasets(ingest_schedule_sheet(self.write_log(*rows)), STATIONS, self.gtfs_out)

    def test_days_active_parser(self):
        self.assertEqual(parse_days_active("monday;tuesday"), ["monday", "tuesday"])
        self.assertEqual(parse_days_active("mon, tue, fri"), ["monday", "tuesday", "friday"])
        self.assertIsNone(parse_days_active(""))
        self.assertIsNone(parse_days_active(None))
        # One bad day rejects the value rather than quietly shortening the schedule.
        self.assertIsNone(parse_days_active("monday;tusday"))

    def test_missing_or_invalid_direction_is_skipped_not_assumed(self):
        path = self.write_log(fixture_row(direction=""), fixture_row(direction="north"), fixture_row())
        with self.assertLogs("pipeline.ingest.sheets_adapter", "WARNING") as logs:
            self.assertEqual(len(ingest_schedule_sheet(path)), 1)
        self.assertEqual(len(logs.output), 2)

    def test_create_trip_factory(self):
        route = {"id": "yellow-line", "terminus_a_name": "Abuja Metro", "terminus_b_name": "Airport"}
        self.assertEqual(
            create_trip(route, "09:00:00", "service-x", "inbound"),
            {
                "trip_id": "yellow-line-0900-inbound",
                "route_id": "yellow-line",
                "service_id": "service-x",
                "trip_headsign": "Abuja Metro",
            },
        )

    def test_dates_are_never_substituted(self):
        weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday"]
        self.assertEqual(generate_service_id(weekdays, "2030-01-01", None), "service-weekday-20300101-open")
        with self.assertRaises(ValueError):
            format_gtfs_date("sometime soon")
        with self.assertLogs("pipeline.transform.build_gtfs", "WARNING"):
            datasets = self.build(fixture_row(end="sometime soon"), fixture_row(hour="09"))
        self.assertEqual(len(datasets["trips"]), 1)
        self.assertTrue(datasets["calendar"]["end_date"].isna().all())

    def test_intermediate_stop_times_are_blank_not_interpolated(self):
        self.build(fixture_row())
        times = pd.read_csv(os.path.join(self.gtfs_out, "stop_times.txt"), dtype=str)
        self.assertEqual(times["arrival_time"].iloc[[0, -1]].tolist(), ["08:00:00", "08:40:00"])
        self.assertTrue(times["arrival_time"].iloc[1:-1].isna().all())
        self.assertEqual(validate_gtfs_directory(self.gtfs_out), (True, []))

    def test_logged_stop_times_are_published_and_gaps_stay_blank(self):
        self.build(fixture_row(stops="stadium 08:04:00/08:05:00; wupa 08:20:00/08:21:00"))
        times = pd.read_csv(os.path.join(self.gtfs_out, "stop_times.txt"), dtype=str).set_index("stop_id")
        self.assertEqual(times.loc["stadium", ["arrival_time", "departure_time"]].tolist(), ["08:04:00", "08:05:00"])
        self.assertEqual(times["arrival_time"].notna().sum(), 4)
        self.assertEqual(validate_gtfs_directory(self.gtfs_out), (True, []))

    def test_bad_stop_times_skip_the_row(self):
        self.assertEqual(parse_stop_times(""), [])
        self.assertIsNone(parse_stop_times("stadium 8:04"))
        with self.assertLogs("pipeline.transform.build_gtfs", "WARNING") as logs:
            datasets = self.build(
                fixture_row(stops="gwagwa 08:04:00/08:05:00"),  # not on this line
                fixture_row(stops="wupa 08:04:00/08:05:00; stadium 08:20:00/08:21:00"),  # wrong order
                fixture_row(hour="09"),
            )
        self.assertEqual(len(logs.output), 2)
        self.assertEqual(len(datasets["trips"]), 1)

    def test_validator_rejects_untimed_terminus_and_missing_column(self):
        self.build(fixture_row())
        path = os.path.join(self.gtfs_out, "stop_times.txt")
        times = pd.read_csv(path, dtype=str)
        broken = times.copy()
        broken.loc[broken.index[-1], ["arrival_time", "departure_time"]] = None
        broken.to_csv(path, index=False)
        self.assertFalse(validate_gtfs_directory(self.gtfs_out)[0])
        times.drop(columns="departure_time").to_csv(path, index=False)
        self.assertFalse(validate_gtfs_directory(self.gtfs_out)[0])

    def test_new_schedule_preserves_history_and_duplicates_are_skipped(self):
        with self.assertLogs("pipeline.transform.build_gtfs", "WARNING"):
            datasets = self.build(fixture_row(end="2030-01-31"), fixture_row(start="2030-02-01"), fixture_row(start="2030-02-01"))
        self.assertEqual(
            datasets["calendar"]["service_id"].tolist(),
            ["service-mon-tue-20300101-20300131", "service-mon-tue-20300201-open"],
        )
        self.assertEqual(len(datasets["trips"]), 2)
        self.assertEqual(validate_gtfs_directory(self.gtfs_out), (True, []))

    def test_failed_validation_leaves_published_feed_untouched(self):
        os.makedirs(self.gtfs_out)
        marker = os.path.join(self.gtfs_out, "stops.txt")
        with open(marker, "w", encoding="utf-8") as f:
            f.write("previous release")
        # start_date after end_date is only caught by the validator.
        path = self.write_log(fixture_row(start="2030-02-01", end="2030-01-01"))
        with self.assertRaises(SystemExit):
            run(path, STATIONS, self.gtfs_out)
        with open(marker, encoding="utf-8") as f:
            self.assertEqual(f.read(), "previous release")

    def test_published_feed_matches_log_and_signage(self):
        run(SCHEDULE_LOG, STATIONS, self.gtfs_out)
        for filename in GTFS_FILES:
            with open(os.path.join(self.gtfs_out, filename)) as built, open(os.path.join(PUBLISHED_GTFS, filename)) as published:
                self.assertEqual(built.read(), published.read(), f"data/gtfs/{filename} is stale; re-run the pipeline")

        with open(SIGNAGE) as sign, open(os.path.join(PUBLISHED_GTFS, "stop_times.txt")) as published:
            self.assertEqual(sign.read(), published.read(), "published times differ from the station sign")


if __name__ == "__main__":
    unittest.main()
