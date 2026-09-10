# test_pipeline.py — Unit and integration tests for Phase 2 Schedule Pipeline.
# Tests ingest adapter, GTFS generation, validator, and incremental update history preservation.

import os
import shutil
import tempfile
import unittest
from pipeline.ingest.sheets_adapter import ingest_schedule_sheet, parse_days_active
from pipeline.transform.build_gtfs import (
    build_gtfs_datasets,
    haversine_distance,
    create_trip,
    generate_service_id,
)
from pipeline.validate.validate_gtfs import validate_gtfs_directory


class TestPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
        cls.stations_path = os.path.join(cls.repo_root, "data", "stations.json")
        cls.sample_schedule = os.path.join(cls.repo_root, "data", "schedule_log.csv")

    def test_days_active_parser(self):
        self.assertEqual(parse_days_active("monday;tuesday;wednesday"), ["monday", "tuesday", "wednesday"])
        self.assertEqual(parse_days_active("friday, saturday"), ["friday", "saturday"])
        self.assertEqual(parse_days_active("mon, tue, wed, thu, fri"), ["monday", "tuesday", "wednesday", "thursday", "friday"])
        self.assertIsNone(parse_days_active(""))
        self.assertIsNone(parse_days_active(None))

    def test_haversine_distance(self):
        # As the crow flies, distance between Abuja Metro station and Airport station is ~22.4km
        dist = haversine_distance(9.0504383, 7.4717895, 9.00671, 7.272395)
        self.assertTrue(20000 < dist < 25000, f"Unexpected distance: {dist}")

    def test_create_trip_factory(self):
        route = {"id": "yellow-line", "terminus_a_name": "Abuja Metro", "terminus_b_name": "Airport"}
        # Test positional invocation per ARCHITECTURE.md §5: (route, scheduled_time, calendar_pattern)
        trip = create_trip(route, "08:00:00", "service-weekday-20260529-open", "outbound")
        self.assertEqual(trip["trip_id"], "yellow-line-0800-outbound")
        self.assertEqual(trip["trip_headsign"], "Airport")
        self.assertEqual(trip["service_id"], "service-weekday-20260529-open")

        # Test with dict calendar pattern
        trip_dict = create_trip(route, "09:00:00", {"service_id": "service-2"}, "inbound")
        self.assertEqual(trip_dict["trip_id"], "yellow-line-0900-inbound")
        self.assertEqual(trip_dict["trip_headsign"], "Abuja Metro")

    def test_generate_service_id(self):
        sid = generate_service_id(["monday", "tuesday", "wednesday", "thursday", "friday"], "2026-05-29", None)
        self.assertEqual(sid, "service-weekday-20260529-open")

        sid_weekend = generate_service_id(["saturday", "sunday"], "2026-10-01", "2026-10-02")
        self.assertEqual(sid_weekend, "service-weekend-20261001-20261002")

    def test_ingest_and_validation_end_to_end(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            gtfs_out = os.path.join(temp_dir, "gtfs")
            recs = ingest_schedule_sheet(self.sample_schedule)
            self.assertEqual(len(recs), 12)

            datasets = build_gtfs_datasets(recs, self.stations_path, gtfs_out)
            self.assertEqual(len(datasets["stops"]), 12)
            self.assertEqual(len(datasets["routes"]), 2)
            self.assertEqual(len(datasets["trips"]), 12)

            is_valid, errors = validate_gtfs_directory(gtfs_out)
            self.assertTrue(is_valid, f"Validation failed with errors: {errors}")

    def test_incremental_schedule_update_preserves_history(self):
        """Re-running the pipeline after adding an adjusted schedule creates a new service_id without overwriting."""
        with tempfile.TemporaryDirectory() as temp_dir:
            test_csv = os.path.join(temp_dir, "schedule.csv")
            shutil.copyfile(self.sample_schedule, test_csv)

            # Append an adjusted holiday service
            with open(test_csv, "a", encoding="utf-8") as f:
                f.write('yellow-line,2026-10-01T12:00:00+01:00,2026-10-01T12:45:00+01:00,"saturday;sunday",2026-10-01,2026-10-02,outbound,official_post,https://fcta.gov.ng,Independence Day special schedule,2026-09-20T10:00:00+01:00\n')

            gtfs_out = os.path.join(temp_dir, "gtfs")
            recs = ingest_schedule_sheet(test_csv)
            self.assertEqual(len(recs), 13)

            datasets = build_gtfs_datasets(recs, self.stations_path, gtfs_out)
            # Calendar should now have 2 distinct service_ids
            self.assertEqual(len(datasets["calendar"]), 2)

            is_valid, errors = validate_gtfs_directory(gtfs_out)
            self.assertTrue(is_valid, f"Validation failed with errors: {errors}")


if __name__ == "__main__":
    unittest.main()
