"""設定読み込み。config/app.toml をパースする。"""


def load(path="config/app.toml"):
    cfg = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            cfg[key.strip()] = val.strip().strip('"')
    cfg["timeout"] = int(cfg["timeout"])  # 空欄だと ValueError（課題2）
    return cfg
