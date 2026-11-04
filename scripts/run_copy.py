#!/usr/bin/env python3
"""Copy BTC 15m takers on already-resolved windows. Fill at mid t+60s."""
from __future__ import annotations

import json
import time
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = "orbit-lab-copy"
DATA = "https://data-api.polymarket.com"
GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"
DELAY = 60
FEE = 0.07
DAYS = 2
VIZ = Path("/workspace/.data/viz/copy-delay.json")
OUT = Path("/workspace/.data/copy-delay.jsonl")


def get(url: str, tries: int = 3):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:
            last = e
            time.sleep(0.3 * (i + 1))
    raise last


def fee_ps(p: float) -> float:
    p = min(0.999999, max(1e-6, p))
    return FEE * p * (1 - p)


def mid_at(token: str, t: int) -> float | None:
    try:
        h = get(f"{CLOB}/prices-history?market={token}&startTs={t-90}&endTs={t+90}&fidelity=1").get("history") or []
    except Exception:
        return None
    best, bd = None, 91
    for p in h:
        d = abs(int(p["t"]) - t)
        if d < bd:
            bd, best = d, float(p["p"])
    return best


def won(m: dict, outcome: str) -> int | None:
    if not m or not m.get("closed"):
        return None
    prices, outcomes = m.get("outcomePrices"), m.get("outcomes")
    if isinstance(prices, str):
        prices = json.loads(prices)
    if isinstance(outcomes, str):
        outcomes = json.loads(outcomes)
    if not prices or not outcomes:
        return None
    try:
        idx = list(outcomes).index(outcome)
        px = float(prices[idx])
    except (ValueError, TypeError, IndexError):
        return None
    if px >= 0.99:
        return 1
    if px <= 0.01:
        return 0
    return None


def main() -> int:
    now = datetime.now(timezone.utc)
    # 15m windows that ended 2h..2d ago (resolved, not live)
    end = int((now - timedelta(hours=2)).timestamp())
    start = int((now - timedelta(days=DAYS)).timestamp())
    # align to 900
    end = end - (end % 900)
    start = start - (start % 900)
    trades = []
    skip = Counter()
    n_mkt = 0
    t = start
    while t < end:
        try:
            evs = get(f"{GAMMA}/events?slug=btc-updown-15m-{t}")
        except Exception:
            skip["gamma"] += 1
            t += 900
            continue
        if not evs:
            skip["no_event"] += 1
            t += 900
            continue
        ev = evs[0]
        mk = (ev.get("markets") or [None])[0]
        if not mk or not mk.get("closed"):
            skip["open"] += 1
            t += 900
            continue
        tokens = mk.get("clobTokenIds")
        if isinstance(tokens, str):
            tokens = json.loads(tokens)
        cid = mk.get("conditionId")
        if not cid or not tokens:
            skip["notok"] += 1
            t += 900
            continue
        n_mkt += 1
        try:
            fills = get(f"{DATA}/trades?market={cid}&limit=40&takerOnly=true") or []
        except Exception:
            skip["trades"] += 1
            t += 900
            continue
        hist = {}
        for tok in tokens[:2]:
            try:
                hist[tok] = get(
                    f"{CLOB}/prices-history?market={tok}&startTs={t}&endTs={t+900}&fidelity=1"
                ).get("history") or []
            except Exception:
                hist[tok] = []

        def mid_from(tok: str, ts: int) -> float | None:
            best, bd = None, 91
            for p in hist.get(tok) or []:
                d = abs(int(p["t"]) - ts)
                if d < bd:
                    bd, best = d, float(p["p"])
            return best

        n_fill = 0
        for f in fills:
            if n_fill >= 8:
                break
            if f.get("side") != "BUY":
                continue
            ts = int(f.get("timestamp") or 0)
            asset = f.get("asset")
            if not ts or not asset:
                continue
            y = won(mk, f.get("outcome") or "")
            if y is None:
                skip["noy"] += 1
                continue
            px = mid_from(asset, ts + DELAY)
            if px is None or px <= 0.01 or px >= 0.99:
                skip["nomid"] += 1
                continue
            cost = px + fee_ps(px)
            trades.append(
                {
                    "t": ts,
                    "wallet": f.get("proxyWallet"),
                    "leaderPx": float(f.get("price") or 0),
                    "ourPx": px,
                    "y": y,
                    "unit": y - cost,
                    "window": t,
                }
            )
            n_fill += 1
        t += 900
        if n_mkt % 15 == 0:
            print(f"mk {n_mkt} fills {len(trades)} skip {dict(skip)}", flush=True)

    OUT.write_text("".join(json.dumps(r) + "\n" for r in trades))

    def mean(xs):
        return sum(xs) / len(xs) if xs else None

    def cents(x):
        return "—" if x is None else f"{x * 100:+.1f}¢"

    xs = [r["unit"] for r in trades]
    lag = [r["ourPx"] - r["leaderPx"] for r in trades]
    doc = {
        "id": "copy-delay",
        "title": "跟单 60 秒延迟",
        "kicker": "BTC 15m",
        "family": "跟单",
        "note": "只跟已开奖的 Bitcoin 15 分钟窗。看见成交后 60 秒用中间价买，拿到结算。不是他的成交价。不成交。",
        "kpis": [
            {"label": "市场", "value": str(n_mkt)},
            {"label": "跟单笔", "value": str(len(trades)), "hint": f"跳过 {sum(skip.values())}"},
            {"label": "等权", "value": cents(mean(xs)), "tone": "ok" if (mean(xs) or 0) > 0 else "danger"},
            {"label": "我们更贵", "value": cents(mean(lag))},
        ],
        "table": {
            "title": "口径",
            "columns": [
                {"key": "项", "label": "项"},
                {"key": "值", "label": "值"},
                {"key": "结论", "label": "结论", "toneFrom": True},
            ],
            "rows": [
                {"项": "窗", "值": str(n_mkt), "结论": f"{DAYS} 天已开奖 15m"},
                {"项": "笔", "值": str(len(trades)), "结论": cents(mean(xs))},
                {"项": "相对他的价", "值": cents(mean(lag)), "结论": "延迟后中间价 − 他的成交价"},
                {"项": "跳过", "值": str(sum(skip.values())), "结论": json.dumps(dict(skip))},
            ],
        },
    }
    VIZ.parent.mkdir(parents=True, exist_ok=True)
    VIZ.write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    print(json.dumps({"n": len(trades), "mk": n_mkt, "mean": mean(xs), "lag": mean(lag), "skip": dict(skip)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
