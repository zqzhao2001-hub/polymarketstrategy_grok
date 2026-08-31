import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { WEATHER_CITIES } from "@/lib/weather-cities";
import { takerFee } from "@/lib/quant/engine";
import { adviseWeather, hoursUntil, labelBucket, type Advice } from "@/lib/quant/weather-advise";

export type WeatherBucket = {
  marketId: string;
  question: string;
  yes: number;
  liquidity: number;
  signal: string;
};

export type WeatherEventScan = {
  city: string;
  title: string;
  slug: string;
  endDate: string;
  forecastHigh: number | null;
  currentTemp: number | null;
  hoursLeft: number;
  forecastUnit: string;
  icao: string;
  site: string;
  yesSum: number;
  buckets: WeatherBucket[];
  advice: Advice[];
  error?: string;
};

export type PaperPosition = {
  id: number;
  strategy_slug: string;
  event_slug: string;
  market_id: string;
  question: string;
  city: string;
  side: string;
  shares: number;
  entry_bps: number;
  cost_cents: number;
  fee_cents: number;
  status: string;
  exit_bps: number | null;
  realized_cents: number | null;
  created_at: string;
  kernel: string;
  group_id: string | null;
};

type CacheBox = { at: number; data: WeatherEventScan[] };
const g = globalThis as typeof globalThis & { __orbitWeatherCache__?: CacheBox };

const UA = { "User-Agent": "OrbitDesk/1.0", Accept: "application/json" };

function parsePrices(raw: unknown): number {
  try {
    const arr = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
    if (Array.isArray(arr) && arr.length > 0) return Number(arr[0]);
  } catch {
    /* ignore */
  }
  return 0;
}

function costParts(shares: number, p: number): { notionalCents: number; feeCents: number; costCents: number } {
  const fee = takerFee(shares, p, 0.05);
  const notional = shares * p;
  return {
    notionalCents: Math.round(notional * 100),
    feeCents: Math.round(fee * 100),
    costCents: Math.round((notional + fee) * 100),
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return res.json();
}

async function metarObserved(icao: string): Promise<{ current: number | null; highSoFar: number | null }> {
  try {
    const rows = (await fetchJson(
      `https://aviationweather.gov/api/data/metar?ids=${icao}&format=json&hours=18`,
    )) as Array<{ temp?: number }>;
    const temps = rows.map((r) => Number(r.temp)).filter((x) => Number.isFinite(x));
    if (!temps.length) return { current: null, highSoFar: null };
    return { current: temps[0], highSoFar: Math.max(...temps) };
  } catch {
    return { current: null, highSoFar: null };
  }
}

async function forecastHighAt(
  lat: number,
  lon: number,
  endDate: string,
): Promise<number | null> {
  const day = endDate.slice(0, 10);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&daily=temperature_2m_max&forecast_days=7&timezone=UTC`;
  try {
    const data = (await fetchJson(url)) as {
      daily?: { time?: string[]; temperature_2m_max?: number[] };
    };
    const times = data.daily?.time ?? [];
    const vals = data.daily?.temperature_2m_max ?? [];
    const i = times.indexOf(day);
    if (i >= 0 && Number.isFinite(vals[i])) return vals[i];
    return vals.length ? vals[0] : null;
  } catch {
    return null;
  }
}

async function scanCity(city: (typeof WEATHER_CITIES)[number]): Promise<WeatherEventScan> {
  const q = encodeURIComponent(city.query);
  const search = (await fetchJson(
    `https://gamma-api.polymarket.com/public-search?q=${q}&limit=8`,
  )) as { events?: Array<Record<string, unknown>> };
  const events = (search.events ?? []).filter((e) => e.closed === false);
  const match =
    events.find((e) => String(e.title ?? "").startsWith(city.query)) ?? events[0];
  if (!match) {
    return {
      city: city.name,
      title: city.query,
      slug: "",
      endDate: "",
      forecastHigh: null,
      currentTemp: null,
      hoursLeft: 0,
      forecastUnit: "°C",
      icao: city.icao,
      site: city.site,
      yesSum: 0,
      buckets: [],
      advice: [],
      error: "未找到未关闭市场",
    };
  }
  const slug = String(match.slug ?? "");
  const detailed = (await fetchJson(
    `https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(slug)}`,
  )) as Array<Record<string, unknown>>;
  const ev = detailed[0] ?? match;
  const endDate = String(ev.endDate ?? match.endDate ?? "");
  const [forecastHigh, metar] = await Promise.all([
    forecastHighAt(city.lat, city.lon, endDate),
    metarObserved(city.icao),
  ]);
  const observed = metar.highSoFar ?? metar.current;
  const hoursLeft = hoursUntil(endDate);
  const markets = (ev.markets as Array<Record<string, unknown>> | undefined) ?? [];
  const raw = markets.map((m) => ({
    marketId: String(m.id ?? ""),
    question: String(m.question ?? ""),
    yes: parsePrices(m.outcomePrices),
    liquidity: Number(m.liquidity ?? 0) || 0,
  }));
  const yesSum = raw.reduce((a, b) => a + (Number.isFinite(b.yes) ? b.yes : 0), 0);
  const { advice } = adviseWeather({
    buckets: raw.map((b) => ({
      ...b,
      yes: Number.isFinite(b.yes) ? b.yes : 0,
    })),
    forecastHigh,
    currentTemp: observed,
    hoursLeft,
    yesSum,
  });
  const buckets: WeatherBucket[] = raw.map((b) => ({
    marketId: b.marketId,
    question: b.question,
    yes: Number.isFinite(b.yes) ? b.yes : 0,
    liquidity: b.liquidity,
    signal: labelBucket(Number.isFinite(b.yes) ? b.yes : 0, advice, b.marketId),
  }));
  buckets.sort((a, b) => b.yes - a.yes);
  return {
    city: city.name,
    title: String(ev.title ?? match.title ?? city.query),
    slug,
    endDate,
    forecastHigh,
    currentTemp: observed,
    hoursLeft,
    forecastUnit: "°C",
    icao: city.icao,
    site: city.site,
    yesSum,
    buckets,
    advice,
  };
}

export const scanWeatherMarkets = createServerFn({ method: "GET" }).handler(
  async () => {
    const now = Date.now();
    if (g.__orbitWeatherCache__ && now - g.__orbitWeatherCache__.at < 45_000) {
      return { scannedAt: g.__orbitWeatherCache__.at, events: g.__orbitWeatherCache__.data };
    }
    const events: WeatherEventScan[] = [];
    for (const city of WEATHER_CITIES) {
      try {
        events.push(await scanCity(city));
      } catch (err) {
        events.push({
          city: city.name,
          title: city.query,
          slug: "",
          endDate: "",
          forecastHigh: null,
          currentTemp: null,
          hoursLeft: 0,
          forecastUnit: "°C",
          icao: city.icao,
          site: city.site,
          yesSum: 0,
          buckets: [],
          advice: [],
          error: err instanceof Error ? err.message : "扫描失败",
        });
      }
    }
    g.__orbitWeatherCache__ = { at: now, data: events };
    return { scannedAt: now, events };
  },
);

export const getPaperBook = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  const acct = await sql<{ cash_cents: number }>`
    select cash_cents from paper_account where id = 1
  `;
  const positions = await sql<PaperPosition>`
    select id, strategy_slug, event_slug, market_id, question, city, side, shares,
           entry_bps, cost_cents, fee_cents, status, exit_bps, realized_cents,
           created_at::text as created_at,
           coalesce(kernel, '') as kernel, group_id
    from paper_positions
    order by id desc
    limit 80
  `;
  return {
    cashCents: acct[0]?.cash_cents ?? 0,
    positions,
  };
});

export const openPaperTrade = createServerFn({ method: "POST" })
  .validator(
    z.object({
      strategySlug: z.string().min(1).max(80).optional(),
      eventSlug: z.string().min(1).max(200),
      marketId: z.string().min(1).max(80),
      question: z.string().min(1).max(400),
      city: z.string().min(1).max(40),
      side: z.enum(["YES", "NO"]),
      shares: z.number().int().min(1).max(2000),
      price: z.number().gt(0).lt(1),
      kernel: z.string().max(40).optional(),
      groupId: z.string().max(40).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const sql = await getSql();
    const p = data.side === "YES" ? data.price : 1 - data.price;
    const entryBps = Math.round(p * 10000);
    const parts = costParts(data.shares, p);
    const acct = await sql<{ cash_cents: number }>`
      select cash_cents from paper_account where id = 1
    `;
    const cash = acct[0]?.cash_cents ?? 0;
    if (cash < parts.costCents) return { ok: false as const, error: "模拟资金不足" };
    await sql`update paper_account set cash_cents = ${cash - parts.costCents}, updated_at = now() where id = 1`;
    const slug = data.strategySlug ?? "weather-nowcast";
    const kernel = data.kernel ?? "";
    const groupId = data.groupId ?? null;
    await sql`
      insert into paper_positions (
        strategy_slug, event_slug, market_id, question, city, side, shares,
        entry_bps, cost_cents, fee_cents, status, kernel, group_id
      ) values (
        ${slug}, ${data.eventSlug}, ${data.marketId}, ${data.question}, ${data.city},
        ${data.side}, ${data.shares}, ${entryBps}, ${parts.costCents}, ${parts.feeCents},
        ${"open"}, ${kernel}, ${groupId}
      )
    `;
    return { ok: true as const };
  });

export const closePaperTrade = createServerFn({ method: "POST" })
  .validator(
    z.object({
      id: z.number().int(),
      price: z.number().gt(0).lt(1),
    }),
  )
  .handler(async ({ data }) => {
    const sql = await getSql();
    const rows = await sql<PaperPosition>`
      select id, strategy_slug, event_slug, market_id, question, city, side, shares,
             entry_bps, cost_cents, fee_cents, status, exit_bps, realized_cents,
             created_at::text as created_at
      from paper_positions where id = ${data.id} and status = ${"open"}
    `;
    const pos = rows[0];
    if (!pos) return { ok: false as const, error: "仓位不存在或已平" };
    const p = pos.side === "YES" ? data.price : 1 - data.price;
    const exitBps = Math.round(p * 10000);
    const parts = costParts(pos.shares, p);
    const net = parts.notionalCents - parts.feeCents;
    const realized = net - pos.cost_cents;
    const acct = await sql<{ cash_cents: number }>`
      select cash_cents from paper_account where id = 1
    `;
    const cash = acct[0]?.cash_cents ?? 0;
    await sql`update paper_account set cash_cents = ${cash + net}, updated_at = now() where id = 1`;
    await sql`
      update paper_positions
      set status = ${"closed"}, exit_bps = ${exitBps}, realized_cents = ${realized},
          closed_at = now()
      where id = ${data.id}
    `;
    return { ok: true as const, realizedCents: realized };
  });

export const openPaperSet = createServerFn({ method: "POST" })
  .validator(
    z.object({
      eventSlug: z.string().min(1).max(200),
      city: z.string().min(1).max(40),
      kernel: z.string().min(1).max(40),
      shares: z.number().int().min(1).max(200),
      legs: z
        .array(
          z.object({
            marketId: z.string().min(1).max(80),
            question: z.string().min(1).max(400),
            price: z.number().gt(0).lt(1),
            side: z.enum(["YES", "NO"]),
          }),
        )
        .min(1)
        .max(12),
    }),
  )
  .handler(async ({ data }) => {
    const sql = await getSql();
    const priced = data.legs.map((leg) => {
      const p = leg.side === "YES" ? leg.price : 1 - leg.price;
      const parts = costParts(data.shares, p);
      return { ...leg, p, parts, entryBps: Math.round(p * 10000) };
    });
    const total = priced.reduce((a, x) => a + x.parts.costCents, 0);
    const acct = await sql<{ cash_cents: number }>`
      select cash_cents from paper_account where id = 1
    `;
    const cash = acct[0]?.cash_cents ?? 0;
    if (cash < total) return { ok: false as const, error: "集合资金不足" };
    const groupId = `g-${Date.now()}`;
    await sql`update paper_account set cash_cents = ${cash - total}, updated_at = now() where id = 1`;
    for (const leg of priced) {
      await sql`
        insert into paper_positions (
          strategy_slug, event_slug, market_id, question, city, side, shares,
          entry_bps, cost_cents, fee_cents, status, kernel, group_id
        ) values (
          ${"weather-ladder-tail"}, ${data.eventSlug}, ${leg.marketId}, ${leg.question},
          ${data.city}, ${leg.side}, ${data.shares}, ${leg.entryBps},
          ${leg.parts.costCents}, ${leg.parts.feeCents}, ${"open"}, ${data.kernel}, ${groupId}
        )
      `;
    }
    return { ok: true as const, groupId, legs: priced.length };
  });
