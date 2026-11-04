import { createServerFn } from "@tanstack/react-start";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { getSql } from "@/lib/db";
import {
  FIDELITY_MIN,
  HISTORY_WINDOW_SEC,
  compactBars,
  emptyMonths,
  extractTrades,
  focusHarvestMonths,
  kLabel,
  monthKey,
  monthSpan,
  runFavoriteLongshot,
  utcMonthEndIso,
  type BacktestReport,
  type BtSeries,
  type PricePoint,
} from "@/lib/quant/backtest";
import { runComplement, type ComplementReport } from "@/lib/quant/complement";
import { runNegRisk, type NegRiskReport } from "@/lib/quant/negrisk";
import { runLadder, type LadderReport } from "@/lib/quant/ladder-bt";
import { runOracle, type OracleReport } from "@/lib/quant/weather-oracle-bt";
import { familiesFromBoard, type FamilyViz } from "@/lib/quant/bt-viz";
import { vizWeatherReport, vizWxDesk } from "@/lib/quant/weather-viz";
import { runPmxtIngest } from "@/lib/server/pmxt";
import type { PmxtReport } from "@/lib/quant/pmxt";
import {
  cToWholeF,
  parseWxBucket,
  runNowcast,
  ymdInZone,
  zoneMidnightUnix,
  type NowcastReport,
} from "@/lib/quant/weather-bt";
import { parseRainCity } from "@/lib/quant/weather-climate";

const UA = { "User-Agent": "OrbitDesk/1.0 (research)", Accept: "application/json" };

export type BacktestRun = {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: string;
  series_n: number;
  trade_n: number;
  robust_k: number | null;
  notes: string;
};

export type BacktestBoard = {
  run: BacktestRun | null;
  report: BacktestReport | null;
  complement: ComplementReport | null;
  nowcast: NowcastReport | null;
  negrisk: NegRiskReport | null;
  ladder: LadderReport | null;
  pmxt: PmxtReport | null;
  oracle?: OracleReport | null;
  error?: string;
};

const g = globalThis as typeof globalThis & {
  __orbitBtLock__?: Promise<BacktestBoard>;
  __orbitCompLock__?: Promise<BacktestBoard>;
  __orbitFocusLock__?: Promise<BacktestBoard>;
  __orbitWxLock__?: Promise<BacktestBoard>;
  __orbitNrLock__?: Promise<BacktestBoard>;
  __orbitFillLock__?: Promise<BacktestBoard>;
  __orbitPmxtLock__?: Promise<BacktestBoard>;
  __orbitPmxtReport__?: PmxtReport;
  __orbitLdLock__?: Promise<BacktestBoard>;
  __orbitLdReport__?: LadderReport;
  __orbitBoardCache__?: { at: number; board: BacktestBoard };
};

const OVERVIEW_SNAP = "/workspace/.data/bt-overview.json";
const VIZ_DIR = "/workspace/.data/viz";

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

function parseTs(s: unknown): number | null {
  if (s == null) return null;
  const raw = String(s).trim();
  if (!raw) return null;
  let t = raw.replace("Z", "+00:00").replace(" ", "T");
  if (/[+-]\d{2}$/.test(t)) t += ":00";
  const ms = Date.parse(t);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}

function categoryOf(title: string): string {
  const blob = title.toLowerCase();
  if (/weather|temperature|°c|celsius|\brain\b|precip/.test(blob)) return "weather";
  if (/bitcoin|ethereum|crypto|btc|eth|solana|up or down|microstrategy/.test(blob)) return "crypto";
  if (/\bnfl\b|\bnba\b|soccer|mlb|ufc|esports|finals|premier|world cup|nhl|ncaa|fifa/.test(blob)) {
    return "sports";
  }
  if (/fed|fomc|finance|econom|recession|rate|gdp|inflation|cpi|pce|payroll|unemployment|powell|treasury|nasdaq|s&p|yield|jobs report/.test(blob)) {
    return "finance";
  }
  if (/politic|election|president|nominate|trump|harris|inaugurat|senate|governor/.test(blob)) {
    return "politics";
  }
  if (/iran|zelensky|war|gaza|ukraine|israel|ceasefire/.test(blob)) return "world";
  return "cross";
}

async function fetchJson(url: string, timeoutMs = 12_000): Promise<unknown> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return res.json();
}

type GammaMarket = {
  question?: string;
  closed?: boolean;
  volumeNum?: number;
  volume?: unknown;
  outcomePrices?: unknown;
  clobTokenIds?: unknown;
  conditionId?: string;
  createdAt?: string;
  closedTime?: string;
  endDate?: string;
};

async function fetchMarketPages(urls: string[]): Promise<GammaMarket[]> {
  const byId = new Map<string, GammaMarket>();
  const chunk = 6;
  for (let i = 0; i < urls.length; i += chunk) {
    const pages = await Promise.allSettled(urls.slice(i, i + chunk).map((u) => fetchJson(u)));
    for (const p of pages) {
      if (p.status !== "fulfilled" || !Array.isArray(p.value)) continue;
      for (const row of p.value as GammaMarket[]) {
        const cid = String(row.conditionId ?? "");
        if (cid && !byId.has(cid)) byId.set(cid, row);
      }
    }
  }
  return [...byId.values()];
}

/** Closed markets paged by listing month. Extra offsets on hole months. */
export function gammaClosedMonthUrls(months: string[], extra: boolean): string[] {
  const urls: string[] = [];
  const offsets = extra ? [0, 50, 100, 150] : [0, 50];
  for (const ym of months) {
    const min = `${ym}-01T00:00:00Z`;
    const max = utcMonthEndIso(ym);
    for (const offset of offsets) {
      urls.push(
        `https://gamma-api.polymarket.com/markets?closed=true&limit=50&offset=${offset}&order=volumeNum&ascending=false&start_date_min=${min}&start_date_max=${max}`,
      );
    }
  }
  return urls;
}

async function loadClosedMarkets(focus: string[]): Promise<GammaMarket[]> {
  const now = monthKey(Math.floor(Date.now() / 1000));
  const all = monthSpan("2023-09", now);
  const months = focus.length ? focus : all;
  return fetchMarketPages(gammaClosedMonthUrls(months, focus.length > 0));
}

async function loadHistory(
  token: string,
  startTs: number,
  endTs: number,
  minSpanSec = 2 * 86400,
): Promise<{ points: PricePoint[]; minute: boolean }> {
  const span = Math.min(endTs, startTs + HISTORY_WINDOW_SEC - 120);
  if (span - startTs < minSpanSec) return { points: [], minute: false };
  try {
    const j = (await fetchJson(
      `https://clob.polymarket.com/prices-history?market=${token}&startTs=${startTs}&endTs=${span}&fidelity=${FIDELITY_MIN}`,
      25_000,
    )) as { history?: PricePoint[] };
    const raw = (j.history ?? []).filter((pt) => Number.isFinite(pt.t) && Number.isFinite(pt.p));
    raw.sort((a, b) => a.t - b.t);
    const dt = raw.length >= 2 ? raw[1].t - raw[0].t : 0;
    const minute = dt > 0 && dt <= 90;
    let points = compactBars(raw);
    if (points.length > 12_000) points = points.slice(0, 12_000);
    return { points, minute };
  } catch {
    return { points: [], minute: false };
  }
}

async function harvestResolved(): Promise<{ added: number; focus: string[] }> {
  const sql = await getSql();
  const existing = await loadSeries();
  const have = new Set(existing.map((r) => r.tokenId));
  const holes = emptyMonths(extractTrades(existing));
  const focus = holes.length ? focusHarvestMonths(holes) : [];
  if (!holes.length && existing.length >= 80) {
    return { added: 0, focus: [] };
  }
  const focusSet = new Set(focus);
  const markets = await loadClosedMarkets(focus);
  const jobs: Array<{
    token: string;
    conditionId: string;
    question: string;
    category: string;
    resolved: 0 | 1;
    volume: number;
    created: number;
    closed: number;
  }> = [];

  for (const m of markets) {
    const q = String(m.question ?? "");
    if (/up or down.*(5|15)\s*m|\b5m\b|\b15m\b|5[- ]?min|15[- ]?min/i.test(q)) continue;
    const prices = jsonArr(m.outcomePrices).map(Number).filter((n) => Number.isFinite(n));
    if (prices.length < 2) continue;
    const y: 0 | 1 | null = prices[0] >= 0.98 ? 1 : prices[0] <= 0.02 ? 0 : null;
    if (y == null) continue;
    const tokens = jsonArr(m.clobTokenIds);
    if (!tokens[0] || have.has(tokens[0])) continue;
    const created = parseTs(m.createdAt);
    const closed = parseTs(m.closedTime) ?? parseTs(m.endDate);
    if (!created || !closed || closed - created < 3 * 86400) continue;
    const volume = Number(m.volumeNum ?? m.volume ?? 0) || 0;
    const floor = focusSet.has(monthKey(created)) ? 800 : 3_000;
    if (volume < floor) continue;
    jobs.push({
      token: tokens[0],
      conditionId: String(m.conditionId ?? ""),
      question: q,
      category: categoryOf(q),
      resolved: y,
      volume,
      created,
      closed,
    });
  }

  jobs.sort((a, b) => {
    const fa = focusSet.has(monthKey(a.created)) ? 0 : 1;
    const fb = focusSet.has(monthKey(b.created)) ? 0 : 1;
    if (fa !== fb) return fa - fb;
    return b.volume - a.volume;
  });

  const quota = (mk: string) => (focusSet.size && focusSet.has(mk) ? 50 : 10);
  const taken = new Map<string, number>();
  const cap: typeof jobs = [];
  for (const job of jobs) {
    const mk = monthKey(job.created);
    const n = taken.get(mk) ?? 0;
    if (n >= quota(mk)) continue;
    taken.set(mk, n + 1);
    cap.push(job);
    if (cap.length >= 240) break;
  }

  let inserted = 0;
  const chunk = 12;
  for (let i = 0; i < cap.length; i += chunk) {
    const slice = cap.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (job) => {
        const hist = await loadHistory(job.token, job.created, job.closed);
        return { job, hist };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled" || p.value.hist.points.length < 2) continue;
      const { job, hist } = p.value;
      const payload = JSON.stringify(hist.points);
      await sql`
        insert into bt_series (
          token_id, condition_id, question, category, resolved, volume,
          created_ts, closed_ts, n_points, points_json
        ) values (
          ${job.token}, ${job.conditionId}, ${job.question}, ${job.category}, ${job.resolved},
          ${job.volume}, ${job.created}, ${job.closed}, ${hist.points.length}, ${payload}
        )
        on conflict (token_id) do nothing
      `;
      if (hist.minute) {
        await sql`update bt_series set bar_sec = 60 where token_id = ${job.token}`;
      }
      inserted += 1;
    }
  }
  return { added: inserted, focus };
}

const FOCUS_CATS = new Set(["finance"]);
const FINANCE_TAG_IDS = ["101800", "100201", "102000"];

function gammaFinanceTagUrls(): string[] {
  const urls: string[] = [];
  for (const id of FINANCE_TAG_IDS) {
    for (const offset of [0, 50, 100, 150, 200, 250, 300, 350]) {
      urls.push(
        `https://gamma-api.polymarket.com/markets?closed=true&limit=50&offset=${offset}&order=volumeNum&ascending=false&tag_id=${id}`,
      );
    }
  }
  return urls;
}

async function harvestFocusCategories(): Promise<{ added: number; finance: number; sports: number }> {
  await ensureTapeColumns();
  const sql = await getSql();
  const existing = await loadSeries();
  const have = new Set(existing.map((r) => r.tokenId));
  const now = monthKey(Math.floor(Date.now() / 1000));
  const months = monthSpan("2023-09", now);
  const markets = await fetchMarketPages([
    ...gammaFinanceTagUrls(),
    ...gammaClosedMonthUrls(months, true),
  ]);
  const jobs: Array<{
    token: string;
    noToken?: string;
    conditionId: string;
    question: string;
    category: string;
    resolved: 0 | 1;
    volume: number;
    created: number;
    closed: number;
  }> = [];

  for (const m of markets) {
    const q = String(m.question ?? "");
    if (/up or down.*(5|15)\s*m|\b5m\b|\b15m\b|5[- ]?min|15[- ]?min/i.test(q)) continue;
    const category = categoryOf(q);
    if (!FOCUS_CATS.has(category)) continue;
    const prices = jsonArr(m.outcomePrices).map(Number).filter((n) => Number.isFinite(n));
    if (prices.length < 2) continue;
    const y: 0 | 1 | null = prices[0] >= 0.98 ? 1 : prices[0] <= 0.02 ? 0 : null;
    if (y == null) continue;
    const tokens = jsonArr(m.clobTokenIds);
    if (!tokens[0] || have.has(tokens[0])) continue;
    const created = parseTs(m.createdAt);
    const closed = parseTs(m.closedTime) ?? parseTs(m.endDate);
    if (!created || !closed || closed - created < 3 * 86400) continue;
    const volume = Number(m.volumeNum ?? m.volume ?? 0) || 0;
    if (volume < 150) continue;
    jobs.push({
      token: tokens[0],
      noToken: tokens[1],
      conditionId: String(m.conditionId ?? ""),
      question: q,
      category,
      resolved: y,
      volume,
      created,
      closed,
    });
  }

  jobs.sort((a, b) => b.volume - a.volume);
  const cap = jobs.slice(0, 100);
  let inserted = 0;
  let finance = 0;
  let sports = 0;
  const chunk = 8;
  for (let i = 0; i < cap.length; i += chunk) {
    const slice = cap.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (job) => {
        const yes = await loadHistory(job.token, job.created, job.closed);
        return { job, yes };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled") continue;
      const { job, yes } = p.value;
      if (!yes.minute || yes.points.length < 2) continue;
      const yesJson = JSON.stringify(yes.points);
      await sql`
        insert into bt_series (
          token_id, condition_id, question, category, resolved, volume,
          created_ts, closed_ts, n_points, points_json, bar_sec
        ) values (
          ${job.token}, ${job.conditionId}, ${job.question}, ${job.category}, ${job.resolved},
          ${job.volume}, ${job.created}, ${job.closed}, ${yes.points.length}, ${yesJson}, 60
        )
        on conflict (token_id) do nothing
      `;
      inserted += 1;
      if (job.category === "finance") finance += 1;
      if (job.category === "sports") sports += 1;
    }
  }
  return { added: inserted, finance, sports };
}

type DataTrade = {
  timestamp?: number;
  price?: number;
  size?: number;
  outcome?: string;
  outcomeIndex?: number;
  asset?: string;
};

function toUnix(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
}

function yesPriceFromPrint(row: DataTrade, yesToken: string): number | null {
  const price = Number(row.price);
  if (!Number.isFinite(price) || price <= 0 || price >= 1) return null;
  const asset = String(row.asset ?? "");
  const outcome = String(row.outcome ?? "").toLowerCase();
  const idx = Number(row.outcomeIndex);
  if (asset === yesToken || outcome === "yes" || idx === 0) return price;
  if (outcome === "no" || idx === 1) return 1 - price;
  return null;
}

async function loadPrints(
  conditionId: string,
  yesToken: string,
  startTs: number,
  endTs: number,
): Promise<PricePoint[]> {
  if (!conditionId.startsWith("0x")) return [];
  const span = Math.min(endTs, startTs + HISTORY_WINDOW_SEC - 120);
  if (span - startTs < 2 * 86400) return [];
  try {
    const j = await fetchJson(
      `https://data-api.polymarket.com/trades?market=${encodeURIComponent(conditionId)}&limit=500&takerOnly=true&start=${startTs}&end=${span}`,
    );
    if (!Array.isArray(j)) return [];
    const pts: PricePoint[] = [];
    for (const raw of j as DataTrade[]) {
      const t = toUnix(Number(raw.timestamp));
      if (t < startTs || t > span) continue;
      const size = Number(raw.size);
      if (Number.isFinite(size) && size < 1) continue;
      const p = yesPriceFromPrint(raw, yesToken);
      if (p == null) continue;
      pts.push({ t, p });
    }
    pts.sort((a, b) => a.t - b.t);
    return pts;
  } catch {
    return [];
  }
}

async function harvestPrints(): Promise<number> {
  await ensureTapeColumns();
  const sql = await getSql();
  const rows = await sql<{
    token_id: string;
    condition_id: string;
    created_ts: number;
    closed_ts: number;
  }>`
    select token_id, condition_id, created_ts, closed_ts
    from bt_series
    where n_prints is null
    order by volume desc
    limit 160
  `;
  let filled = 0;
  const chunk = 8;
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (row) => {
        const points = await loadPrints(
          row.condition_id,
          row.token_id,
          Number(row.created_ts),
          Number(row.closed_ts),
        );
        return { row, points };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled") continue;
      const { row, points } = p.value;
      const payload = JSON.stringify(points);
      await sql`
        update bt_series
        set prints_json = ${payload}, n_prints = ${points.length}
        where token_id = ${row.token_id}
      `;
      if (points.length >= 2) filled += 1;
    }
  }
  return filled;
}

async function ensureTapeColumns(): Promise<void> {
  const sql = await getSql();
  await sql.query(
    "alter table bt_series add column if not exists prints_json text not null default '[]'",
  );
  await sql.query("alter table bt_series add column if not exists n_prints integer");
  await sql.query("alter table bt_series add column if not exists bar_sec integer");
  await sql.query("alter table bt_series add column if not exists no_token_id text");
  await sql.query(
    "alter table bt_series add column if not exists no_points_json text not null default '[]'",
  );
  await sql.query("alter table bt_series add column if not exists n_no_points integer");
  await sql.query("alter table bt_series add column if not exists wx_city text");
  await sql.query("alter table bt_series add column if not exists wx_event_date text");
  await sql.query("alter table bt_series add column if not exists wx_tz text");
  await sql.query("alter table bt_series add column if not exists wx_obs_json text");
  await sql.query("alter table bt_series add column if not exists wx_persist_f real");
  await sql.query("alter table bt_series add column if not exists wx_fcst_f real");
  await sql.query("alter table bt_series add column if not exists wx_pop real");
  await sql.query("alter table bt_series add column if not exists wx_precip_in real");
}

async function lookupNoToken(conditionId: string, yesToken: string): Promise<string | null> {
  if (!conditionId.startsWith("0x") || !yesToken) return null;
  try {
    const j = (await fetchJson(
      `https://clob.polymarket.com/markets/${conditionId}`,
      12_000,
    )) as { tokens?: Array<{ token_id?: string; outcome?: string }> };
    const tokens = j.tokens ?? [];
    const named = tokens.find((t) => String(t.outcome ?? "").toLowerCase() === "no");
    if (named?.token_id && String(named.token_id) !== yesToken) return String(named.token_id);
    const other = tokens.find((t) => t.token_id && String(t.token_id) !== yesToken);
    return other?.token_id ? String(other.token_id) : null;
  } catch {
    return null;
  }
}

async function harvestNoLegs(): Promise<number> {
  await ensureTapeColumns();
  const sql = await getSql();
  const rows = await sql<{
    token_id: string;
    condition_id: string;
    created_ts: number;
    closed_ts: number;
  }>`
    select token_id, condition_id, created_ts, closed_ts
    from bt_series
    where n_no_points is null
    order by volume desc
    limit 90
  `;
  let filled = 0;
  const chunk = 8;
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (row) => {
        const noToken = await lookupNoToken(row.condition_id, row.token_id);
        if (!noToken) return { row, noToken: null as string | null, hist: { points: [] as PricePoint[], minute: false } };
        const hist = await loadHistory(noToken, Number(row.created_ts), Number(row.closed_ts));
        return { row, noToken, hist };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled") continue;
      const { row, noToken, hist } = p.value;
      const keep = Boolean(noToken) && hist.minute && hist.points.length >= 2;
      const payload = JSON.stringify(keep ? hist.points : []);
      const n = keep ? hist.points.length : 0;
      await sql`
        update bt_series
        set no_token_id = ${noToken},
            no_points_json = ${payload},
            n_no_points = ${n}
        where token_id = ${row.token_id}
      `;
      if (keep) filled += 1;
    }
  }
  return filled;
}

async function upgradeToMinute(): Promise<number> {
  await ensureTapeColumns();
  const sql = await getSql();
  const rows = await sql<{
    token_id: string;
    created_ts: number;
    closed_ts: number;
  }>`
    select token_id, created_ts, closed_ts
    from bt_series
    where coalesce(bar_sec, 720) > 60
    order by volume desc
    limit 220
  `;
  let upgraded = 0;
  const chunk = 6;
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (row) => {
        const hist = await loadHistory(row.token_id, Number(row.created_ts), Number(row.closed_ts));
        return { row, hist };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled") continue;
      const { row, hist } = p.value;
      if (!hist.minute || hist.points.length < 2) continue;
      const payload = JSON.stringify(hist.points);
      await sql`
        update bt_series
        set points_json = ${payload},
            n_points = ${hist.points.length},
            bar_sec = 60
        where token_id = ${row.token_id}
      `;
      upgraded += 1;
    }
  }
  return upgraded;
}

async function loadSeries(): Promise<BtSeries[]> {
  await ensureTapeColumns();
  const sql = await getSql();
  const rows = await sql<{
    token_id: string;
    condition_id: string;
    question: string;
    category: string;
    resolved: number;
    volume: number;
    created_ts: number;
    closed_ts: number;
    points_json: string;
  }>`
    select token_id, condition_id, question, category, resolved, volume,
           created_ts, closed_ts, points_json
    from bt_series
  `;
  const printsMap = new Map<string, PricePoint[]>();
  const barMap = new Map<string, number>();
  const noMap = new Map<string, PricePoint[]>();
  const noTokenMap = new Map<string, string>();
  const wxCity = new Map<string, string>();
  const wxDate = new Map<string, string>();
  const wxTz = new Map<string, string>();
  const wxObs = new Map<string, PricePoint[]>();
  const wxPersist = new Map<string, number>();
  const wxFcst = new Map<string, number>();
  const wxPop = new Map<string, number>();
  const wxPrecip = new Map<string, number>();
  try {
    const extra = await sql<{
      token_id: string;
      prints_json: string | null;
      bar_sec: number | null;
      no_token_id: string | null;
      no_points_json: string | null;
      wx_city: string | null;
      wx_event_date: string | null;
      wx_tz: string | null;
      wx_obs_json: string | null;
      wx_persist_f: number | null;
    }>`
      select token_id, prints_json, bar_sec, no_token_id, no_points_json,
             wx_city, wx_event_date, wx_tz, wx_obs_json, wx_persist_f
      from bt_series
    `;
    for (const r of extra) {
      if (r.bar_sec != null) barMap.set(r.token_id, Number(r.bar_sec));
      if (r.no_token_id) noTokenMap.set(r.token_id, r.no_token_id);
      if (r.wx_city) wxCity.set(r.token_id, r.wx_city);
      if (r.wx_event_date) wxDate.set(r.token_id, r.wx_event_date);
      if (r.wx_tz) wxTz.set(r.token_id, r.wx_tz);
      if (r.wx_persist_f != null && Number.isFinite(Number(r.wx_persist_f))) {
        wxPersist.set(r.token_id, Number(r.wx_persist_f));
      }
      try {
        const parsed = JSON.parse(r.prints_json ?? "[]") as PricePoint[];
        if (Array.isArray(parsed)) printsMap.set(r.token_id, parsed);
      } catch {
        /* ignore */
      }
      try {
        const parsed = JSON.parse(r.no_points_json ?? "[]") as PricePoint[];
        if (Array.isArray(parsed)) noMap.set(r.token_id, parsed);
      } catch {
        /* ignore */
      }
      try {
        const parsed = JSON.parse(r.wx_obs_json ?? "[]") as PricePoint[];
        if (Array.isArray(parsed)) wxObs.set(r.token_id, parsed);
      } catch {
        /* ignore */
      }
    }
    try {
      const fcst = await sql<{
        token_id: string;
        wx_fcst_f: number | null;
        wx_pop: number | null;
        wx_precip_in: number | null;
      }>`
        select token_id, wx_fcst_f, wx_pop, wx_precip_in from bt_series
      `;
      for (const r of fcst) {
        if (r.wx_fcst_f != null && Number.isFinite(Number(r.wx_fcst_f))) {
          wxFcst.set(r.token_id, Number(r.wx_fcst_f));
        }
        if (r.wx_pop != null && Number.isFinite(Number(r.wx_pop))) {
          wxPop.set(r.token_id, Number(r.wx_pop));
        }
        if (r.wx_precip_in != null && Number.isFinite(Number(r.wx_precip_in))) {
          wxPrecip.set(r.token_id, Number(r.wx_precip_in));
        }
      }
    } catch {
      /* fcst columns not applied yet */
    }
  } catch {
    try {
      const extra = await sql<{ token_id: string; prints_json: string | null; bar_sec: number | null }>`
        select token_id, prints_json, bar_sec from bt_series
      `;
      for (const r of extra) {
        if (r.bar_sec != null) barMap.set(r.token_id, Number(r.bar_sec));
        try {
          const parsed = JSON.parse(r.prints_json ?? "[]") as PricePoint[];
          if (Array.isArray(parsed)) printsMap.set(r.token_id, parsed);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* extra columns not applied yet */
    }
  }
  return rows.map((r) => {
    let points: PricePoint[] = [];
    try {
      const parsed = JSON.parse(r.points_json) as PricePoint[];
      if (Array.isArray(parsed)) points = parsed;
    } catch {
      points = [];
    }
    return {
      tokenId: r.token_id,
      conditionId: r.condition_id,
      question: r.question,
      category: r.category,
      resolved: r.resolved === 1 ? 1 : 0,
      volume: Number(r.volume) || 0,
      createdTs: Number(r.created_ts),
      closedTs: Number(r.closed_ts),
      points,
      prints: printsMap.get(r.token_id) ?? [],
      barSec: barMap.get(r.token_id),
      noTokenId: noTokenMap.get(r.token_id),
      noPoints: noMap.get(r.token_id) ?? [],
      wxCity: wxCity.get(r.token_id),
      wxDate: wxDate.get(r.token_id),
      wxTz: wxTz.get(r.token_id),
      wxObs: wxObs.get(r.token_id),
      wxPersistF: wxPersist.get(r.token_id),
      wxFcstF: wxFcst.get(r.token_id),
      wxPop: wxPop.get(r.token_id),
      wxPrecipIn: wxPrecip.get(r.token_id),
    };
  });
}

async function persistRun(report: BacktestReport, notes: string): Promise<number> {
  const sql = await getSql();
  const rows = await sql<{ id: number }>`
    insert into bt_runs (status, series_n, trade_n, robust_k, notes, report_json, finished_at)
    values (
      'ok',
      ${report.seriesN},
      ${report.tradeN},
      ${report.robustK},
      ${notes},
      ${JSON.stringify(report)},
      now()
    )
    returning id
  `;
  const summary = report.usable
    ? `滚动稳健 k=${report.robustK == null ? "n/a" : kLabel(report.robustK)}；月份 ${report.walk.tradedMonths}；滚动等权 ${(report.walk.unitAfterFirst * 100).toFixed(1)}¢。${report.reason}`
    : report.reason;
  await sql`
    update strategies
    set status = 'evaluated',
        next_action = ${summary.slice(0, 240)}
    where slug = 'favorite-longshot'
  `;
  await sql`
    insert into evaluations (strategy_id, verdict, score, body)
    select id,
           ${report.usable && (report.robustK ?? 0) > 0 && report.unit.oosMean > 0 ? "pass_with_conditions" : "fail_conditions"},
           ${report.usable ? 62 : 40},
           ${summary}
    from strategies where slug = 'favorite-longshot'
      and not exists (
        select 1 from evaluations e
        where e.strategy_id = strategies.id and e.body = ${summary}
      )
  `;
  return rows[0].id;
}

async function persistComplement(report: ComplementReport, notes: string): Promise<void> {
  const sql = await getSql();
  const summary = `${notes} ${report.reason}`.slice(0, 240);
  await sql`
    update strategies
    set status = 'evaluated',
        next_action = ${summary}
    where slug = 'yes-no-arb'
  `;
  await sql`
    insert into evaluations (strategy_id, verdict, score, body)
    select id,
           ${report.tradable ? "pass_with_conditions" : "fail_conditions"},
           ${report.tradable ? 58 : 36},
           ${report.reason}
    from strategies where slug = 'yes-no-arb'
      and not exists (
        select 1 from evaluations e
        where e.strategy_id = strategies.id and e.body = ${report.reason}
      )
  `;
  await sql`
    insert into pipeline_events (strategy_id, event_type, detail)
    select id, 'queued_backtest', ${notes.slice(0, 240)}
    from strategies where slug = 'yes-no-arb'
  `;
}

const WX_BOOKS = [
  { seriesId: "10005", city: "NYC", station: "LGA", tz: "America/New_York" },
  { seriesId: "10726", city: "Chicago", station: "ORD", tz: "America/Chicago" },
  { seriesId: "10728", city: "Miami", station: "MIA", tz: "America/New_York" },
  { seriesId: "10727", city: "Dallas", station: "DAL", tz: "America/Chicago" },
  { seriesId: "10006", city: "London", station: "EGLC", tz: "Europe/London" },
] as const;

function nextYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function prevYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

async function fetchText(url: string, timeoutMs = 45_000): Promise<string> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return res.text();
}

async function loadIem(station: string, startYmd: string, endYmd: string): Promise<PricePoint[]> {
  const [y1, m1, d1] = startYmd.split("-");
  const [y2, m2, d2] = endYmd.split("-");
  const url =
    `https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=${station}` +
    `&data=tmpc&year1=${y1}&month1=${Number(m1)}&day1=${Number(d1)}` +
    `&year2=${y2}&month2=${Number(m2)}&day2=${Number(d2)}` +
    `&tz=UTC&format=onlycomma&latlon=no&elev=no&missing=empty&trace=empty&direct=no&report_type=3`;
  try {
    const text = await fetchText(url);
    const out: PricePoint[] = [];
    for (const line of text.split("\n")) {
      const cols = line.split(",");
      if (cols.length < 3 || cols[0] === "station") continue;
      const ms = Date.parse(`${cols[1].replace(" ", "T")}Z`);
      const c = Number(cols[2]);
      if (!Number.isFinite(ms) || !Number.isFinite(c)) continue;
      out.push({ t: Math.floor(ms / 1000), p: cToWholeF(c) });
    }
    return out;
  } catch {
    return [];
  }
}

function obsOnDay(all: PricePoint[], ymd: string, tz: string): PricePoint[] {
  const start = zoneMidnightUnix(ymd, tz);
  const end = zoneMidnightUnix(nextYmd(ymd), tz);
  return all.filter((p) => p.t >= start && p.t < end);
}

type WxEvent = {
  title?: string;
  endDate?: string;
  closedTime?: string;
  startDate?: string;
  closed?: boolean;
  markets?: GammaMarket[];
};

async function harvestWeather(): Promise<{
  added: number;
  byCity: Record<string, number>;
  jobs: number;
  persist: number;
  iem: string;
  gfs: number;
  precip: number;
  rain: number;
}> {
  await ensureTapeColumns();
  const sql = await getSql();
  const existing = await loadSeries();
  const have = new Set(existing.map((r) => r.tokenId));
  const today = ymdInZone(Math.floor(Date.now() / 1000), "UTC");
  const iem = new Map<string, PricePoint[]>();
  for (const book of WX_BOOKS) {
    iem.set(book.station, await loadIem(book.station, "2024-06-01", today));
  }

  const jobs: Array<{
    token: string;
    noToken?: string;
    conditionId: string;
    question: string;
    resolved: 0 | 1;
    volume: number;
    created: number;
    closed: number;
    city: string;
    ymd: string;
    tz: string;
    obs: PricePoint[];
    wantNo: boolean;
  }> = [];

  for (const book of WX_BOOKS) {
    for (const offset of [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220]) {
      let events: WxEvent[] = [];
      try {
        const raw = await fetchJson(
          `https://gamma-api.polymarket.com/events?series_id=${book.seriesId}&closed=true&limit=20&offset=${offset}&order=endDate&ascending=false`,
        );
        if (Array.isArray(raw)) events = raw as WxEvent[];
      } catch {
        continue;
      }
      const allObs = iem.get(book.station) ?? [];
      for (const ev of events) {
        const end = parseTs(ev.endDate) ?? parseTs(ev.closedTime);
        if (!end) continue;
        const ymd = ymdInZone(end, book.tz);
        const obs = obsOnDay(allObs, ymd, book.tz);
        if (obs.length < 4) continue;
        for (const m of ev.markets ?? []) {
          const q = String(m.question ?? "");
          const bucket = parseWxBucket(q);
          if (!bucket) continue;
          const prices = jsonArr(m.outcomePrices).map(Number).filter((n) => Number.isFinite(n));
          if (prices.length < 2) continue;
          const y: 0 | 1 | null = prices[0] >= 0.98 ? 1 : prices[0] <= 0.02 ? 0 : null;
          if (y == null) continue;
          const tokens = jsonArr(m.clobTokenIds);
          if (!tokens[0] || have.has(tokens[0])) continue;
          const created = parseTs(m.createdAt) ?? parseTs(ev.startDate);
          const closed = parseTs(m.closedTime) ?? parseTs(m.endDate) ?? end;
          if (!created || !closed || closed - created < 4 * 3600) continue;
          const volume = Number(m.volumeNum ?? m.volume ?? 0) || 0;
          if (volume < 50) continue;
          jobs.push({
            token: tokens[0],
            noToken: tokens[1],
            conditionId: String(m.conditionId ?? ""),
            question: q,
            resolved: y,
            volume,
            created,
            closed,
            city: book.city,
            ymd,
            tz: book.tz,
            obs,
            wantNo: bucket.kind !== "or_above",
          });
        }
      }
    }
  }

  const winter = jobs.filter((j) => j.ymd < "2026-06-01");
  const london = jobs.filter((j) => j.ymd >= "2026-06-01" && j.city === "London");
  const rest = jobs.filter((j) => j.ymd >= "2026-06-01" && j.city !== "London");
  const cap = [...winter, ...london, ...rest].slice(0, 200);
  let inserted = 0;
  const byCity: Record<string, number> = {};
  const chunk = 8;
  for (let i = 0; i < cap.length; i += chunk) {
    const slice = cap.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (job) => {
        const yes = await loadHistory(job.token, job.created, job.closed, 4 * 3600);
        let noPts: PricePoint[] = [];
        let noToken = job.noToken && job.noToken !== job.token ? job.noToken : null;
        if (job.wantNo) {
          if (!noToken) noToken = await lookupNoToken(job.conditionId, job.token);
          if (noToken && noToken !== job.token) {
            const no = await loadHistory(noToken, job.created, job.closed, 4 * 3600);
            if (no.minute) noPts = no.points;
          }
        }
        return { job, yes, noToken, noPts };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled") continue;
      const { job, yes, noToken, noPts } = p.value;
      if (!yes.minute || yes.points.length < 2) continue;
      const keepNo = Boolean(noToken) && noPts.length >= 2;
      const yesJson = JSON.stringify(yes.points);
      const noJson = JSON.stringify(keepNo ? noPts : []);
      const obsJson = JSON.stringify(job.obs);
      await sql`
        insert into bt_series (
          token_id, condition_id, question, category, resolved, volume,
          created_ts, closed_ts, n_points, points_json, bar_sec,
          no_token_id, no_points_json, n_no_points,
          wx_city, wx_event_date, wx_tz, wx_obs_json
        ) values (
          ${job.token}, ${job.conditionId}, ${job.question}, ${"weather"}, ${job.resolved},
          ${job.volume}, ${job.created}, ${job.closed}, ${yes.points.length}, ${yesJson}, 60,
          ${keepNo ? noToken : null}, ${noJson}, ${keepNo ? noPts.length : 0},
          ${job.city}, ${job.ymd}, ${job.tz}, ${obsJson}
        )
        on conflict (token_id) do nothing
      `;
      inserted += 1;
      byCity[job.city] = (byCity[job.city] ?? 0) + 1;
    }
  }
  const persist = await stampPersist(iem);
  const rain = await harvestRain();
  const extra = await stampGfsAndPrecip();
  return {
    added: inserted,
    byCity,
    jobs: cap.length,
    persist,
    iem: [...iem.entries()].map(([k, v]) => `${k}:${v.length}`).join(" "),
    gfs: extra.gfs,
    precip: extra.precip,
    rain: rain.added,
  };
}

async function stampPersist(iem: Map<string, PricePoint[]>): Promise<number> {
  const sql = await getSql();
  const series = await loadSeries();
  const weather = series.filter((s) => s.category === "weather" && s.wxCity && s.wxDate);
  const stationOf = new Map<string, string>(WX_BOOKS.map((b) => [b.city, b.station]));
  let filled = 0;
  for (const s of weather) {
    const city = s.wxCity as string;
    const date = s.wxDate as string;
    const tz = s.wxTz || "UTC";
    const prev = prevYmd(date);
    let obs = obsOnDay(iem.get(stationOf.get(city) ?? "") ?? [], prev, tz);
    if (obs.length < 2) {
      const sib = weather.find((x) => x.wxCity === city && x.wxDate === prev && (x.wxObs?.length ?? 0) >= 2);
      if (sib?.wxObs) obs = sib.wxObs;
    }
    if (obs.length < 2) continue;
    const persist = Math.max(...obs.map((p) => p.p));
    if (!Number.isFinite(persist)) continue;
    await sql`update bt_series set wx_persist_f = ${persist} where token_id = ${s.tokenId}`;
    filled += 1;
  }
  return filled;
}

type FcstDay = { tmaxF: number; pop: number | null };

async function loadFcstMap(): Promise<Map<string, FcstDay>> {
  const out = new Map<string, FcstDay>();
  for (const book of WX_BOOKS) {
    try {
      const raw = JSON.parse(await readFile(`/workspace/.data/wx/fcst-${book.city}.json`, "utf8")) as {
        days?: Array<{ date: string; tmaxF: number; pop: number | null }>;
      };
      for (const d of raw.days ?? []) {
        if (!d.date || !Number.isFinite(d.tmaxF)) continue;
        out.set(`${book.city}|${d.date}`, { tmaxF: d.tmaxF, pop: d.pop ?? null });
      }
    } catch {
      /* missing city file */
    }
  }
  return out;
}

async function loadPrecipHours(station: string): Promise<PricePoint[]> {
  const file = `/workspace/.data/iem/${station}.p01i.csv`;
  try {
    const text = await readFile(file, "utf8");
    const out: PricePoint[] = [];
    for (const line of text.split("\n")) {
      const cols = line.split(",");
      if (cols.length < 3 || cols[0] === "station") continue;
      const ms = Date.parse(`${cols[1].replace(" ", "T")}Z`);
      const inch = Number(cols[2]);
      if (!Number.isFinite(ms) || !Number.isFinite(inch)) continue;
      out.push({ t: Math.floor(ms / 1000), p: inch });
    }
    return out;
  } catch {
    return [];
  }
}

async function stampGfsAndPrecip(): Promise<{ gfs: number; precip: number }> {
  await ensureTapeColumns();
  const sql = await getSql();
  const fcst = await loadFcstMap();
  const precipHours = new Map<string, PricePoint[]>();
  for (const book of WX_BOOKS) {
    precipHours.set(book.station, await loadPrecipHours(book.station));
  }
  const stationOf = new Map<string, string>(WX_BOOKS.map((b) => [b.city, b.station]));
  const tzOf = new Map<string, string>(WX_BOOKS.map((b) => [b.city, b.tz]));
  const series = await loadSeries();
  let gfs = 0;
  let precip = 0;
  for (const s of series) {
    if (s.category !== "weather" || !s.wxCity || !s.wxDate) continue;
    const day = fcst.get(`${s.wxCity}|${s.wxDate}`);
    if (day) {
      await sql`
        update bt_series
        set wx_fcst_f = ${day.tmaxF}, wx_pop = ${day.pop}
        where token_id = ${s.tokenId}
      `;
      gfs += 1;
    }
    const station = stationOf.get(s.wxCity);
    const tz = tzOf.get(s.wxCity) || s.wxTz || "UTC";
    if (!station) continue;
    const hours = obsOnDay(precipHours.get(station) ?? [], s.wxDate, tz);
    if (hours.length < 4) continue;
    const inches = hours.reduce((a, p) => a + p.p, 0);
    await sql`update bt_series set wx_precip_in = ${inches} where token_id = ${s.tokenId}`;
    precip += 1;
  }
  return { gfs, precip };
}

async function harvestRain(): Promise<{ added: number; events: number }> {
  await ensureTapeColumns();
  const sql = await getSql();
  const existing = await loadSeries();
  const have = new Set(existing.map((r) => r.tokenId));
  const tzOf = new Map<string, string>(WX_BOOKS.map((b) => [b.city, b.tz]));
  const jobs: Array<{
    token: string;
    conditionId: string;
    question: string;
    resolved: 0 | 1;
    volume: number;
    created: number;
    closed: number;
    city: string;
    ymd: string;
    tz: string;
  }> = [];

  const queries = [
    "Where will it rain on",
    "Will it rain in New York",
    "Will it rain in Chicago",
    "Will it rain in Dallas",
    "Will it rain in Miami",
    "Will it rain in London",
  ];
  for (const q of queries) {
    let raw: unknown = null;
    try {
      raw = await fetchJson(
        `https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(q)}&limit=20`,
        15_000,
      );
    } catch {
      continue;
    }
    const events = (raw as { events?: WxEvent[] }).events ?? [];
    for (const ev of events) {
      if (ev.closed === false) continue;
      const end = parseTs(ev.endDate) ?? parseTs(ev.closedTime);
      if (!end) continue;
      for (const m of ev.markets ?? []) {
        const question = String(m.question ?? "");
        const loc = parseRainCity(question);
        if (!loc) continue;
        const prices = jsonArr(m.outcomePrices).map(Number).filter((n) => Number.isFinite(n));
        if (prices.length < 2) continue;
        const y: 0 | 1 | null = prices[0] >= 0.98 ? 1 : prices[0] <= 0.02 ? 0 : null;
        if (y == null) continue;
        const tokens = jsonArr(m.clobTokenIds);
        if (!tokens[0] || have.has(tokens[0])) continue;
        const created = parseTs(m.createdAt) ?? parseTs(ev.startDate);
        const closed = parseTs(m.closedTime) ?? parseTs(m.endDate) ?? end;
        if (!created || !closed || closed - created < 4 * 3600) continue;
        const volume = Number(m.volumeNum ?? m.volume ?? 0) || 0;
        if (volume < 20) continue;
        const tz = tzOf.get(loc.city) ?? "UTC";
        jobs.push({
          token: tokens[0],
          conditionId: String(m.conditionId ?? ""),
          question,
          resolved: y,
          volume,
          created,
          closed,
          city: loc.city,
          ymd: ymdInZone(end, tz),
          tz,
        });
      }
    }
  }

  const cap = jobs.slice(0, 48);
  let inserted = 0;
  const eventKeys = new Set<string>();
  const chunk = 6;
  for (let i = 0; i < cap.length; i += chunk) {
    const slice = cap.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (job) => {
        const yes = await loadHistory(job.token, job.created, job.closed, 3 * 3600);
        return { job, yes };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled") continue;
      const { job, yes } = p.value;
      if (!yes.minute || yes.points.length < 2) continue;
      const yesJson = JSON.stringify(yes.points);
      await sql`
        insert into bt_series (
          token_id, condition_id, question, category, resolved, volume,
          created_ts, closed_ts, n_points, points_json, bar_sec,
          wx_city, wx_event_date, wx_tz, wx_obs_json
        ) values (
          ${job.token}, ${job.conditionId}, ${job.question}, ${"weather"}, ${job.resolved},
          ${job.volume}, ${job.created}, ${job.closed}, ${yes.points.length}, ${yesJson}, 60,
          ${job.city}, ${job.ymd}, ${job.tz}, ${"[]"}
        )
        on conflict (token_id) do nothing
      `;
      inserted += 1;
      eventKeys.add(`${job.city}|${job.ymd}`);
    }
  }
  return { added: inserted, events: eventKeys.size };
}

async function harvestPersistFcst(): Promise<{
  filled: number;
  obs: number;
  iem: string;
  gfs: number;
  precip: number;
}> {
  await ensureTapeColumns();
  const today = ymdInZone(Math.floor(Date.now() / 1000), "UTC");
  const iem = new Map<string, PricePoint[]>();
  for (const book of WX_BOOKS) {
    iem.set(book.station, await loadIem(book.station, "2024-09-01", today));
  }
  const sql = await getSql();
  const series = await loadSeries();
  const stationOf = new Map<string, string>(WX_BOOKS.map((b) => [b.city, b.station]));
  let obs = 0;
  for (const s of series) {
    if (s.category !== "weather" || !s.wxCity || !s.wxDate) continue;
    if ((s.wxObs?.length ?? 0) >= 4) continue;
    const day = obsOnDay(iem.get(stationOf.get(s.wxCity) ?? "") ?? [], s.wxDate, s.wxTz || "UTC");
    if (day.length < 4) continue;
    await sql`update bt_series set wx_obs_json = ${JSON.stringify(day)} where token_id = ${s.tokenId}`;
    obs += 1;
  }
  const filled = await stampPersist(iem);
  const extra = await stampGfsAndPrecip();
  return {
    filled,
    obs,
    iem: [...iem.entries()].map(([k, v]) => `${k}:${v.length}`).join(" "),
    gfs: extra.gfs,
    precip: extra.precip,
  };
}

async function harvestWxSets(): Promise<{ added: number; events: number }> {
  await ensureTapeColumns();
  const sql = await getSql();
  const existing = await loadSeries();
  const have = new Set(existing.map((r) => r.tokenId));
  const haveByEvent = new Map<string, number>();
  for (const r of existing) {
    if (r.category !== "weather" || !r.wxCity || !r.wxDate) continue;
    const k = `${r.wxCity}|${r.wxDate}`;
    haveByEvent.set(k, (haveByEvent.get(k) ?? 0) + 1);
  }

  const jobs: Array<{
    token: string;
    conditionId: string;
    question: string;
    resolved: 0 | 1;
    volume: number;
    created: number;
    closed: number;
    city: string;
    ymd: string;
    tz: string;
    fill: boolean;
  }> = [];

  for (const book of WX_BOOKS) {
    for (const offset of [0, 20, 40, 60, 80, 100, 120]) {
      let events: WxEvent[] = [];
      try {
        const raw = await fetchJson(
          `https://gamma-api.polymarket.com/events?series_id=${book.seriesId}&closed=true&limit=20&offset=${offset}&order=endDate&ascending=false`,
        );
        if (Array.isArray(raw)) events = raw as WxEvent[];
      } catch {
        continue;
      }
      for (const ev of events) {
        const end = parseTs(ev.endDate) ?? parseTs(ev.closedTime);
        if (!end) continue;
        const ymd = ymdInZone(end, book.tz);
        const eventKey = `${book.city}|${ymd}`;
        const already = haveByEvent.get(eventKey) ?? 0;
        for (const m of ev.markets ?? []) {
          const q = String(m.question ?? "");
          if (!parseWxBucket(q)) continue;
          const prices = jsonArr(m.outcomePrices).map(Number).filter((n) => Number.isFinite(n));
          if (prices.length < 2) continue;
          const y: 0 | 1 | null = prices[0] >= 0.98 ? 1 : prices[0] <= 0.02 ? 0 : null;
          if (y == null) continue;
          const tokens = jsonArr(m.clobTokenIds);
          if (!tokens[0] || have.has(tokens[0])) continue;
          const created = parseTs(m.createdAt) ?? parseTs(ev.startDate);
          const closed = parseTs(m.closedTime) ?? parseTs(m.endDate) ?? end;
          if (!created || !closed || closed - created < 4 * 3600) continue;
          const volume = Number(m.volumeNum ?? m.volume ?? 0) || 0;
          if (volume < 20) continue;
          jobs.push({
            token: tokens[0],
            conditionId: String(m.conditionId ?? ""),
            question: q,
            resolved: y,
            volume,
            created,
            closed,
            city: book.city,
            ymd,
            tz: book.tz,
            fill: already > 0 && already < 12,
          });
        }
      }
    }
  }

  const fill = jobs.filter((j) => j.fill);
  const rest = jobs.filter((j) => !j.fill);
  const cap = [...fill, ...rest].slice(0, 240);
  let inserted = 0;
  const eventKeys = new Set<string>();
  const chunk = 8;
  for (let i = 0; i < cap.length; i += chunk) {
    const slice = cap.slice(i, i + chunk);
    const parts = await Promise.allSettled(
      slice.map(async (job) => {
        const yes = await loadHistory(job.token, job.created, job.closed, 4 * 3600);
        return { job, yes };
      }),
    );
    for (const p of parts) {
      if (p.status !== "fulfilled") continue;
      const { job, yes } = p.value;
      if (!yes.minute || yes.points.length < 2) continue;
      const yesJson = JSON.stringify(yes.points);
      await sql`
        insert into bt_series (
          token_id, condition_id, question, category, resolved, volume,
          created_ts, closed_ts, n_points, points_json, bar_sec,
          wx_city, wx_event_date, wx_tz, wx_obs_json
        ) values (
          ${job.token}, ${job.conditionId}, ${job.question}, ${"weather"}, ${job.resolved},
          ${job.volume}, ${job.created}, ${job.closed}, ${yes.points.length}, ${yesJson}, 60,
          ${job.city}, ${job.ymd}, ${job.tz}, ${"[]"}
        )
        on conflict (token_id) do nothing
      `;
      inserted += 1;
      eventKeys.add(`${job.city}|${job.ymd}`);
    }
  }
  return { added: inserted, events: eventKeys.size };
}

async function persistNowcast(report: NowcastReport, notes: string): Promise<void> {
  const sql = await getSql();
  const summary = `${notes} ${report.reason}`.slice(0, 240);
  await sql`
    update strategies
    set status = 'evaluated',
        next_action = ${summary}
    where slug = 'weather-nowcast'
  `;
  await sql`
    insert into evaluations (strategy_id, verdict, score, body)
    select id,
           ${report.tradable ? "pass_with_conditions" : "fail_conditions"},
           ${report.tradable ? 70 : 42},
           ${report.reason}
    from strategies where slug = 'weather-nowcast'
      and not exists (
        select 1 from evaluations e
        where e.strategy_id = strategies.id and e.body = ${report.reason}
      )
  `;
}

function slimBoard(board: BacktestBoard): BacktestBoard {
  const report = board.report
    ? {
        ...board.report,
        trades: [],
        equity: board.report.equity.slice(-24),
      }
    : board.report;
  return { ...board, report };
}

async function rememberOverview(board: BacktestBoard): Promise<void> {
  try {
    const rows = familiesFromBoard(board);
    await mkdir("/workspace/.data", { recursive: true });
    await mkdir(VIZ_DIR, { recursive: true });
    if (rows.length) await writeFile(OVERVIEW_SNAP, JSON.stringify(rows));
    await writeFile(`${VIZ_DIR}/weather-desk.json`, JSON.stringify(vizWxDesk()));
    if (board.oracle) {
      await writeFile(
        `${VIZ_DIR}/weather-oracle.json`,
        JSON.stringify(
          vizWeatherReport({
            id: "weather-oracle",
            title: "天气预报偏差",
            kicker: "预言机",
            note: board.oracle.reason,
            tradeN: board.oracle.tradeN,
            sameMean: board.oracle.sameMean,
            delayMean: board.oracle.delayMean,
            surviveRate: board.oracle.surviveRate,
            tradable: board.oracle.tradable,
            months: board.oracle.months,
            cities: board.oracle.cities,
            reliability: board.oracle.reliability,
          }),
        ),
      );
    }
    if (board.nowcast) {
      await writeFile(
        `${VIZ_DIR}/weather-nowcast.json`,
        JSON.stringify(
          vizWeatherReport({
            id: "weather-nowcast",
            title: "天气死档",
            kicker: "METAR",
            note: board.nowcast.reason,
            tradeN: board.nowcast.tradeN,
            sameMean: board.nowcast.sameMean,
            delayMean: board.nowcast.delayMean,
            surviveRate: board.nowcast.surviveRate,
            tradable: board.nowcast.tradable,
            months: board.nowcast.months,
            cities: board.nowcast.cities,
          }),
        ),
      );
    }
    if (board.ladder) {
      await writeFile(
        `${VIZ_DIR}/weather-ladder.json`,
        JSON.stringify(
          vizWeatherReport({
            id: "weather-ladder",
            title: "天气阶梯",
            kicker: "昨日最高",
            note: board.ladder.reason,
            tradeN: board.ladder.tradeN,
            sameMean: board.ladder.sameMean,
            delayMean: board.ladder.delayMean,
            surviveRate: board.ladder.surviveRate,
            tradable: board.ladder.tradable,
            months: board.ladder.months,
            cities: board.ladder.cities,
          }),
        ),
      );
    }
  } catch {
    /* ignore */
  }
}

async function readBoard(fresh = false): Promise<BacktestBoard> {
  if (!fresh) {
    const hit = g.__orbitBoardCache__;
    if (hit && Date.now() - hit.at < 20_000) return hit.board;
  }
  const sql = await getSql();
  const runs = await sql<BacktestRun>`
    select id, started_at::text as started_at, finished_at::text as finished_at,
           status, series_n, trade_n, robust_k, notes
    from bt_runs
    order by id desc
    limit 1
  `;
  const run = runs[0] ?? null;
  const series = await loadSeries().catch(() => [] as BtSeries[]);
  const complement = series.length ? runComplement(series) : null;
  const nowcast = series.length ? runNowcast(series) : null;
  const negrisk = series.length ? runNegRisk(series) : null;
  const ladder = series.length ? runLadder(series) : null;
  const oracle = series.length ? runOracle(series) : null;
  const pmxt = g.__orbitPmxtReport__ ?? null;
  let board: BacktestBoard;
  if (series.length) {
    const report = runFavoriteLongshot(series);
    board = slimBoard({ run, report, complement, nowcast, negrisk, ladder, pmxt, oracle });
  } else if (!run) {
    board = slimBoard({ run: null, report: null, complement, nowcast, negrisk, ladder, pmxt, oracle });
  } else {
    const raw = await sql<{ report_json: string }>`select report_json from bt_runs where id = ${run.id}`;
    let report: BacktestReport | null = null;
    try {
      report = JSON.parse(raw[0]?.report_json ?? "null") as BacktestReport;
    } catch {
      report = null;
    }
    board = slimBoard({ run, report, complement, nowcast, negrisk, ladder, pmxt, oracle });
  }
  g.__orbitBoardCache__ = { at: Date.now(), board };
  void rememberOverview(board);
  return board;
}

async function runNow(): Promise<BacktestBoard> {
  let upgraded = 0;
  for (let pass = 0; pass < 3; pass++) {
    const n = await upgradeToMinute();
    upgraded += n;
    if (n < 40) break;
  }
  const { added, focus } = await harvestResolved();
  const printN = upgraded > 0 ? 0 : await harvestPrints();
  let noN = 0;
  for (let pass = 0; pass < 2; pass++) {
    const n = await harvestNoLegs();
    noN += n;
    if (n < 20) break;
  }
  const series = await loadSeries();
  const report = runFavoriteLongshot(series);
  const complement = runComplement(series);
  const still = emptyMonths(extractTrades(series));
  const focusNote = focus.length ? `空月优先 ${focus.join("、")}` : "按月铺开";
  const holeNote = still.length ? `仍空 ${still.join("、")}` : "中间无空月";
  const notes = `升级 1分钟 ${upgraded} 条，新序列 ${added}，成交打印 ${printN}，NO 腿 ${noN}。库存 ${series.length}，1m ${report.minuteN}。${focusNote}。${holeNote}。主带 ${report.protocol.tapeLevel}。`;
  await persistRun(report, notes);
  await persistComplement(
    complement,
    `随主带采 NO 腿 ${noN}。两边齐 ${complement.pairN}/${series.length}。`,
  );
  return readBoard(true);
}

async function runComplementNow(): Promise<BacktestBoard> {
  let filled = 0;
  for (let pass = 0; pass < 3; pass++) {
    const n = await harvestNoLegs();
    filled += n;
    if (n < 20) break;
  }
  const series = await loadSeries();
  const complement = runComplement(series);
  const notes = `采 NO 腿 ${filled} 条。两边齐 ${complement.pairN}/${series.length}。信号 ${complement.signalN}（非加密 ${complement.liveN}，加密 ${complement.cryptoN}）。`;
  await persistComplement(complement, notes);
  return readBoard(true);
}

async function runFocusNow(): Promise<BacktestBoard> {
  const { added, finance, sports } = await harvestFocusCategories();
  const series = await loadSeries();
  const report = runFavoriteLongshot(series);
  const complement = runComplement(series);
  const notes = `加金融 ${finance}（新序列 ${added}，体育 ${sports}）。库存 ${series.length}。20¢/80¢ 不改，只验证金融账本的 k。`;
  await persistRun(report, notes);
  await persistComplement(complement, notes);
  return readBoard(true);
}

async function runNowcastNow(): Promise<BacktestBoard> {
  const { added, byCity, jobs, persist, iem, gfs, precip, rain } = await harvestWeather();
  const series = await loadSeries();
  const nowcast = runNowcast(series);
  const cityNote = Object.entries(byCity)
    .map(([c, n]) => `${c} ${n}`)
    .join("、");
  const notes = `天气 ${added} 条（${cityNote || "无新"}）。昨日最高 ${persist}。GFS ${gfs}。降水 ${precip}。雨盘 ${rain}。IEM ${iem} 候选 ${jobs}。库存天气 ${nowcast.seriesN}，信号 ${nowcast.tradeN}。3¢/METAR 不改。`;
  await persistNowcast(nowcast, notes);
  return readBoard(true);
}

async function persistNegRisk(report: NegRiskReport, notes: string): Promise<void> {
  const sql = await getSql();
  const summary = `${notes} ${report.reason}`.slice(0, 240);
  await sql`
    update strategies
    set status = 'evaluated',
        next_action = ${summary}
    where slug = 'negrisk-arb'
  `;
  await sql`
    insert into evaluations (strategy_id, verdict, score, body)
    select id,
           ${report.tradable ? "pass_with_conditions" : "fail_conditions"},
           ${report.tradable ? 68 : 40},
           ${report.reason}
    from strategies where slug = 'negrisk-arb'
      and not exists (
        select 1 from evaluations e
        where e.strategy_id = strategies.id and e.body = ${report.reason}
      )
  `;
}

async function runNegRiskNow(): Promise<BacktestBoard> {
  const { added, events } = await harvestWxSets();
  const series = await loadSeries();
  const negrisk = runNegRisk(series);
  const notes = `补齐温度档 ${added} 条，涉及 ${events} 日。完整集合 ${negrisk.completeN}/${negrisk.eventN}，缺口 ${negrisk.tradeN}。0.2¢ 不改。`;
  await persistNegRisk(negrisk, notes);
  return readBoard(true);
}

export const getBtOverview = createServerFn({ method: "GET" }).handler(async (): Promise<FamilyViz[]> => {
  try {
    const board = await readBoard();
    const rows = familiesFromBoard(board);
    if (rows.length) return rows;
  } catch {
    /* fall through to snap */
  }
  try {
    const raw = await readFile(OVERVIEW_SNAP, "utf8");
    const parsed = JSON.parse(raw) as FamilyViz[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
});

export const getBacktestBoard = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return await readBoard();
  } catch (err) {
    return {
      run: null,
      report: null,
      complement: null,
      nowcast: null,
      negrisk: null,
      ladder: null,
      pmxt: null,
      error: err instanceof Error ? err.message : "回测表尚未就绪",
    };
  }
});

export const runFavoriteLongshotBt = createServerFn({ method: "POST" }).handler(async () => {
  if (g.__orbitBtLock__) return g.__orbitBtLock__;
  const work = (async () => {
    try {
      return await runNow();
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        report: null,
        complement: null,
        nowcast: null,
        negrisk: null,
        ladder: null,
        pmxt: null,
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "回测失败",
      };
    } finally {
      g.__orbitBtLock__ = undefined;
    }
  })();
  g.__orbitBtLock__ = work;
  return work;
});

export const runComplementBt = createServerFn({ method: "POST" }).handler(async () => {
  if (g.__orbitCompLock__) return g.__orbitCompLock__;
  const work = (async () => {
    try {
      return await runComplementNow();
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        report: null,
        complement: null,
        nowcast: null,
        negrisk: null,
        ladder: null,
        pmxt: null,
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "互补回测失败",
      };
    } finally {
      g.__orbitCompLock__ = undefined;
    }
  })();
  g.__orbitCompLock__ = work;
  return work;
});

export const runFocusBt = createServerFn({ method: "POST" }).handler(async () => {
  if (g.__orbitFocusLock__) return g.__orbitFocusLock__;
  const work = (async () => {
    try {
      return await runFocusNow();
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        report: null,
        complement: null,
        nowcast: null,
        negrisk: null,
        ladder: null,
        pmxt: null,
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "加样本失败",
      };
    } finally {
      g.__orbitFocusLock__ = undefined;
    }
  })();
  g.__orbitFocusLock__ = work;
  return work;
});

export const runNowcastBt = createServerFn({ method: "POST" }).handler(async () => {
  if (g.__orbitWxLock__) return g.__orbitWxLock__;
  const work = (async () => {
    try {
      return await runNowcastNow();
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        report: null,
        complement: null,
        nowcast: null,
        negrisk: null,
        ladder: null,
        pmxt: null,
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "天气回测失败",
      };
    } finally {
      g.__orbitWxLock__ = undefined;
    }
  })();
  g.__orbitWxLock__ = work;
  return work;
});

export const runNegRiskBt = createServerFn({ method: "POST" }).handler(async () => {
  if (g.__orbitNrLock__) return g.__orbitNrLock__;
  const work = (async () => {
    try {
      return await runNegRiskNow();
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        report: null,
        complement: null,
        nowcast: null,
        negrisk: null,
        ladder: null,
        pmxt: null,
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "完整集合回测失败",
      };
    } finally {
      g.__orbitNrLock__ = undefined;
    }
  })();
  g.__orbitNrLock__ = work;
  return work;
});

export const runDataFillBt = createServerFn({ method: "POST" }).handler(async () => {
  if (g.__orbitFillLock__) return g.__orbitFillLock__;
  const work = (async () => {
    try {
      const persist = await harvestPersistFcst();
      const series = await loadSeries();
      const nowcast = runNowcast(series);
      const notes = `补观测 ${persist.obs} 条，昨日最高 ${persist.filled}。GFS ${persist.gfs}。降水 ${persist.precip}。IEM ${persist.iem}。不用当日观测当预报。`;
      await persistNowcast(nowcast, notes);
      return await readBoard(true);
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        report: null,
        complement: null,
        nowcast: null,
        negrisk: null,
        ladder: null,
        pmxt: null,
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "补数据失败",
      };
    } finally {
      g.__orbitFillLock__ = undefined;
    }
  })();
  g.__orbitFillLock__ = work;
  return work;
});

export const runPmxtBt = createServerFn({ method: "POST" }).handler(async () => {
  if (g.__orbitPmxtLock__) return g.__orbitPmxtLock__;
  const work = (async () => {
    try {
      const series = await loadSeries();
      const pmxt = await runPmxtIngest();
      g.__orbitPmxtReport__ = pmxt;
      const sql = await getSql();
      await sql`
        update strategies
        set status = 'evaluated',
            next_action = ${pmxt.reason.slice(0, 240)}
        where slug = 'backtest-nautilus'
      `;
      return await readBoard(true);
    } catch (err) {
      const fallback = await readBoard().catch(() => ({
        run: null,
        report: null,
        complement: null,
        nowcast: null,
        negrisk: null,
        ladder: null,
        pmxt: null,
      }));
      return {
        ...fallback,
        error: err instanceof Error ? err.message : "PMXT 接入失败",
      };
    } finally {
      g.__orbitPmxtLock__ = undefined;
    }
  })();
  g.__orbitPmxtLock__ = work;
  return work;
});
