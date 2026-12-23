# fetch_track.py — builds the real track geometry the map draws and animates along.
# What it does: Downloads each line's OpenStreetMap route relation, joins its track segments in order,
#   marks where each station sits on the track, and drops points that change the shape by under 3 metres.
# What it reads: OpenStreetMap API (free, no key), data/stations.json.
# What it writes: data/track.json (DATA_MODEL.md §1b). Run by hand, only when OSM's track mapping changes.

import json
import math
import os
import urllib.request
from datetime import date
from typing import Any, Dict, List, Tuple

Point = Tuple[float, float]  # (lat, lng)

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
OSM_RELATION_URL = "https://api.openstreetmap.org/api/0.6/relation/{}/full.json"

# The outbound (terminus_a to terminus_b) route relation of each line.
RELATIONS = {"yellow-line": 8441841, "blue-line": 8442724}

SIMPLIFY_METERS = 3.0
MAX_STATION_OFFSET_METERS = 50.0
EARTH_RADIUS_METERS = 6371000.0


def to_xy(point: Point) -> Point:
    """Local flat projection in metres, accurate to well under a metre per kilometre at city scale."""
    return (
        math.radians(point[1]) * EARTH_RADIUS_METERS * math.cos(math.radians(9.06)),
        math.radians(point[0]) * EARTH_RADIUS_METERS,
    )


def project(point: Point, start: Point, end: Point) -> Tuple[float, Point]:
    """Nearest position to point on the segment start-end, as (distance in metres, position)."""
    (px, py), (ax, ay), (bx, by) = to_xy(point), to_xy(start), to_xy(end)
    length_sq = (bx - ax) ** 2 + (by - ay) ** 2
    t = 0.0 if length_sq == 0 else max(0.0, min(1.0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length_sq))
    distance = math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay))
    return distance, (start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t)


def join_ways(ways: List[List[int]]) -> List[int]:
    """Joins ordered ways into one node path. Raises if they do not connect; gaps are never bridged."""
    path = list(ways[0])
    if len(ways) > 1 and path[-1] not in (ways[1][0], ways[1][-1]):
        path.reverse()
    for way in ways[1:]:
        if path[-1] == way[0]:
            path.extend(way[1:])
        elif path[-1] == way[-1]:
            path.extend(reversed(way[:-1]))
        else:
            raise ValueError(f"Track gap in OSM relation after node {path[-1]}")
    return path


def simplify(points: List[Point]) -> List[Point]:
    """Douglas-Peucker: keeps both ends and every point more than SIMPLIFY_METERS off the kept line."""
    if len(points) < 3:
        return points
    offsets = [project(point, points[0], points[-1])[0] for point in points[1:-1]]
    worst = max(range(len(offsets)), key=offsets.__getitem__)
    if offsets[worst] <= SIMPLIFY_METERS:
        return [points[0], points[-1]]
    return simplify(points[: worst + 2])[:-1] + simplify(points[worst + 1 :])


def build_line(track: List[Point], stations: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Cuts the track at each station, in order, and simplifies between stations."""
    cuts: List[Tuple[int, Point]] = []
    first_segment = 0
    for station in stations:
        here = (station["lat"], station["lng"])
        candidates = [(*project(here, track[i], track[i + 1]), i) for i in range(first_segment, len(track) - 1)]
        distance, position, segment = min(candidates)
        if distance > MAX_STATION_OFFSET_METERS:
            raise ValueError(f"{station['id']} is {distance:.0f} m from the track")
        cuts.append((segment, position))
        first_segment = segment

    points: List[Point] = [cuts[0][1]]
    stop_indexes = {stations[0]["id"]: 0}
    for (seg_a, pos_a), (seg_b, pos_b), station in zip(cuts, cuts[1:], stations[1:]):
        points.extend(simplify([pos_a, *track[seg_a + 1 : seg_b + 1], pos_b])[1:])
        stop_indexes[station["id"]] = len(points) - 1
    return {"points": [[round(lat, 6), round(lng, 6)] for lat, lng in points], "stop_indexes": stop_indexes}


def fetch_line(line_id: str, stations: List[Dict[str, Any]]) -> Dict[str, Any]:
    relation_id = RELATIONS[line_id]
    with urllib.request.urlopen(OSM_RELATION_URL.format(relation_id), timeout=60) as response:
        elements = json.load(response)["elements"]
    nodes = {e["id"]: (e["lat"], e["lon"]) for e in elements if e["type"] == "node"}
    ways = {e["id"]: e for e in elements if e["type"] == "way"}
    relation = next(e for e in elements if e["type"] == "relation" and e["id"] == relation_id)
    track_ways = [
        ways[m["ref"]]["nodes"]
        for m in relation["members"]
        if m["type"] == "way" and ways[m["ref"]].get("tags", {}).get("railway") in ("rail", "light_rail")
    ]
    on_line = sorted((s for s in stations if line_id in s["line_ids"]), key=lambda s: s["sequence"][line_id])
    return {
        "id": line_id,
        **build_line([nodes[n] for n in join_ways(track_ways)], on_line),
        "source": f"OpenStreetMap relation/{relation_id} (\"{relation['tags']['name']}\"), © OpenStreetMap contributors, ODbL",
        "last_verified": date.today().isoformat(),
    }


def main() -> None:
    with open(os.path.join(DATA_DIR, "stations.json"), encoding="utf-8") as f:
        stations = json.load(f)["stations"]
    lines = [fetch_line(line_id, stations) for line_id in RELATIONS]
    with open(os.path.join(DATA_DIR, "track.json"), "w", encoding="utf-8") as f:
        json.dump({"lines": lines}, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    for line in lines:
        print(f"{line['id']}: {len(line['points'])} points, stops at {line['stop_indexes']}")


if __name__ == "__main__":
    main()
