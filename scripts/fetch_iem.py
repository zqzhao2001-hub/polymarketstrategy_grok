#!/usr/bin/env python3
"""Pull IEM ASOS METAR for weather nowcast / oracle stations. Not L2.

tmpc → daily max (nowcast, persist RMSE)
p01i → precip inches (rain parser is wired; no rain markets harvested yet)
"""
from __future__ import annotations

import urllib.request
from pathlib import Path

DATA = Path("/workspace/.data/iem")
UA = {"User-Agent": "OrbitDesk/1.0"}
STATIONS = ("LGA", "ORD", "MIA", "DAL", "EGLC")
START = ("2024", "6", "1")
# tmpc = Celsius air temp; p01i = hourly precip inches (trace empty).


def url(station: str, data: str) -> str:
    y1, m1, d1 = START
    return (
        "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"
        f"?station={station}&data={data}"
        f"&year1={y1}&month1={m1}&day1={d1}"
        "&year2=2026&month2=9&day2=20"
        "&tz=UTC&format=onlycomma&latlon=no&elev=no"
        "&missing=empty&trace=empty&direct=no&report_type=3"
    )


def pull(station: str, data: str, dest: Path) -> None:
    print(f"GET {station} {data}", flush=True)
    req = urllib.request.Request(url(station, data), headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            body = r.read()
    except Exception as e:
        print(f"FAIL {station} {data} {e}", flush=True)
        return
    dest.write_bytes(body)
    lines = body.decode("utf-8", "ignore").splitlines()
    n = max(0, len(lines) - 1)
    print(f"OK {station} {data} rows={n} -> {dest}", flush=True)


def main() -> int:
    DATA.mkdir(parents=True, exist_ok=True)
    for st in STATIONS:
        pull(st, "tmpc", DATA / f"{st}.csv")
        pull(st, "p01i", DATA / f"{st}.p01i.csv")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
