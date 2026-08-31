#!/usr/bin/env python3
"""Decode one PMXT hourly parquet into top-of-book snapshots. stdin unused."""
from __future__ import annotations

import json
import sys

import pyarrow.parquet as pq


def main() -> int:
    if len(sys.argv) < 2:
        print("{}", file=sys.stderr)
        return 1
    path = sys.argv[1]
    want = set(sys.argv[2].split(",")) if len(sys.argv) > 2 and sys.argv[2] else None
    table = pq.read_table(path, columns=["update_type", "data", "market_id"])
    snaps: list[dict] = []
    tokens: set[str] = set()
    matched = 0
    for i in range(table.num_rows):
        kind = str(table.column("update_type")[i].as_py() or "")
        if kind != "book_snapshot":
            continue
        raw = table.column("data")[i].as_py()
        try:
            j = json.loads(raw)
        except Exception:
            continue
        token = str(j.get("token_id") or "")
        if not token:
            continue
        tokens.add(token)
        if want is not None and token not in want:
            continue
        matched += 1
        if len(snaps) < 400:
            bid = j.get("best_bid")
            ask = j.get("best_ask")
            ts = j.get("timestamp")
            snaps.append(
                {
                    "tokenId": token,
                    "marketId": str(j.get("market_id") or table.column("market_id")[i].as_py() or ""),
                    "side": "NO" if j.get("side") == "NO" else "YES",
                    "t": int(float(ts)) if ts is not None else 0,
                    "bid": float(bid) if bid not in (None, "") else None,
                    "ask": float(ask) if ask not in (None, "") else None,
                }
            )
    out = {
        "rowN": int(table.num_rows),
        "tokenN": len(tokens),
        "matchedN": matched if want is not None else len(tokens),
        "snaps": snaps,
    }
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
