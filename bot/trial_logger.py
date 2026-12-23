# trial_logger.py — records Telegram live locations for the two-week train captain trial.
# What it does: Collects locations and notes from riders who joined with the trial code, and reports how
#   well each ride was covered. Temporary trial tool: not the Phase 3 bot, and it never writes pings.csv.
# What it reads: Telegram Bot API (token from TELEGRAM_BOT_TOKEN, or typed when asked), data/stations.json.
# What it writes: ~/railpulse-trial/ only, outside the repo so private locations cannot be committed.
# Needs Python 3.9+ and nothing else. Usage: see bot/README.md.

import argparse
import csv
import getpass
import http.client
import json
import math
import os
import secrets
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

ApiCall = Callable[[Dict[str, Any]], List[Dict[str, Any]]]

LAGOS = timezone(timedelta(hours=1))
STATIONS_PATH = Path(__file__).resolve().parent.parent / "data" / "stations.json"
DEFAULT_DIR = Path.home() / "railpulse-trial"

STATION_RADIUS_METERS = 150.0
MAX_GAP_SECONDS = 60  # The trial target is an update at least this often.
MAX_NOTE_LENGTH = 200
RETRY_SECONDS = 10


class ConnectionProblem(Exception):
    """A temporary failure to reach Telegram. Waiting updates stay on its server for 24 hours."""


class Store:
    """The private trial folder: who joined (state.json) and what they sent (updates.jsonl)."""

    def __init__(self, folder: Path) -> None:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.folder = folder
        self.state_path = folder / "state.json"
        self.updates_path = folder / "updates.jsonl"
        if self.state_path.exists():
            self.state = json.loads(self.state_path.read_text(encoding="utf-8"))
        else:
            self.state = {"join_code": secrets.token_hex(3), "next_label": 1, "captains": {}}
            self.save_state()
        self.seen = {row["update_id"] for row in self.rows()}

    def save_state(self) -> None:
        self._replace(self.state_path, json.dumps(self.state))

    def rows(self) -> List[Dict[str, Any]]:
        if not self.updates_path.exists():
            return []
        return [json.loads(line) for line in self.updates_path.read_text(encoding="utf-8").splitlines() if line]

    def append(self, row: Dict[str, Any]) -> None:
        if row["update_id"] in self.seen:
            return
        with open(self.updates_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
        self.seen.add(row["update_id"])

    def join(self, user_id: str) -> None:
        if user_id not in self.state["captains"]:
            self.state["captains"][user_id] = f"C{self.state['next_label']}"
            self.state["next_label"] += 1
            self.save_state()
            print(f"{self.state['captains'][user_id]} joined.")

    def leave(self, user_id: str) -> None:
        """Forgets a captain and deletes everything they sent."""
        label = self.state["captains"].get(user_id)
        if label is None:
            return
        kept = [json.dumps(row, ensure_ascii=False) + "\n" for row in self.rows() if row["captain"] != label]
        self._replace(self.updates_path, "".join(kept))
        del self.state["captains"][user_id]
        self.save_state()
        print(f"{label} left; their data was deleted. Run 'report' again to refresh station_times.csv.")

    @staticmethod
    def _replace(path: Path, text: str) -> None:
        temp = path.with_suffix(".tmp")
        temp.write_text(text, encoding="utf-8")
        os.replace(temp, path)


def handle_update(store: Store, update: Dict[str, Any]) -> None:
    """Stores one update if it comes from a joined captain in a private chat. Everything else is dropped."""
    edited = "edited_message" in update
    message = update.get("edited_message") or update.get("message")
    if not message or message["chat"]["type"] != "private":
        return
    user_id = str(message["from"]["id"])
    text = (message.get("text") or "").strip()

    if not edited and text.lower() in (f"/join {store.state['join_code']}", f"/start {store.state['join_code']}"):
        store.join(user_id)
        return
    if not edited and text.lower() == "/leave":
        store.leave(user_id)
        return
    captain = store.state["captains"].get(user_id)
    if captain is None:
        return

    row = {
        "update_id": update["update_id"],
        "captain": captain,
        "message_id": message["message_id"],
        "time": message["edit_date"] if edited else message["date"],
    }
    location = message.get("location")
    # A one-off pin is not a ride. Edits only happen to live locations, including the final "stopped" one.
    if location and (edited or "live_period" in location):
        store.append({
            **row,
            "lat": location["latitude"],
            "lng": location["longitude"],
            "accuracy": location.get("horizontal_accuracy"),
        })
    elif text and not edited:
        store.append({**row, "note": text[:MAX_NOTE_LENGTH]})


def telegram_api(token: str) -> ApiCall:
    def call(params: Dict[str, Any]) -> List[Dict[str, Any]]:
        request = urllib.request.Request(
            f"https://api.telegram.org/bot{token}/getUpdates",
            data=json.dumps(params).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=params["timeout"] + 30) as response:
                return json.load(response)["result"]
        except urllib.error.HTTPError as exc:
            if exc.code == 429 or exc.code >= 500:
                raise ConnectionProblem(f"HTTP {exc.code}") from exc
            reasons = {
                401: "the bot token is wrong",
                404: "the bot token is wrong",
                409: "another program or webhook is already reading this bot; use a separate bot for the trial",
            }
            sys.exit(f"Telegram refused the request: {reasons.get(exc.code, f'HTTP {exc.code}')}.")
        except (OSError, http.client.HTTPException, json.JSONDecodeError) as exc:
            raise ConnectionProblem(str(exc)) from exc

    return call


def collect(store: Store, call: ApiCall, watch: bool = False) -> None:
    """
    Fetches waiting updates until none are left, or forever when watch is set.
    When watching, a dropped connection is retried until it comes back.
    Asking for offset N tells Telegram to delete everything before N, so each batch is on disk first.
    """
    before = len(store.seen)
    offset: Optional[int] = None
    while True:
        params: Dict[str, Any] = {
            "limit": 100,
            "timeout": 50 if watch else 0,
            "allowed_updates": ["message", "edited_message"],
        }
        if offset is not None:
            params["offset"] = offset
        try:
            updates = call(params)
        except ConnectionProblem as exc:
            if not watch:
                sys.exit(f"Could not reach Telegram ({exc}). Nothing is lost if you run this again within 24 hours.")
            print(f"{datetime.now(LAGOS):%H:%M:%S} Connection lost; trying again in {RETRY_SECONDS}s. Nothing is lost.")
            time.sleep(RETRY_SECONDS)
            continue
        for update in updates:
            handle_update(store, update)
        if updates:
            offset = updates[-1]["update_id"] + 1
            if watch:
                print(f"{datetime.now(LAGOS):%H:%M:%S} {len(store.seen)} updates saved")
        elif not watch:
            break
    print(f"Saved {len(store.seen) - before} new updates in {store.folder}")


def meters_between(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Flat-earth distance, accurate enough within one city."""
    x = math.radians(lng2 - lng1) * math.cos(math.radians((lat1 + lat2) / 2))
    return 6371000.0 * math.hypot(x, math.radians(lat2 - lat1))


def summarize_rides(rows: List[Dict[str, Any]], stations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """One summary per live-location share. Reports only what was received; nothing is filled in."""
    shares: Dict[Any, List[Dict[str, Any]]] = {}
    for row in rows:
        if "lat" in row:
            shares.setdefault((row["captain"], row["message_id"]), []).append(row)

    rides = []
    for (captain, _), points in shares.items():
        points.sort(key=lambda p: p["time"])
        start, end = points[0]["time"], points[-1]["time"]
        gaps = [b["time"] - a["time"] for a, b in zip(points, points[1:])]
        visits = []
        for station in stations:
            times = [
                p["time"] for p in points
                if meters_between(p["lat"], p["lng"], station["lat"], station["lng"]) <= STATION_RADIUS_METERS
            ]
            if times:
                visits.append({"stop_id": station["id"], "first_seen": min(times), "last_seen": max(times)})
        visits.sort(key=lambda v: v["first_seen"])

        # Notes are sent around the ride: the line before sharing starts, "arrived" as it stops.
        notes = [r for r in rows if "note" in r and r["captain"] == captain and start - 900 <= r["time"] <= end + 900]
        said = {word: next((n["time"] for n in notes if n["note"].lower().startswith(word)), None) for word in ("left", "arrived")}
        rides.append({
            "captain": captain,
            "start": start,
            "end": end,
            "points": len(points),
            "covered": sum(g for g in gaps if g <= MAX_GAP_SECONDS) / (end - start) if end > start else None,
            "longest_gap": max(gaps, default=None),
            "visits": visits,
            "notes": [n["note"] for n in notes],
            "left_diff": visits[0]["last_seen"] - said["left"] if visits and said["left"] else None,
            "arrived_diff": visits[-1]["first_seen"] - said["arrived"] if visits and said["arrived"] else None,
        })
    return sorted(rides, key=lambda r: r["start"])


def clock(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp, LAGOS).strftime("%H:%M:%S")


def report(store: Store) -> None:
    """Prints each ride and rewrites station_times.csv, which holds no names, labels or positions."""
    if not STATIONS_PATH.exists():
        sys.exit(f"Station list not found. Put the repo's data/stations.json at {STATIONS_PATH}")
    stations = [s for s in json.loads(STATIONS_PATH.read_text(encoding="utf-8"))["stations"] if s["lat"] is not None]
    rides = summarize_rides(store.rows(), stations)
    print(f"n = {len(rides)} rides shared by {len({r['captain'] for r in rides})} captains")
    for ride in rides:
        day = datetime.fromtimestamp(ride["start"], LAGOS).strftime("%a %d %b")
        print(f"\n{ride['captain']}  {day}  {clock(ride['start'])} to {clock(ride['end'])}  {ride['points']} updates")
        if ride["covered"] is None:
            print("  Only one position received: updates did not continue.")
        else:
            print(f"  Time with an update at least every {MAX_GAP_SECONDS}s: {ride['covered']:.0%}; longest gap {ride['longest_gap']}s")
        for visit in ride["visits"]:
            print(f"  {visit['stop_id']}: {clock(visit['first_seen'])} to {clock(visit['last_seen'])}")
        for word in ("left", "arrived"):
            if ride[f"{word}_diff"] is not None:
                print(f"  GPS minus captain's '{word}' time: {ride[f'{word}_diff']:+d}s")
        if ride["notes"]:
            print(f"  Notes: {' | '.join(ride['notes'])}")

    path = store.folder / "station_times.csv"
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["ride", "date", "stop_id", "first_seen", "last_seen"])
        for number, ride in enumerate(rides, start=1):
            for visit in ride["visits"]:
                day = datetime.fromtimestamp(visit["first_seen"], LAGOS).date().isoformat()
                writer.writerow([number, day, visit["stop_id"], clock(visit["first_seen"]), clock(visit["last_seen"])])
    print(f"\nStation times saved to {path}")


def delete_raw(store: Store) -> None:
    """Deletes locations, notes and the captain list. station_times.csv stays."""
    if input("Delete all raw locations and the captain list? This cannot be undone. Type DELETE: ") != "DELETE":
        print("Nothing deleted.")
        return
    store.updates_path.unlink(missing_ok=True)
    store.state_path.unlink(missing_ok=True)
    print("Deleted. Only station_times.csv remains, if you ran 'report'.")


def main() -> None:
    parser = argparse.ArgumentParser(description="RailPulse train captain trial logger")
    parser.add_argument("command", choices=["collect", "watch", "report", "delete"])
    parser.add_argument("--dir", type=Path, default=DEFAULT_DIR, help="Private data folder (default: ~/railpulse-trial)")
    args = parser.parse_args()
    if STATIONS_PATH.exists() and STATIONS_PATH.parent.parent in [args.dir.resolve(), *args.dir.resolve().parents]:
        sys.exit("Choose a folder outside the repository, so locations cannot be committed.")

    store = Store(args.dir)
    if args.command == "report":
        report(store)
    elif args.command == "delete":
        delete_raw(store)
    else:
        print(f"Captains join by sending the bot:  /join {store.state['join_code']}")
        token = os.environ.get("TELEGRAM_BOT_TOKEN") or getpass.getpass("Bot token (hidden as you type): ")
        try:
            collect(store, telegram_api(token.strip()), watch=args.command == "watch")
        except KeyboardInterrupt:
            print("\nStopped. Everything received so far is saved.")


if __name__ == "__main__":
    main()
