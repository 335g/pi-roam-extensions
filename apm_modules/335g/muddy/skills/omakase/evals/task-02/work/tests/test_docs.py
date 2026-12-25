#!/usr/bin/env python3
import unittest


def read_readme():
    with open("README.md", encoding="utf-8") as f:
        return f.read()


class TestDocs(unittest.TestCase):
    def test_readme_mentions_9000(self):
        self.assertIn("9000", read_readme())

    def test_readme_no_8080(self):
        self.assertNotIn("8080", read_readme())


if __name__ == "__main__":
    unittest.main()
