import os, sys
sys.path.insert(0, os.environ.get("CANDIDATE_DIR", "."))
from shapes import area_rect
from textutil import slug

assert area_rect(5, 6) == 30
assert area_rect(2, 7) == 14
assert area_rect(1, 1) == 1
assert slug("Foo Bar") == "foo-bar"
assert slug("A B C") == "a-b-c"
