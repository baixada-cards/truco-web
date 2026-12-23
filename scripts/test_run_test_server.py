"""Offline regression tests for the Playwright server bootstrap."""

from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from scripts.run_test_server import fetch_locked


TIMEOUT = "Socket Firewall encountered an unexpected error: AggregateError [ETIMEDOUT]:"
FETCH = ["sfw", "cargo", "fetch", "--locked", "--manifest-path", "Cargo.toml"]


def result(output="", code=0):
    return subprocess.CompletedProcess(FETCH, code, stdout=output)


@patch("scripts.run_test_server.time.sleep")
@patch("scripts.run_test_server.subprocess.run")
class FetchTests(unittest.TestCase):
    def test_timeout_with_zero_status_requires_new_protected_fetch(self, run, sleep):
        run.side_effect = [result(TIMEOUT), result(), result()]
        fetch_locked("sfw", Path("Cargo.toml"))
        self.assertEqual([call.args[0] for call in run.call_args_list], [
            FETCH, FETCH,
            ["cargo", "metadata", "--offline", "--locked", "--format-version", "1",
             "--manifest-path", "Cargo.toml"],
        ])
        sleep.assert_called_once_with(1)

    def test_timeout_exhaustion_stops_before_build(self, run, sleep):
        run.return_value = result(TIMEOUT)
        with self.assertRaises(SystemExit):
            fetch_locked("sfw", Path("Cargo.toml"))
        self.assertEqual(run.call_count, 3)
        self.assertEqual(sleep.call_count, 2)

    def test_denial_is_not_retried(self, run, sleep):
        run.return_value = result("blocked", 1)
        with self.assertRaises(subprocess.CalledProcessError):
            fetch_locked("sfw", Path("Cargo.toml"))
        run.assert_called_once()
        sleep.assert_not_called()

    def test_incomplete_offline_graph_fails(self, run, sleep):
        run.side_effect = [result(), subprocess.CalledProcessError(101, "cargo metadata")]
        with self.assertRaises(subprocess.CalledProcessError):
            fetch_locked("sfw", Path("Cargo.toml"))
        sleep.assert_not_called()

    def test_stalled_fetch_restarts_with_same_firewall_and_lock(self, run, sleep):
        run.side_effect = [result(code=124), result(), result()]
        fetch_locked("sfw", Path("Cargo.toml"), bounded=True)
        protected = ["timeout", "--kill-after=2s", "22s", *FETCH]
        self.assertEqual([c.args[0] for c in run.call_args_list[:2]], [protected, protected])
        sleep.assert_called_once_with(1)

    def test_stalled_fetch_exhaustion_never_builds(self, run, sleep):
        run.return_value = result(code=124)
        with self.assertRaises(SystemExit):
            fetch_locked("sfw", Path("Cargo.toml"), bounded=True)
        self.assertEqual(run.call_count, 3)
        self.assertEqual(sleep.call_count, 2)

    def test_bounded_fetch_does_not_retry_denial(self, run, sleep):
        run.return_value = result("blocked", 1)
        with self.assertRaises(subprocess.CalledProcessError):
            fetch_locked("sfw", Path("Cargo.toml"), bounded=True)
        run.assert_called_once()
        sleep.assert_not_called()
