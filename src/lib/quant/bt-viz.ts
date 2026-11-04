import type { BacktestReport } from "./backtest.ts";
import type { ComplementReport } from "./complement.ts";
import type { NowcastReport } from "./weather-bt.ts";
import type { LadderReport } from "./ladder-bt.ts";
import type { NegRiskReport } from "./negrisk.ts";
import type { OracleReport } from "./weather-oracle-bt.ts";

export type VizVerdict = "falsified" | "watch" | "thin";

export type FamilyViz = {
  id: string;
  name: string;
  family: string;
  href: string;
  n: number;
  nLabel: string;
  same: number;
  delay: number;
  survive: number;
  delayLabel: string;
  verdict: VizVerdict;
  note: string;
  months: Array<{ month: string; delay: number; same: number; n: number }>;
};

export type BacktestBoardLite = {
  report?: BacktestReport | null;
  complement?: ComplementReport | null;
  nowcast?: NowcastReport | null;
  ladder?: LadderReport | null;
  negrisk?: NegRiskReport | null;
  pmxt?: PmxtReport | null;
  oracle?: OracleReport | null;
};

export function familiesFromBoard(bt: BacktestBoardLite): FamilyViz[] {
  const out: FamilyViz[] = [];
  const ls = bt.report;
  if (ls) {
    out.push({
      id: "longshot",
      name: "热门长尾",
      family: "校准",
      href: "backtest",
      n: ls.tradeN,
      nLabel: "笔",
      same: ls.unit.allMean,
      delay: ls.walk.unitAfterFirst,
      survive: 0,
      delayLabel: "滚动等权",
      verdict: ls.robustK === 0 || ls.walk.unitAfterFirst <= 0 ? "falsified" : "watch",
      note: ls.reason.slice(0, 72),
      months: ls.walk.months
        .filter((m) => m.traded)
        .map((m) => ({ month: m.month, delay: m.unitMean, same: m.unitMean, n: m.n })),
    });
  }
  const cp = bt.complement;
  if (cp) {
    out.push({
      id: "complement",
      name: "YES+NO 拆合",
      family: "套利",
      href: "complement",
      n: cp.liveN,
      nLabel: "对",
      same: cp.liveSameMean,
      delay: cp.liveDelayMean,
      survive: cp.liveSurviveRate,
      delayLabel: "60 秒后",
      verdict: cp.liveDelayMean <= 0 ? "falsified" : "watch",
      note: cp.reason.slice(0, 72),
      months: cp.months.map((m) => ({ month: m.month, delay: m.delayMean, same: m.sameMean, n: m.liveN })),
    });
  }
  const wx = bt.nowcast;
  if (wx) {
    out.push({
      id: "nowcast",
      name: "天气死档",
      family: "天气",
      href: "nowcast",
      n: wx.tradeN,
      nLabel: "笔",
      same: wx.sameMean,
      delay: wx.delayMean,
      survive: wx.surviveRate,
      delayLabel: "60 秒后",
      verdict: wx.tradable ? "watch" : wx.tradeN >= 12 && wx.delayMean > 0 ? "watch" : "thin",
      note: wx.reason.slice(0, 72),
      months: wx.months.map((m) => ({ month: m.month, delay: m.delayMean, same: m.sameMean, n: m.n })),
    });
  }
  const ld = bt.ladder;
  if (ld) {
    out.push({
      id: "ladder",
      name: "天气阶梯",
      family: "天气",
      href: "ladder",
      n: ld.tradeN,
      nLabel: "套",
      same: ld.sameMean,
      delay: ld.delayMean,
      survive: ld.surviveRate,
      delayLabel: "60 秒后",
      verdict: ld.months.filter((m) => m.n > 0).length < 3 ? "thin" : ld.delayMean > 0 ? "watch" : "falsified",
      note: ld.reason.slice(0, 72),
      months: ld.months.map((m) => ({ month: m.month, delay: m.delayMean, same: m.sameMean, n: m.n })),
    });
  }
  const or = bt.oracle;
  if (or) {
    out.push({
      id: "oracle",
      name: "天气预报偏差",
      family: "天气",
      href: "oracle",
      n: or.tradeN,
      nLabel: "笔",
      same: or.sameMean,
      delay: or.delayMean,
      survive: or.surviveRate,
      delayLabel: "60 秒后",
      verdict: or.tradable ? "watch" : or.tradeN >= 12 && or.delayMean > 0 ? "watch" : "thin",
      note: or.reason.slice(0, 72),
      months: or.months.map((m) => ({ month: m.month, delay: m.delayMean, same: m.sameMean, n: m.n })),
    });
  }
  const nr = bt.negrisk;
  if (nr) {
    out.push({
      id: "negrisk",
      name: "完整温度档",
      family: "套利",
      href: "negrisk",
      n: nr.tradeN,
      nLabel: "套",
      same: nr.sameMean,
      delay: nr.delayMean,
      survive: nr.surviveRate,
      delayLabel: "60 秒后",
      verdict: nr.tradeN < 8 ? "thin" : nr.delayMean <= 0 ? "falsified" : "watch",
      note: nr.reason.slice(0, 72),
      months: nr.months.map((m) => ({ month: m.month, delay: m.delayMean, same: m.sameMean, n: m.n })),
    });
  }
  const px = bt.pmxt;
  if (px && px.pairN > 0) {
    out.push({
      id: "pmxt",
      name: "Maker 双边",
      family: "套利",
      href: "pmxt",
      n: px.pairN,
      nLabel: "对",
      same: px.makerSameMean,
      delay: px.makerDelayMean,
      survive: px.makerSurvive,
      delayLabel: "60 秒后",
      verdict: "thin",
      note: px.reason.slice(0, 72),
      months: px.months?.length
        ? px.months
            .filter((m) => m.pairN > 0)
            .map((m) => ({ month: m.month, delay: m.makerDelay, same: m.makerSame, n: m.pairN }))
        : px.sampleHour
          ? [{ month: px.sampleHour.slice(0, 7), delay: px.makerDelayMean, same: px.makerSameMean, n: px.pairN }]
          : [],
    });
  }
  return out;
}

export const VERDICT_LABEL: Record<VizVerdict, string> = {
  falsified: "证伪",
  watch: "观察",
  thin: "样本不足",
};

export const VERDICT_TONE: Record<VizVerdict, string> = {
  falsified: "text-danger",
  watch: "text-warn",
  thin: "text-muted",
};

export type MonthCell = { n: number; delay: number; same: number };

export function calendarMonths(rows: FamilyViz[]): string[] {
  const keys: string[] = [];
  for (const r of rows) for (const m of r.months) keys.push(m.month);
  keys.sort();
  if (!keys.length) return [];
  const start = keys[0];
  const end = keys[keys.length - 1];
  const [ys, ms] = start.split("-").map(Number);
  const [ye, me] = end.split("-").map(Number);
  const out: string[] = [];
  let y = ys;
  let m = ms;
  while (y < ye || (y === ye && m <= me)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function monthGrid(rows: FamilyViz[]): {
  months: string[];
  recent: string[];
  lookup: Record<string, Record<string, MonthCell>>;
} {
  const months = calendarMonths(rows);
  const recent = months.slice(-4);
  const lookup: Record<string, Record<string, MonthCell>> = {};
  for (const r of rows) {
    lookup[r.id] = {};
    for (const m of r.months) {
      lookup[r.id][m.month] = { n: m.n, delay: m.delay, same: m.same };
    }
  }
  return { months, recent, lookup };
}

export function formatMonth(ym: string): string {
  if (ym.length < 7) return ym;
  return `${ym.slice(2, 4)}-${ym.slice(5, 7)}`;
}
