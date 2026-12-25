"""エントリポイント。"""
import logging

from tasksync import config, server, storage


def main():
    logging.basicConfig(level=logging.INFO)  # ログレベルがハードコード（課題3）
    cfg = config.load()
    tasks = storage.load_tasks()
    logging.info(f"{len(tasks)} tasks loaded")
    server.run(cfg)


if __name__ == "__main__":
    main()
