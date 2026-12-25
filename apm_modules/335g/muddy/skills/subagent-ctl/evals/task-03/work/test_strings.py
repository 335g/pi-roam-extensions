import unittest

from strings import reverse, count_vowels


class StringsTest(unittest.TestCase):
    def test_reverse(self):
        self.assertEqual(reverse("abc"), "cba")

    def test_vowels(self):
        self.assertEqual(count_vowels("hello"), 2)
