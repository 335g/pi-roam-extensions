import unittest

from mathops import add, sub, mul


class MathTest(unittest.TestCase):
    def test_add(self):
        self.assertEqual(add(2, 3), 5)

    def test_sub(self):
        self.assertEqual(sub(5, 2), 3)

    def test_mul(self):
        self.assertEqual(mul(4, 3), 12)
