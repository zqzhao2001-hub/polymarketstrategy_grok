/**
 * PMXT / Kolberg Nautilus bridge.
 *
 * evan-kolberg/prediction-market-backtesting is a Python+Rust Nautilus
 * runner. We do not embed it. We take the public hourly L2 archive it
 * uses (r2.pmxt.dev / r2v2.pmxt.dev) and the locked execution numbers.
 *
 * Locked (from their execution-modeling docs, not swept):
 *   taker fee = official curve
 *   maker fee = 0, rebate = feeRate·p·(1-p)·share
 *   static latency 75ms
 *   L2 book, not mid
 *
 * Swept: nothing. A 6–530 MB hour is a sample, not a full-book backtest.
 */
export const PMXT_V1 = "https://r2.pmxt.dev";
export const PMXT_V2 = "https://r2v2.pmxt.dev";
export const PMXT_START = "2026-02-21T16";
export const PMXT_LATENCY_MS = 75;
export const PMXT_MAX_HOUR_BYTES = 12 * 1024 * 1024;

export type PmxtHost = "v1" | "v2";

export type PmxtHourProbe = {
  hour: string;
  host: PmxtHost;
  url: string;
  bytes: number | null;
  ok: boolean;
};

export type PmxtSnap = {
  tokenId: string;
  marketId: string;
  side: "YES" | "NO";
  t: number;
  bid: number | null;
  ask: number | null;
};

export type PmxtReport = {
  protocol: {
    strategy: "pmxt-l2";
    tape: string;
    latencyMs: number;
    swept: string;
    locked: string[];
  };
  probed: PmxtHourProbe[];
  sampleHour: string | null;
  sampleBytes: number;
  rowN: number;
  tokenN: number;
  matchedN: number;
  snaps: PmxtSnap[];
  tradable: boolean;
  reason: string;
};

export function hourFilename(hour: string): string {
  return `polymarket_orderbook_${hour}.parquet`;
}

export function hourUrl(host: PmxtHost, hour: string): string {
  const base = host === "v2" ? PMXT_V2 : PMXT_V1;
  return `${base}/${hourFilename(hour)}`;
}

export function parseBookPayload(raw: string): PmxtSnap | null {
  try {
    const j = JSON.parse(raw) as {
      token_id?: string;
      market_id?: string;
      side?: string;
      timestamp?: number;
      best_bid?: string | number | null;
      best_ask?: string | number | null;
    };
    const tokenId = String(j.token_id ?? "");
    if (!tokenId) return null;
    const side = j.side === "NO" ? "NO" : "YES";
    const t = Number(j.timestamp);
    const bid = j.best_bid == null || j.best_bid === "" ? null : Number(j.best_bid);
    const ask = j.best_ask == null || j.best_ask === "" ? null : Number(j.best_ask);
    return {
      tokenId,
      marketId: String(j.market_id ?? ""),
      side,
      t: Number.isFinite(t) ? Math.floor(t) : 0,
      bid: bid != null && Number.isFinite(bid) ? bid : null,
      ask: ask != null && Number.isFinite(ask) ? ask : null,
    };
  } catch {
    return null;
  }
}

export function emptyPmxtReport(reason: string): PmxtReport {
  return {
    protocol: {
      strategy: "pmxt-l2",
      tape: "PMXT hourly L2 parquet (Kolberg / Nautilus)",
      latencyMs: PMXT_LATENCY_MS,
      swept: "nothing",
      locked: [
        "L2 买卖一，不用中间价",
        "taker 官方费用曲线，maker 费 0",
        "静态延迟 75ms",
        "单小时样本不是全书回放",
      ],
    },
    probed: [],
    sampleHour: null,
    sampleBytes: 0,
    rowN: 0,
    tokenN: 0,
    matchedN: 0,
    snaps: [],
    tradable: false,
    reason,
  };
}
