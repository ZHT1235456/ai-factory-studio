"""Verify a newly-created service with its own token before publishing its profile."""

import argparse, json, time, urllib.error, urllib.request
from pathlib import Path


def main():
    p = argparse.ArgumentParser()
    p.add_argument("port", type=int)
    p.add_argument("--profile", type=Path, default=Path("runtime/service.token"))
    a = p.parse_args()
    last = ""
    for _ in range(30):
        try:
            token = a.profile.read_text().strip()
            req = urllib.request.Request(
                f"http://127.0.0.1:{a.port}/v1/status",
                headers={"Authorization": "Bearer " + token},
            )
            with urllib.request.urlopen(req, timeout=2) as resp:
                data = json.load(resp)
            if data["server"] != "dell":
                raise ValueError("Unexpected service host")
            print(data["server"], len(data["gpus"]), "GPU devices")
            return
        except (OSError, ValueError, KeyError) as exc:
            last = str(exc)
            time.sleep(0.4)
    raise SystemExit("Service authentication or startup failed: " + last)


if __name__ == "__main__":
    main()
