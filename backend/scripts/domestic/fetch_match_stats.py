"""Fetch the public Football-Data match CSVs used to cross-check the local league archive."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse
import hashlib
import json
import time
import urllib.request

DIVISIONS = ("E0", "SP1", "I1", "D1", "F1")
parser = argparse.ArgumentParser()
parser.add_argument("destination", type=Path)
parser.add_argument("--first", type=int, default=2012)
parser.add_argument("--last", type=int, default=2025)
args = parser.parse_args()
args.destination.mkdir(parents=True, exist_ok=True)

def download(item):
    year, division = item
    season = f"{year % 100:02d}{(year + 1) % 100:02d}"
    url = f"https://www.football-data.co.uk/mmz4281/{season}/{division}.csv"
    target = args.destination / f"{division}-{year}.csv"
    if not target.exists():
        for attempt in range(3):
            try:
                with urllib.request.urlopen(url, timeout=20) as response:
                    data = response.read(2_000_000)
                if b"HomeTeam,AwayTeam,FTHG,FTAG" not in data[:500]:
                    raise ValueError(f"Unexpected fixture payload from {url}")
                target.write_bytes(data)
                break
            except (OSError, ValueError):
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)
    return (target.name, {"source": url, "sha256": hashlib.sha256(target.read_bytes()).hexdigest()})

with ThreadPoolExecutor(max_workers=6) as pool:
    report = dict(pool.map(download, ((year, div) for year in range(args.first, args.last + 1) for div in DIVISIONS)))
(args.destination / "sources.json").write_text(json.dumps(report, indent=2) + "\n")
print(f"{len(report)} fixture CSVs")
