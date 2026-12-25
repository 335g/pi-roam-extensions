#!/usr/bin/env python3
import csv
import unittest


def read_tasks():
    with open("data/tasks.csv", encoding="utf-8") as f:
        return list(csv.DictReader(f))


class TestDataFile(unittest.TestCase):
    def test_csv_loads_three_rows(self):
        rows = read_tasks()
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0], {"name": "Alice", "age": "30", "city": "Tokyo"})


if __name__ == "__main__":
    unittest.main()
