#!/usr/bin/env python3
import unittest


def read_server():
    with open("tasksync/server.py", encoding="utf-8") as f:
        return f.read()


class TestServerSource(unittest.TestCase):
    def test_no_hardcoded_8080(self):
        self.assertNotIn("8080", read_server())


if __name__ == "__main__":
    unittest.main()
