#!/usr/bin/env python3
"""Decode one PMXT hour. Supports v1 JSON snapshots and v2 book rows."""
from __future__ import annotations

import json
import sys

import pyarrow.compute as pc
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
    """Unix time in milliseconds."""
    if v is None:
        return 0
    if hasattr(v, "timestamp"):
        return int(v.timestamp() * 1000)
    try:
        x = float(v)
    except (TypeError, ValueError):
        return 0
    if x > 10_000_000_000:
        return int(x)
    return int(x * 1000)


ALIGN_MS = 1
LAT_MS = 75
DELAY_MS = 60_000


class Book:
    def __init__(self):
        self.last: dict[str, dict] = {}
        self.tokens_of: dict[str, set[str]] = {}
        self.first: dict[str, dict] = {}
        self.lat: dict[str, dict] = {}
        self.delay: dict[str, dict] = {}
        self.tokens: set[str] = set()
        self.matched = 0
        self.snaps: list[dict] = []
        self.skip_multi = 0
        self.multi: set[str] = set()

    def push(self, market: str, token: str, t: int, bid, ask, side: str | None = None):
        if not market or not token:
            return
        t = int(t)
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
            self.lat.pop(market, None)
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
            if abs(ya["t"] - yb["t"]) > ALIGN_MS:
                return
            self.first[market] = ev
            return
        t0 = self.first[market]["t"]
        if tnow >= t0 + LAT_MS and market not in self.lat:
            self.lat[market] = ev
        if tnow >= t0 + DELAY_MS and market not in self.delay:
            self.delay[market] = ev

    def pairs(self) -> list[dict]:
        out = []
        for market, ev0 in self.first.items():
            if market in self.multi:
                continue
            d = self.delay.get(market)
            lat = self.lat.get(market)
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
                    "latT": lat["t"] if lat else None,
                    "latYesBid": lat["yes"]["bid"] if lat else None,
                    "latYesAsk": lat["yes"]["ask"] if lat else None,
                    "latNoBid": lat["no"]["bid"] if lat else None,
                    "latNoAsk": lat["no"]["ask"] if lat else None,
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
        try:
            table = table.filter(pc.equal(table.column("update_type"), "book_snapshot"))
        except Exception:
            pass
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


def decode_v2(path: str, book: Book, want: set[str] | None) -> None:
    import duckdb

    con = duckdb.connect(":memory:")
    con.execute("SET memory_limit='1536MB'")
    con.execute("SET temp_directory='/tmp/duckdb'")
    res = con.execute(
        """
        SELECT
          CAST(asset_id AS VARCHAR),
          CAST(market AS VARCHAR),
          epoch_ms(CAST(timestamp AS TIMESTAMPTZ)),
          CAST(best_bid AS DOUBLE),
          CAST(best_ask AS DOUBLE)
        FROM read_parquet(?)
        WHERE best_bid IS NOT NULL AND best_ask IS NOT NULL
        ORDER BY 3
        """,
        [path],
    )
    while True:
        batch = res.fetchmany(80_000)
        if not batch:
            break
        for token, mkt, t, bid, ask in batch:
            if want is not None and token not in want:
                continue
            if isinstance(mkt, (bytes, bytearray)):
                mkt = mkt.decode("utf-8", "ignore")
            book.push(str(mkt or ""), str(token or ""), int(t or 0), _num(bid), _num(ask))


def main() -> int:
    if len(sys.argv) < 2:
        print("{}", file=sys.stderr)
        return 1
    path = sys.argv[1]
    extra = [a for a in sys.argv[2:] if not a.startswith("--")]
    want = set(extra[0].split(",")) if extra and extra[0] else None
    pf = pq.ParquetFile(path)
    names = set(pf.schema_arrow.names)
    book = Book()
    if "data" in names and "update_type" in names:
        decode_v1(pf, book, want)
    elif "event_type" in names and "best_bid" in names:
        decode_v2(path, book, want)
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
    if "--summary" in sys.argv:
        pairs = out["pairs"]
        def mean(xs):
            return sum(xs) / len(xs) if xs else None
        maker0 = [1 - p["yesBid"] - p["noBid"] for p in pairs]
        maker75 = [1 - p["latYesBid"] - p["latNoBid"] for p in pairs if p.get("latYesBid") is not None]
        maker60 = [1 - p["delayYesBid"] - p["delayNoBid"] for p in pairs if p.get("delayYesBid") is not None]
        fee = 0.04
        def cost(px):
            return px + fee * px * (1 - px)
        taker0 = [1 - (cost(p["yesAsk"]) + cost(p["noAsk"])) for p in pairs]
        taker60 = [
            1 - (cost(p["delayYesAsk"]) + cost(p["delayNoAsk"]))
            for p in pairs
            if p.get("delayYesAsk") is not None
        ]
        out = {
            "rowN": out["rowN"],
            "tokenN": out["tokenN"],
            "pairN": len(pairs),
            "n75": len(maker75),
            "n60": len(maker60),
            "maker1ms": mean(maker0),
            "maker75": mean(maker75),
            "maker60": mean(maker60),
            "taker1ms": mean(taker0),
            "taker60": mean(taker60),
        }
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
