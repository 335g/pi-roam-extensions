"""タスクデータの読み込み。data/tasks.csv を標準 , 区切りで読む。"""
import csv


def load_tasks(path="data/tasks.csv"):
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f))
