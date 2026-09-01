#!/usr/bin/env python3
"""Full-month PMXT L2: every hour, 1ms ticks, delete parquet after decode.

June 2026 is the 30-day month with near-complete archive (717/720 hours).
April is missing a week. One file at a time. Resumable jsonl.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

MONTH = "2026-06"
HOST = "https://r2v2.pmxt.dev"
DAYS = 30
OUT = Path("/workspace/.data/pmxt-june-2026.jsonl")
PROG = Path("/workspace/.data/pmxt-june-2026.progress.json")
DEST = Path("/tmp/pmxt/month.parquet")
UA = {"User-Agent": "OrbitDesk/1.0"}


def hours() -> list[str]:
    out = []
    for d in range(1, DAYS + 1):
        for h in range(24):
            out.append(f"{MONTH}-{d:02d}T{h:02d}")
    return out


def load_done() -> set[str]:
    done = set()
    if OUT.exists():
        for line in OUT.read_text().splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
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
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("a") as f:
        f.write(json.dumps(row) + "\n")
    PROG.write_text(json.dumps({"last": row["hour"], "skip": row.get("skip")}, indent=2))


def main() -> int:
    done = load_done()
    todo = hours()
    print(f"june 720 hours, already {len(done)}", flush=True)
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
                timeout=360,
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
