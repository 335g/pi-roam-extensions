import os, sys
sys.path.insert(0, os.environ.get("CANDIDATE_DIR", "."))
from dates import is_leap_year, days_in_month

assert is_leap_year(2024) is True
assert is_leap_year(2023) is False
assert is_leap_year(2100) is False
assert days_in_month(4) == 30
assert days_in_month(12) == 31
assert days_in_month(11) == 30
