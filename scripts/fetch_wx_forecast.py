#!/usr/bin/env python3
"""Open-Meteo historical forecast (operational day-ahead mean).

This is μ for the weather oracle, not settlement and not GEFS members.
Grid point is the Polymarket station lat/lon, still a grid — RMSE vs IEM
station max absorbs the bias. precipitation_probability_max is daily PoP,
not P(station ≥ 0.01").
"""
from __future__ import annotations

import json
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path("/workspace/.data/wx")
UA = {"User-Agent": "OrbitDesk/1.0"}
START, END = "2024-06-01", "2026-09-16"
CITIES = (
    ("NYC", 40.777, -73.872, "America/New_York"),
    ("Chicago", 41.974, -87.907, "America/Chicago"),
    ("Miami", 25.795, -80.287, "America/New_York"),
    ("Dallas", 32.847, -96.852, "America/Chicago"),
    ("London", 51.505, 0.055, "Europe/London"),
    ("Tokyo", 35.549, 139.78, "Asia/Tokyo"),
)


def c_to_whole_f(c: float) -> int:
    return int(round(c * 1.8 + 32))


def pull(city: str, lat: float, lon: float, tz: str) -> dict | None:
    q = urllib.parse.urlencode(
        {
            "latitude": lat,
            "longitude": lon,
            "start_date": START,
            "end_date": END,
            "daily": "temperature_2m_max,precipitation_sum,precipitation_probability_max",
            "timezone": tz,
        }
    )
    url = f"https://historical-forecast-api.open-meteo.com/v1/forecast?{q}"
    print(f"GET {city}", flush=True)
    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = json.loads(r.read().decode())
    except Exception as e:
        print(f"FAIL {city} {e}", flush=True)
        return None
    daily = raw.get("daily") or {}
    times = daily.get("time") or []
    tmax = daily.get("temperature_2m_max") or []
    precip = daily.get("precipitation_sum") or []
    pop = daily.get("precipitation_probability_max") or []
    days = []
    for i, date in enumerate(times):
        t = tmax[i] if i < len(tmax) else None
        p = precip[i] if i < len(precip) else None
        k = pop[i] if i < len(pop) else None
        if t is None:
            continue
        days.append(
            {
                "date": date,
                "tmaxF": c_to_whole_f(float(t)),
                "tmaxC": round(float(t), 2),
                "precipMm": None if p is None else round(float(p), 2),
                "pop": None if k is None else round(float(k) / 100.0, 3),
            }
        )
    doc = {
        "city": city,
        "lat": lat,
        "lon": lon,
        "tz": tz,
        "source": "open-meteo-historical-forecast",
        "note": "Day-ahead GFS/best-match mean. Not members, not METAR.",
        "days": days,
    }
    dest = OUT / f"fcst-{city}.json"
    dest.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    print(f"OK {city} days={len(days)} -> {dest}", flush=True)
    return doc


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    n = 0
    for city, lat, lon, tz in CITIES:
        if pull(city, lat, lon, tz):
            n += 1
    print(f"done cities={n}", flush=True)
    return 0 if n else 1


if __name__ == "__main__":
    raise SystemExit(main())
