#!/usr/bin/env python3
"""Kalshi ↔ Polymarket 1-minute BTC 15m cross lock.

Locked:
  pair = KXBTC15M vs gamma slug btc-updown-15m-{start_unix}
  Kalshi YES ask = yes_ask.close; Kalshi NO ask = 1 - yes_bid.close
  Polymarket = CLOB 1-minute mid (optimistic: mid ≤ true ask, so positive
    edge can be fake; negative edge is informative)
  fees 0.07·p·(1-p) both sides; min net 0.5¢; fill = next minute
  not 5m/15m momentum
"""
from __future__ import annotations

import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = "orbit-lab-xarb"
KALSHI = "https://api.elections.kalshi.com/trade-api/v2"
GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"
FEE = 0.07
MIN_NET = 0.005
OUT = Path("/workspace/.data/xarb-btc15m.jsonl")
VIZ = Path("/workspace/.data/viz/xarb-btc15m.json")
DAYS = 3  # last 3 settled days. Not swept.


def get(url: str, tries: int = 3):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:
            last = e
            time.sleep(0.4 * (i + 1))
    raise last


def fee_ps(p: float) -> float:
    p = min(1 - 1e-6, max(1e-6, p))
    return FEE * p * (1 - p)


def xarb_net(ask_a: float, ask_b: float) -> float:
    return 1 - ask_a - ask_b - fee_ps(ask_a) - fee_ps(ask_b)


def list_events(start: datetime, end: datetime) -> list[dict]:
    out = []
    cursor = None
    while True:
        q = f"{KALSHI}/events?series_ticker=KXBTC15M&status=settled&limit=200"
        if cursor:
            q += "&cursor=" + urllib.parse.quote(cursor)
        d = get(q)
        batch = d.get("events") or []
        if not batch:
            break
        for e in batch:
            sd = e.get("strike_date")
            if not sd:
                continue
            t = datetime.fromisoformat(sd.replace("Z", "+00:00"))
            if start <= t <= end:
                out.append(e)
            elif t < start:
                return out
        cursor = d.get("cursor")
        if not cursor:
            break
        time.sleep(0.05)
    return out


def candles(event_ticker: str, start_ts: int, end_ts: int) -> list[dict]:
    u = (
        f"{KALSHI}/series/KXBTC15M/events/{event_ticker}/candlesticks"
        f"?start_ts={start_ts}&end_ts={end_ts}&period_interval=1"
    )
    d = get(u)
    rows = (d.get("market_candlesticks") or [[]])[0]
    return rows or []


def pm_event(start_ts: int) -> dict | None:
    d = get(f"{GAMMA}/events?slug=btc-updown-15m-{start_ts}")
    if not d:
        return None
    return d[0] if isinstance(d, list) else d


def pm_hist(token: str, start_ts: int, end_ts: int) -> list[dict]:
    u = f"{CLOB}/prices-history?market={token}&startTs={start_ts}&endTs={end_ts}&fidelity=1"
    d = get(u)
    return d.get("history") or []


def nearest(pts: list[dict], t: int, slop: int = 45) -> float | None:
    best = None
    bd = slop + 1
    for p in pts:
        d = abs(int(p["t"]) - t)
        if d < bd:
            bd = d
            best = float(p["p"])
    return best


def dollar(x):
    if x is None:
        return None
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def main() -> int:
    now = datetime.now(timezone.utc)
    end = now
    start = now - timedelta(days=DAYS)
    events = list_events(start, end)
    print(f"events {len(events)} window {start.date()} → {end.date()}", flush=True)
    rows = []
    skip = {"no_pm": 0, "no_k": 0, "no_bar": 0}
    for e in events:
        strike = datetime.fromisoformat(e["strike_date"].replace("Z", "+00:00"))
        end_ts = int(strike.timestamp())
        start_ts = end_ts - 900
        try:
            bars = candles(e["event_ticker"], start_ts, end_ts)
        except Exception:
            skip["no_k"] += 1
            continue
        if len(bars) < 3:
            skip["no_k"] += 1
            continue
        try:
            ev = pm_event(start_ts)
        except Exception:
            skip["no_pm"] += 1
            continue
        if not ev:
            skip["no_pm"] += 1
            continue
        mk = (ev.get("markets") or [None])[0]
        if not mk:
            skip["no_pm"] += 1
            continue
        tokens = mk.get("clobTokenIds")
        if isinstance(tokens, str):
            tokens = json.loads(tokens)
        if not tokens or len(tokens) < 2:
            skip["no_pm"] += 1
            continue
        try:
            up = pm_hist(tokens[0], start_ts, end_ts)
            down = pm_hist(tokens[1], start_ts, end_ts)
        except Exception:
            skip["no_pm"] += 1
            continue
        if len(up) < 2 or len(down) < 2:
            skip["no_bar"] += 1
            continue
        first = None
        delayed = None
        for i, bar in enumerate(bars):
            t = int(bar["end_period_ts"])
            yask = dollar((bar.get("yes_ask") or {}).get("close_dollars"))
            ybid = dollar((bar.get("yes_bid") or {}).get("close_dollars"))
            if yask is None or ybid is None:
                continue
            k_yes = yask
            k_no = 1 - ybid
            p_up = nearest(up, t)
            p_dn = nearest(down, t)
            if p_up is None or p_dn is None:
                continue
            # two locks
            n1 = xarb_net(p_up, k_no)  # buy PM Up, Kalshi NO
            n2 = xarb_net(k_yes, p_dn)  # buy Kalshi YES, PM Down
            if n2 >= n1:
                net, side = n2, "k_yes+pm_down"
            else:
                net, side = n1, "pm_up+k_no"
            packed = {"t": t, "net": net, "side": side, "k_yes": k_yes, "k_no": k_no, "p_up": p_up, "p_dn": p_dn}
            if first is None:
                first = packed
            elif delayed is None and t >= first["t"] + 60:
                delayed = packed
        if not first:
            skip["no_bar"] += 1
            continue
        rows.append(
            {
                "event": e["event_ticker"],
                "start": start_ts,
                "side0": first["side"],
                "net0": first["net"],
                "net60": delayed["net"] if delayed else None,
                "sig": 1 if first["net"] >= MIN_NET else 0,
                "sig60": delayed["net"] if delayed and first["net"] >= MIN_NET else None,
            }
        )
        time.sleep(0.04)
        if len(rows) % 20 == 0:
            print(f"  aligned {len(rows)} skip {skip}", flush=True)

    OUT.write_text("".join(json.dumps(r) + "\n" for r in rows))
    sig = [r for r in rows if r["sig"]]
    delay = [r["sig60"] for r in sig if r.get("sig60") is not None]
    all0 = [r["net0"] for r in rows]
    all60 = [r["net60"] for r in rows if r.get("net60") is not None]

    def mean(xs):
        return sum(xs) / len(xs) if xs else None

    def cents(x):
        if x is None:
            return "—"
        return f"{x*100:+.1f}¢"

    doc = {
        "id": "xarb-btc15m",
        "title": "跨所 BTC 15m",
        "kicker": "Kalshi × Polymarket",
        "family": "跨所",
        "note": "同一 15 分钟窗。Kalshi 用官方 1 分钟买卖价；Polymarket 用 1 分钟中间价（偏乐观，正边可能虚，负边更可信）。费两边 7%。门 0.5¢，下一分钟再看。不是动量。不成交。",
        "kpis": [
            {"label": "对齐窗", "value": str(len(rows)), "hint": f"缺 PM {skip['no_pm']}"},
            {"label": "过门", "value": str(len(sig)), "tone": "ok" if sig else "muted"},
            {"label": "同分钟", "value": cents(mean(all0)), "tone": "ok" if (mean(all0) or 0) > 0 else "danger"},
            {"label": "过门后 60s", "value": cents(mean(delay)), "tone": "ok" if delay and mean(delay) > 0 else "danger"},
        ],
        "table": {
            "title": "口径",
            "columns": [
                {"key": "项", "label": "项"},
                {"key": "值", "label": "值"},
                {"key": "结论", "label": "结论", "toneFrom": True},
            ],
            "rows": [
                {"项": "窗", "值": f"{len(rows)} / {len(events)} Kalshi", "结论": f"{DAYS} 天已结算"},
                {"项": "同分钟均值", "值": cents(mean(all0)), "结论": "宇宙，含没过门的"},
                {"项": "60s 均值", "值": cents(mean(all60)), "结论": "所有窗"},
                {"项": "过 0.5¢ 笔数", "值": str(len(sig)), "结论": "信号"},
                {"项": "信号 60s", "值": cents(mean(delay)), "结论": "过门后再等一分钟"},
            ],
        },
    }
    VIZ.parent.mkdir(parents=True, exist_ok=True)
    VIZ.write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    print(json.dumps({"n": len(rows), "sig": len(sig), "mean0": mean(all0), "mean60": mean(all60), "sig60": mean(delay), "skip": skip}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
