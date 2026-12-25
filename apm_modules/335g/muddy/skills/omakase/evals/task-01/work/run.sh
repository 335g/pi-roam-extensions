#!/bin/sh
cd "$(dirname "$0")" && python3 -m unittest -q test_calc
