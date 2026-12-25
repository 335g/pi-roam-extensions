import os, sys
sys.path.insert(0, os.environ.get("CANDIDATE_DIR", "."))
from stack import Stack

s = Stack()
s.push(10); s.push(20); s.push(30)
assert s.pop() == 30
assert s.pop() == 20
assert s.size() == 1
assert s.pop() == 10
assert s.size() == 0
