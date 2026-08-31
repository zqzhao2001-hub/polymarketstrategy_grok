import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";
import {
  complementNet,
  convertNet,
  feeRateOf,
  implicationNet,
  mergeNet,
  negRiskSetNet,
} from "@/lib/quant/engine";
import { implicationKernel, mintMergeKernel, negRiskConvertKernel, yesNoArbKernel } from "@/lib/quant/kernels";
import { implicationPairs, priceDeciles, type CalibBin } from "@/lib/arb/pairs";

const UA = { "User-Agent": "OrbitDesk/1.0 (research)", Accept: "application/json" };
const STALE_MS = 3 * 60_000;

export type TapeRun = {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: string;
  events: number;
  markets: number;
  books: number;
  trades: number;
  history_points: number;
  arb_hits: number;
  notes: string;
};

export type TapeMarket = {
  condition_id: string;
  market_id: string;
  event_id: string;
  event_title: string;
  slug: string;
  question: string;
  category: string;
  neg_risk: boolean;
  end_date: string;
  volume24: number;
  liquidity: number;
  yes_token: string;
  no_token: string;
  yes_price: number | null;
  no_price: number | null;
  updated_at: string;
};

export type ArbScanRow = {
  id: number;
  run_id: number | null;
  kind: string;
  event_id: string;
  title: string;
  category: string;
  gross: number;
  net: number;
  size_hint: number;
  verdict: string;
  reason: string;
  legs_json: string;
  snapshot_at: string;
};

export type TapeTrade = {
  id: number;
  tx_hash: string;
  condition_id: string | null;
  token_id: string | null;
  title: string;
  outcome: string;
  side: string;
  price: number | null;
  size: number | null;
  ts: number | null;
};

export type PricePoint = { t: number; p: number };

export type TapeHistory = {
  token_id: string;
  question: string;
  points: PricePoint[];
};

export type ArbStrategyLink = {
  id: number;
  slug: string;
  name: string;
  status: string;
  priority: number;
  confidence: number;
  summary: string;
};

export type TapeBoard = {
  run: TapeRun | null;
  markets: TapeMarket[];
  scans: ArbScanRow[];
  trades: TapeTrade[];
  histories: TapeHistory[];
  strategies: ArbStrategyLink[];
  calibration: CalibBin[];
  coverage: Array<{ category: string; n: number }>;
  error?: string;
};

type GammaEvent = {
  id?: string;
  title?: string;
  slug?: string;
  closed?: boolean;
  active?: boolean;
  negRisk?: boolean;
  volume24hr?: number;
  endDate?: string;
  tags?: Array<{ slug?: string; label?: string }>;
  markets?: GammaMarket[];
};

type GammaMarket = {
  id?: string;
  question?: string;
  conditionId?: string;
  slug?: string;
  closed?: boolean;
  enableOrderBook?: boolean;
  outcomes?: unknown;
  outcomePrices?: unknown;
  clobTokenIds?: unknown;
  liquidity?: unknown;
  volume24hr?: unknown;
  endDate?: string;
  negRisk?: boolean;
};

type BookJson = {
  asset_id?: string;
  bids?: Array<{ price?: string; size?: string }>;
  asks?: Array<{ price?: string; size?: string }>;
};

type BookTop = { bid: number | null; ask: number | null; bidSz: number; askSz: number };

type Harvested = {
  market: TapeMarket;
  yes: BookTop;
  no: BookTop;
};

const g = globalThis as typeof globalThis & {
  __orbitTapeLock__?: Promise<TapeBoard>;
  __orbitTapeAt__?: number;
};

function jsonArr(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  if (typeof raw === "string") {
    try {
      const p = JSON.parse(raw) as unknown;
      if (Array.isArray(p)) return p.map((x) => String(x));
    } catch {
      /* ignore */
    }
  }
  return [];
}

function jsonNums(raw: unknown): number[] {
  return jsonArr(raw).map((x) => Number(x)).filter((n) => Number.isFinite(n));
}

function categoryOf(tags: Array<{ slug?: string; label?: string }> | undefined, title: string): string {
  const blob = `${tags?.map((t) => `${t.slug ?? ""} ${t.label ?? ""}`).join(" ") ?? ""} ${title}`.toLowerCase();
  if (/weather|temperature|°c|celsius/.test(blob)) return "weather";
  if (/bitcoin|ethereum|crypto|btc|eth|solana|up or down/.test(blob)) return "crypto";
  if (/\bnfl\b|\bnba\b|soccer|mlb|ufc|esports|league-of-legends|\blol\b|sports/.test(blob)) return "sports";
  if (/fed|fomc|finance|econom|recession|rate/.test(blob)) return "finance";
  if (/politic|election|president|nominate/.test(blob)) return "politics";
  if (/\bai\b|tech|openai/.test(blob)) return "tech";
  return "cross";
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, {
    ...init,
    headers: { ...UA, ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`http ${res.status} ${url}`);
  return res.json();
}

function topOf(book: BookJson | undefined): BookTop {
  const empty: BookTop = { bid: null, ask: null, bidSz: 0, askSz: 0 };
  if (!book) return empty;
  let bid: number | null = null;
  let bidSz = 0;
  for (const lvl of book.bids ?? []) {
    const px = Number(lvl.price);
    const sz = Number(lvl.size);
    if (!(px > 0) || !(sz > 0)) continue;
    if (bid == null || px > bid) {
      bid = px;
      bidSz = sz;
    }
  }
  let ask: number | null = null;
  let askSz = 0;
  for (const lvl of book.asks ?? []) {
    const px = Number(lvl.price);
    const sz = Number(lvl.size);
    if (!(px > 0) || !(sz > 0)) continue;
    if (ask == null || px < ask) {
      ask = px;
      askSz = sz;
    }
  }
  return { bid, ask, bidSz, askSz };
}

function locked(prices: number[]): boolean {
  if (prices.length < 2) return false;
  const a = prices[0];
  const b = prices[1];
  return (a <= 0.002 && b >= 0.998) || (b <= 0.002 && a >= 0.998);
}

async function loadEvents(): Promise<GammaEvent[]> {
  const byId = new Map<string, GammaEvent>();
  const add = (rows: unknown) => {
    if (!Array.isArray(rows)) return;
    for (const row of rows as GammaEvent[]) {
      const id = String(row.id ?? "");
      if (!id || row.closed === true) continue;
      if (!byId.has(id)) byId.set(id, row);
    }
  };
  const urls = [
    "https://gamma-api.polymarket.com/events?active=true&closed=false&limit=12&order=volume24hr&ascending=false",
    "https://gamma-api.polymarket.com/events?active=true&closed=false&neg_risk=true&limit=8&order=volume24hr&ascending=false",
  ];
  const searches = [
    "highest temperature in New York",
    "highest temperature in Chicago",
    "highest temperature in London",
    "highest temperature in Miami",
    "Bitcoin Up or Down 15m",
    "Will Bitcoin reach",
    "Fed decision",
  ];
  const fetched = await Promise.allSettled([
    ...urls.map((u) => fetchJson(u)),
    ...searches.map((q) =>
      fetchJson(`https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(q)}&limit=5`),
    ),
  ]);
  for (const r of fetched) {
    if (r.status !== "fulfilled") continue;
    const v = r.value;
    if (Array.isArray(v)) add(v);
    else if (v && typeof v === "object" && Array.isArray((v as { events?: unknown }).events)) {
      add((v as { events: unknown[] }).events);
    }
  }
  return [...byId.values()].slice(0, 24);
}

async function hydrateEvents(events: GammaEvent[]): Promise<GammaEvent[]> {
  const out: GammaEvent[] = [];
  for (const ev of events) {
    if ((ev.markets ?? []).length > 0) {
      out.push(ev);
      continue;
    }
    const slug = String(ev.slug ?? "");
    if (!slug) {
      out.push(ev);
      continue;
    }
    try {
      const detailed = await fetchJson(
        `https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(slug)}`,
      );
      const row = Array.isArray(detailed) ? detailed[0] : detailed;
      out.push(row && typeof row === "object" ? { ...ev, ...(row as GammaEvent) } : ev);
    } catch {
      out.push(ev);
    }
  }
  return out;
}

function pickMarkets(ev: GammaEvent, cap: number): TapeMarket[] {
  const cat = categoryOf(ev.tags, String(ev.title ?? ""));
  const out: TapeMarket[] = [];
  const limit = ev.negRisk ? Math.max(cap, 8) : cat === "weather" ? Math.max(cap, 6) : cap;
  for (const m of ev.markets ?? []) {
    if (out.length >= limit) break;
    if (m.closed === true || m.enableOrderBook === false) continue;
    const tokens = jsonArr(m.clobTokenIds);
    if (tokens.length < 2) continue;
    const prices = jsonNums(m.outcomePrices);
    if (locked(prices)) continue;
    const cid = String(m.conditionId ?? "");
    if (!cid) continue;
    out.push({
      condition_id: cid,
      market_id: String(m.id ?? ""),
      event_id: String(ev.id ?? ""),
      event_title: String(ev.title ?? ""),
      slug: String(m.slug ?? ev.slug ?? ""),
      question: String(m.question ?? ""),
      category: cat,
      neg_risk: Boolean(ev.negRisk || m.negRisk),
      end_date: String(m.endDate ?? ev.endDate ?? ""),
      volume24: Number(m.volume24hr ?? 0) || 0,
      liquidity: Number(m.liquidity ?? 0) || 0,
      yes_token: tokens[0],
      no_token: tokens[1],
      yes_price: prices[0] ?? null,
      no_price: prices[1] ?? null,
      updated_at: new Date().toISOString(),
    });
  }
  return out;
}

async function loadBooks(tokens: string[]): Promise<Map<string, BookTop>> {
  const map = new Map<string, BookTop>();
  if (!tokens.length) return map;
  const unique = [...new Set(tokens)].slice(0, 64);
  try {
    const rows = (await fetchJson("https://clob.polymarket.com/books", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(unique.map((token_id) => ({ token_id }))),
    })) as BookJson[] | { error?: string };
    if (Array.isArray(rows)) {
      for (const b of rows) {
        const id = String(b.asset_id ?? "");
        if (id) map.set(id, topOf(b));
      }
      return map;
    }
  } catch {
    /* fall through */
  }
  const chunk = 6;
  for (let i = 0; i < unique.length; i += chunk) {
    const slice = unique.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (id) => {
        const b = (await fetchJson(`https://clob.polymarket.com/book?token_id=${id}`)) as BookJson;
        return [id, topOf(b)] as const;
      }),
    );
    for (const p of parts) {
      if (p.status === "fulfilled") map.set(p.value[0], p.value[1]);
    }
  }
  return map;
}

function scanHarvest(runId: number, rows: Harvested[]): Omit<ArbScanRow, "id" | "snapshot_at">[] {
  const out: Omit<ArbScanRow, "id" | "snapshot_at">[] = [];
  const minNet = 0.005;

  for (const row of rows) {
    const { market: m, yes, no } = row;
    if (yes.ask == null || no.ask == null) continue;
    const mint = yesNoArbKernel({
      yesAsk: yes.ask,
      noAsk: no.ask,
      yesDepth: yes.askSz,
      noDepth: no.askSz,
      category: m.category,
      minNet,
    });
    const mm = mintMergeKernel({
      yesAsk: yes.ask,
      noAsk: no.ask,
      yesBid: yes.bid ?? 0,
      noBid: no.bid ?? 0,
      yesAskDepth: yes.askSz,
      noAskDepth: no.askSz,
      yesBidDepth: yes.bidSz,
      noBidDepth: no.bidSz,
      category: m.category,
      minNet,
    });
    const gross = 1 - yes.ask - no.ask;
    const net = complementNet(yes.ask, no.ask, feeRateOf(m.category));
    const merge = yes.bid != null && no.bid != null ? mergeNet(yes.bid, no.bid, feeRateOf(m.category)) : Number.NEGATIVE_INFINITY;
    const theoretical = m.category === "crypto" ? "theoretical" : mint.action === "buy_set" ? "live" : "skip";
    if (theoretical === "skip" && gross <= 0.002) continue;
    out.push({
      run_id: runId,
      kind: "complement",
      event_id: m.event_id,
      title: m.question,
      category: m.category,
      gross,
      net,
      size_hint: mint.sizeHint,
      verdict: theoretical,
      reason: mint.reason,
      legs_json: JSON.stringify([
        { side: "YES", ask: yes.ask, bid: yes.bid, depth: yes.askSz },
        { side: "NO", ask: no.ask, bid: no.bid, depth: no.askSz },
      ]),
    });
    if (mm.action === "buy_set" && /merge/.test(mm.reason)) {
      out.push({
        run_id: runId,
        kind: "merge",
        event_id: m.event_id,
        title: m.question,
        category: m.category,
        gross: (yes.bid ?? 0) + (no.bid ?? 0) - 1,
        net: merge,
        size_hint: mm.sizeHint,
        verdict: "live",
        reason: mm.reason,
        legs_json: JSON.stringify([
          { side: "YES", bid: yes.bid, depth: yes.bidSz },
          { side: "NO", bid: no.bid, depth: no.bidSz },
        ]),
      });
    }
  }

  const byEvent = new Map<string, Harvested[]>();
  for (const row of rows) {
    if (!row.market.neg_risk) continue;
    const list = byEvent.get(row.market.event_id) ?? [];
    list.push(row);
    byEvent.set(row.market.event_id, list);
  }
  for (const [eventId, list] of byEvent) {
    if (list.length < 3) continue;
    const asks: number[] = [];
    const depths: number[] = [];
    for (const row of list) {
      if (row.yes.ask == null) continue;
      asks.push(row.yes.ask);
      depths.push(row.yes.askSz);
    }
    if (asks.length < 3) continue;
    const net = negRiskSetNet(asks, feeRateOf(list[0].market.category));
    const verdict = net >= minNet ? "live" : "skip";
    out.push({
      run_id: runId,
      kind: "negrisk",
      event_id: eventId,
      title: list[0].market.event_title,
      category: list[0].market.category,
      gross: 1 - asks.reduce((a, b) => a + b, 0),
      net,
      size_hint: Math.min(...depths),
      verdict,
      reason: verdict === "live" ? "完整集合费后有边" : "完整集合费后无边",
      legs_json: JSON.stringify(
        list.map((r) => ({ q: r.market.question, ask: r.yes.ask, depth: r.yes.askSz })),
      ),
    });
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.no.ask == null) continue;
      const others = list.filter((_, j) => j !== i);
      const bids = others.map((o) => o.yes.bid).filter((x): x is number => x != null);
      const dps = others.map((o) => o.yes.bidSz);
      if (bids.length !== others.length) continue;
      const sig = negRiskConvertKernel({
        noAsk: a.no.ask,
        noDepth: a.no.askSz,
        otherYesBids: bids,
        otherYesDepths: dps,
        minNet,
        category: a.market.category,
      });
      const cnet = convertNet(a.no.ask, bids, feeRateOf(a.market.category));
      if (cnet < -0.02 && sig.action === "skip") continue;
      out.push({
        run_id: runId,
        kind: "convert",
        event_id: eventId,
        title: `NO ${a.market.question}`,
        category: a.market.category,
        gross: bids.reduce((s, x) => s + x, 0) - a.no.ask,
        net: cnet,
        size_hint: sig.sizeHint,
        verdict: sig.action === "buy_set" ? "live" : "skip",
        reason: sig.reason,
        legs_json: JSON.stringify({
          noAsk: a.no.ask,
          otherBids: bids,
        }),
      });
    }
  }

  const pairs = implicationPairs(
    rows.map((r) => ({
      event_id: r.market.event_id,
      question: r.market.question,
      neg_risk: r.market.neg_risk,
      row: r,
    })),
  );
  for (const pair of pairs) {
    const a = pair.a.row;
    const b = pair.b.row;
    if (a.no.ask == null || b.yes.ask == null) continue;
    const sig = implicationKernel({
      noAskA: a.no.ask,
      yesAskB: b.yes.ask,
      depthA: a.no.askSz,
      depthB: b.yes.askSz,
      minNet,
      category: a.market.category,
    });
    const net = implicationNet(a.no.ask, b.yes.ask, feeRateOf(a.market.category));
    out.push({
      run_id: runId,
      kind: "implication",
      event_id: a.market.event_id,
      title: `${a.market.question} ⇒ ${b.market.question}`,
      category: a.market.category,
      gross: 1 - a.no.ask - b.yes.ask,
      net,
      size_hint: sig.sizeHint,
      verdict: sig.action === "buy_set" ? "live" : "skip",
      reason: `${sig.reason}（${pair.aN} ⇒ ${pair.bN}）`,
      legs_json: JSON.stringify({
        a: a.market.question,
        b: b.market.question,
        noAskA: a.no.ask,
        yesAskB: b.yes.ask,
      }),
    });
  }
  return out;
}

async function persist(boardParts: {
  events: number;
  harvested: Harvested[];
  trades: Array<{
    tx_hash: string;
    condition_id: string | null;
    token_id: string | null;
    title: string;
    outcome: string;
    side: string;
    price: number | null;
    size: number | null;
    ts: number | null;
  }>;
  histories: Array<{ token_id: string; points: PricePoint[] }>;
  notes: string;
}): Promise<number> {
  const sql = await getSql();
  const runRows = await sql<{ id: number }>`
    insert into tape_runs (status, events, markets, notes)
    values ('running', ${boardParts.events}, ${boardParts.harvested.length}, ${boardParts.notes})
    returning id
  `;
  const runId = runRows[0].id;

  for (const row of boardParts.harvested) {
    const m = row.market;
    await sql`
      insert into tape_markets (
        condition_id, market_id, event_id, event_title, slug, question, category,
        neg_risk, end_date, volume24, liquidity, yes_token, no_token, yes_price, no_price, updated_at
      ) values (
        ${m.condition_id}, ${m.market_id}, ${m.event_id}, ${m.event_title}, ${m.slug}, ${m.question},
        ${m.category}, ${m.neg_risk}, ${m.end_date}, ${m.volume24}, ${m.liquidity},
        ${m.yes_token}, ${m.no_token}, ${m.yes_price}, ${m.no_price}, now()
      )
      on conflict (condition_id) do update set
        market_id = excluded.market_id,
        event_id = excluded.event_id,
        event_title = excluded.event_title,
        slug = excluded.slug,
        question = excluded.question,
        category = excluded.category,
        neg_risk = excluded.neg_risk,
        end_date = excluded.end_date,
        volume24 = excluded.volume24,
        liquidity = excluded.liquidity,
        yes_token = excluded.yes_token,
        no_token = excluded.no_token,
        yes_price = excluded.yes_price,
        no_price = excluded.no_price,
        updated_at = now()
    `;
    const sides: Array<["yes" | "no", BookTop, string]> = [
      ["yes", row.yes, m.yes_token],
      ["no", row.no, m.no_token],
    ];
    for (const [side, top, token] of sides) {
      await sql`
        insert into tape_books (condition_id, token_id, side, best_bid, best_ask, bid_depth, ask_depth)
        values (${m.condition_id}, ${token}, ${side}, ${top.bid}, ${top.ask}, ${top.bidSz}, ${top.askSz})
      `;
    }
  }

  for (const t of boardParts.trades) {
    await sql`
      insert into tape_trades (tx_hash, condition_id, token_id, title, outcome, side, price, size, ts)
      values (${t.tx_hash}, ${t.condition_id}, ${t.token_id}, ${t.title}, ${t.outcome}, ${t.side}, ${t.price}, ${t.size}, ${t.ts})
      on conflict (tx_hash) do nothing
    `;
  }

  let histPoints = 0;
  for (const h of boardParts.histories) {
    for (const pt of h.points) {
      await sql`
        insert into tape_prices (token_id, t, p) values (${h.token_id}, ${pt.t}, ${pt.p})
        on conflict (token_id, t) do nothing
      `;
      histPoints += 1;
    }
  }

  const scans = scanHarvest(runId, boardParts.harvested);
  for (const s of scans) {
    await sql`
      insert into arb_scans (run_id, kind, event_id, title, category, gross, net, size_hint, verdict, reason, legs_json)
      values (
        ${s.run_id}, ${s.kind}, ${s.event_id}, ${s.title}, ${s.category},
        ${s.gross}, ${s.net}, ${s.size_hint}, ${s.verdict}, ${s.reason}, ${s.legs_json}
      )
    `;
  }

  const books = boardParts.harvested.length * 2;
  const liveHits = scans.filter((s) => s.verdict === "live").length;
  await sql`
    update tape_runs set
      finished_at = now(),
      status = 'ok',
      books = ${books},
      trades = ${boardParts.trades.length},
      history_points = ${histPoints},
      arb_hits = ${liveHits}
    where id = ${runId}
  `;
  return runId;
}

async function harvestNow(): Promise<void> {
  const events = await hydrateEvents(await loadEvents());
  const pool: TapeMarket[] = [];
  for (const ev of events) {
    const cap = ev.negRisk ? 8 : 3;
    for (const m of pickMarkets(ev, cap)) {
      if (!pool.some((x) => x.condition_id === m.condition_id)) pool.push(m);
    }
  }
  const markets: TapeMarket[] = [];
  const addAll = (rows: TapeMarket[]) => {
    for (const m of rows) {
      if (markets.length >= 40) return;
      if (!markets.some((x) => x.condition_id === m.condition_id)) markets.push(m);
    }
  };
  addAll(pool.filter((m) => m.category === "weather").slice(0, 8));
  addAll(pool.filter((m) => m.category === "politics" || m.neg_risk).slice(0, 10));
  addAll(pool.filter((m) => m.category === "crypto").slice(0, 8));
  addAll(pool.filter((m) => m.category === "finance").slice(0, 6));
  addAll(pool);

  const tokens = markets.flatMap((m) => [m.yes_token, m.no_token]);
  const books = await loadBooks(tokens);
  const harvested: Harvested[] = markets.map((market) => ({
    market,
    yes: books.get(market.yes_token) ?? { bid: null, ask: null, bidSz: 0, askSz: 0 },
    no: books.get(market.no_token) ?? { bid: null, ask: null, bidSz: 0, askSz: 0 },
  }));

  let trades: Array<{
    tx_hash: string;
    condition_id: string | null;
    token_id: string | null;
    title: string;
    outcome: string;
    side: string;
    price: number | null;
    size: number | null;
    ts: number | null;
  }> = [];
  try {
    const raw = (await fetchJson("https://data-api.polymarket.com/trades?limit=50")) as Array<Record<string, unknown>>;
    trades = raw.map((t) => ({
      tx_hash: String(t.transactionHash ?? t.id ?? `${t.timestamp}-${t.asset}`),
      condition_id: t.conditionId ? String(t.conditionId) : null,
      token_id: t.asset ? String(t.asset) : null,
      title: String(t.title ?? ""),
      outcome: String(t.outcome ?? ""),
      side: String(t.side ?? ""),
      price: Number(t.price) || null,
      size: Number(t.size) || null,
      ts: Number(t.timestamp) || null,
    }));
  } catch {
    trades = [];
  }
  const extraIds = harvested
    .slice()
    .sort((a, b) => b.market.volume24 - a.market.volume24)
    .slice(0, 3)
    .map((h) => h.market.condition_id);
  const extraTrades = await Promise.allSettled(
    extraIds.map((id) =>
      fetchJson(`https://data-api.polymarket.com/trades?market=${encodeURIComponent(id)}&limit=12`),
    ),
  );
  for (const p of extraTrades) {
    if (p.status !== "fulfilled" || !Array.isArray(p.value)) continue;
    for (const t of p.value as Array<Record<string, unknown>>) {
      trades.push({
        tx_hash: String(t.transactionHash ?? t.id ?? `${t.timestamp}-${t.asset}`),
        condition_id: t.conditionId ? String(t.conditionId) : null,
        token_id: t.asset ? String(t.asset) : null,
        title: String(t.title ?? ""),
        outcome: String(t.outcome ?? ""),
        side: String(t.side ?? ""),
        price: Number(t.price) || null,
        size: Number(t.size) || null,
        ts: Number(t.timestamp) || null,
      });
    }
  }
  const seenTx = new Set<string>();
  trades = trades.filter((t) => {
    if (!t.tx_hash || seenTx.has(t.tx_hash)) return false;
    seenTx.add(t.tx_hash);
    return true;
  });

  const histTargets = harvested
    .filter((h) => (h.market.volume24 || 0) > 0 && h.market.yes_token)
    .sort((a, b) => b.market.volume24 - a.market.volume24)
    .slice(0, 14);
  const histories: Array<{ token_id: string; points: PricePoint[] }> = [];
  const histParts = await Promise.allSettled(
    histTargets.map(async (h) => {
      const j = (await fetchJson(
        `https://clob.polymarket.com/prices-history?market=${h.market.yes_token}&interval=1w&fidelity=60`,
      )) as { history?: PricePoint[] };
      return { token_id: h.market.yes_token, points: (j.history ?? []).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.p)) };
    }),
  );
  for (const p of histParts) {
    if (p.status === "fulfilled" && p.value.points.length) histories.push(p.value);
  }

  await persist({
    events: events.length,
    harvested,
    trades,
    histories,
    notes: `Gamma ${events.length} 事件 / ${markets.length} 市场 / 盘口 ${harvested.length * 2}`,
  });
}

async function readBoard(): Promise<TapeBoard> {
  const sql = await getSql();
  const runs = await sql<TapeRun>`
    select id, started_at::text as started_at, finished_at::text as finished_at, status,
           events, markets, books, trades, history_points, arb_hits, notes
    from tape_runs order by id desc limit 1
  `;
  const run = runs[0] ?? null;
  const markets = await sql<TapeMarket>`
    select condition_id, market_id, event_id, event_title, slug, question, category,
           neg_risk, end_date, volume24, liquidity, yes_token, no_token, yes_price, no_price,
           updated_at::text as updated_at
    from tape_markets
    order by volume24 desc
    limit 40
  `;
  const scansRaw = run
    ? await sql<ArbScanRow>`
        select id, run_id, kind, event_id, title, category, gross, net, size_hint, verdict, reason,
               legs_json, snapshot_at::text as snapshot_at
        from arb_scans where run_id = ${run.id}
        order by (verdict = 'live') desc, net desc
        limit 80
      `
    : [];
  const scans = scansRaw.filter(
    (s) => !(s.kind === "complement" && s.verdict === "skip" && s.gross <= 0.002),
  );
  const trades = await sql<TapeTrade>`
    select id, tx_hash, condition_id, token_id, title, outcome, side, price, size, ts
    from tape_trades order by ts desc nulls last, id desc limit 40
  `;
  const stratRows = await sql<ArbStrategyLink>`
    select id, slug, name, status, priority, confidence, summary
    from strategies
    where family = 'structure_arb'
       or edge_type in (
         'complements','convert','implication','mint_merge','cross_venue',
         'combinatorial','categorical','logical_hedge','calibration','wang_transform'
       )
    order by priority asc, confidence desc
  `;

  const histTokens: string[] = [];
  for (const cat of ["weather", "politics", "finance", "crypto", "sports"]) {
    const m = markets.find((x) => x.category === cat && x.yes_token);
    if (m && !histTokens.includes(m.yes_token)) histTokens.push(m.yes_token);
  }
  for (const m of markets) {
    if (histTokens.length >= 6) break;
    if (m.yes_token && !histTokens.includes(m.yes_token)) histTokens.push(m.yes_token);
  }
  const histories: TapeHistory[] = [];
  for (const token of histTokens) {
    const points = await sql<PricePoint>`
      select t, p from tape_prices where token_id = ${token} order by t asc
    `;
    if (!points.length) continue;
    const q = markets.find((m) => m.yes_token === token)?.question ?? token.slice(0, 10);
    histories.push({ token_id: token, question: q, points });
  }

  const prices = markets.map((m) => m.yes_price).filter((x): x is number => x != null && x > 0 && x < 1);
  const calibration = priceDeciles(prices);
  const covMap = new Map<string, number>();
  for (const m of markets) covMap.set(m.category, (covMap.get(m.category) ?? 0) + 1);
  const coverage = [...covMap.entries()]
    .map(([category, n]) => ({ category, n }))
    .sort((a, b) => b.n - a.n);

  return { run, markets, scans, trades, histories, strategies: stratRows, calibration, coverage };
}

async function ensureHarvest(force: boolean): Promise<TapeBoard> {
  if (g.__orbitTapeLock__) return g.__orbitTapeLock__;
  const work = (async () => {
    try {
      const existing = await readBoard().catch(() => null);
      const age = existing?.run?.started_at ? Date.now() - Date.parse(existing.run.started_at) : Infinity;
      if (!force && existing?.run && age < STALE_MS && existing.run.status === "ok") {
        return existing;
      }
      await harvestNow();
      return await readBoard();
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        markets: [],
        scans: [],
        trades: [],
        histories: [],
        strategies: [],
        calibration: [],
        coverage: [],
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "采集失败",
      };
    } finally {
      g.__orbitTapeAt__ = Date.now();
      g.__orbitTapeLock__ = undefined;
    }
  })();
  g.__orbitTapeLock__ = work;
  return work;
}

export const getTapeBoard = createServerFn({ method: "GET" }).handler(async () => {
  return ensureHarvest(false);
});

export const runTapeHarvest = createServerFn({ method: "POST" }).handler(async () => {
  return ensureHarvest(true);
});
