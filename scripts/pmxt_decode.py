#!/usr/bin/env python3
"""Decode one PMXT hour: matched top-of-book + first YES/NO pair per market."""
from __future__ import annotations

import json
import sys

import pyarrow.parquet as pq


def _num(v):
    if v in (None, ""):
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None


def main() -> int:
    if len(sys.argv) < 2:
        print("{}", file=sys.stderr)
        return 1
    path = sys.argv[1]
    want = set(sys.argv[2].split(",")) if len(sys.argv) > 2 and sys.argv[2] else None
    table = pq.read_table(path, columns=["update_type", "data", "market_id"])
    last: dict[str, dict] = {}
    sides: dict[str, dict[str, str]] = {}
    events: dict[str, list] = {}
    tokens: set[str] = set()
    matched = 0
    snaps: list[dict] = []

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
        side = "NO" if j.get("side") == "NO" else "YES"
        market = str(j.get("market_id") or table.column("market_id")[i].as_py() or "")
        ts = j.get("timestamp")
        t = int(float(ts)) if ts is not None else 0
        bid = _num(j.get("best_bid"))
        ask = _num(j.get("best_ask"))
        row = {"tokenId": token, "marketId": market, "side": side, "t": t, "bid": bid, "ask": ask}
        last[token] = row
        sides.setdefault(market, {})[side] = token
        if len(snaps) < 80:
            snaps.append(row)
        both = sides.get(market, {})
        yes_id = both.get("YES")
        no_id = both.get("NO")
        if not yes_id or not no_id:
            continue
        y = last.get(yes_id)
        n = last.get(no_id)
        if not y or not n:
            continue
        if y["bid"] is None or n["bid"] is None or y["ask"] is None or n["ask"] is None:
            continue
        if abs(y["t"] - n["t"]) > 2:
            continue
        events.setdefault(market, []).append(
            {
                "t": max(y["t"], n["t"]),
                "yes": y,
                "no": n,
            }
        )

    pairs = []
    for market, evs in events.items():
        evs.sort(key=lambda e: e["t"])
        first = evs[0]
        delay = next((e for e in evs if e["t"] >= first["t"] + 60), None)
        pairs.append(
            {
                "marketId": market,
                "t": first["t"],
                "yesToken": first["yes"]["tokenId"],
                "noToken": first["no"]["tokenId"],
                "yesBid": first["yes"]["bid"],
                "yesAsk": first["yes"]["ask"],
                "noBid": first["no"]["bid"],
                "noAsk": first["no"]["ask"],
                "delayT": delay["t"] if delay else None,
                "delayYesBid": delay["yes"]["bid"] if delay else None,
                "delayYesAsk": delay["yes"]["ask"] if delay else None,
                "delayNoBid": delay["no"]["bid"] if delay else None,
                "delayNoAsk": delay["no"]["ask"] if delay else None,
            }
        )

    out = {
        "rowN": int(table.num_rows),
        "tokenN": len(tokens),
        "matchedN": matched if want is not None else len(tokens),
        "snaps": snaps,
        "pairs": pairs,
    }
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
