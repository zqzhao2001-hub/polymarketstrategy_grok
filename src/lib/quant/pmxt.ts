import { complementNet } from "./engine.ts";

/**
 * PMXT / Kolberg Nautilus bridge.
 *
 * evan-kolberg/prediction-market-backtesting is a Python+Rust Nautilus
 * runner. We do not embed it. We take the public hourly L2 archive it
 * uses (r2.pmxt.dev / r2v2.pmxt.dev) and the locked execution numbers.
 *
 * Locked (from their execution-modeling docs, not swept):
 *   taker fee = 4% if token unknown (finance/politics curve)
 *   maker fee = 0
 *   static latency 75ms
 *   L2 native ticks, 1ms timestamps, not 1-minute bars
 *   delay tape = 60s on the same tick tape
 *   calendar = 1st of month 00:00 UTC, Feb 2026–Aug 2026
 *   skip only 404/empty; hours up to 800MB are downloaded
 *   first YES+NO within 1ms, then +75ms and +60s
 *
 * Swept: nothing. Archive starts 2026-02-21, not 2026-01-01.
 * Full every-hour replay is ~TB and is not this lab.
 */
export const PMXT_V1 = "https://r2.pmxt.dev";
export const PMXT_V2 = "https://r2v2.pmxt.dev";
export const PMXT_START = "2026-02-21T16";
export const PMXT_LATENCY_MS = 75;
export const PMXT_MAX_HOUR_BYTES = 800 * 1024 * 1024;
export type PmxtHost = "v1" | "v2";
/** A priori monthly sample. Not the smallest hour after peeking. */
export const PMXT_LOCKED_HOURS: Array<{ host: PmxtHost; hour: string }> = [
  { host: "v1", hour: "2026-02-21T16" },
  { host: "v1", hour: "2026-03-01T00" },
  { host: "v1", hour: "2026-04-01T00" },
  { host: "v2", hour: "2026-05-01T00" },
  { host: "v2", hour: "2026-06-01T00" },
  { host: "v2", hour: "2026-07-01T00" },
  { host: "v2", hour: "2026-08-01T00" },
];

export const PMXT_PLAN = {
  window: "2026-08 整月 31×24 小时",
  calendar: "8 月每一小时。公开档案只到 08-10T00，之后 404 记跳过。",
  capMb: 800,
  families: [
    "Maker 双边：1 − bidY − bidN，费 0",
    "Taker 拆合：吃两边卖一，未知 token 4%",
    "长尾 / 天气 nowcast 不改，仍用 1 分钟中间价",
  ],
  rules: [
    "L2 原生 tick，时间戳 1 毫秒",
    "齐边 |Δt| ≤ 1ms，再看 +75ms 与 +60s",
    "按小时下载、解码、删文件，可断点续跑",
    "8-10 之后没有 parquet 就记 404，不改日子去补",
    "不成交、不下单",
  ],
} as const;
  families: [
    "Maker 双边：1 − bidY − bidN，费 0",
    "Taker 拆合：吃两边卖一，未知 token 4%",
    "长尾 / 天气 nowcast 不改，仍用 1 分钟中间价",
  ],
  rules: [
    "L2 原生 tick，时间戳 1 毫秒",
    "齐边 |Δt| ≤ 1ms，再看 +75ms 与 +60s",
    "按小时下载、解码、删文件，可断点续跑",
    "6-11 缺 3 小时记跳过，不改日子去补",
    "不成交、不下单",
  ],
} as const;
  families: [
    "Maker 双边：1 − bidY − bidN，费 0",
    "Taker 拆合：吃两边卖一，未知 token 4%",
    "长尾 / 天气 nowcast 不改，仍用 1 分钟中间价",
  ],
  rules: [
    "L2 原生 tick，时间戳 1 毫秒",
    "齐边 |Δt| ≤ 1ms，再看 +75ms 与 +60s",
    "只跳过 404/空文件，800MB 以内整点都下",
    "不成交、不下单",
    "Kalshi / 体育 / 新闻 / 集合预报：L2 档案里没有这些源，跑了也是空",
  ],
} as const;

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

export type PmxtPair = {
  marketId: string;
  t: number;
  yesToken: string;
  noToken: string;
  yesBid: number;
  yesAsk: number;
  noBid: number;
  noAsk: number;
  delayT: number | null;
  delayYesBid: number | null;
  delayYesAsk: number | null;
  delayNoBid: number | null;
  delayNoAsk: number | null;
  latT?: number | null;
  latYesBid?: number | null;
  latYesAsk?: number | null;
  latNoBid?: number | null;
  latNoAsk?: number | null;
};

export type PmxtMakerRow = {
  marketId: string;
  t: number;
  makerSame: number;
  makerDelay: number | null;
  takerSame: number;
  takerDelay: number | null;
};

export type PmxtMonthRow = {
  month: string;
  hour: string;
  pairN: number;
  makerSame: number;
  makerDelay: number;
  takerDelay: number;
  bytes: number;
  skipped: string | null;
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
  pairN: number;
  makerSameMean: number;
  makerDelayMean: number;
  takerSameMean: number;
  takerDelayMean: number;
  makerSurvive: number;
  months: PmxtMonthRow[];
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

/** Rest both bids, maker fee 0. Pays $1 if both fill. Not a fill model. */
export function makerMintNet(yesBid: number, noBid: number): number {
  return 1 - yesBid - noBid;
}

export function scorePmxtPairs(pairs: PmxtPair[], feeOf: (token: string) => number): PmxtMakerRow[] {
  const out: PmxtMakerRow[] = [];
  for (const p of pairs) {
    const fee = feeOf(p.yesToken);
    const makerSame = makerMintNet(p.yesBid, p.noBid);
    const takerSame = complementNet(p.yesAsk, p.noAsk, fee);
    const makerDelay =
      p.delayYesBid != null && p.delayNoBid != null ? makerMintNet(p.delayYesBid, p.delayNoBid) : null;
    const takerDelay =
      p.delayYesAsk != null && p.delayNoAsk != null ? complementNet(p.delayYesAsk, p.delayNoAsk, fee) : null;
    out.push({
      marketId: p.marketId,
      t: p.t,
      makerSame,
      makerDelay,
      takerSame,
      takerDelay,
    });
  }
  return out;
}

function meanOf(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

export function summarizeMaker(rows: PmxtMakerRow[]): {
  makerSameMean: number;
  makerDelayMean: number;
  takerSameMean: number;
  takerDelayMean: number;
  makerSurvive: number;
} {
  const md = rows.map((r) => r.makerDelay).filter((x): x is number => x != null);
  return {
    makerSameMean: meanOf(rows.map((r) => r.makerSame)),
    makerDelayMean: meanOf(md),
    takerSameMean: meanOf(rows.map((r) => r.takerSame)),
    takerDelayMean: meanOf(rows.map((r) => r.takerDelay).filter((x): x is number => x != null)),
    makerSurvive: md.length ? md.filter((x) => x > 0).length / md.length : 0,
  };
}

export function emptyPmxtReport(reason: string): PmxtReport {
  return {
    protocol: {
      strategy: "pmxt-l2",
      tape: "PMXT hourly L2 parquet (Kolberg / Nautilus)",
      latencyMs: PMXT_LATENCY_MS,
      swept: "nothing",
      locked: [
        "L2 原生 tick，1 毫秒时间戳",
        "taker 未知 token 按 4% 曲线，maker 费 0",
        "每月 1 日 00:00 UTC，档案起点 2026-02-21T16",
        "只跳过 404/空；800MB 以内整点都下",
        "齐边 |Δt| ≤ 1ms，+75ms 延迟，+60s 存活，不成交",
      ],
    },
    probed: [],
    sampleHour: null,
    sampleBytes: 0,
    rowN: 0,
    tokenN: 0,
    matchedN: 0,
    pairN: 0,
    makerSameMean: 0,
    makerDelayMean: 0,
    takerSameMean: 0,
    takerDelayMean: 0,
    makerSurvive: 0,
    months: [],
    snaps: [],
    tradable: false,
    reason,
  };
}
