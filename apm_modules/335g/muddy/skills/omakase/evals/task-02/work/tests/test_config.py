#!/usr/bin/env python3
import unittest


def read_config():
    cfg = {}
    with open("config/app.toml", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            cfg[key.strip()] = val.strip().strip('"')
    return cfg


class TestConfigFile(unittest.TestCase):
    def test_port_is_9000(self):
        self.assertEqual(read_config()["port"], "9000")

    def test_timeout_is_30(self):
        self.assertEqual(read_config()["timeout"], "30")

    def test_log_level_present(self):
        self.assertIn("log_level", read_config())


if __name__ == "__main__":
    unittest.main()
