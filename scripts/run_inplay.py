#!/usr/bin/env python3
"""In-play goals: StatsBomb minute events × overlapping Polymarket match markets.

Locked:
  only matches that exist in both StatsBomb open data and Gamma
  fill = goal unix + 60s mid of the scoring team's token
  hold to Y; sports fee 0.05; skip if no mid or locked
  timezone: Women's Euro 2025 / Euro 2024 = CEST (UTC+2)
  not a full sports book; not de-vig
"""
from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = "orbit-lab-inplay"
GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"
SB = "https://raw.githubusercontent.com/statsbomb/open-data/master/data"
FEE = 0.05
DELAY = 60
MIN_MOVE = 0.005
VIZ = Path("/workspace/.data/viz/soccer-inplay.json")
OUT = Path("/workspace/.data/soccer-inplay.jsonl")

# competition_id, season_id, tz hours vs UTC (summer), search query
COMPS = [
    (53, 315, 2, "UEFA Women's Euro"),  # Women's Euro 2025
    (55, 282, 2, "Euro 2024"),
    (223, 282, -4, "Copa America 2024"),
]


def get(url: str, tries: int = 3):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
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


def team_norm(name: str) -> str:
    n = (name or "").lower()
    for s in (" women's", " womens", " women", " men's", " mens", " national team", " women's"):
        n = n.replace(s, "")
    n = n.replace("united states", "usa").replace("u.s.a.", "usa").replace("u.s.", "usa")
    return " ".join(n.split())


def tokens_of(mk: dict) -> list[str]:
    t = mk.get("clobTokenIds")
    if isinstance(t, str):
        t = json.loads(t)
    return list(t or [])


def outcomes_of(mk: dict) -> list[str]:
    o = mk.get("outcomes")
    if isinstance(o, str):
        o = json.loads(o)
    return [str(x).strip() for x in (o or [])]


def won_idx(mk: dict, idx: int) -> int | None:
    prices = mk.get("outcomePrices")
    if isinstance(prices, str):
        prices = json.loads(prices)
    if not prices or idx >= len(prices):
        return None
    try:
        px = float(prices[idx])
    except (TypeError, ValueError):
        return None
    if px >= 0.99:
        return 1
    if px <= 0.01:
        return 0
    return None


def mid_from(hist: list, ts: int, tol: int = 180) -> float | None:
    best, bd = None, tol + 1
    for p in hist:
        d = abs(int(p["t"]) - ts)
        if d < bd:
            bd, best = d, float(p["p"])
    return best


def kickoff_unix(match: dict, tz_h: int) -> int:
    d = match.get("match_date") or ""
    k = (match.get("kick_off") or "00:00:00")[:8]
    local = datetime.strptime(f"{d} {k}", "%Y-%m-%d %H:%M:%S")
    utc = local.replace(tzinfo=timezone.utc) - timedelta(hours=tz_h)
    return int(utc.timestamp())


def goals_of(match_id: int) -> list[dict]:
    ev = get(f"{SB}/events/{match_id}.json")
    out = []
    for e in ev:
        typ = (e.get("type") or {}).get("name")
        team = team_norm((e.get("team") or {}).get("name") or "")
        minute = int(e.get("minute") or 0)
        second = int(e.get("second") or 0)
        if typ == "Shot":
            if ((e.get("shot") or {}).get("outcome") or {}).get("name") == "Goal":
                out.append({"team": team, "minute": minute, "second": second, "kind": "goal"})
        elif typ == "Own Goal For":
            out.append({"team": team, "minute": minute, "second": second, "kind": "og"})
    return out


def near_date(ev: dict, match_date: str, days: int = 2) -> bool:
    if not match_date:
        return False
    try:
        md = datetime.strptime(match_date[:10], "%Y-%m-%d")
    except ValueError:
        return False
    for key in ("endDate", "startDate", "closedTime"):
        v = str(ev.get(key) or "")[:10]
        if len(v) != 10:
            continue
        try:
            d = datetime.strptime(v, "%Y-%m-%d")
        except ValueError:
            continue
        if abs((d - md).days) <= days:
            return True
    return False


def search_events(q: str, limit: int = 20) -> list[dict]:
    out = []
    page = 1
    while len(out) < 60 and page <= 12:
        d = get(f"{GAMMA}/public-search?q={urllib.parse.quote(q)}&limit=20&page={page}")
        batch = d.get("events") or []
        if not batch:
            break
        out.extend(batch)
        page += 1
        if not (d.get("pagination") or {}).get("hasMore"):
            break
        time.sleep(0.05)
    return out


def load_full(slug: str) -> dict | None:
    try:
        full = get(f"{GAMMA}/events?slug={urllib.parse.quote(slug)}")
    except Exception:
        return None
    if isinstance(full, list) and full:
        return full[0]
    return None


def match_market(ev: dict, home: str, away: str) -> dict | None:
    h, a = team_norm(home), team_norm(away)
    for mk in ev.get("markets") or []:
        outs = outcomes_of(mk)
        toks = tokens_of(mk)
        if len(outs) != 2 or len(toks) < 2:
            continue
        n0, n1 = team_norm(outs[0]), team_norm(outs[1])
        if {n0, n1} == {h, a} or (h in n0 and a in n1) or (a in n0 and h in n1):
            return {"market": mk, "outcomes": outs, "tokens": toks}
        title = (mk.get("question") or ev.get("title") or "").lower()
        if h in team_norm(title) and a in team_norm(title) and len(outs) == 2:
            # map outcomes onto teams if they are Yes/No or team names
            return {"market": mk, "outcomes": outs, "tokens": toks}
    return None


def index_for(outs: list[str], tokens: list[str], team: str) -> int | None:
    n = team_norm(team)
    for i, o in enumerate(outs):
        if n == team_norm(o) or n in team_norm(o) or team_norm(o) in n:
            return i if i < len(tokens) else None
    return None


def main() -> int:
    skip = Counter()
    trades = []
    overlap = []
    for cid, sid, tz_h, label in COMPS:
        try:
            matches = get(f"{SB}/matches/{cid}/{sid}.json")
        except Exception as e:
            print("sb", label, e)
            continue
        print(f"{label} sb {len(matches)}", flush=True)
        # candidate PM events once per competition
        try:
            pool = search_events(label, 40)
        except Exception:
            pool = []
        print(f"  pm search {len(pool)}", flush=True)
        full_by_slug = {}
        for m in matches:
            home = m["home_team"]["home_team_name"]
            away = m["away_team"]["away_team_name"]
            hn, an = team_norm(home), team_norm(away)
            hit = None
            for e in pool:
                title = team_norm(e.get("title") or "")
                slug = e.get("slug") or ""
                if hn in title and an in title and near_date(e, m.get("match_date") or ""):
                    hit = slug
                    break
            if not hit:
                # try a tighter search
                try:
                    extra = search_events(f"{hn} vs {an}", 8)
                except Exception:
                    extra = []
                for e in extra:
                    title = team_norm(e.get("title") or "")
                    if hn in title and an in title and near_date(e, m.get("match_date") or ""):
                        hit = e.get("slug")
                        break
            if not hit:
                skip["nomarket"] += 1
                continue
            if hit not in full_by_slug:
                full_by_slug[hit] = load_full(hit)
                time.sleep(0.05)
            ev = full_by_slug.get(hit)
            if not ev:
                skip["nofull"] += 1
                continue
            paired = match_market(ev, home, away)
            if not paired:
                skip["nobinary"] += 1
                continue
            ko = kickoff_unix(m, tz_h)
            try:
                goals = goals_of(m["match_id"])
            except Exception:
                skip["noevents"] += 1
                continue
            overlap.append(
                {
                    "label": label,
                    "home": home,
                    "away": away,
                    "slug": hit,
                    "goals": len(goals),
                    "date": m.get("match_date"),
                }
            )
            mk = paired["market"]
            hist = {}
            span0 = ko - 600
            span1 = ko + 130 * 60
            for tok in paired["tokens"][:2]:
                try:
                    hist[tok] = get(
                        f"{CLOB}/prices-history?market={tok}&startTs={span0}&endTs={span1}&fidelity=1"
                    ).get("history") or []
                except Exception:
                    hist[tok] = []
                time.sleep(0.05)
            for g in goals:
                idx = index_for(paired["outcomes"], paired["tokens"], g["team"])
                if idx is None:
                    skip["noteam"] += 1
                    continue
                tok = paired["tokens"][idx]
                fill_t = ko + g["minute"] * 60 + g["second"] + DELAY
                pre = mid_from(hist.get(tok) or [], fill_t - DELAY - 60)
                px = mid_from(hist.get(tok) or [], fill_t)
                if px is None:
                    skip["nomid"] += 1
                    continue
                if px <= 0.02 or px >= 0.98:
                    skip["locked"] += 1
                    continue
                if pre is not None and abs(px - pre) < MIN_MOVE:
                    skip["nomove"] += 1
                    # still a fill if the book exists; keep the gate
                    continue
                y = won_idx(mk, idx)
                if y is None:
                    skip["noy"] += 1
                    continue
                cost = px + fee_ps(px)
                trades.append(
                    {
                        "label": label,
                        "match": f"{hn} vs {an}",
                        "team": g["team"],
                        "minute": g["minute"],
                        "px": px,
                        "y": y,
                        "unit": y - cost,
                        "slug": hit,
                    }
                )
            print(
                f"  {m.get('match_date')} {hn} vs {an} goals {len(goals)} trades {len(trades)}",
                flush=True,
            )

    OUT.write_text("".join(json.dumps(r) + "\n" for r in trades))

    def mean(xs):
        return sum(xs) / len(xs) if xs else None

    def cents(x):
        return "—" if x is None else f"{x * 100:+.1f}¢"

    xs = [r["unit"] for r in trades]
    by = Counter(r["label"] for r in overlap)

    doc = {
        "id": "soccer-inplay",
        "title": "盘中进球 60 秒",
        "kicker": "StatsBomb × Polymarket",
        "family": "体育",
        "note": "只覆盖 StatsBomb 公开库和 Polymarket 都有的场。进球后 60 秒用进球方中间价买，拿到结算。不是去水，不是全量盘中秒级。不成交。",
        "kpis": [
            {"label": "重叠场", "value": str(len(overlap))},
            {"label": "进球单", "value": str(len(trades)), "hint": f"跳过 {sum(skip.values())}"},
            {
                "label": "等权",
                "value": cents(mean(xs)),
                "tone": "ok" if (mean(xs) or 0) > 0 else "danger" if xs else "muted",
            },
            {"label": "竞赛", "value": str(len(by))},
        ],
        "table": {
            "title": "口径",
            "columns": [
                {"key": "项", "label": "项"},
                {"key": "值", "label": "值"},
                {"key": "结论", "label": "结论", "toneFrom": True},
            ],
            "rows": [
                {
                    "项": "重叠",
                    "值": str(len(overlap)),
                    "结论": ", ".join(f"{k} {v}" for k, v in by.items()) or "没有重叠",
                },
                {"项": "笔", "值": str(len(trades)), "结论": cents(mean(xs))},
                {"项": "跳过", "值": str(sum(skip.values())), "结论": json.dumps(dict(skip), ensure_ascii=False)},
            ],
        },
    }
    if overlap:
        doc["table"]["rows"].extend(
            {
                "项": f"{r['date']} {team_norm(r['home'])} vs {team_norm(r['away'])}",
                "值": f"{r['goals']} 球",
                "结论": r["slug"][:40],
            }
            for r in overlap[:12]
        )
    VIZ.parent.mkdir(parents=True, exist_ok=True)
    VIZ.write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    print(json.dumps({"overlap": len(overlap), "n": len(trades), "mean": mean(xs), "skip": dict(skip)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
