#!/usr/bin/env python3
"""News-clock CLV from GDELT 15-min export × Polymarket 1-min mid.

Locked:
  clock = GDELT 2.0 15-minute export files (DOC API 429 here)
  not tweets, not GKG, not post-hoc headlines for direction
  fill = bucket_end + 60s mid; gate |Δmid| ≥ 0.5¢
  follow = buy the side that moved; fade = the other side
  CLV = mid 60 minutes later; Y if the market already resolved
  politics fee 0.04; skip 5m/15m crypto
"""
from __future__ import annotations

import io
import json
import re
import time
import urllib.parse
import urllib.request
import zipfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = "orbit-lab-news"
GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"
GDELT = "http://data.gdeltproject.org/gdeltv2"
FEE = 0.04
MIN_MOVE = 0.005
DELAY = 60
CLV_HORIZON = 3600
HOURS = 36
CACHE = Path("/workspace/.data/gdelt")
VIZ = Path("/workspace/.data/viz/news-gdelt.json")
OUT = Path("/workspace/.data/news-gdelt.jsonl")
LOOKBACK = 8
COOLDOWN = 4  # buckets after a spike
MAX_SPIKES = 6

SKIP_SLUG = re.compile(
    r"(updown|above-on|btc-updown|eth-updown|5m-|15m-|mlb-|nba-|nfl-|cs2-|valorant|rl-)",
    re.I,
)

ALIAS = {
    "trump": ["TRUMP"],
    "iran": ["IRAN", "IRANIAN", "TEHRAN"],
    "china": ["CHINA", "CHINESE", "BEIJING"],
    "ukraine": ["UKRAINE", "UKRAINIAN", "KYIV", "KIEV"],
    "russia": ["RUSSIA", "RUSSIAN", "MOSCOW", "PUTIN"],
    "israel": ["ISRAEL", "ISRAELI", "NETANYAHU", "JERUSALEM"],
    "hamas": ["HAMAS"],
    "lebanon": ["LEBANON", "LEBANESE", "HEZBOLLAH"],
    "tariff": ["TARIFF", "TARIFFS"],
    "ceasefire": ["CEASEFIRE"],
    "fed": ["FEDERAL RESERVE", "POWELL"],
    "putin": ["PUTIN"],
    "zelensky": ["ZELENSKY", "ZELENSKYY"],
}

QUERIES = [
    "iran",
    "trump",
    "china tariff",
    "ukraine",
    "israel",
    "ceasefire",
    "fed cut",
]


def get(url: str, tries: int = 3):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.load(r)
        except Exception as e:
            last = e
            time.sleep(0.4 * (i + 1))
    raise last


def fee_ps(p: float) -> float:
    p = min(0.999999, max(1e-6, p))
    return FEE * p * (1 - p)


def cents(x):
    return "—" if x is None else f"{x * 100:+.1f}¢"


def mean(xs):
    return sum(xs) / len(xs) if xs else None


def is_spike(bucket: float, prev: list[float]) -> bool:
    if bucket < 3:
        return False
    if not prev:
        return bucket >= 3
    s = sorted(prev)
    med = s[len(s) // 2]
    return bucket >= 2 * max(med, 0.5)


def tokens_of(mk: dict) -> list[str]:
    t = mk.get("clobTokenIds")
    if isinstance(t, str):
        t = json.loads(t)
    return list(t or [])


def won(mk: dict, outcome: str) -> int | None:
    if not mk or not mk.get("closed"):
        return None
    prices, outcomes = mk.get("outcomePrices"), mk.get("outcomes")
    if isinstance(prices, str):
        prices = json.loads(prices)
    if isinstance(outcomes, str):
        outcomes = json.loads(outcomes)
    if not prices or not outcomes:
        return None
    try:
        idx = [str(x).strip() for x in outcomes].index(outcome.strip())
        px = float(prices[idx])
    except (ValueError, TypeError, IndexError):
        return None
    if px >= 0.99:
        return 1
    if px <= 0.01:
        return 0
    return None


def mid_from(hist: list, ts: int, tol: int = 120) -> float | None:
    best, bd = None, tol + 1
    for p in hist:
        d = abs(int(p["t"]) - ts)
        if d < bd:
            bd, best = d, float(p["p"])
    return best


def keywords_for(title: str) -> list[str]:
    low = title.lower()
    out = []
    seen = set()
    for key, names in ALIAS.items():
        if key in low:
            for n in names:
                if n not in seen:
                    seen.add(n)
                    out.append(n)
    return out


def pick_binary(event: dict) -> dict | None:
    for mk in event.get("markets") or []:
        outcomes = mk.get("outcomes")
        if isinstance(outcomes, str):
            outcomes = json.loads(outcomes)
        toks = tokens_of(mk)
        if outcomes and toks and len(outcomes) == 2 and len(toks) >= 1:
            mk = dict(mk)
            mk["outcomes"] = outcomes
            mk["_tok"] = toks[0]
            return mk
    return None


def collect_events() -> list[dict]:
    seen = set()
    out = []
    for q in QUERIES:
        try:
            d = get(f"{GAMMA}/public-search?q={urllib.parse.quote(q)}&limit=12")
        except Exception:
            continue
        for e in d.get("events") or []:
            slug = e.get("slug") or ""
            if not slug or slug in seen or SKIP_SLUG.search(slug):
                continue
            seen.add(slug)
            try:
                full = get(f"{GAMMA}/events?slug={urllib.parse.quote(slug)}")
            except Exception:
                continue
            ev = full[0] if isinstance(full, list) and full else None
            if not ev:
                continue
            title = ev.get("title") or e.get("title") or ""
            keys = keywords_for(title)
            if not keys:
                continue
            mk = pick_binary(ev)
            if not mk:
                continue
            out.append({"event": ev, "market": mk, "keys": keys, "query": q})
            if len(out) >= 16:
                return out
        time.sleep(0.05)
    return out


def bucket_times(end: datetime, hours: int) -> list[datetime]:
    end = end.replace(minute=(end.minute // 15) * 15, second=0, microsecond=0)
    t = end - timedelta(hours=hours)
    out = []
    while t <= end:
        out.append(t)
        t += timedelta(minutes=15)
    return out


def load_export(ts: datetime) -> list[tuple[str, str, str]]:
    stamp = ts.strftime("%Y%m%d%H%M%S")
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{stamp}.export.CSV"
    if not path.exists():
        url = f"{GDELT}/{stamp}.export.CSV.zip"
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                z = zipfile.ZipFile(io.BytesIO(r.read()))
            name = z.namelist()[0]
            path.write_bytes(z.read(name))
        except Exception:
            return []
    rows = []
    try:
        raw = path.read_text("utf-8", errors="replace")
    except Exception:
        return []
    for line in raw.splitlines():
        p = line.split("\t")
        if len(p) < 61:
            continue
        rows.append((p[6].upper(), p[16].upper(), p[60].upper()))
    return rows


def hit(row: tuple[str, str, str], keys: list[str]) -> bool:
    a1, a2, url = row
    blob = f"{a1} {a2} {url}"
    return any(k in blob for k in keys)


def main() -> int:
    now = datetime.now(timezone.utc)
    times = bucket_times(now - timedelta(minutes=20), HOURS)
    print(f"events… buckets {len(times)}", flush=True)
    picked = collect_events()
    print(f"markets {len(picked)}", flush=True)
    if not picked:
        print("no markets")
        return 1

    counts = {i: [0] * len(times) for i in range(len(picked))}
    for bi, ts in enumerate(times):
        rows = load_export(ts)
        if bi % 12 == 0:
            print(f"gdelt {bi}/{len(times)} rows {len(rows)}", flush=True)
        if not rows:
            continue
        for i, item in enumerate(picked):
            n = 0
            keys = item["keys"]
            for row in rows:
                if hit(row, keys):
                    n += 1
            counts[i][bi] = n
        time.sleep(0.03)

    trades = []
    skip = Counter()
    for i, item in enumerate(picked):
        mk = item["market"]
        tok = mk["_tok"]
        t0 = int(times[0].timestamp())
        t1 = int(times[-1].timestamp()) + CLV_HORIZON + 180
        try:
            hist = get(
                f"{CLOB}/prices-history?market={tok}&startTs={t0}&endTs={t1}&fidelity=1"
            ).get("history") or []
        except Exception:
            skip["hist"] += 1
            continue
        if not hist:
            skip["nohist"] += 1
            continue
        n_sp = 0
        last_sp = -99
        series = counts[i]
        y_yes = won(mk, str(mk["outcomes"][0]))
        for bi, ts in enumerate(times):
            if n_sp >= MAX_SPIKES:
                break
            if bi < LOOKBACK or bi - last_sp < COOLDOWN:
                continue
            if not is_spike(series[bi], series[bi - LOOKBACK : bi]):
                continue
            last_sp = bi
            bucket_end = int(ts.timestamp()) + 15 * 60
            fill_t = bucket_end + DELAY
            before = mid_from(hist, bucket_end - 15 * 60)
            after = mid_from(hist, fill_t)
            later = mid_from(hist, fill_t + CLV_HORIZON, tol=180)
            if before is None or after is None:
                skip["nomid"] += 1
                continue
            move = after - before
            if abs(move) < MIN_MOVE:
                skip["nomove"] += 1
                continue
            if after <= 0.02 or after >= 0.98:
                skip["locked"] += 1
                continue
            n_sp += 1
            follow_yes = move > 0
            for name, buy_yes in (("follow", follow_yes), ("fade", not follow_yes)):
                px = after if buy_yes else 1 - after
                cost = px + fee_ps(px)
                clv = None
                if later is not None:
                    mark = later if buy_yes else 1 - later
                    clv = mark - cost
                unit = None
                if y_yes is not None:
                    y = y_yes if buy_yes else 1 - y_yes
                    unit = y - cost
                trades.append(
                    {
                        "t": fill_t,
                        "kind": name,
                        "slug": item["event"].get("slug"),
                        "title": item["event"].get("title"),
                        "keys": item["keys"],
                        "count": series[bi],
                        "move": move,
                        "px": px,
                        "buyYes": buy_yes,
                        "clv": clv,
                        "unit": unit,
                    }
                )

    OUT.write_text("".join(json.dumps(r) + "\n" for r in trades))
    fol = [r for r in trades if r["kind"] == "follow"]
    fad = [r for r in trades if r["kind"] == "fade"]
    fol_clv = [r["clv"] for r in fol if r["clv"] is not None]
    fad_clv = [r["clv"] for r in fad if r["clv"] is not None]
    fol_y = [r["unit"] for r in fol if r["unit"] is not None]
    fad_y = [r["unit"] for r in fad if r["unit"] is not None]

    def tone(xs):
        m = mean(xs)
        if m is None:
            return "muted"
        return "ok" if m > 0 else "danger"

    rows = []
    for item, series in zip(picked, [counts[i] for i in range(len(picked))]):
        rows.append(
            {
                "盘": (item["event"].get("title") or "")[:42],
                "词": ",".join(item["keys"][:3]),
                "峰值": max(series) if series else 0,
                "结论": "有时钟" if max(series or [0]) >= 3 else "这 36h 没尖峰",
            }
        )

    doc = {
        "id": "news-gdelt",
        "title": "新闻时钟 15 分钟",
        "kicker": "GDELT × Polymarket",
        "family": "新闻",
        "note": "GDELT 15 分钟事件表（国家/人物），不是推文。方向用冲击后跟随/消退，不读事后标题。填 桶结束+60s 中间价，再看 60 分钟 CLV。门 0.5¢。不成交。",
        "kpis": [
            {"label": "盘", "value": str(len(picked))},
            {"label": "过门", "value": str(len(fol)), "hint": f"跳过 {sum(skip.values())}"},
            {"label": "跟随 60m", "value": cents(mean(fol_clv)), "tone": tone(fol_clv)},
            {"label": "消退 60m", "value": cents(mean(fad_clv)), "tone": tone(fad_clv)},
        ],
        "series": [
            {
                "title": "各盘 15 分钟提及峰值",
                "kind": "bar",
                "x": "盘",
                "lines": [{"key": "峰值", "tone": "muted"}],
                "points": [{"盘": r["盘"][:18], "峰值": r["峰值"]} for r in rows],
            }
        ],
        "table": {
            "title": "口径",
            "columns": [
                {"key": "项", "label": "项"},
                {"key": "值", "label": "值"},
                {"key": "结论", "label": "结论", "toneFrom": True},
            ],
            "rows": [
                {"项": "时钟", "值": f"{HOURS}h / {len(times)} 桶", "结论": "GDELT export，不是 DOC"},
                {"项": "跟随 CLV", "值": cents(mean(fol_clv)), "结论": f"{len(fol_clv)} 笔 60 分钟"},
                {"项": "消退 CLV", "值": cents(mean(fad_clv)), "结论": "同一批冲击的另一边"},
                {"项": "跟随结算", "值": cents(mean(fol_y)), "结论": "只统计已开奖"},
                {"项": "消退结算", "值": cents(mean(fad_y)), "结论": "只统计已开奖"},
                {"项": "跳过", "值": str(sum(skip.values())), "结论": json.dumps(dict(skip), ensure_ascii=False)},
            ],
        },
    }
    VIZ.parent.mkdir(parents=True, exist_ok=True)
    VIZ.write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    print(
        json.dumps(
            {
                "markets": len(picked),
                "follow": len(fol),
                "followClv": mean(fol_clv),
                "fadeClv": mean(fad_clv),
                "followY": mean(fol_y),
                "fadeY": mean(fad_y),
                "skip": dict(skip),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
