#!/usr/bin/env python3
"""Decode one PMXT hour. Supports v1 JSON snapshots and v2 book rows."""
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


def _ts(v) -> int:
    if v is None:
        return 0
    if hasattr(v, "timestamp"):
        return int(v.timestamp())
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return 0


class Book:
    def __init__(self):
        self.last: dict[str, dict] = {}
        self.tokens_of: dict[str, set[str]] = {}
        self.first: dict[str, dict] = {}
        self.delay: dict[str, dict] = {}
        self.tokens: set[str] = set()
        self.matched = 0
        self.snaps: list[dict] = []
        self.skip_multi = 0
        self.multi: set[str] = set()

    def push(self, market: str, token: str, t: int, bid, ask, side: str | None = None):
        if not market or not token:
            return
        t = t - (t % 60)
        if bid is None or ask is None:
            return
        self.tokens.add(token)
        self.matched += 1
        row = {"tokenId": token, "marketId": market, "side": side or "", "t": t, "bid": bid, "ask": ask}
        self.last[token] = row
        bag = self.tokens_of.setdefault(market, set())
        bag.add(token)
        if len(bag) > 2:
            self.multi.add(market)
            self.first.pop(market, None)
            self.delay.pop(market, None)
            return
        if len(self.snaps) < 40:
            self.snaps.append(row)
        if len(bag) != 2:
            if len(bag) > 2:
                self.skip_multi += 1
            return
        a, b = tuple(bag)
        ya, yb = self.last.get(a), self.last.get(b)
        if market in self.multi:
            return
        if not ya or not yb:
            return
        tnow = max(ya["t"], yb["t"])
        sbid = ya["bid"] + yb["bid"]
        if sbid < 0.5 or sbid > 1.15:
            return
        ev = {"t": tnow, "yes": ya, "no": yb}
        if market not in self.first:
            if ya["t"] != yb["t"]:
                return
            self.first[market] = ev
            return
        if tnow >= self.first[market]["t"] + 60 and market not in self.delay:
            self.delay[market] = ev

    def pairs(self) -> list[dict]:
        out = []
        for market, ev0 in self.first.items():
            if market in self.multi:
                continue
            d = self.delay.get(market)
            out.append(
                {
                    "marketId": market,
                    "t": ev0["t"],
                    "yesToken": ev0["yes"]["tokenId"],
                    "noToken": ev0["no"]["tokenId"],
                    "yesBid": ev0["yes"]["bid"],
                    "yesAsk": ev0["yes"]["ask"],
                    "noBid": ev0["no"]["bid"],
                    "noAsk": ev0["no"]["ask"],
                    "delayT": d["t"] if d else None,
                    "delayYesBid": d["yes"]["bid"] if d else None,
                    "delayYesAsk": d["yes"]["ask"] if d else None,
                    "delayNoBid": d["no"]["bid"] if d else None,
                    "delayNoAsk": d["no"]["ask"] if d else None,
                }
            )
        return out


def decode_v1(pf: pq.ParquetFile, book: Book, want: set[str] | None) -> None:
    for i in range(pf.num_row_groups):
        table = pf.read_row_group(i, columns=["update_type", "data", "market_id"])
        kinds = table.column("update_type")
        data = table.column("data")
        mids = table.column("market_id")
        for r in range(table.num_rows):
            if str(kinds[r].as_py() or "") != "book_snapshot":
                continue
            raw = data[r].as_py()
            try:
                j = json.loads(raw)
            except Exception:
                continue
            token = str(j.get("token_id") or "")
            if not token:
                continue
            if want is not None and token not in want:
                continue
            side = "NO" if j.get("side") == "NO" else "YES"
            market = str(j.get("market_id") or mids[r].as_py() or "")
            book.push(market, token, _ts(j.get("timestamp")), _num(j.get("best_bid")), _num(j.get("best_ask")), side)


def _bbo(bids, asks):
    bid = _num(bids)
    ask = _num(asks)
    if bid is not None and ask is not None:
        return bid, ask
    def top(raw, idx):
        if raw is None:
            return None
        if isinstance(raw, (bytes, bytearray)):
            raw = raw.decode("utf-8", "ignore")
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except Exception:
                return None
        if not raw:
            return None
        row = raw[0]
        if isinstance(row, (list, tuple)) and row:
            return _num(row[0])
        if isinstance(row, dict):
            return _num(row.get("price") or row.get("p"))
        return _num(row)
    return top(bids, 0), top(asks, 0)


def decode_v2(pf: pq.ParquetFile, book: Book, want: set[str] | None) -> None:
    names = set(pf.schema_arrow.names)
    cols = [c for c in ["event_type", "asset_id", "market", "timestamp", "best_bid", "best_ask", "bids", "asks"] if c in names]
    for i in range(pf.num_row_groups):
        table = pf.read_row_group(i, columns=cols)
        kinds = table.column("event_type")
        tokens = table.column("asset_id")
        mids = table.column("market")
        ts = table.column("timestamp")
        bb = table.column("best_bid") if "best_bid" in cols else None
        ba = table.column("best_ask") if "best_ask" in cols else None
        depth_b = table.column("bids") if "bids" in cols else None
        depth_a = table.column("asks") if "asks" in cols else None
        for r in range(table.num_rows):
            if str(kinds[r].as_py() or "") != "book":
                continue
            token = str(tokens[r].as_py() or "")
            if not token:
                continue
            if want is not None and token not in want:
                continue
            mid = mids[r].as_py()
            if isinstance(mid, (bytes, bytearray)):
                mid = mid.decode("utf-8", "ignore")
            bid, ask = _bbo(
                bb[r].as_py() if bb is not None else None,
                ba[r].as_py() if ba is not None else None,
            )
            if (bid is None or ask is None) and depth_b is not None:
                bid, ask = _bbo(depth_b[r].as_py(), depth_a[r].as_py() if depth_a is not None else None)
            book.push(str(mid or ""), token, _ts(ts[r].as_py()), bid, ask)


def main() -> int:
    if len(sys.argv) < 2:
        print("{}", file=sys.stderr)
        return 1
    path = sys.argv[1]
    want = set(sys.argv[2].split(",")) if len(sys.argv) > 2 and sys.argv[2] else None
    pf = pq.ParquetFile(path)
    names = set(pf.schema_arrow.names)
    book = Book()
    if "data" in names and "update_type" in names:
        decode_v1(pf, book, want)
    elif "event_type" in names and "best_bid" in names:
        decode_v2(pf, book, want)
    else:
        print("{}", file=sys.stderr)
        return 2
    out = {
        "rowN": int(pf.metadata.num_rows),
        "tokenN": len(book.tokens),
        "matchedN": book.matched,
        "snaps": book.snaps,
        "pairs": book.pairs(),
    }
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
