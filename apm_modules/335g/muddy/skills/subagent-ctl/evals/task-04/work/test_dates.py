import unittest

from dates import is_leap_year, days_in_month


class DatesTest(unittest.TestCase):
    def test_leap(self):
        self.assertFalse(is_leap_year(1900))
        self.assertTrue(is_leap_year(2000))

    def test_days(self):
        self.assertEqual(days_in_month(2), 28)
        self.assertEqual(days_in_month(1), 31)
