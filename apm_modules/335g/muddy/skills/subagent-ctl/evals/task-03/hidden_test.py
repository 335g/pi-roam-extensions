import os, sys
sys.path.insert(0, os.environ.get("CANDIDATE_DIR", "."))
from strings import reverse, count_vowels

assert reverse("hello") == "olleh"
assert reverse("") == ""
assert count_vowels("aeiou") == 5
assert count_vowels("xyz") == 0
