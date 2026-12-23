# test_trial_logger.py — Tests for the train captain trial logger, against a simulated Telegram queue.
# What it does: Checks consent, deletion, crash safety and the ride report. All riders and rides are synthetic.
# What it reads: data/stations.json (through the logger).
# What it writes: Nothing outside temporary directories.

import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from bot.trial_logger import ConnectionProblem, Store, collect, report

WUPA, IDU = (9.024683, 7.3949), (9.04638, 7.342841)
T0 = 1893481200  # 2030-01-01 08:00 in Lagos


class FakeTelegram:
    """Like the real queue: an update is only removed once a later offset is requested."""

    def __init__(self) -> None:
        self.queue = []
        self.next_id = 1

    def send(self, user=1, time=T0, message_id=1, edited=False, chat="private", **content) -> None:
        body = {"message_id": message_id, "from": {"id": user}, "chat": {"type": chat}, "date": time, **content}
        if edited:
            body["edit_date"] = time
        self.queue.append({"update_id": self.next_id, "edited_message" if edited else "message": body})
        self.next_id += 1

    def share(self, place, time, first=False, **kwargs) -> None:
        location = {"latitude": place[0], "longitude": place[1]}
        if first:
            location["live_period"] = 3600
        self.send(time=time, message_id=50, edited=not first, location=location, **kwargs)

    def __call__(self, params):
        self.queue = [u for u in self.queue if u["update_id"] >= params.get("offset", 0)]
        return self.queue[: params["limit"]]


class TestTrialLogger(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name) / "trial"
        self.store = Store(self.folder)
        self.telegram = FakeTelegram()

    def run_quietly(self, function, *args) -> str:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            function(*args)
        return output.getvalue()

    def join(self, user=1):
        self.telegram.send(user=user, text=f"/join {self.store.state['join_code']}")

    def test_only_joined_private_chats_are_saved(self):
        self.telegram.share(WUPA, T0, first=True)  # before joining
        self.telegram.send(user=2, text="/join wrong")
        self.telegram.share(WUPA, T0, first=True, user=2)
        self.join()
        self.telegram.share(WUPA, T0, first=True, chat="group")
        self.telegram.send(location={"latitude": 9.0, "longitude": 7.0})  # one-off pin
        self.telegram.share(WUPA, T0 + 10, first=True)
        self.run_quietly(collect, self.store, self.telegram)
        self.assertEqual([(r["captain"], r["time"]) for r in self.store.rows()], [("C1", T0 + 10)])

    def test_large_backlog_is_fully_saved_and_confirmed(self):
        self.join()
        self.telegram.share(WUPA, T0, first=True)
        for second in range(1, 350):
            self.telegram.share(WUPA, T0 + second)
        self.run_quietly(collect, self.store, self.telegram)
        self.assertEqual(len(self.store.rows()), 350)
        self.assertEqual(self.telegram.queue, [])

    def test_interrupted_run_loses_and_duplicates_nothing(self):
        self.join()
        for second in range(150):
            self.telegram.share(WUPA, T0 + second, first=second == 0)
        calls = iter([True, False])

        def drops_after_first_batch(params):
            if not next(calls):
                raise ConnectionError
            return self.telegram(params)

        with self.assertRaises(ConnectionError):
            self.run_quietly(collect, self.store, drops_after_first_batch)
        restarted = Store(self.folder)
        self.run_quietly(collect, restarted, self.telegram)
        self.assertEqual([r["time"] for r in restarted.rows()], [T0 + s for s in range(150)])

    def test_watch_reconnects_but_collect_stops(self):
        self.join()
        self.telegram.share(WUPA, T0, first=True)
        steps = iter(["drop", "ok", "drop", "ok", "stop"])

        def unreliable(params):
            step = next(steps)
            if step == "drop":
                raise ConnectionProblem("timed out")
            if step == "stop":
                raise KeyboardInterrupt
            return self.telegram(params)

        with mock.patch("bot.trial_logger.time.sleep") as sleep, self.assertRaises(KeyboardInterrupt):
            self.run_quietly(collect, self.store, unreliable, True)
        self.assertEqual(sleep.call_count, 2)
        self.assertEqual(len(self.store.rows()), 1)

        with self.assertRaises(SystemExit):
            self.run_quietly(collect, self.store, mock.Mock(side_effect=ConnectionProblem("timed out")))

    def test_leave_deletes_only_that_captains_data(self):
        self.join(1)
        self.join(2)
        self.telegram.share(WUPA, T0, first=True, user=1)
        self.telegram.share(IDU, T0, first=True, user=2)
        self.telegram.send(user=1, text="/leave")
        self.telegram.share(WUPA, T0 + 5, user=1)
        self.run_quietly(collect, self.store, self.telegram)
        self.assertEqual([r["captain"] for r in self.store.rows()], ["C2"])
        self.assertNotIn("1", self.store.state["captains"])

    def test_report_measures_coverage_and_station_times(self):
        self.join()
        self.telegram.share(WUPA, T0, first=True)
        self.telegram.share(WUPA, T0 + 40)
        self.telegram.send(time=T0 + 45, text="Left")
        self.telegram.share((9.035, 7.37), T0 + 100)
        self.telegram.share(IDU, T0 + 300)  # a 200-second gap
        self.telegram.send(time=T0 + 310, text="arrived")
        self.run_quietly(collect, self.store, self.telegram)
        output = self.run_quietly(report, self.store)
        self.assertIn("n = 1 rides", output)
        self.assertIn("every 60s: 33%; longest gap 200s", output)
        self.assertIn("'left' time: -5s", output)
        self.assertIn("'arrived' time: -10s", output)
        saved = (self.folder / "station_times.csv").read_text()
        self.assertIn("1,2030-01-01,wupa,08:00:00,08:00:40", saved)
        self.assertNotIn("C1", saved)


if __name__ == "__main__":
    unittest.main()
