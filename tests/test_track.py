# test_track.py — Tests for the track geometry builder and the published data/track.json.
# What it does: Checks that gaps are rejected and that the published track is complete and close to its stations.
# What it reads: data/stations.json, data/track.json.
# What it writes: Nothing.

import json
import os
import unittest

from pipeline.fetch_track import MAX_STATION_OFFSET_METERS, build_line, join_ways, project

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")


class TestTrack(unittest.TestCase):
    def test_join_ways_orients_segments_and_rejects_gaps(self):
        self.assertEqual(join_ways([[2, 1], [2, 3], [4, 3]]), [1, 2, 3, 4])
        with self.assertRaises(ValueError):
            join_ways([[1, 2], [3, 4]])

    def test_station_far_from_track_is_rejected(self):
        stations = [{"id": "a", "lat": 9.0, "lng": 7.0}, {"id": "b", "lat": 9.1, "lng": 7.1}]
        with self.assertRaises(ValueError):
            build_line([(9.0, 7.0), (9.0, 7.1)], stations)

    def test_published_track_visits_every_station_in_order(self):
        with open(os.path.join(DATA, "stations.json"), encoding="utf-8") as f:
            stations = json.load(f)["stations"]
        with open(os.path.join(DATA, "track.json"), encoding="utf-8") as f:
            lines = json.load(f)["lines"]
        self.assertEqual({line["id"] for line in lines}, {"yellow-line", "blue-line"})
        for line in lines:
            on_line = sorted((s for s in stations if line["id"] in s["line_ids"]), key=lambda s: s["sequence"][line["id"]])
            indexes = [line["stop_indexes"][s["id"]] for s in on_line]
            self.assertEqual(indexes, sorted(set(indexes)))
            self.assertEqual((indexes[0], indexes[-1]), (0, len(line["points"]) - 1))
            self.assertTrue(line["source"] and line["last_verified"])
            for station, index in zip(on_line, indexes):
                point = line["points"][index]
                offset = project((station["lat"], station["lng"]), point, point)[0]
                self.assertLess(offset, MAX_STATION_OFFSET_METERS, station["id"])


if __name__ == "__main__":
    unittest.main()
