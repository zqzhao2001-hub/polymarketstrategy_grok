#!/usr/bin/env python3
"""Build asset_id → event/side/question map from Gamma.

Used to join PMXT L2 hours onto NegRisk sets and implication pairs.
Resumable. Writes .data/token-map.json and a small progress file.
"""
from __future__ import annotations

import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

DATA = Path("/workspace/.data")
OUT = DATA / "token-map.json"
PROG = DATA / "token-map.progress.json"
UA = {"User-Agent": "OrbitDesk/1.0"}

SEARCHES = [
    "highest temperature in New York",
    "highest temperature in Chicago",
    "highest temperature in London",
    "highest temperature in Miami",
    "highest temperature in Houston",
    "Will Bitcoin reach",
    "Will Ethereum reach",
    "Fed decision",
    "Presidential Election",
    "NBA Champion",
]

MONOTONE = re.compile(
    r"\b(?:reach|hit|at\s+least|above|over|more\s+than|at\s+or\s+above)\b",
    re.I,
)


def get(url: str):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.load(r)


def tokens_of(m: dict) -> list[str]:
    raw = m.get("clobTokenIds")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return []
    if not isinstance(raw, list):
        return []
    return [str(x) for x in raw if x]


def is_nr(ev: dict, m: dict) -> bool:
    return bool(
        ev.get("negRisk")
        or ev.get("enableNegRisk")
        or m.get("negRisk")
        or m.get("enableNegRisk")
    )


def ingest(ev: dict, tokens: dict, events: dict) -> None:
    eid = str(ev.get("id") or "")
    if not eid:
        return
    title = str(ev.get("title") or "")
    nr_event = False
    yes: list[str] = []
    nos: list[str] = []
    questions: dict[str, str] = {}
    for m in ev.get("markets") or []:
        toks = tokens_of(m)
        if len(toks) < 2:
            continue
        q = str(m.get("question") or title)
        nr = is_nr(ev, m)
        nr_event = nr_event or nr
        nrid = str(m.get("negRiskMarketID") or ev.get("negRiskMarketID") or eid)
        rec = {
            "e": eid,
            "t": title,
            "q": q,
            "nr": nr,
            "nrId": nrid,
        }
        yes_tok, no_tok = toks[0], toks[1]
        tokens[yes_tok] = {**rec, "s": "YES"}
        tokens[no_tok] = {**rec, "s": "NO"}
        yes.append(yes_tok)
        nos.append(no_tok)
        questions[yes_tok] = q
    if not yes:
        return
    events[eid] = {
        "title": title,
        "nr": nr_event,
        "yes": yes,
        "no": nos,
        "q": questions,
    }


def walk_events(tokens: dict, events: dict, closed: bool, pages: int, extra: str = "") -> int:
    n = 0
    fails = 0
    for page in range(pages):
        url = (
            "https://gamma-api.polymarket.com/events"
            f"?limit=100&offset={page * 100}&order=id&ascending=false"
            f"&closed={'true' if closed else 'false'}"
            f"{extra}"
        )
        try:
            rows = get(url)
            fails = 0
        except Exception as e:
            code = int(getattr(e, "code", 0) or 0)
            print(f"FAIL page {page} closed={closed} {e}", flush=True)
            if code == 422:
                break
            fails += 1
            if fails >= 3:
                break
            time.sleep(1)
            continue
        if not isinstance(rows, list) or not rows:
            break
        for ev in rows:
            ingest(ev, tokens, events)
        n += len(rows)
        if page % 5 == 0:
            print(f"  closed={closed} page {page} events={n} tokens={len(tokens)} extra={extra[:40]}", flush=True)
            save(tokens, events, extra={"closed": closed, "page": page, "n": n, "window": extra})
        if len(rows) < 100:
            break
        time.sleep(0.05)
    return n


def walk_search(tokens: dict, events: dict) -> None:
    for q in SEARCHES:
        url = f"https://gamma-api.polymarket.com/public-search?q={urllib.parse.quote(q)}&limit=50"
        try:
            raw = get(url)
        except Exception as e:
            print(f"search fail {q} {e}", flush=True)
            continue
        rows = raw.get("events") if isinstance(raw, dict) else raw
        if not isinstance(rows, list):
            continue
        for ev in rows:
            ingest(ev, tokens, events)
        print(f"  search {q!r} +{len(rows)} tokens={len(tokens)}", flush=True)


def save(tokens: dict, events: dict, extra: dict | None = None) -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    blob = {"tokens": tokens, "events": events}
    OUT.write_text(json.dumps(blob, separators=(",", ":")))
    nr = sum(1 for e in events.values() if e.get("nr"))
    impl = 0
    for e in events.values():
        qs = [q for q in (e.get("q") or {}).values() if MONOTONE.search(q or "")]
        if len(qs) >= 2:
            impl += 1
    PROG.write_text(
        json.dumps(
            {
                "tokens": len(tokens),
                "events": len(events),
                "negRiskEvents": nr,
                "implicationEvents": impl,
                **(extra or {}),
            },
            indent=2,
        )
    )


def main() -> int:
    tokens: dict = {}
    events: dict = {}
    if OUT.exists():
        try:
            prev = json.loads(OUT.read_text())
            tokens = prev.get("tokens") or {}
            events = prev.get("events") or {}
            print(f"resume tokens={len(tokens)} events={len(events)}", flush=True)
        except Exception:
            tokens, events = {}, {}
    print("search…", flush=True)
    walk_search(tokens, events)
    save(tokens, events, extra={"phase": "search"})
    print("open events…", flush=True)
    walk_events(tokens, events, closed=False, pages=22)
    save(tokens, events, extra={"phase": "open"})
    print("closed events…", flush=True)
    walk_events(tokens, events, closed=True, pages=22)
    save(tokens, events, extra={"phase": "closed"})
    print("date windows…", flush=True)
    for month in range(2, 10):
        start = f"2026-{month:02d}-01T00:00:00Z"
        end = f"2026-{month + 1:02d}-01T00:00:00Z" if month < 12 else "2027-01-01T00:00:00Z"
        extra = f"&end_date_min={start}&end_date_max={end}"
        print(f"  window {start[:7]}", flush=True)
        walk_events(tokens, events, closed=True, pages=22, extra=extra)
        walk_events(tokens, events, closed=False, pages=8, extra=extra)
    save(tokens, events, extra={"phase": "done"})
    print(f"done tokens={len(tokens)} events={len(events)} -> {OUT}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
