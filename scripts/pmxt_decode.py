#!/usr/bin/env python3
"""Decode one PMXT hour. Supports v1 JSON snapshots and v2 book rows."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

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
MAP_PATH = Path("/workspace/.data/token-map.json")
FEE = 0.04
MIN_NET = 0.005  # 0.5¢, same as live scan. Locked, not swept.
MONOTONE = re.compile(
    r"\b(?:reach|hit|at\s+least|above|over|more\s+than|at\s+or\s+above)\b",
    re.I,
)
MONEY = re.compile(
    r"^(.*?)(?:reach|hit|at\s+least|above|over|more\s+than|at\s+or\s+above)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k|m|%)?",
    re.I,
)
SPORT = re.compile(
    r"\b(?:points?|games?|sets?|handicap|nba|nfl|mlb|nhl|ufc|vs\.?)\b",
    re.I,
)


def fee_ps(px: float, rate: float = FEE) -> float:
    return rate * px * (1 - px)


def cost(px: float, rate: float = FEE) -> float:
    return px + fee_ps(px, rate)


def merge_net(yb: float, nb: float, rate: float = FEE) -> float:
    return (yb + nb - 1) - fee_ps(yb, rate) - fee_ps(nb, rate)


def mean(xs):
    return sum(xs) / len(xs) if xs else None


def parse_threshold(q: str):
    if not q or SPORT.search(q):
        return None
    if not MONOTONE.search(q):
        return None
    m = MONEY.search(q.strip())
    if not m:
        return None
    try:
        n = float(str(m.group(2)).replace(",", ""))
    except ValueError:
        return None
    unit = (m.group(3) or "").lower()
    if unit == "k":
        n *= 1_000
    if unit == "m":
        n *= 1_000_000
    if "$" not in q and unit not in ("k", "m", "%") and not re.search(r"\breach\b", q, re.I):
        return None
    stem = re.sub(r"[^a-z0-9]+", " ", (m.group(1) or "").lower()).strip()
    if not stem:
        return None
    return stem, n


class Book:
    def __init__(self, fam: FamilyTape | None = None):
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
        self.fam = fam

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
        if self.fam:
            self.fam.push(token, t, bid, ask)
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


class FamilyTape:
    """NegRisk complete-set / convert and implication on the same tick tape."""

    def __init__(self, raw: dict):
        self.last: dict[str, tuple] = {}
        events = raw.get("events") or {}
        self.nr_yes: dict[str, list[str]] = {}
        self.nr_no: dict[str, list[str]] = {}
        self.impl: list[tuple[str, str]] = []
        self.watch: dict[str, list] = {}
        for eid, ev in events.items():
            yes = [str(x) for x in (ev.get("yes") or [])]
            no = [str(x) for x in (ev.get("no") or [])]
            if ev.get("nr") and len(yes) >= 3 and len(yes) == len(no):
                self.nr_yes[eid] = yes
                self.nr_no[eid] = no
                for tok in yes + no:
                    self.watch.setdefault(tok, []).append(("nr", eid))
            if ev.get("nr"):
                continue
            qmap = ev.get("q") or {}
            parsed = []
            for i, yt in enumerate(yes):
                th = parse_threshold(str(qmap.get(yt) or ""))
                if th and i < len(no):
                    parsed.append((th[0], th[1], no[i], yt))
            by_stem: dict[str, list] = {}
            for stem, n, ntok, ytok in parsed:
                by_stem.setdefault(stem, []).append((n, ntok, ytok))
            for rows in by_stem.values():
                if len(rows) < 2:
                    continue
                rows.sort(key=lambda r: -r[0])
                for i, a in enumerate(rows):
                    for b in rows[i + 1 :]:
                        if a[0] <= b[0]:
                            continue
                        self.impl.append((a[1], b[2]))
                        self.watch.setdefault(a[1], []).append(("im", len(self.impl) - 1))
                        self.watch.setdefault(b[2], []).append(("im", len(self.impl) - 1))
        self.first_set: dict[str, list] = {}
        self.lat_set: dict[str, list] = {}
        self.delay_set: dict[str, list] = {}
        self.first_cv: dict[str, tuple] = {}
        self.delay_cv: dict[str, tuple] = {}
        self.first_im: dict[int, tuple] = {}
        self.delay_im: dict[int, tuple] = {}
        self.hit_tokens = 0

    def _aligned(self, toks: list[str]) -> list | None:
        rows = []
        for tok in toks:
            hit = self.last.get(tok)
            if not hit:
                return None
            rows.append(hit)
        ts = [r[0] for r in rows]
        if max(ts) - min(ts) > ALIGN_MS:
            return None
        return rows

    def _stamp(self, first: dict, lat: dict, delay: dict, key, snap, tnow: int):
        if key not in first:
            first[key] = snap
            return
        t0 = first[key][0][0] if isinstance(first[key], list) else first[key][0]
        if tnow >= t0 + LAT_MS and key not in lat:
            lat[key] = snap
        if tnow >= t0 + DELAY_MS and key not in delay:
            delay[key] = snap

    def push(self, token: str, t: int, bid: float, ask: float):
        jobs = self.watch.get(token)
        if not jobs:
            return
        self.hit_tokens += 1
        self.last[token] = (t, bid, ask)
        seen_nr = set()
        seen_im = set()
        for kind, key in jobs:
            if kind == "nr":
                if key in seen_nr:
                    continue
                seen_nr.add(key)
                yes = self.nr_yes[key]
                snap = self._aligned(yes)
                if snap:
                    self._stamp(self.first_set, self.lat_set, self.delay_set, key, snap, t)
                nos = self.nr_no[key]
                for i, no_tok in enumerate(nos):
                    others = yes[:i] + yes[i + 1 :]
                    cv_key = f"{key}:{i}"
                    packed = self._aligned([no_tok] + others)
                    if not packed:
                        continue
                    if cv_key not in self.first_cv:
                        self.first_cv[cv_key] = packed
                    else:
                        t0 = self.first_cv[cv_key][0][0]
                        if t >= t0 + DELAY_MS and cv_key not in self.delay_cv:
                            self.delay_cv[cv_key] = packed
            else:
                if key in seen_im:
                    continue
                seen_im.add(key)
                no_tok, yes_tok = self.impl[key]
                packed = self._aligned([no_tok, yes_tok])
                if not packed:
                    continue
                if key not in self.first_im:
                    self.first_im[key] = packed
                else:
                    t0 = self.first_im[key][0][0]
                    if t >= t0 + DELAY_MS and key not in self.delay_im:
                        self.delay_im[key] = packed

    def summary(self) -> dict:
        def set_net(rows: list) -> float:
            asks = [r[2] for r in rows]
            return 1 - sum(asks) - sum(fee_ps(a) for a in asks)

        def cv_net(rows: list) -> float:
            no_ask = rows[0][2]
            bids = [r[1] for r in rows[1:]]
            return sum(bids) - no_ask - fee_ps(no_ask) - sum(fee_ps(b) for b in bids)

        def im_net(rows: list) -> float:
            no_ask, yes_ask = rows[0][2], rows[1][2]
            return 1 - no_ask - yes_ask - fee_ps(no_ask) - fee_ps(yes_ask)

        set0 = [set_net(s) for s in self.first_set.values()]
        set60 = [set_net(self.delay_set[k]) for k in self.first_set if k in self.delay_set]
        cv0 = [cv_net(s) for s in self.first_cv.values()]
        cv60 = [cv_net(self.delay_cv[k]) for k in self.first_cv if k in self.delay_cv]
        im0 = [im_net(s) for s in self.first_im.values()]
        im60 = [im_net(self.delay_im[k]) for k in self.first_im if k in self.delay_im]

        def gated(first: dict, delay: dict, net_fn):
            n = 0
            xs = []
            for k, snap in first.items():
                if net_fn(snap) < MIN_NET:
                    continue
                n += 1
                if k in delay:
                    xs.append(net_fn(delay[k]))
            return n, mean(xs)

        nr_sig_n, nr_sig_60 = gated(self.first_set, self.delay_set, set_net)
        cv_sig_n, cv_sig_60 = gated(self.first_cv, self.delay_cv, cv_net)
        im_sig_n, im_sig_60 = gated(self.first_im, self.delay_im, im_net)
        return {
            "famLoaded": 1,
            "mapHit": self.hit_tokens,
            "nrEventN": len(self.nr_yes),
            "nrSetN": len(set0),
            "nrSet1ms": mean(set0),
            "nrSet60": mean(set60),
            "nrMax1ms": max(set0) if set0 else None,
            "nrSigN": nr_sig_n,
            "nrSig60": nr_sig_60,
            "convertN": len(cv0),
            "convert1ms": mean(cv0),
            "convert60": mean(cv60),
            "convertMax1ms": max(cv0) if cv0 else None,
            "convertSigN": cv_sig_n,
            "convertSig60": cv_sig_60,
            "implN": len(im0),
            "impl1ms": mean(im0),
            "impl60": mean(im60),
            "implMax1ms": max(im0) if im0 else None,
            "implSigN": im_sig_n,
            "implSig60": im_sig_60,
        }


def load_family() -> FamilyTape | None:
    if not MAP_PATH.exists():
        return None
    try:
        raw = json.loads(MAP_PATH.read_text())
    except Exception:
        return None
    if not raw.get("tokens"):
        return None
    return FamilyTape(raw)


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
    fam = load_family()
    book = Book(fam)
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
        maker0 = [1 - p["yesBid"] - p["noBid"] for p in pairs]
        maker75 = [1 - p["latYesBid"] - p["latNoBid"] for p in pairs if p.get("latYesBid") is not None]
        maker60 = [1 - p["delayYesBid"] - p["delayNoBid"] for p in pairs if p.get("delayYesBid") is not None]
        taker0 = [1 - (cost(p["yesAsk"]) + cost(p["noAsk"])) for p in pairs]
        taker60 = [
            1 - (cost(p["delayYesAsk"]) + cost(p["delayNoAsk"]))
            for p in pairs
            if p.get("delayYesAsk") is not None
        ]
        merge0 = [merge_net(p["yesBid"], p["noBid"]) for p in pairs]
        merge75 = [
            merge_net(p["latYesBid"], p["latNoBid"])
            for p in pairs
            if p.get("latYesBid") is not None
        ]
        merge60 = [
            merge_net(p["delayYesBid"], p["delayNoBid"])
            for p in pairs
            if p.get("delayYesBid") is not None
        ]

        def pair_gate(same_fn, delay_fn, has_delay):
            n = 0
            xs = []
            for p in pairs:
                if same_fn(p) < MIN_NET:
                    continue
                n += 1
                if has_delay(p):
                    xs.append(delay_fn(p))
            return n, mean(xs)

        maker_sig_n, maker_sig_60 = pair_gate(
            lambda p: 1 - p["yesBid"] - p["noBid"],
            lambda p: 1 - p["delayYesBid"] - p["delayNoBid"],
            lambda p: p.get("delayYesBid") is not None,
        )
        taker_sig_n, taker_sig_60 = pair_gate(
            lambda p: 1 - (cost(p["yesAsk"]) + cost(p["noAsk"])),
            lambda p: 1 - (cost(p["delayYesAsk"]) + cost(p["delayNoAsk"])),
            lambda p: p.get("delayYesAsk") is not None,
        )
        merge_sig_n, merge_sig_60 = pair_gate(
            lambda p: merge_net(p["yesBid"], p["noBid"]),
            lambda p: merge_net(p["delayYesBid"], p["delayNoBid"]),
            lambda p: p.get("delayYesBid") is not None,
        )
        out = {
            "rowN": out["rowN"],
            "tokenN": out["tokenN"],
            "pairN": len(pairs),
            "multiN": len(book.multi),
            "n75": len(maker75),
            "n60": len(maker60),
            "maker1ms": mean(maker0),
            "maker75": mean(maker75),
            "maker60": mean(maker60),
            "makerSigN": maker_sig_n,
            "makerSig60": maker_sig_60,
            "taker1ms": mean(taker0),
            "taker60": mean(taker60),
            "takerSigN": taker_sig_n,
            "takerSig60": taker_sig_60,
            "merge1ms": mean(merge0),
            "merge75": mean(merge75),
            "merge60": mean(merge60),
            "mergeSigN": merge_sig_n,
            "mergeSig60": merge_sig_60,
        }
        if fam:
            out.update(fam.summary())
        else:
            out["famLoaded"] = 0
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
