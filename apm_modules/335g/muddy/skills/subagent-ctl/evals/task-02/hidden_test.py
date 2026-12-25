import os, sys
sys.path.insert(0, os.environ.get("CANDIDATE_DIR", "."))
from mathops import add, sub, mul

assert add(10, 20) == 30
assert add(0, 0) == 0
assert sub(100, 1) == 99
assert sub(0, 5) == -5
assert mul(7, 8) == 56
assert mul(0, 9) == 0
