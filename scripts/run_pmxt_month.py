#!/usr/bin/env python3
"""Full-month PMXT L2 for any YYYY-MM.

Usage: python3 scripts/run_pmxt_month.py 2026-08
Writes /workspace/.data/pmxt-YYYY-MM.jsonl and a matching pid file.
v1 host before 2026-05, v2 after. One parquet at a time.
"""
from __future__ import annotations

import calendar
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

UA = {"User-Agent": "OrbitDesk/1.0"}
DEST = Path("/tmp/pmxt/month.parquet")
DATA = Path("/workspace/.data")


def month_from_argv() -> str:
    raw = sys.argv[1] if len(sys.argv) > 1 else "2026-08"
    if len(raw) != 7 or raw[4] != "-":
        raise SystemExit("month must be YYYY-MM")
    return raw


MONTH = month_from_argv()
YEAR, MON = (int(MONTH[:4]), int(MONTH[5:7]))
DAYS = calendar.monthrange(YEAR, MON)[1]
HOST = "https://r2.pmxt.dev" if MONTH < "2026-05" else "https://r2v2.pmxt.dev"
OUT = DATA / f"pmxt-{MONTH}.jsonl"
PROG = DATA / f"pmxt-{MONTH}.progress.json"
PID = DATA / f"pmxt-{MONTH}.pid"
# Website still reads the August alias.
ALIAS = DATA / "pmxt-aug-2026.jsonl" if MONTH == "2026-08" else None
ALIAS_PID = DATA / "pmxt-aug-2026.pid" if MONTH == "2026-08" else None
ALIAS_PROG = DATA / "pmxt-aug-2026.progress.json" if MONTH == "2026-08" else None


def hours() -> list[str]:
    return [f"{MONTH}-{d:02d}T{h:02d}" for d in range(1, DAYS + 1) for h in range(24)]


def load_done() -> set[str]:
    done = set()
    paths = [OUT]
    if ALIAS:
        paths.append(ALIAS)
    for path in paths:
        if not path.exists():
            continue
        for line in path.read_text().splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("pairN") and not row.get("skip"):
                done.add(row["hour"])
    return done


def head(hour: str) -> tuple[int, int]:
    url = f"{HOST}/polymarket_orderbook_{hour}.parquet"
    req = urllib.request.Request(url, method="HEAD", headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            n = int(r.headers.get("Content-Length") or 0)
            return r.status, n
    except Exception as e:
        return int(getattr(e, "code", 0) or 0), 0


def download(hour: str) -> int:
    url = f"{HOST}/polymarket_orderbook_{hour}.parquet"
    DEST.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=600) as r, open(DEST, "wb") as f:
        while True:
            chunk = r.read(8 * 1024 * 1024)
            if not chunk:
                break
            f.write(chunk)
    return DEST.stat().st_size


def write_row(row: dict) -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    line = json.dumps(row) + "\n"
    with OUT.open("a") as f:
        f.write(line)
    if ALIAS:
        with ALIAS.open("a") as f:
            f.write(line)
    blob = json.dumps({"last": row["hour"], "skip": row.get("skip")}, indent=2)
    PROG.write_text(blob)
    if ALIAS_PROG:
        ALIAS_PROG.write_text(blob)


def main() -> int:
    DATA.mkdir(parents=True, exist_ok=True)
    PID.write_text(str(os.getpid()))
    if ALIAS_PID:
        ALIAS_PID.write_text(str(os.getpid()))
    done = load_done()
    todo = hours()
    print(f"{MONTH} {DAYS * 24} hours, already {len(done)} -> {OUT}", flush=True)
    for hour in todo:
        if hour in done:
            continue
        code, nbytes = head(hour)
        if code != 200 or nbytes < 1000:
            write_row({"hour": hour, "bytes": nbytes, "skip": f"http {code} empty={nbytes}", "pairN": 0})
            print(f"SKIP {hour} {code} {nbytes}", flush=True)
            continue
        print(f"GET {hour} {nbytes/1e6:.0f}MB", flush=True)
        try:
            got = download(hour)
            p = subprocess.run(
                ["python3", "scripts/pmxt_decode.py", str(DEST), "--summary"],
                capture_output=True,
                timeout=900,
                cwd="/workspace",
            )
            if p.returncode != 0:
                write_row(
                    {
                        "hour": hour,
                        "bytes": got,
                        "skip": (p.stderr or b"")[-120:].decode("utf-8", "ignore"),
                        "pairN": 0,
                    }
                )
                print(f"FAIL {hour} {p.returncode}", flush=True)
                continue
            stats = json.loads(p.stdout)
            stats["hour"] = hour
            stats["bytes"] = got
            stats["skip"] = None
            write_row(stats)
            print(
                f"OK {hour} pairs={stats.get('pairN')} maker1ms={stats.get('maker1ms')} n60={stats.get('n60')}",
                flush=True,
            )
        except Exception as err:
            write_row({"hour": hour, "bytes": nbytes, "skip": str(err)[:160], "pairN": 0})
            print(f"ERR {hour} {err}", flush=True)
        finally:
            try:
                DEST.unlink(missing_ok=True)
            except TypeError:
                if DEST.exists():
                    DEST.unlink()
    print("done", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
