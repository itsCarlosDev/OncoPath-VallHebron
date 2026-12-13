"""Focused invariants for the independent, deterministic demonstration cohort."""

from __future__ import annotations

import csv
import hashlib
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from scripts.generate_demo_cohort import generate


class DemoCohortTests(unittest.TestCase):
    def test_reproducible_diverse_and_synthetic(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "demo.csv"
            people, total = generate(path)
            first = hashlib.sha256(path.read_bytes()).digest()
            self.assertEqual((people, total), (96, 813))
            self.assertEqual(generate(path), (people, total))
            self.assertEqual(hashlib.sha256(path.read_bytes()).digest(), first)
            with path.open(encoding="utf-8", newline="") as handle:
                rows = list(csv.DictReader(handle, delimiter=";"))
            self.assertEqual(len({row["NHC"] for row in rows}), people)
            self.assertTrue(all(len(row["NHC"]) == 64 for row in rows))
            self.assertEqual(len({row["DIAG_ONCOLOGIC_EPISODI"] for row in rows}), 2)
            self.assertEqual(len({row["REALITZADOR_PRESTACIO"] for row in rows}), 8)
            per_patient = Counter(row["NHC"] for row in rows)
            self.assertGreater(len(set(per_patient.values())), 1)


if __name__ == "__main__":
    unittest.main()
