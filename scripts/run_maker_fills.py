#!/usr/bin/env python3
"""Maker fills on resolved BTC 15m. Hold to Y. Not L2 quotes.

Locked:
  takerOnly=false includes both sides of the match
  maker = (tx, wallet) that never appears in takerOnly=true
  maker fee 0; taker fee 0.07·p·(1-p)
  fill price is the print, not mid
  60s mark uses mid if present
  skip 5m; only closed btc-updown-15m windows ≥2h old
"""
from __future__ import annotations

import json
import time
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = "orbit-lab-maker"
DATA = "https://data-api.polymarket.com"
GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"
DELAY = 60
FEE = 0.07
DAYS = 2
VIZ = Path("/workspace/.data/viz/maker-fills.json")
OUT = Path("/workspace/.data/maker-fills.jsonl")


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
        idx = [str(x).strip() for x in outcomes].index(str(outcome).strip())
        px = float(prices[idx])
    except (ValueError, TypeError, IndexError):
        return None
    if px >= 0.99:
        return 1
    if px <= 0.01:
        return 0
    return None


def mid_from(hist: list, ts: int, tol: int = 90) -> float | None:
    best, bd = None, tol + 1
    for p in hist:
        d = abs(int(p["t"]) - ts)
        if d < bd:
            bd, best = d, float(p["p"])
    return best


def key(row: dict) -> str:
    return f"{(row.get('transactionHash') or '').lower()}:{(row.get('proxyWallet') or '').lower()}"


def main() -> int:
    now = datetime.now(timezone.utc)
    end = int((now - timedelta(hours=2)).timestamp())
    start = int((now - timedelta(days=DAYS)).timestamp())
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
            both = get(f"{DATA}/trades?market={cid}&limit=40&takerOnly=false&start={t}&end={t + 600}") or []
            takers = get(f"{DATA}/trades?market={cid}&limit=40&takerOnly=true&start={t}&end={t + 600}") or []
        except Exception:
            skip["trades"] += 1
            t += 900
            continue
        taker_keys = {key(r) for r in takers}
        makers = [r for r in both if key(r) not in taker_keys][:8]
        takers = takers[:8]
        need_hist = bool(makers)
        hist = {}
        if need_hist:
            for tok in list(tokens)[:2]:
                try:
                    hist[tok] = get(
                        f"{CLOB}/prices-history?market={tok}&startTs={t}&endTs={t + 900}&fidelity=1"
                    ).get("history") or []
                except Exception:
                    hist[tok] = []

        n_fill = 0
        for row, role in ([(r, "maker") for r in makers] + [(r, "taker") for r in takers]):
            ts = int(row.get("timestamp") or 0)
            asset = row.get("asset")
            px = float(row.get("price") or 0)
            if not ts or not asset or px <= 0.02 or px >= 0.98:
                skip["px"] += 1
                continue
            y = won(mk, row.get("outcome") or "")
            if y is None:
                skip["noy"] += 1
                continue
            cost = px if role == "maker" else px + fee_ps(px)
            mark = mid_from(hist.get(asset) or [], ts + DELAY)
            mark_pnl = (mark - cost) if mark is not None else None
            rec = {
                "t": ts,
                "role": role,
                "px": px,
                "y": y,
                "unit": y - cost,
                "mark": mark_pnl,
                "window": t,
                "wallet": row.get("proxyWallet"),
            }
            trades.append(rec)
            if role == "maker":
                n_fill += 1
        t += 900
        if n_mkt % 15 == 0:
            print(f"mk {n_mkt} fills {len(trades)} skip {dict(skip)}", flush=True)

    OUT.write_text("".join(json.dumps(r) + "\n" for r in trades))

    def mean(xs):
        return sum(xs) / len(xs) if xs else None

    def cents(x):
        return "—" if x is None else f"{x * 100:+.1f}¢"

    def tone(xs):
        m = mean(xs)
        if m is None:
            return "muted"
        return "ok" if m > 0 else "danger"

    mk = [r for r in trades if r["role"] == "maker"]
    tk = [r for r in trades if r["role"] == "taker"]
    mk_u = [r["unit"] for r in mk]
    tk_u = [r["unit"] for r in tk]
    mk_m = [r["mark"] for r in mk if r["mark"] is not None]

    doc = {
        "id": "maker-fills",
        "title": "做市成交持有到结算",
        "kicker": "BTC 15m",
        "family": "做市",
        "note": "只看每窗前 10 分钟（不要收盘锁定价）。takerOnly=false 里那一行才是被吃的挂单。价格是成交价。Maker 费 0。不是整本簿，也不是纸面挂单。不成交。",
        "kpis": [
            {"label": "市场", "value": str(n_mkt)},
            {"label": "Maker 笔", "value": str(len(mk))},
            {"label": "Maker 结算", "value": cents(mean(mk_u)), "tone": tone(mk_u)},
            {"label": "Taker 结算", "value": cents(mean(tk_u)), "tone": tone(tk_u)},
        ],
        "table": {
            "title": "口径",
            "columns": [
                {"key": "项", "label": "项"},
                {"key": "值", "label": "值"},
                {"key": "结论", "label": "结论", "toneFrom": True},
            ],
            "rows": [
                {"项": "窗", "值": str(n_mkt), "结论": f"{DAYS} 天已开奖 15m，前 10 分钟"},
                {"项": "Maker 等权", "值": cents(mean(mk_u)), "结论": f"{len(mk)} 笔持有到 Y"},
                {"项": "Maker 60s", "值": cents(mean(mk_m)), "结论": "中间价记账，不是平仓"},
                {"项": "Taker 等权", "值": cents(mean(tk_u)), "结论": "同一批窗，含 7% 费"},
                {"项": "跳过", "值": str(sum(skip.values())), "结论": json.dumps(dict(skip), ensure_ascii=False)},
            ],
        },
    }
    VIZ.parent.mkdir(parents=True, exist_ok=True)
    VIZ.write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    print(
        json.dumps(
            {
                "n_mkt": n_mkt,
                "maker": len(mk),
                "taker": len(tk),
                "makerY": mean(mk_u),
                "takerY": mean(tk_u),
                "maker60": mean(mk_m),
                "skip": dict(skip),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
